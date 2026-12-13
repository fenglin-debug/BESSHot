// Failed jobs must redact database passwords and secrets, and offsite backup defaults to required in production.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { offsiteBackupRequired, backupScheduled, backupConfigured, readLocalBackupManifest } from "@aihot/backend/operations/backup";
import { describeBackupState } from "@aihot/backend/operations/alerts";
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

test("describeBackupState reports uploaded objects accurately when packing and upload both fail", () => {
  const at = "2026-12-03T04:10:00.000Z";
  assert.equal(describeBackupState(null), "");
  assert.equal(describeBackupState({ at, uploaded: true, objects: [] }), "");
  assert.equal(
    describeBackupState({ at, uploaded: false, objects: [], filesError: "tar failed", uploadError: "HTTP 403" }),
    "附件打包失败：tar failed；异地上传失败：HTTP 403",
  );
  assert.equal(
    describeBackupState({
      at,
      uploaded: false,
      objects: [{ key: "daily/aihot-20261203.dump", bytes: 100, sha256: "abc" }],
      filesError: "tar failed",
    }),
    "数据库已上传；附件打包失败：tar failed",
  );
  assert.equal(
    describeBackupState({
      at,
      uploaded: false,
      objects: [{ key: "daily/aihot-20261203.dump", bytes: 100, sha256: "abc" }],
      uploadError: "HTTP 403",
    }),
    "本地已备份；数据库已上传；异地上传失败：HTTP 403",
  );
  assert.equal(
    describeBackupState({
      at,
      uploaded: false,
      objects: [{ key: "local-only:aihot-20261203.dump", bytes: 100, sha256: "abc" }],
      uploadError: "missing creds",
    }),
    "本地已备份；异地上传失败：missing creds",
  );
  assert.equal(describeBackupState({ at, uploaded: false, objects: [] }), "未上传");
});

test("readLocalBackupManifest returns null on missing, truncated, or invalid manifest without modifying disk", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "aihot-manifest-read-"));
  try {
    assert.equal(await readLocalBackupManifest(dir, "aihot"), null);

    const manifestPath = path.join(dir, "aihot-latest.json");
    const truncated = '{"latest":{"id":';
    await writeFile(manifestPath, truncated, "utf8");
    assert.equal(await readLocalBackupManifest(dir, "aihot"), null);
    assert.equal(await readFile(manifestPath, "utf8"), truncated);

    const badShape = JSON.stringify({ latest: { id: "x", dump: "a.dump", files: 123 } });
    await writeFile(manifestPath, badShape, "utf8");
    assert.equal(await readLocalBackupManifest(dir, "aihot"), null);
    assert.equal(await readFile(manifestPath, "utf8"), badShape);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
