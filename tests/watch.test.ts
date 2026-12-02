// The api watchdog: no first heartbeat is a startup grace, and a notice that was not delivered is retried.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { checkWorkerHeartbeat, WATCH_RETRY_MS, WORKER_STALE_MS, WORKER_STARTUP_GRACE_MS } from "@aihot/backend/operations/watch";

const T0 = Date.parse("2026-12-02T00:00:00Z");
let saved: { key: string; value: unknown; updated_at: Date }[] = [];

async function watch() {
  const [row] = await sql<{ value: { state: string; since: string; notified?: boolean } }[]>`SELECT value FROM settings WHERE key = 'watchdog.worker'`;
  return row?.value;
}

async function heartbeat(at: number) {
  await sql`INSERT INTO settings (key, value, updated_by, updated_at)
            VALUES ('heartbeat.worker', ${sql.json({ startedAt: new Date(at).toISOString() })}, 'test', ${new Date(at)})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
}

before(async () => {
  saved = await sql`SELECT key, value, updated_at FROM settings WHERE key IN ('heartbeat.worker', 'watchdog.worker')`;
  await sql`DELETE FROM settings WHERE key IN ('heartbeat.worker', 'watchdog.worker')`;
});

after(async () => {
  await sql`DELETE FROM settings WHERE key IN ('heartbeat.worker', 'watchdog.worker')`;
  for (const row of saved) {
    await sql`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (${row.key}, ${sql.json(row.value as never)}, 'test', ${row.updated_at})
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`;
  }
  await closeDb();
});

test("a missing worker is quiet during startup, then retried until the notice is delivered", async () => {
  const calls: string[] = [];
  const sent = async (title: string) => {
    calls.push(title);
    return "sent" as const;
  };

  await checkWorkerHeartbeat(T0, sent);
  assert.equal((await watch())?.state, "pending");
  assert.equal(calls.length, 0);
  await checkWorkerHeartbeat(T0 + 60_000, sent);
  assert.equal(calls.length, 0);

  const due = T0 + WORKER_STARTUP_GRACE_MS + 1_000;
  await checkWorkerHeartbeat(due, sent);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /后台处理服务停了/);
  assert.equal((await watch())?.notified, true);
  assert.equal((await watch())?.since, new Date(T0).toISOString());
  await checkWorkerHeartbeat(due + 60_000, sent);
  assert.equal(calls.length, 1);

  await heartbeat(due + 120_000);
  await checkWorkerHeartbeat(due + 120_000, sent);
  assert.match(calls[1]!, /已恢复/);
  assert.equal((await watch())?.state, "up");
  assert.equal((await watch())?.notified, true);

  await sql`DELETE FROM settings WHERE key IN ('heartbeat.worker', 'watchdog.worker')`;
  calls.length = 0;
  await heartbeat(T0);
  await checkWorkerHeartbeat(T0 + WORKER_STALE_MS + 5_000, sent);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /后台处理服务停了/);

  await sql`DELETE FROM settings WHERE key IN ('heartbeat.worker', 'watchdog.worker')`;
  calls.length = 0;
  let mode: "throw" | "disabled" | "sent" = "throw";
  const flaky = async (title: string) => {
    calls.push(title);
    if (mode === "throw") throw new Error("channel down");
    return mode;
  };
  // No watchdog row yet: the first look starts the grace and does not send.
  await checkWorkerHeartbeat(T0, flaky);
  assert.equal(calls.length, 0);
  assert.equal((await watch())?.state, "pending");
  const failedAt = T0 + WORKER_STARTUP_GRACE_MS + 1_000;
  await assert.rejects(() => checkWorkerHeartbeat(failedAt, flaky));
  assert.equal((await watch())?.state, "down");
  assert.equal((await watch())?.notified, false);
  await checkWorkerHeartbeat(failedAt + 60_000, flaky);
  assert.equal(calls.length, 1, "the retry waits out the backoff");
  mode = "disabled";
  await checkWorkerHeartbeat(failedAt + WATCH_RETRY_MS + 1_000, flaky);
  assert.equal(calls.length, 2);
  assert.equal((await watch())?.notified, false, "a closed channel is not delivery");
  mode = "sent";
  await checkWorkerHeartbeat(failedAt + 2 * WATCH_RETRY_MS + 2_000, flaky);
  assert.equal(calls.length, 3);
  assert.equal((await watch())?.notified, true);
  await checkWorkerHeartbeat(failedAt + 2 * WATCH_RETRY_MS + 60_000, flaky);
  assert.equal(calls.length, 3);
});
