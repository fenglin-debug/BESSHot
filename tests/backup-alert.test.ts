// Missing offsite-backup settings must still produce an alert. A complete store keeps the old checks.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { getBoss, stopBoss } from "@aihot/backend/jobs/queue";
import { collectFindings } from "@aihot/backend/operations/alerts";

const STORE = ["DB_BACKUP_STORE_SECRET_ID", "DB_BACKUP_STORE_SECRET_KEY", "DB_BACKUP_STORE_BUCKET", "DB_BACKUP_STORE_REGION"] as const;
let savedFlag: string | undefined;
let savedNode: string | undefined;
let savedStore: Record<string, string | undefined>;
let savedBackup: { value: unknown } | undefined;

function backupFindings(found: { key: string; level: string; title: string }[]) {
  return found.filter((f) => f.key.startsWith("backup."));
}

before(async () => {
  await getBoss();
  savedFlag = process.env.OFFSITE_BACKUP_REQUIRED;
  savedNode = process.env.NODE_ENV;
  savedStore = Object.fromEntries(STORE.map((key) => [key, process.env[key]]));
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM settings WHERE key = 'backup.last'`;
  savedBackup = row;
  await sql`DELETE FROM settings WHERE key = 'backup.last'`;
});

after(async () => {
  if (savedFlag === undefined) delete process.env.OFFSITE_BACKUP_REQUIRED;
  else process.env.OFFSITE_BACKUP_REQUIRED = savedFlag;
  if (savedNode === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedNode;
  for (const key of STORE) {
    const value = savedStore[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await sql`DELETE FROM settings WHERE key = 'backup.last'`;
  if (savedBackup) await sql`INSERT INTO settings (key, value, updated_by) VALUES ('backup.last', ${sql.json(savedBackup.value as never)}, 'test')`;
  await stopBoss();
  await closeDb();
});

test("a required offsite backup is reported when the store is missing or the last copy did not upload", async () => {
  process.env.NODE_ENV = "test";
  for (const key of STORE) delete process.env[key];
  process.env.OFFSITE_BACKUP_REQUIRED = "false";
  assert.deepEqual(backupFindings(await collectFindings()), []);

  process.env.OFFSITE_BACKUP_REQUIRED = "true";
  const missing = backupFindings(await collectFindings());
  assert.equal(missing.length, 1);
  assert.equal(missing[0]!.key, "backup.required");
  assert.equal(missing[0]!.level, "today");

  for (const key of STORE) process.env[key] = "fictional";
  const never = backupFindings(await collectFindings());
  assert.equal(never.length, 1);
  assert.equal(never[0]!.key, "backup.failed");
  assert.equal(never[0]!.level, "today");

  const staleAt = new Date(Date.now() - 60 * 3600_000).toISOString();
  await sql`INSERT INTO settings (key, value, updated_by) VALUES ('backup.last', ${sql.json({ at: staleAt, uploaded: true })}, 'test')`;
  const stale = backupFindings(await collectFindings());
  assert.equal(stale[0]!.key, "backup.failed");
  assert.match(stale[0]!.title, /连续两天/);

  process.env.OFFSITE_BACKUP_REQUIRED = "false";
  const optedOut = backupFindings(await collectFindings());
  assert.equal(optedOut[0]!.level, "today");
  await sql`DELETE FROM settings WHERE key = 'backup.last'`;
  const optedOutQuiet = backupFindings(await collectFindings());
  assert.equal(optedOutQuiet[0]!.key, "backup.stale");
  assert.equal(optedOutQuiet[0]!.level, "digest");
});
