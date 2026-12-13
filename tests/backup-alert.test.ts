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
  assert.equal(optedOutQuiet[0]!.level, "later");
});

test("backup alerts reflect actual uploaded objects when both packing and upload fail", async () => {
  process.env.NODE_ENV = "test";
  process.env.OFFSITE_BACKUP_REQUIRED = "true";
  for (const key of STORE) process.env[key] = "fictional";

  const now = Date.now();
  const at = new Date(now).toISOString();

  // Case 1: filesError + uploadError with zero uploaded objects -> no "数据库已上传", both errors shown.
  await sql`
    INSERT INTO settings (key, value, updated_by)
    VALUES ('backup.last', ${sql.json({ at, uploaded: false, objects: [], filesError: "tar failed", uploadError: "HTTP 403" })}, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  const bothFailed = backupFindings(await collectFindings(now)) as Array<{ key: string; level: string; title: string; detail?: string }>;
  assert.equal(bothFailed.length, 1);
  assert.doesNotMatch(bothFailed[0]!.detail ?? "", /数据库已上传/);
  assert.match(bothFailed[0]!.detail ?? "", /附件打包失败：tar failed/);
  assert.match(bothFailed[0]!.detail ?? "", /异地上传失败：HTTP 403/);

  // Case 2: filesError with remote .dump uploaded -> reports "数据库已上传" and filesError.
  await sql`
    INSERT INTO settings (key, value, updated_by)
    VALUES ('backup.last', ${sql.json({
      at,
      uploaded: false,
      objects: [{ key: "daily/aihot-20261203.dump", bytes: 100, sha256: "abc" }],
      filesError: "tar failed",
    })}, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  const dumpOnly = backupFindings(await collectFindings(now)) as Array<{ detail?: string }>;
  assert.match(dumpOnly[0]!.detail ?? "", /数据库已上传；附件打包失败：tar failed/);

  // Case 3: uploadError after .dump uploaded (.tar.gz failed) -> reports "本地已备份", "数据库已上传", and uploadError.
  await sql`
    INSERT INTO settings (key, value, updated_by)
    VALUES ('backup.last', ${sql.json({
      at,
      uploaded: false,
      objects: [{ key: "daily/aihot-20261203.dump", bytes: 100, sha256: "abc" }],
      uploadError: "HTTP 403",
    })}, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  const partialUpload = backupFindings(await collectFindings(now)) as Array<{ detail?: string }>;
  assert.match(partialUpload[0]!.detail ?? "", /本地已备份；数据库已上传；异地上传失败：HTTP 403/);

  // Case 4: uploadError with zero uploaded objects -> reports "本地已备份" and uploadError, no "数据库已上传".
  await sql`
    INSERT INTO settings (key, value, updated_by)
    VALUES ('backup.last', ${sql.json({ at, uploaded: false, objects: [], uploadError: "HTTP 403" })}, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  const noneUploaded = backupFindings(await collectFindings(now)) as Array<{ detail?: string }>;
  assert.match(noneUploaded[0]!.detail ?? "", /本地已备份；异地上传失败：HTTP 403/);
  assert.doesNotMatch(noneUploaded[0]!.detail ?? "", /数据库已上传/);
});
