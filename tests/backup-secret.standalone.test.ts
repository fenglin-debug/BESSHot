// Failed jobs must redact database passwords and secrets, and offsite backup defaults to required in production.
import assert from "node:assert/strict";
import { test } from "node:test";
import { offsiteBackupRequired, backupScheduled, backupConfigured } from "@aihot/backend/operations/backup";
import { jobErrorText, redactJobError } from "@aihot/backend/lib/redact";

test("job history redacts database URLs, bearer tokens, PGPASSWORD, and secret query parameters", () => {
  const password = "fictional-secret-pw";
  const leaked = `Command failed: pg_dump postgres://backup_user:${password}@db.example:5432/aihot\nPGPASSWORD=${password}\nBearer ${password}abcd ?key=${password}`;
  const stored = jobErrorText(new Error(leaked), [password]);
  assert.equal(stored.includes(password), false);
  assert.match(stored, /postgres:\/\/\*+:\*+@db\.example/);
  assert.match(stored, /PGPASSWORD=\*\*\*/);
  assert.match(redactJobError("see ?key=abcdef&ok=1 and token=zzzzzzzz"), /\?key=\*\*\*&ok=1/);
});

test("offsite backup is required in production unless the operator opts out", () => {
  const previous = process.env.OFFSITE_BACKUP_REQUIRED;
  const nodeEnv = process.env.NODE_ENV;
  const storeKeys = ["DB_BACKUP_STORE_SECRET_ID", "DB_BACKUP_STORE_SECRET_KEY", "DB_BACKUP_STORE_BUCKET", "DB_BACKUP_STORE_REGION"] as const;
  const savedStore = Object.fromEntries(storeKeys.map((k) => [k, process.env[k]]));
  try {
    for (const k of storeKeys) delete process.env[k];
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
    for (const k of storeKeys) {
      if (savedStore[k] === undefined) delete process.env[k];
      else process.env[k] = savedStore[k];
    }
  }
});
