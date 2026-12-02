// The worker watchdog, run from the api process: the worker cannot report its own death.
// A host that is itself down cannot send this alert. That case is the external uptime probe
// (docs/deploy.md, .github/workflows/uptime.yml), which does not run on this machine.
import { sql } from "../db.ts";
import { beijingStamp, formatAlert, formatRecovery, sendAlert, type Finding } from "../notify/feishu.ts";

async function readSetting<T>(key: string): Promise<T | null> {
  const [row] = await sql<{ value: T }[]>`SELECT value FROM settings WHERE key = ${key}`;
  return row?.value ?? null;
}

async function writeSetting(key: string, value: unknown, by: string) {
  await sql`INSERT INTO settings (key, value, updated_by) VALUES (${key}, ${sql.json(value as never)}, ${by})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
}

// The process manager restarts a crashed worker within seconds and a deploy restarts it on purpose;
// half an hour without a heartbeat means those did not help. The same window is the grace before the
// first heartbeat: a worker that has not started yet is not declared dead during boot.
export const WORKER_STALE_MS = 30 * 60_000;
export const WORKER_STARTUP_GRACE_MS = 30 * 60_000;
/** A notification that did not land is tried again on a later poll, not on the same one. */
export const WATCH_RETRY_MS = 4 * 60_000;

type AlertSend = (title: string, lines: string[]) => Promise<"sent" | "disabled">;

interface WatchValue {
  state: "pending" | "up" | "down";
  since: string;
  /** False until sendAlert returns "sent". A closed channel or a thrown send leaves this false. */
  notified?: boolean;
  /** Earliest time an undelivered notice may be tried again. */
  notifyAfter?: string;
}

const WORKER_DOWN: Finding = {
  key: "worker",
  level: "now",
  title: "后台处理服务停了，网站不会出现新内容",
  impact: "新内容的采集、处理、推送和日报全部暂停，网站停在旧内容上",
  heals: "系统自动重启没有成功",
  action: "转给 AI 立即处理",
};

function withinStartupGrace(prior: WatchValue | null, now: number): boolean {
  if (prior && prior.state !== "pending") return false;
  if (!prior) return true;
  return now - Date.parse(prior.since) < WORKER_STARTUP_GRACE_MS;
}

function notifyDue(prior: WatchValue, now: number): boolean {
  return !prior.notifyAfter || Date.parse(prior.notifyAfter) <= now;
}

/**
 * Runs in the api process (the worker cannot report its own death): alerts once when the worker's
 * heartbeat is older than half an hour, once when the first heartbeat never arrives after the startup
 * grace, and once when it recovers. The settings row records the fault before the notice is known to
 * have been delivered; a closed channel or a failed send leaves `notified` false so a later poll retries.
 * Several api processes may check; the conditional update lets only one of them send.
 */
export async function checkWorkerHeartbeat(now = Date.now(), deliver: AlertSend = sendAlert): Promise<void> {
  const [hb] = await sql<{ updated_at: Date }[]>`SELECT updated_at FROM settings WHERE key = 'heartbeat.worker'`;
  const prior = await readSetting<WatchValue>("watchdog.worker");

  if (!hb && withinStartupGrace(prior, now)) {
    if (!prior) await writeSetting("watchdog.worker", { state: "pending", since: new Date(now).toISOString(), notified: true }, "api");
    return;
  }

  const down = !hb || now - hb.updated_at.getTime() > WORKER_STALE_MS;
  const next: "up" | "down" = down ? "down" : "up";
  // Healthy, and no undelivered failure notice: record up and stay quiet. A first heartbeat during
  // the startup grace is not a recovery.
  if (next === "up" && prior?.state !== "down" && prior?.notified !== false) {
    if (prior?.state !== "up") await writeSetting("watchdog.worker", { state: "up", since: new Date(now).toISOString(), notified: true }, "api");
    return;
  }

  const changed = prior?.state !== next;
  const undelivered = !!prior && prior.state === next && prior.notified === false && notifyDue(prior, now);
  if (!changed && !undelivered) return;

  const since = next === "down"
    ? (hb ? hb.updated_at.toISOString() : (prior && (prior.state === "pending" || prior.state === "down") ? prior.since : new Date(now).toISOString()))
    : (prior?.since ?? new Date(now).toISOString());
  const opened = new Date(since);
  const value: WatchValue = { state: next, since, notified: false, notifyAfter: new Date(now + WATCH_RETRY_MS).toISOString() };
  const claimed = await sql`
    INSERT INTO settings (key, value, updated_by) VALUES ('watchdog.worker', ${sql.json(value as never)}, 'api')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE settings.value->>'state' IS DISTINCT FROM ${next}
       OR (settings.value->>'notified' = 'false' AND coalesce(settings.value->>'notifyAfter', '') <= ${new Date(now).toISOString()})
    RETURNING key`;
  if (!claimed.length) return;

  const msg = next === "down"
    ? formatAlert({
        ...WORKER_DOWN,
        detail: hb
          ? `worker 心跳停在 ${beijingStamp(hb.updated_at)}；看 worker 的日志（docker compose logs worker）`
          : `worker 从 ${beijingStamp(opened)} 起没有心跳；看 worker 是否在运行（docker compose logs worker）`,
      }, opened, now)
    : formatRecovery(WORKER_DOWN.title, opened, now);
  // A throw leaves notified false. "disabled" (the channel is off) is not delivery either.
  const result = await deliver(msg.title, msg.lines);
  if (result !== "sent") return;
  await sql`UPDATE settings SET value = value || '{"notified":true}'::jsonb, updated_at = now()
            WHERE key = 'watchdog.worker' AND value->>'state' = ${next}`;
}

export function startWorkerWatchdog(): NodeJS.Timeout {
  const timer = setInterval(() => void checkWorkerHeartbeat().catch(() => {}), 5 * 60_000);
  timer.unref();
  return timer;
}
