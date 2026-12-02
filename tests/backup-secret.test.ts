// A failed pg_dump must not leave the database password in the error that job history stores.
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const password = "fictional-secret-pw";
const dir = await mkdtemp(path.join(tmpdir(), "aihot-backup-test-"));
process.env.AIHOT_DATA_DIR = dir;
process.env.DATABASE_URL = `postgres://backup_user:${encodeURIComponent(password)}@db.example:5432/aihot`;
process.env.NODE_ENV = "test";
process.env.OFFSITE_BACKUP_REQUIRED = "false";
process.env.AIHOT_CREDENTIALS_DIR = "/nonexistent-test-credentials";
for (const key of ["DB_BACKUP_STORE_SECRET_ID", "DB_BACKUP_STORE_SECRET_KEY", "DB_BACKUP_STORE_BUCKET", "DB_BACKUP_STORE_REGION", "DB_BACKUP_STORE_DOMAIN", "PGPASSWORD"]) {
  delete process.env[key];
}

const { runBackup, prepareDump, pgpassLine, offsiteBackupRequired, backupScheduled, backupConfigured } = await import("@aihot/backend/operations/backup");
const { jobErrorText, redactJobError } = await import("@aihot/backend/lib/redact");
const { closeDb } = await import("@aihot/backend/db");

after(async () => {
  await closeDb();
  await rm(dir, { recursive: true, force: true });
});

test("pg_dump failure keeps the password out of the error and out of the arguments", async () => {
  let pgpass = "";
  await assert.rejects(
    () => runBackup(new Date("2026-12-02T04:10:00Z"), async (call) => {
      assert.equal(call.file, "pg_dump");
      assert.equal(call.args.join(" ").includes(password), false);
      assert.equal(call.env.DATABASE_URL, undefined);
      assert.equal(call.env.PGPASSWORD, undefined);
      assert.ok(call.env.PGPASSFILE);
      pgpass = call.env.PGPASSFILE;
      const info = await stat(pgpass);
      if (process.platform !== "win32") assert.equal(info.mode & 0o077, 0);
      const { readFile } = await import("node:fs/promises");
      assert.equal(await readFile(pgpass, "utf8"), pgpassLine({ host: "db.example", port: "5432", database: "aihot", user: "backup_user", password }));
      throw new Error(`Command failed: ${call.file} ${call.args.join(" ")} postgres://backup_user:${password}@db.example:5432/aihot PGPASSWORD=${password}`);
    }),
    (error: unknown) => {
      const err = error as Error;
      assert.equal(err.message.includes(password), false);
      assert.equal(err.stack?.includes(password), false);
      assert.equal(jobErrorText(err).includes(password), false);
      return true;
    },
  );
  await assert.rejects(stat(pgpass));
});

test("the password file escapes colons and is removed, and ssl settings stay out of argv", async () => {
  const colonPassword = "sec:ret-value";
  const prepared = await prepareDump(`postgres://backup_user:${encodeURIComponent(colonPassword)}@db.example:5432/aihot?sslmode=require`);
  try {
    assert.equal(prepared.args.join(" ").includes(colonPassword), false);
    assert.equal(prepared.env.PGSSLMODE, "require");
    assert.equal(prepared.env.DATABASE_URL, undefined);
    const { readFile } = await import("node:fs/promises");
    assert.equal(await readFile(prepared.env.PGPASSFILE!, "utf8"), pgpassLine({ host: "db.example", port: "5432", database: "aihot", user: "backup_user", password: colonPassword }));
  } finally {
    const file = prepared.env.PGPASSFILE!;
    await prepared.close();
    await assert.rejects(stat(file));
  }
  await assert.rejects(
    () => prepareDump(`postgres://backup_user:${encodeURIComponent(colonPassword)}@db.example:5432/aihot?not_a_real_param=${encodeURIComponent(colonPassword)}`),
    (error: unknown) => {
      const message = (error as Error).message;
      assert.match(message, /not_a_real_param/);
      assert.equal(message.includes(colonPassword), false);
      return true;
    },
  );
});

test("job history redacts database URLs, bearer tokens and secret query parameters", () => {
  const leaked = `Command failed: pg_dump postgres://backup_user:${password}@db.example:5432/aihot\nBearer ${password}abcd ?key=${password}`;
  const stored = jobErrorText(new Error(leaked));
  assert.equal(stored.includes(password), false);
  assert.match(stored, /postgres:\/\/\*+:\*+@db\.example/);
  assert.match(redactJobError("see ?key=abcdef&ok=1 and token=zzzzzzzz"), /\?key=\*\*\*&ok=1/);
});

test("offsite backup is required in production unless the operator opts out", () => {
  const previous = process.env.OFFSITE_BACKUP_REQUIRED;
  const nodeEnv = process.env.NODE_ENV;
  try {
    delete process.env.OFFSITE_BACKUP_REQUIRED;
    process.env.NODE_ENV = "development";
    assert.equal(offsiteBackupRequired(), false);
    assert.equal(backupConfigured(), false);
    assert.equal(backupScheduled(), false);
    process.env.NODE_ENV = "production";
    assert.equal(offsiteBackupRequired(), true);
    assert.equal(backupScheduled(), true);
    process.env.OFFSITE_BACKUP_REQUIRED = "false";
    assert.equal(offsiteBackupRequired(), false);
    assert.equal(backupScheduled(), false);
    process.env.OFFSITE_BACKUP_REQUIRED = "true";
    process.env.NODE_ENV = "development";
    assert.equal(backupScheduled(), true);
  } finally {
    if (previous === undefined) delete process.env.OFFSITE_BACKUP_REQUIRED;
    else process.env.OFFSITE_BACKUP_REQUIRED = previous;
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
});
