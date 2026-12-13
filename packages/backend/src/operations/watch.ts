// The worker watchdog, run from the api process (the worker cannot report its own death). It keeps its
// state in settings and sends its own alerts, with a startup grace before the first heartbeat and
// retry on undelivered alerts.
import { beijingStamp } from "@aihot/contracts/time";
import { sql } from "../db.ts";
import { formatAlert, formatRecovery, type Finding } from "../lib/alerts.ts";
import { logError } from "../lib/log-error.ts";
import { wakeAgent, flushAgentEvents } from "../notify/agent.ts";
import { sendAlert } from "../notify/feishu.ts";
import { readHeartbeat } from "./heartbeat.ts";

// The process manager restarts a crashed worker within seconds and a deploy restarts it on purpose;
// half an hour without a heartbeat means those did not help. The same window is the grace before the
// first heartbeat: a worker that has not started yet is not declared dead during boot.
export const WORKER_STALE_MS = 30 * 60_000;
export const WORKER_STARTUP_GRACE_MS = 30 * 60_000;
/** A notification that did not land is tried again on a later poll, not on the same one. */
export const WATCH_RETRY_MS = 4 * 60_000;

type AlertSend = (title: string, lines: string[]) => Promise<"sent" | "disabled" | "pending">;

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
  action: "把这条发给 AI 排查重启",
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
 * Runs in the api process: alerts once when the worker's heartbeat is older than half an hour, once when
 * the first heartbeat never arrives after the startup grace, and once when it recovers. The settings row
 * records the fault before the notice is known to have been delivered; a closed channel or a failed send
 * leaves `notified` false so a later poll retries. The lock keeps two api processes from both sending.
 */
export async function checkWorkerHeartbeat(now = Date.now(), deliver: AlertSend = sendAlert): Promise<void> {
  const outcome = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('watchdog.worker'))`;
    const hb = await readHeartbeat("worker", tx);
    const [row] = await tx<{ value: WatchValue }[]>`SELECT value FROM settings WHERE key = 'watchdog.worker'`;
    const prior = row?.value ?? null;

    if (!hb && withinStartupGrace(prior, now)) {
      if (!prior) {
        const pending: WatchValue = { state: "pending", since: new Date(now).toISOString(), notified: true };
        await tx`INSERT INTO settings (key, value, updated_by) VALUES ('watchdog.worker', ${tx.json(pending as never)}, 'api')
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      }
      return null;
    }

    const down = !hb || now - hb.updated_at.getTime() > WORKER_STALE_MS;
    const next: "up" | "down" = down ? "down" : "up";
    if (next === "up" && prior?.state !== "down" && prior?.notified !== false) {
      if (prior?.state !== "up") {
        const up: WatchValue = { state: "up", since: new Date(now).toISOString(), notified: true };
        await tx`INSERT INTO settings (key, value, updated_by) VALUES ('watchdog.worker', ${tx.json(up as never)}, 'api')
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      }
      return null;
    }

    const changed = prior?.state !== next;
    const undelivered = !!prior && prior.state === next && prior.notified === false && notifyDue(prior, now);
    if (!changed && !undelivered) return down ? { wakeSince: new Date(prior!.since), send: null } : null;

    const since = next === "down"
      ? (hb ? hb.updated_at.toISOString() : (prior && (prior.state === "pending" || prior.state === "down") ? prior.since : new Date(now).toISOString()))
      : (prior?.since ?? new Date(now).toISOString());
    const opened = new Date(since);
    const value: WatchValue = { state: next, since, notified: false, notifyAfter: new Date(now + WATCH_RETRY_MS).toISOString() };
    await tx`INSERT INTO settings (key, value, updated_by) VALUES ('watchdog.worker', ${tx.json(value as never)}, 'api')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
    return { wakeSince: down ? opened : null, send: { next, opened, hasHb: !!hb, hbAt: hb?.updated_at ?? null, notifyAfter: value.notifyAfter! } };
  });

  if (!outcome) return;
  if (outcome.send) {
    const { next, opened, hasHb, hbAt, notifyAfter } = outcome.send;
    let woken = false;
    if (next === "down" && deliver === sendAlert) {
      woken = await wakeAgent({ ...WORKER_DOWN, since: opened }, now);
    }
    const base = next === "down"
      ? {
          ...WORKER_DOWN,
          ...(woken ? { action: "已自动通知 AI 排查重启；如果半小时还没收到“已恢复”再问 AI" } : {}),
          detail: hasHb && hbAt
            ? `worker 心跳停在 ${beijingStamp(hbAt)}；看 worker 的日志（docker compose logs worker）`
            : `worker 从 ${beijingStamp(opened)} 起没有心跳；看 worker 是否在运行（docker compose logs worker）`,
        }
      : null;
    const msg = next === "down" ? formatAlert(base!, opened, now) : formatRecovery(WORKER_DOWN.title, opened, now);
    const result = await deliver(msg.title, msg.lines);
    if (result === "sent") {
      await sql`UPDATE settings SET value = value || '{"notified":true}'::jsonb, updated_at = now()
                WHERE key = 'watchdog.worker' AND value->>'state' = ${next} AND value->>'notifyAfter' = ${notifyAfter}`;
    }
  } else if (outcome.wakeSince && deliver === sendAlert) {
    await wakeAgent({ ...WORKER_DOWN, since: outcome.wakeSince });
  }
  if (deliver === sendAlert) await flushAgentEvents();
}

export function startWorkerWatchdog(): NodeJS.Timeout {
  const timer = setInterval(() => void checkWorkerHeartbeat().catch((error) => {
    console.warn(JSON.stringify({ level: "warn", msg: "worker watchdog check failed", err: logError(error) }));
  }), 5 * 60_000);
  timer.unref();
  return timer;
}
