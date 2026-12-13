import { pollFor } from "./poll.ts";
// Backups restore: a real database dump and file archive (uploads and feedback screenshots) are
// unpacked and read back; the object store is a stand-in inside this process. A missing uploads directory
// needs no file archive, an unreadable one is not; a file archive that fails still ships the database and
// reports tar's own words, not the command line in front of them.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import fsp, { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { readLocalBackupManifest, runBackup, type BackupSummary, type RemoteBackupManifest } from "@aihot/backend/operations/backup";
import { submitFeedback } from "@aihot/backend/operations/feedback";

const run = promisify(execFile);
const T = tag();
const originalDataDir = config.dataDir;
const originalFetch = globalThis.fetch;
const env = {
  DB_BACKUP_STORE_SECRET_ID: "test-backup-id", DB_BACKUP_STORE_SECRET_KEY: "test-backup-key",
  DB_BACKUP_STORE_BUCKET: "test-bucket", DB_BACKUP_STORE_REGION: "test-region", DB_BACKUP_STORE_DOMAIN: "backup.invalid",
  FEISHU_INTERNAL_ENABLED: "false",
};
const originalEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
Object.assign(process.env, env);
const roots: string[] = [];
const databases = new Set<string>();
const objects = new Map<string, Buffer>();
const PNG = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#808080" } }).png().toBuffer();
const NOW = new Date("2026-11-01T04:00:00Z");
// Backups are named after the database ("news_db" → news-db-…).
const stem = sql.options.database.toLowerCase().replace(/[^a-z0-9]+/g, "-");

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  assert.equal(url.origin, "https://backup.invalid", "the backup fixture must not contact any real service");
  const chunks: Buffer[] = [];
  for await (const chunk of init!.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
  objects.set(url.pathname.slice(1), Buffer.concat(chunks));
  return new Response(null, { status: 200 });
}) as typeof fetch;

beforeEach(async () => {
  config.dataDir = await mkdtemp(path.join(tmpdir(), "aihot-backup-files-"));
  roots.push(config.dataDir);
  objects.clear();
  await sql`DELETE FROM feedback`;
});
after(async () => {
  globalThis.fetch = originalFetch;
  config.dataDir = originalDataDir;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  for (const name of databases) await sql.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
  await closeDb();
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

function summaryKey(summary: BackupSummary, suffix: ".dump" | ".tar.gz"): string {
  const key = summary.objects?.find(object => object.key.endsWith(suffix))?.key;
  assert.ok(key, `backup summary must include a ${suffix} object`);
  return key;
}

async function extractSavedFiles(summary: BackupSummary) {
  const destination = await mkdtemp(path.join(tmpdir(), "aihot-backup-restored-"));
  roots.push(destination);
  const archiveKey = summaryKey(summary, ".tar.gz");
  const archive = objects.get(archiveKey);
  assert.ok(archive, "backup must supply the real file archive");
  const archivePath = path.join(destination, "files.tar.gz");
  await writeFile(archivePath, archive);
  const data = path.join(destination, "data");
  await mkdir(data);
  await run("tar", ["-xzf", archivePath, "-C", data]);
  return { destination, data };
}

test("a real paired restore opens a feedback screenshot when forwarding is disabled and uploads are absent", async () => {
  const content = `Fictional backup feedback ${T}`;
  const { id } = await submitFeedback({ content, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.220", userAgent: `test-${T}` });
  const [before] = await sql`SELECT screenshot_key, forward_error FROM feedback WHERE id = ${id}`;
  assert.match(before!.screenshot_key, /^local:/);
  assert.equal(before!.forward_error, "pending");
  const externalKey = `feishu:synthetic-${T}`;
  const [external] = await sql<{ id: number }[]>`INSERT INTO feedback (content, source_hash, screenshot_key) VALUES ('Fictional external reference', ${`external:${T}`}, ${externalKey}) RETURNING id`;
  const summary = await runBackup(NOW);
  assert.equal(summary.uploaded, true);
  const { destination, data } = await extractSavedFiles(summary);
  const dump = objects.get(summaryKey(summary, ".dump"));
  assert.ok(dump, "backup must supply the real database dump");
  const dumpPath = path.join(destination, "database.dump");
  await writeFile(dumpPath, dump);
  // Next to this file's own database, and dropped with it.
  const name = `${new URL(config.databaseUrl).pathname.slice(1)}_restore_test`;
  assert.match(name, /^[a-z0-9_]+_test$/);
  await sql.unsafe(`CREATE DATABASE "${name}"`);
  databases.add(name);
  const restoredUrl = new URL(config.databaseUrl);
  restoredUrl.pathname = `/${name}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, dumpPath], { maxBuffer: 16 * 1024 * 1024 });
  // A new process sees only the restored database and folder, never the original screenshot.
  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { existsSync } from "node:fs";
    import { readFile } from "node:fs/promises";
    import { feedbackScreenshot } from "@aihot/backend/admin/feedback";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [row] = await sql\`SELECT content, screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_ID)}\`;
      assert.equal(row.content, process.env.RESTORED_CONTENT);
      assert.equal(row.screenshot_key, process.env.RESTORED_KEY);
      const [external] = await sql\`SELECT screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_EXTERNAL_ID)}\`;
      assert.equal(external.screenshot_key, process.env.RESTORED_EXTERNAL_KEY);
      assert.equal(await feedbackScreenshot(Number(process.env.RESTORED_EXTERNAL_ID)), null);
      const file = await feedbackScreenshot(Number(process.env.RESTORED_ID));
      assert.ok(file && existsSync(file), "restored local feedback screenshot must exist");
      assert.deepEqual(await readFile(file), Buffer.from(process.env.RESTORED_BYTES, "base64"));
    } finally { await closeDb(); }
  `], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...process.env, DATABASE_URL: restoredUrl.href, AIHOT_DATA_DIR: data, RESTORED_ID: String(id), RESTORED_CONTENT: content, RESTORED_KEY: before!.screenshot_key, RESTORED_BYTES: PNG.toString("base64"), RESTORED_EXTERNAL_ID: String(external!.id), RESTORED_EXTERNAL_KEY: externalKey } });
});


async function save(relative: string, data = PNG) {
  const file = path.join(config.dataDir, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

test("raw analytics events stay out of the dump, every other table's rows go in", async () => {
  // The privacy notice keeps raw analytics events 30 days; a backup lives up to 100.
  const summary = await runBackup(NOW);
  const dump = objects.get(summaryKey(summary, ".dump"));
  assert.ok(dump, "backup must supply the real database dump");
  const dumpPath = path.join(config.dataDir, "listed.dump");
  await writeFile(dumpPath, dump);
  const { stdout } = await run("pg_restore", ["--list", dumpPath], { maxBuffer: 64 * 1024 * 1024 });
  // Both analytics tables come from this edition's own migrations; an edition without them has neither to check.
  const [{ events, visitors }] = await sql<{ events: string | null; visitors: string | null }[]>`
    SELECT to_regclass('public.analytics_events')::text AS events, to_regclass('public.visitor_states')::text AS visitors`;
  if (events) assert.match(stdout, / TABLE public analytics_events /);
  assert.doesNotMatch(stdout, / TABLE DATA public analytics_events /);
  assert.match(stdout, / TABLE DATA public feedback /);
  if (visitors) assert.match(stdout, / TABLE DATA public visitor_states /);
});

test("a dump with a readable directory and truncated data is never published", { skip: process.platform === "win32" }, async () => {
  const bin = path.join(config.dataDir, "truncated-dump-bin");
  await mkdir(bin);
  const wrapper = path.join(bin, "pg_dump");
  const realDump = (await run("sh", ["-c", "command -v pg_dump"])).stdout.trim();
  await writeFile(wrapper, `#!/bin/sh
set -eu
"$REAL_BACKUP_DUMP" "$@"
until [ "$1" = "--file" ]; do shift; done
archive="$2"
truncate -s -1024 "$archive"
pg_restore --list "$archive" > /dev/null
`);
  await chmod(wrapper, 0o700);
  const originalPath = process.env.PATH!;
  process.env.PATH = bin + path.delimiter + originalPath;
  process.env.REAL_BACKUP_DUMP = realDump;
  try {
    await sql`CREATE TABLE backup_archive_payload (bytes bytea NOT NULL)`;
    await sql`INSERT INTO backup_archive_payload VALUES (${randomBytes(64_000)})`;
    await assert.rejects(runBackup(NOW), /pg_restore --exit-on-error/);
    assert.equal(objects.size, 0, "a corrupt dump does not reach the remote store");
    assert.equal(await readLocalBackupManifest(path.join(config.dataDir, "backups"), stem), null);
  } finally {
    process.env.PATH = originalPath;
    delete process.env.REAL_BACKUP_DUMP;
    await sql`DROP TABLE IF EXISTS backup_archive_payload`;
  }
});

test("both attachment roots restore nested paths and bytes, without caches or previous backups", async () => {
  const upload = Buffer.from("fictional uploaded file");
  await save("uploads/nested/user-file.bin", upload);
  await save("feedback-screenshots/local.png");
  for (const dir of ["imgcache", "ogcache", "backups"]) await save(`${dir}/excluded.bin`, Buffer.from("not an attachment"));
  const summary = await runBackup(NOW);
  assert.equal(summary.uploaded, true);
  const { data } = await extractSavedFiles(summary);
  assert.deepEqual((await readdir(data)).sort(), ["feedback-screenshots", "uploads"]);
  assert.deepEqual(await readFile(path.join(data, "uploads/nested/user-file.bin")), upload);
  assert.deepEqual(await readFile(path.join(data, "feedback-screenshots/local.png")), PNG);
  const dumpKey = summaryKey(summary, ".dump");
  const filesKey = summaryKey(summary, ".tar.gz");
  assert.match(dumpKey, new RegExp(`^monthly/${stem}-202611010400-[0-9a-f]{8}\\.dump$`));
  assert.match(filesKey, new RegExp(`^monthly/${stem}-files-202611010400-[0-9a-f]{8}\\.tar\\.gz$`));
  assert.equal(
    dumpKey.slice(`monthly/${stem}-`.length, -".dump".length),
    filesKey.slice(`monthly/${stem}-files-`.length, -".tar.gz".length),
  );
  assert.ok(summary.manifest, "complete backup must upload a remote completion manifest");
  assert.match(summary.manifest.key, new RegExp(`^monthly/${stem}-202611010400-[0-9a-f]{8}\\.json$`));
  assert.deepEqual([...objects.keys()].sort(), [dumpKey, filesKey, summary.manifest.key].sort());
  const remoteManifest = JSON.parse(objects.get(summary.manifest.key)!.toString("utf8")) as RemoteBackupManifest;
  assert.equal(remoteManifest.version, 1);
  assert.equal(remoteManifest.complete, true);
  assert.equal(remoteManifest.dump.key, dumpKey);
  assert.equal(remoteManifest.files?.key, filesKey);
  assert.equal(summary.manifest.sha256, createHash("sha256").update(objects.get(summary.manifest.key)!).digest("hex"));
  for (const object of summary.objects ?? []) assert.equal(object.sha256, createHash("sha256").update(objects.get(object.key)!).digest("hex"));
});


// One root present and the other absent is the first test (screenshots kept, uploads absent).
for (const dirs of [[], ["uploads", "feedback-screenshots"], ["uploads/empty/nested"]]) {
  test(`missing/empty roots produce only the database backup: ${dirs.join("+") || "neither"}`, async () => {
    for (const dir of dirs) await mkdir(path.join(config.dataDir, dir), { recursive: true });
    const summary = await runBackup(NOW);
    assert.equal(summary.uploaded, true);
    assert.equal(summary.objects?.length, 1);
    assert.ok(summary.objects![0]!.key.endsWith(".dump"));
    assert.ok(summary.manifest, "attachment-free complete backup must still upload a completion manifest");
    const remoteManifest = JSON.parse(objects.get(summary.manifest.key)!.toString("utf8")) as RemoteBackupManifest;
    assert.equal(remoteManifest.complete, true);
    assert.equal(remoteManifest.files, null);
    assert.equal(remoteManifest.dump.key, summary.objects![0]!.key);
    assert.equal(remoteManifest.dump.sha256, summary.objects![0]!.sha256);
    const entries = await readdir(path.join(config.dataDir, "backups"));
    assert.deepEqual(entries.sort(), [path.basename(summary.objects![0]!.key), `${stem}-latest.json`].sort());
    const manifest = await readLocalBackupManifest();
    assert.equal(manifest?.latest.files, null);
  });
}

test("an unreadable upload directory cannot become a successful empty backup", async () => {
  assert.equal((await runBackup(NOW)).uploaded, true);
  const shipped = objects.size;
  await symlink("uploads", path.join(config.dataDir, "uploads")); // ELOOP, without depending on root/permission behavior
  await assert.rejects(runBackup(new Date("2026-11-01T04:01:00Z")), /ELOOP/);
  assert.equal(objects.size, shipped + 1, "ship the new database without an empty replacement for unreadable files");
  const [after] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
  assert.equal(after!.value.uploaded, false, "unreadable attachments cannot count as a successful backup");
  assert.match(after!.value.filesError, /ELOOP/);
});

test("unreadable nested directories still ship the database and fail the attachment backup", { skip: process.getuid?.() === 0 }, async () => {
  await save("uploads/restricted/file.txt", Buffer.from("fixture"));
  const directory = path.join(config.dataDir, "uploads/restricted");
  await chmod(directory, 0);
  try {
    await assert.rejects(runBackup(NOW), /database backed up, but the file archive failed:.*EACCES/);
    assert.equal(objects.size, 1);
    assert.ok([...objects.keys()][0]!.endsWith(".dump"));
    const [row] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
    assert.equal(row!.value.uploaded, false);
    assert.match(row!.value.filesError, /EACCES/);
  } finally { await chmod(directory, 0o700); }
});

async function withPackingFailures(failures: number, action: (count: () => Promise<number>) => Promise<void>, opts?: { corruptTarget?: boolean }) {
  const bin = path.join(config.dataDir, "test-bin");
  await mkdir(bin);
  const countFile = path.join(bin, "count");
  const realTar = (await run("sh", ["-c", "command -v tar"])).stdout.trim();
  assert.ok(path.isAbsolute(realTar));
  // Only this process's command lookup changes: restoring and the successful attempts run the real tar.
  await writeFile(path.join(bin, "tar"), `#!/bin/sh
n=0
if [ -f "$BACKUP_TEST_COUNT" ]; then n=$(cat "$BACKUP_TEST_COUNT"); fi
n=$((n+1))
printf '%s' "$n" > "$BACKUP_TEST_COUNT"
if [ "$n" -le "$BACKUP_TEST_FAILURES" ]; then
  if [ "$BACKUP_TEST_CORRUPT" = "1" ] && [ -n "$2" ]; then printf 'corrupt-partial' > "$2"; fi
  echo 'fictional packing failure' >&2
  exit 2
fi
exec "$BACKUP_TEST_TAR" "$@"
`, { mode: 0o755 });
  const replacement = {
    PATH: `${bin}:${process.env.PATH}`,
    BACKUP_TEST_COUNT: countFile,
    BACKUP_TEST_FAILURES: String(failures),
    BACKUP_TEST_TAR: realTar,
    BACKUP_TEST_CORRUPT: opts?.corruptTarget ? "1" : "0",
  };
  const previous = Object.fromEntries(Object.keys(replacement).map(key => [key, process.env[key]]));
  Object.assign(process.env, replacement);
  try { await action(async () => Number(await readFile(countFile, "utf8"))); }
  finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}

test("packing retries once and a successful retry preserves the screenshot", async () => {
  await save("feedback-screenshots/retry.png");
  let summary!: BackupSummary;
  await withPackingFailures(1, async count => {
    summary = await runBackup(NOW);
    assert.equal(summary.uploaded, true);
    assert.equal(await count(), 2);
  });
  const { data } = await extractSavedFiles(summary);
  assert.deepEqual(await readFile(path.join(data, "feedback-screenshots/retry.png")), PNG);
});

test("persistent packing failure still sends the database and reports incomplete backup", async () => {
  await save("feedback-screenshots/failure.png");
  await withPackingFailures(2, async count => {
    await assert.rejects(runBackup(NOW), /database backed up, but the file archive failed: fictional packing failure/);
    assert.equal(await count(), 2);
  });
  assert.equal(objects.size, 1);
  assert.ok([...objects.keys()].every(key => key.endsWith(".dump")));
  const [row] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
  assert.equal(row!.value.uploaded, false);
  assert.match(row!.value.filesError, /^fictional packing failure/);
  assert.doesNotMatch(row!.value.filesError, /Command failed|-czf/, "the command line would crowd out the reason");
  assert.equal(row!.value.objects.length, 1);
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots/failure.png")), PNG);
});

test("local retention keeps the latest dump/archive pair without deleting source attachments", async () => {
  await save("feedback-screenshots/retained.png");
  let lastSummary!: BackupSummary;
  for (const day of [1, 2, 3, 4]) lastSummary = await runBackup(new Date(`2026-11-0${day}T04:00:00Z`));
  const expectedDump = path.basename(summaryKey(lastSummary, ".dump"));
  const expectedFiles = path.basename(summaryKey(lastSummary, ".tar.gz"));
  assert.deepEqual((await readdir(path.join(config.dataDir, "backups"))).sort(), [expectedDump, expectedFiles, `${stem}-latest.json`].sort());
  const manifest = await readLocalBackupManifest();
  assert.equal(manifest?.latest.dump, expectedDump);
  assert.equal(manifest?.latest.files, expectedFiles);
  assert.equal(manifest?.lastUploaded?.id, manifest?.latest.id);
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots/retained.png")), PNG);
});

test("a failed database dump keeps connection credentials out of argv and the reported error", async () => {
  const bin = path.join(config.dataDir, "dump-bin");
  await mkdir(bin);
  const captured = path.join(bin, "invocation.json");
  await writeFile(path.join(bin, "pg_dump"), `#!${process.execPath}
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(captured)}, JSON.stringify({ args: process.argv.slice(2), user: process.env.PGUSER, password: process.env.PGPASSWORD }));
console.error("fictional dump refusal");
process.exit(2);
`, { mode: 0o755 });
  const originalUrl = config.databaseUrl;
  const originalPath = process.env.PATH;
  const connection = new URL(originalUrl);
  connection.username = "fictional-backup-user";
  connection.password = "fictional-p@ss:word";
  config.databaseUrl = connection.href;
  process.env.PATH = `${bin}:${originalPath}`;
  try {
    for (const queryCredentials of [false, true]) {
      if (queryCredentials) {
        connection.username = connection.password = "";
        connection.searchParams.set("user", "fictional-backup-user");
        connection.searchParams.set("password", "fictional-p@ss:word");
        config.databaseUrl = connection.href;
      }
      await assert.rejects(runBackup(NOW), (error: Error) => {
        assert.match(error.message, /fictional dump refusal/);
        assert.doesNotMatch(error.message, /fictional-backup-user|fictional-p|p%40ss|word@/);
        return true;
      });
      const invocation = JSON.parse(await readFile(captured, "utf8"));
      assert.doesNotMatch(JSON.stringify(invocation.args), /fictional-backup-user|fictional-p|p%40ss|word@/);
      assert.equal(invocation.user, "fictional-backup-user");
      assert.equal(invocation.password, "fictional-p@ss:word");
    }
    assert.equal(objects.size, 0);
  } finally {
    config.databaseUrl = originalUrl;
    process.env.PATH = originalPath;
  }
});


// A release must let the real dump/archive finish and record its uploaded pair before the worker exits.
// Killing every process with SIGTERM used to interrupt pg_dump (and make tar need a second attempt).
for (const phase of ["pg_dump", "tar"] as const) {
  test(`worker stop drains a real ${phase} without terminating or restarting it`, { timeout: 30_000 }, async () => {
    const locked = await sql.reserve();
    await sql`CREATE TABLE IF NOT EXISTS backup_shutdown_probe (id integer)`;
    await locked`BEGIN`;
    if (phase === "pg_dump") await locked`LOCK TABLE backup_shutdown_probe IN ACCESS EXCLUSIVE MODE`;
    if (phase === "tar") await save("uploads/synthetic.bin", randomBytes(16 * 1024 * 1024));
    const messages: Array<{ cmd?: string; pid?: number; completed?: boolean; error?: string }> = [];
    const child = spawn(process.execPath, ["--input-type=module", "--eval", `
      import assert from "node:assert/strict";
      import cp from "node:child_process";
      import { syncBuiltinESMExports } from "node:module";
      const exec = cp.execFile;
      cp.execFile = (...args) => {
        const child = exec(...args);
        process.send({ cmd: args[0], pid: child.pid });
        return child;
      };
      syncBuiltinESMExports();
      const { runBackup } = await import("@aihot/backend/operations/backup");
      const { getBoss, stopBoss } = await import("@aihot/backend/jobs/queue");
      const { closeDb } = await import("@aihot/backend/db");
      globalThis.fetch = async (input, init) => {
        assert.equal(new URL(input).origin, "https://backup.invalid");
        for await (const chunk of init.body) {} // consume the real dump/archive, never send it outside
        return new Response(null, { status: 200 });
      };
      const boss = await getBoss();
      const name = "test.backup.shutdown";
      await boss.createQueue(name, { retryLimit: 0 });
      await boss.work(name, { pollingIntervalSeconds: 0.5 }, async () => {
        try { await runBackup(); process.send({ completed: true }); }
        catch (error) { process.send({ error: error.message }); throw error; }
      });
      process.once("SIGTERM", async () => { await stopBoss(); await closeDb(); process.exit(0); });
      await boss.send(name, {});
    `], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...process.env, AIHOT_DATA_DIR: config.dataDir }, detached: true, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let stderr = "";
    child.stderr!.on("data", chunk => { stderr += String(chunk); });
    child.on("message", message => messages.push(message as typeof messages[number]));
    const exited = once(child, "exit");
    const wait = async (condition: () => boolean | Promise<boolean>) => {
      await pollFor(async () => {
        assert.ok(child.exitCode === null && child.signalCode === null, `backup phase not reached: ${stderr} ${JSON.stringify(messages)}`);
        return condition();
      }, "backup phase", 15_000);
    };
    let held: number | undefined;
    try {
      await wait(() => messages.some(message => message.cmd === phase));
      if (phase === "pg_dump") {
        await wait(async () => (await sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'pg_dump' AND wait_event_type = 'Lock'`).length > 0);
      } else {
        held = messages.find(message => message.cmd === phase)!.pid!;
        process.kill(held, "SIGSTOP");
      }
      // The supervisor sends the graceful signal to the worker, which owns its child lifetimes.
      process.kill(child.pid!, "SIGTERM");
      await locked`ROLLBACK`;
      if (held) { process.kill(held, "SIGCONT"); held = undefined; }
      const [code, signal] = await exited;
      assert.equal(signal, null, stderr);
      assert.equal(code, 0, stderr);
      assert.ok(messages.some(message => message.completed), JSON.stringify(messages));
      assert.equal(messages.filter(message => message.cmd === phase).length, 1, "shutdown must not restart a killed backup subprocess");
    } finally {
      await locked`ROLLBACK`;
      locked.release();
      if (held) process.kill(held, "SIGCONT");
      if (child.exitCode === null && child.signalCode === null) { process.kill(-child.pid!, "SIGKILL"); await exited; }
    }
  });
}

test("a real dump preserves libpq query parameter escaping", async () => {
  const originalUrl = config.databaseUrl;
  config.databaseUrl = `${originalUrl}${originalUrl.includes("?") ? "&" : "?"}options=-c%20statement_timeout%3D0&application_name=fictional%2Bbackup`;
  try { assert.equal((await runBackup(NOW)).uploaded, true); }
  finally { config.databaseUrl = originalUrl; }
});

test("packing failure after a complete prior backup preserves yesterday's paired dump and archive for restore", async () => {
  const day1 = new Date("2026-11-02T04:00:00Z");
  const day2 = new Date("2026-11-03T04:00:00Z");
  const content = `Paired backup day1 ${T}`;
  const { id } = await submitFeedback({ content, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.221", userAgent: `test-${T}` });
  const [fbRow] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  const uploadBytes = Buffer.from("day1-upload-bytes");
  await save("uploads/day1.bin", uploadBytes);
  const day1Summary = await runBackup(day1);
  assert.equal(day1Summary.uploaded, true);
  const day1DumpName = path.basename(summaryKey(day1Summary, ".dump"));
  const day1FilesName = path.basename(summaryKey(day1Summary, ".tar.gz"));

  await save("uploads/day2.bin", Buffer.from("day2-upload-bytes"));
  await withPackingFailures(2, async count => {
    await assert.rejects(runBackup(day2), /database backed up, but the file archive failed: fictional packing failure/);
    assert.equal(await count(), 2);
  }, { corruptTarget: true });

  const backupDir = path.join(config.dataDir, "backups");
  assert.deepEqual((await readdir(backupDir)).sort(), [day1DumpName, day1FilesName, `${stem}-latest.json`].sort());

  const destination = await mkdtemp(path.join(tmpdir(), "aihot-backup-day1-"));
  roots.push(destination);
  const restoredData = path.join(destination, "data");
  await mkdir(restoredData);
  await run("tar", ["-xzf", path.join(backupDir, day1FilesName), "-C", restoredData]);

  const dbName = `${new URL(config.databaseUrl).pathname.slice(1)}_pair_test`;
  assert.match(dbName, /^[a-z0-9_]+_test$/);
  await sql.unsafe(`CREATE DATABASE "${dbName}"`);
  databases.add(dbName);
  const restoredUrl = new URL(config.databaseUrl);
  restoredUrl.pathname = `/${dbName}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, path.join(backupDir, day1DumpName)], { maxBuffer: 16 * 1024 * 1024 });

  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFile } from "node:fs/promises";
    import path from "node:path";
    import { feedbackScreenshot } from "@aihot/backend/admin/feedback";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [row] = await sql\`SELECT content, screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_ID)}\`;
      assert.equal(row.content, process.env.RESTORED_CONTENT);
      assert.equal(row.screenshot_key, process.env.RESTORED_KEY);
      const file = await feedbackScreenshot(Number(process.env.RESTORED_ID));
      assert.ok(file);
      assert.deepEqual(await readFile(file), Buffer.from(process.env.RESTORED_BYTES, "base64"));
      assert.deepEqual(await readFile(path.join(process.env.AIHOT_DATA_DIR, "uploads/day1.bin")), Buffer.from("day1-upload-bytes"));
    } finally { await closeDb(); }
  `], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      DATABASE_URL: restoredUrl.href,
      AIHOT_DATA_DIR: restoredData,
      RESTORED_ID: String(id),
      RESTORED_CONTENT: content,
      RESTORED_KEY: fbRow!.screenshot_key,
      RESTORED_BYTES: PNG.toString("base64"),
    },
  });
});

test("with Feishu forwarding enabled, backup keeps DB-referenced local screenshots and excludes orphans", async (t) => {
  const prevEnabled = process.env.FEISHU_INTERNAL_ENABLED;
  const prevChat = process.env.FEISHU_INTERNAL_CHAT_ID;
  t.after(() => {
    if (prevEnabled === undefined) delete process.env.FEISHU_INTERNAL_ENABLED;
    else process.env.FEISHU_INTERNAL_ENABLED = prevEnabled;
    if (prevChat === undefined) delete process.env.FEISHU_INTERNAL_CHAT_ID;
    else process.env.FEISHU_INTERNAL_CHAT_ID = prevChat;
  });

  process.env.FEISHU_INTERNAL_ENABLED = "false";
  const { id } = await submitFeedback({ content: `Local shot kept ${T}`, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.222", userAgent: `test-${T}` });
  const [fbRow] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  const keptName = fbRow!.screenshot_key.slice("local:".length);
  await save("feedback-screenshots/orphan-unreferenced.png");

  process.env.FEISHU_INTERNAL_ENABLED = "true";
  process.env.FEISHU_INTERNAL_CHAT_ID = "oc_test";
  const summary = await runBackup(NOW);
  assert.equal(summary.uploaded, true);

  const { data } = await extractSavedFiles(summary);
  assert.deepEqual(await readdir(path.join(data, "feedback-screenshots")), [keptName]);
  assert.deepEqual(await readFile(path.join(data, "feedback-screenshots", keptName)), PNG);
});

test("mid-dump Feishu transfer preserves the snapshot screenshot in both dump and archive", async (t) => {
  const prevEnabled = process.env.FEISHU_INTERNAL_ENABLED;
  const prevChat = process.env.FEISHU_INTERNAL_CHAT_ID;
  const prevAppId = process.env.FEISHU_APP_ID;
  const prevSecret = process.env.FEISHU_APP_SECRET;
  const prevPath = process.env.PATH;
  t.after(() => {
    if (prevEnabled === undefined) delete process.env.FEISHU_INTERNAL_ENABLED;
    else process.env.FEISHU_INTERNAL_ENABLED = prevEnabled;
    if (prevChat === undefined) delete process.env.FEISHU_INTERNAL_CHAT_ID;
    else process.env.FEISHU_INTERNAL_CHAT_ID = prevChat;
    if (prevAppId === undefined) delete process.env.FEISHU_APP_ID;
    else process.env.FEISHU_APP_ID = prevAppId;
    if (prevSecret === undefined) delete process.env.FEISHU_APP_SECRET;
    else process.env.FEISHU_APP_SECRET = prevSecret;
    process.env.PATH = prevPath;
  });

  process.env.FEISHU_INTERNAL_ENABLED = "false";
  const { id } = await submitFeedback({ content: `Mid-dump transfer ${T}`, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.223", userAgent: `test-${T}` });
  const [before] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  assert.match(before!.screenshot_key, /^local:/);

  process.env.FEISHU_INTERNAL_ENABLED = "true";
  process.env.FEISHU_INTERNAL_CHAT_ID = "oc_test";
  process.env.FEISHU_APP_ID = "test-app";
  process.env.FEISHU_APP_SECRET = "test-secret";

  const realDump = (await run("sh", ["-c", "command -v pg_dump"])).stdout.trim();
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const binDir = path.join(config.dataDir, "mid-dump-bin");
  await mkdir(binDir, { recursive: true });
  const helperScript = path.join(binDir, "transfer.mjs");
  const { pathToFileURL } = await import("node:url");
  const backendFile = (rel: string) => JSON.stringify(pathToFileURL(path.join(repoRoot, "packages/backend/src", rel)).href);
  await writeFile(helperScript, `
import { config } from ${backendFile("config.ts")};
import { closeDb } from ${backendFile("db.ts")};
import { forwardFeedbackToFeishu } from ${backendFile("operations/feedback.ts")};
config.dataDir = process.env.MID_DUMP_DATA_DIR;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/auth/v3/tenant_access_token/internal")) return Response.json({ code: 0, tenant_access_token: "t", expire: 7200 });
  if (url.endsWith("/im/v1/images")) return Response.json({ code: 0, data: { image_key: "img_mid_dump" } });
  if (url.includes("/im/v1/messages")) return Response.json({ code: 0, data: { message_id: "m_mid" } });
  throw new Error("unexpected fetch: " + url);
};
await forwardFeedbackToFeishu(Number(process.env.MID_DUMP_FB_ID));
await closeDb();
`);
  await writeFile(path.join(binDir, "pg_dump"), `#!/bin/sh
(cd ${JSON.stringify(repoRoot)} && exec ${JSON.stringify(process.execPath)} ${JSON.stringify(helperScript)}) || exit 1
exec ${JSON.stringify(realDump)} "$@"
`, { mode: 0o755 });
  process.env.PATH = `${binDir}:${prevPath}`;
  process.env.MID_DUMP_FB_ID = String(id);
  process.env.MID_DUMP_DATA_DIR = config.dataDir;
  let summary!: BackupSummary;
  try {
    summary = await runBackup(NOW);
    assert.equal(summary.uploaded, true);
  } finally {
    delete process.env.MID_DUMP_FB_ID;
    delete process.env.MID_DUMP_DATA_DIR;
  }

  const [liveAfter] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  assert.equal(liveAfter!.screenshot_key, "feishu:img_mid_dump");

  const destination = await mkdtemp(path.join(tmpdir(), "aihot-mid-dump-"));
  roots.push(destination);
  const dumpPath = path.join(destination, "mid.dump");
  await writeFile(dumpPath, objects.get(summaryKey(summary, ".dump"))!);
  const { data } = await extractSavedFiles(summary);
  const dbName = `${new URL(config.databaseUrl).pathname.slice(1)}_mid_test`;
  await sql.unsafe(`CREATE DATABASE "${dbName}"`);
  databases.add(dbName);
  const restoredUrl = new URL(config.databaseUrl);
  restoredUrl.pathname = `/${dbName}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, dumpPath], { maxBuffer: 16 * 1024 * 1024 });

  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFeedbackScreenshot } from "@aihot/backend/admin/feedback";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [row] = await sql\`SELECT screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_ID)}\`;
      assert.equal(row.screenshot_key, process.env.RESTORED_KEY);
      const shot = await readFeedbackScreenshot(Number(process.env.RESTORED_ID));
      assert.deepEqual(shot, Buffer.from(process.env.RESTORED_BYTES, "base64"));
    } finally { await closeDb(); }
  `], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, DATABASE_URL: restoredUrl.href, AIHOT_DATA_DIR: data, RESTORED_ID: String(id), RESTORED_KEY: before!.screenshot_key, RESTORED_BYTES: PNG.toString("base64") },
  });
});

test("missing referenced local screenshot fails backup and preserves prior backup pair", async (t) => {
  const prevEnabled = process.env.FEISHU_INTERNAL_ENABLED;
  const prevChat = process.env.FEISHU_INTERNAL_CHAT_ID;
  t.after(() => {
    if (prevEnabled === undefined) delete process.env.FEISHU_INTERNAL_ENABLED;
    else process.env.FEISHU_INTERNAL_ENABLED = prevEnabled;
    if (prevChat === undefined) delete process.env.FEISHU_INTERNAL_CHAT_ID;
    else process.env.FEISHU_INTERNAL_CHAT_ID = prevChat;
  });

  const day1 = new Date("2026-11-04T04:00:00Z");
  const day2 = new Date("2026-11-05T04:00:00Z");
  await save("uploads/day1-missing-test.bin", Buffer.from("ok"));
  const day1Summary = await runBackup(day1);
  assert.equal(day1Summary.uploaded, true);
  const day1DumpName = path.basename(summaryKey(day1Summary, ".dump"));
  const day1FilesName = path.basename(summaryKey(day1Summary, ".tar.gz"));

  process.env.FEISHU_INTERNAL_ENABLED = "false";
  const { id } = await submitFeedback({ content: `Missing shot ${T}`, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.224", userAgent: `test-${T}` });
  const [fbRow] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  await rm(path.join(config.dataDir, "feedback-screenshots", fbRow!.screenshot_key.slice("local:".length)));

  process.env.FEISHU_INTERNAL_ENABLED = "true";
  process.env.FEISHU_INTERNAL_CHAT_ID = "oc_test";
  await assert.rejects(runBackup(day2), /missing referenced feedback screenshot/);
  const [row] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
  assert.equal(row!.value.uploaded, false);
  assert.deepEqual((await readdir(path.join(config.dataDir, "backups"))).sort(), [day1DumpName, day1FilesName, `${stem}-latest.json`].sort());
});

test("same-minute retry failure across packing, partial upload, or local rename never mixes dump and archive pairs", async () => {
  const { id: idA } = await submitFeedback({
    content: `Same minute A ${T}`,
    screenshot: { mime: "image/png", data: PNG },
    ip: "203.0.113.225",
    userAgent: `test-${T}`,
  });
  const [rowA] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${idA}`;
  const summary1 = await runBackup(NOW);
  assert.equal(summary1.uploaded, true);
  const key1Dump = summaryKey(summary1, ".dump");
  const key1Files = summaryKey(summary1, ".tar.gz");
  const remoteDump1 = Buffer.from(objects.get(key1Dump)!);
  const remoteFiles1 = Buffer.from(objects.get(key1Files)!);

  const backupDir = path.join(config.dataDir, "backups");
  const manifest1 = await readLocalBackupManifest(backupDir);
  assert.ok(manifest1);
  assert.equal(manifest1.latest.uploaded, true);
  assert.equal(manifest1.lastUploaded?.id, manifest1.latest.id);
  const localDump1 = await readFile(path.join(backupDir, manifest1.latest.dump));
  const localFiles1 = await readFile(path.join(backupDir, manifest1.latest.files!));

  // Add screenshot B, then retry within the exact same minute.
  const pngB = await sharp({ create: { width: 6, height: 6, channels: 3, background: "#2060c0" } }).png().toBuffer();
  const { id: idB } = await submitFeedback({
    content: `Same minute B ${T}`,
    screenshot: { mime: "image/png", data: pngB },
    ip: "203.0.113.226",
    userAgent: `test-${T}`,
  });

  // (a) Packing failure in the same minute keeps remote pair 1 and local pair 1 untouched.
  await withPackingFailures(2, async (count) => {
    await assert.rejects(runBackup(NOW), /database backed up, but the file archive failed: fictional packing failure/);
    assert.equal(await count(), 2);
  }, { corruptTarget: true });

  assert.deepEqual(objects.get(key1Dump), remoteDump1);
  assert.deepEqual(objects.get(key1Files), remoteFiles1);
  assert.ok(summary1.manifest);
  assert.ok([...objects.keys()].some(k => k !== key1Dump && k.endsWith(".dump")), "run 2 dump must have a distinct remote key");
  assert.ok(![...objects.keys()].some(k => k !== key1Files && k.endsWith(".tar.gz")));
  assert.deepEqual([...objects.keys()].filter(k => k.endsWith(".json")), [summary1.manifest.key], "packing failure must not upload a completion manifest");
  assert.deepEqual((await readdir(backupDir)).sort(), [manifest1.latest.dump, manifest1.latest.files!, `${stem}-latest.json`].sort());
  assert.deepEqual(await readFile(path.join(backupDir, manifest1.latest.dump)), localDump1);
  assert.deepEqual(await readFile(path.join(backupDir, manifest1.latest.files!)), localFiles1);

  // (b) Remote .dump upload succeeds (200) while .tar.gz fails (403) in the same minute.
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, "https://backup.invalid");
    if (url.pathname.endsWith(".tar.gz")) {
      return new Response("AccessDenied", { status: 403 });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of init!.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
    objects.set(url.pathname.slice(1), Buffer.concat(chunks));
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(runBackup(NOW), /HTTP 403/);
  } finally {
    globalThis.fetch = prevFetch;
  }

  // Remote pair 1 is still intact and self-consistent: restore it into a fresh DB and check it contains A, not B.
  assert.deepEqual(objects.get(key1Dump), remoteDump1);
  assert.deepEqual(objects.get(key1Files), remoteFiles1);
  assert.deepEqual([...objects.keys()].filter(k => k.endsWith(".json")), [summary1.manifest.key], "partial upload must not upload a completion manifest");
  const manifest3 = await readLocalBackupManifest(backupDir);
  assert.ok(manifest3);
  assert.equal(manifest3.lastUploaded?.id, manifest1.latest.id);
  assert.notEqual(manifest3.latest.id, manifest1.latest.id);
  assert.equal(manifest3.latest.uploaded, false);
  assert.match(manifest3.latest.uploadError ?? "", /HTTP 403/);
  assert.deepEqual(
    (await readdir(backupDir)).sort(),
    [manifest1.latest.dump, manifest1.latest.files!, manifest3.latest.dump, manifest3.latest.files!, `${stem}-latest.json`].sort(),
  );

  const remoteRestoreDir = await mkdtemp(path.join(tmpdir(), "aihot-same-min-restore-"));
  roots.push(remoteRestoreDir);
  const remoteDumpPath = path.join(remoteRestoreDir, "pair1.dump");
  await writeFile(remoteDumpPath, objects.get(key1Dump)!);
  const remoteTarPath = path.join(remoteRestoreDir, "pair1.tar.gz");
  await writeFile(remoteTarPath, objects.get(key1Files)!);
  const remoteData = path.join(remoteRestoreDir, "data");
  await mkdir(remoteData);
  await run("tar", ["-xzf", remoteTarPath, "-C", remoteData]);
  const dbName = `${new URL(config.databaseUrl).pathname.slice(1)}_same_min_test`;
  await sql.unsafe(`CREATE DATABASE "${dbName}"`);
  databases.add(dbName);
  const restoredUrl = new URL(config.databaseUrl);
  restoredUrl.pathname = `/${dbName}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, remoteDumpPath], { maxBuffer: 16 * 1024 * 1024 });
  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFile } from "node:fs/promises";
    import { feedbackScreenshot } from "@aihot/backend/admin/feedback";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [a] = await sql\`SELECT screenshot_key FROM feedback WHERE id = \${Number(process.env.ID_A)}\`;
      const [b] = await sql\`SELECT screenshot_key FROM feedback WHERE id = \${Number(process.env.ID_B)}\`;
      assert.equal(a?.screenshot_key, process.env.KEY_A);
      assert.equal(b, undefined);
      const file = await feedbackScreenshot(Number(process.env.ID_A));
      assert.ok(file);
      assert.deepEqual(await readFile(file), Buffer.from(process.env.BYTES_A, "base64"));
    } finally { await closeDb(); }
  `], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, DATABASE_URL: restoredUrl.href, AIHOT_DATA_DIR: remoteData, ID_A: String(idA), ID_B: String(idB), KEY_A: rowA!.screenshot_key, BYTES_A: PNG.toString("base64") },
  });

  // (c) Local .tar.gz rename fails after .dump rename succeeds -> .dump is rolled back, manifest unchanged.
  const origRename = fsp.rename;
  let injectedRenameFired = false;
  fsp.rename = (async (oldPath: Parameters<typeof origRename>[0], newPath: Parameters<typeof origRename>[1]) => {
    if (String(newPath).endsWith(".tar.gz") && String(oldPath).includes(".tmp-")) {
      injectedRenameFired = true;
      throw Object.assign(new Error("injected local tar rename failure"), { code: "EIO" });
    }
    return origRename(oldPath, newPath);
  }) as typeof fsp.rename;
  syncBuiltinESMExports();
  try {
    await assert.rejects(runBackup(NOW), /injected local tar rename failure/);
  } finally {
    fsp.rename = origRename;
    syncBuiltinESMExports();
  }
  assert.equal(injectedRenameFired, true, "the injected rename failure hook must execute");
  assert.deepEqual(
    (await readdir(backupDir)).sort(),
    [manifest1.latest.dump, manifest1.latest.files!, manifest3.latest.dump, manifest3.latest.files!, `${stem}-latest.json`].sort(),
  );
  assert.deepEqual(await readLocalBackupManifest(backupDir), manifest3);
});

test("object store upload failure preserves the previous local backup pair and bounds failed sets", async () => {
  const day1 = new Date("2026-11-06T04:00:00Z");
  const day2 = new Date("2026-11-07T04:00:00Z");
  const day3 = new Date("2026-11-08T04:00:00Z");
  const day4 = new Date("2026-11-09T04:00:00Z");
  const backupDir = path.join(config.dataDir, "backups");

  await save("uploads/keep-on-403.bin", Buffer.from("v1"));
  assert.equal((await runBackup(day1)).uploaded, true);
  const m1 = await readLocalBackupManifest(backupDir);
  assert.ok(m1);

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("AccessDenied", { status: 403 })) as typeof fetch;
  let m2!: NonNullable<Awaited<ReturnType<typeof readLocalBackupManifest>>>;
  let m3!: NonNullable<Awaited<ReturnType<typeof readLocalBackupManifest>>>;
  try {
    await save("uploads/keep-on-403.bin", Buffer.from("v2"));
    await assert.rejects(runBackup(day2), /HTTP 403/);
    m2 = (await readLocalBackupManifest(backupDir))!;
    assert.equal(m2.lastUploaded?.id, m1.latest.id);
    assert.equal(m2.latest.uploaded, false);
    assert.match(m2.latest.uploadError ?? "", /403/);
    assert.deepEqual(
      (await readdir(backupDir)).sort(),
      [m1.latest.dump, m1.latest.files!, m2.latest.dump, m2.latest.files!, `${stem}-latest.json`].sort(),
    );

    await save("uploads/keep-on-403.bin", Buffer.from("v3"));
    await assert.rejects(runBackup(day3), /HTTP 403/);
    m3 = (await readLocalBackupManifest(backupDir))!;
    assert.equal(m3.lastUploaded?.id, m1.latest.id);
    assert.notEqual(m3.latest.id, m2.latest.id);
    assert.deepEqual(
      (await readdir(backupDir)).sort(),
      [m1.latest.dump, m1.latest.files!, m3.latest.dump, m3.latest.files!, `${stem}-latest.json`].sort(),
    );
  } finally {
    globalThis.fetch = prevFetch;
  }

  await save("uploads/keep-on-403.bin", Buffer.from("v4"));
  const s4 = await runBackup(day4);
  assert.equal(s4.uploaded, true);
  const m4 = await readLocalBackupManifest(backupDir);
  assert.ok(m4);
  assert.equal(m4.lastUploaded?.id, m4.latest.id);
  assert.deepEqual((await readdir(backupDir)).sort(), [m4.latest.dump, m4.latest.files!, `${stem}-latest.json`].sort());
});

test("first backup upload failure on an empty backup directory preserves the verified local pair for restore", async () => {
  const day1 = new Date("2026-11-10T04:00:00Z");
  const day2 = new Date("2026-11-11T04:00:00Z");
  const content = `Empty dir 403 backup ${T}`;
  const { id } = await submitFeedback({ content, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.227", userAgent: `test-${T}` });
  const [fbRow] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  await save("uploads/first-403.bin", Buffer.from("first-403-bytes"));

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("AccessDenied", { status: 403 })) as typeof fetch;
  try {
    await assert.rejects(runBackup(day1), /HTTP 403/);
  } finally {
    globalThis.fetch = prevFetch;
  }

  const backupDir = path.join(config.dataDir, "backups");
  const manifest = await readLocalBackupManifest(backupDir);
  assert.ok(manifest, "manifest must record the verified local pair even when first upload fails");
  assert.equal(manifest.latest.uploaded, false);
  assert.match(manifest.latest.uploadError ?? "", /403/);
  assert.equal(manifest.lastUploaded, undefined);
  assert.ok(manifest.latest.files);
  assert.deepEqual((await readdir(backupDir)).sort(), [manifest.latest.dump, manifest.latest.files, `${stem}-latest.json`].sort());

  const [settingRow] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
  assert.equal(settingRow!.value.uploaded, false);
  assert.match(settingRow!.value.uploadError ?? "", /403/);

  const destination = await mkdtemp(path.join(tmpdir(), "aihot-first-403-restore-"));
  roots.push(destination);
  const restoredData = path.join(destination, "data");
  await mkdir(restoredData);
  await run("tar", ["-xzf", path.join(backupDir, manifest.latest.files), "-C", restoredData]);
  const dbName = `${new URL(config.databaseUrl).pathname.slice(1)}_first403_test`;
  await sql.unsafe(`CREATE DATABASE "${dbName}"`);
  databases.add(dbName);
  const restoredUrl = new URL(config.databaseUrl);
  restoredUrl.pathname = `/${dbName}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, path.join(backupDir, manifest.latest.dump)], { maxBuffer: 16 * 1024 * 1024 });

  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFile } from "node:fs/promises";
    import path from "node:path";
    import { feedbackScreenshot } from "@aihot/backend/admin/feedback";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [row] = await sql\`SELECT content, screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_ID)}\`;
      assert.equal(row.content, process.env.RESTORED_CONTENT);
      assert.equal(row.screenshot_key, process.env.RESTORED_KEY);
      const file = await feedbackScreenshot(Number(process.env.RESTORED_ID));
      assert.ok(file);
      assert.deepEqual(await readFile(file), Buffer.from(process.env.RESTORED_BYTES, "base64"));
      assert.deepEqual(await readFile(path.join(process.env.AIHOT_DATA_DIR, "uploads/first-403.bin")), Buffer.from("first-403-bytes"));
    } finally { await closeDb(); }
  `], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      DATABASE_URL: restoredUrl.href,
      AIHOT_DATA_DIR: restoredData,
      RESTORED_ID: String(id),
      RESTORED_CONTENT: content,
      RESTORED_KEY: fbRow!.screenshot_key,
      RESTORED_BYTES: PNG.toString("base64"),
    },
  });

  const day2Summary = await runBackup(day2);
  assert.equal(day2Summary.uploaded, true);
  const manifest2 = await readLocalBackupManifest(backupDir);
  assert.ok(manifest2);
  assert.equal(manifest2.latest.uploaded, true);
  assert.equal(manifest2.lastUploaded?.id, manifest2.latest.id);
  assert.deepEqual((await readdir(backupDir)).sort(), [manifest2.latest.dump, manifest2.latest.files!, `${stem}-latest.json`].sort());
});

test("overlapping backup runs serialize per database and cancellation preserves complete local pairs", async () => {
  const backupDir = path.join(config.dataDir, "backups");
  await save("uploads/overlap.bin", Buffer.from("overlap-bytes"));

  const tA = new Date("2026-11-12T04:00:00Z");
  const tB = new Date("2026-11-13T04:00:00Z");

  let releaseLastUploadA!: () => void;
  const lastUploadAGate = new Promise<void>((resolve) => {
    releaseLastUploadA = resolve;
  });
  let enteredLastUploadA!: () => void;
  const lastUploadAEntered = new Promise<void>((resolve) => {
    enteredLastUploadA = resolve;
  });
  let bUploadAttempted = false;

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, "https://backup.invalid");
    if (url.pathname.includes("20261113")) {
      bUploadAttempted = true;
      return new Response("AccessDenied", { status: 403 });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of init!.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
    objects.set(url.pathname.slice(1), Buffer.concat(chunks));
    if (url.pathname.includes("20261112") && url.pathname.endsWith(".json")) {
      enteredLastUploadA();
      await lastUploadAGate;
    }
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  try {
    const promiseA = runBackup(tA);
    await lastUploadAEntered;

    const promiseB = runBackup(tB);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(bUploadAttempted, false, "overlapping run B must wait for run A to release the lock");

    releaseLastUploadA();
    const [resA, resB] = await Promise.allSettled([promiseA, promiseB]);
    assert.equal(resA.status, "fulfilled");
    assert.equal(resA.value.uploaded, true);
    assert.equal(resB.status, "rejected");
    assert.match(String(resB.reason), /HTTP 403/);
    assert.equal(bUploadAttempted, true);

    const manifest = await readLocalBackupManifest(backupDir);
    assert.ok(manifest);
    assert.equal(manifest.lastUploaded?.id, path.basename(summaryKey(resA.value, ".dump"), ".dump").slice(`${stem}-`.length));
    assert.equal(manifest.latest.uploaded, false);
    assert.match(manifest.latest.uploadError ?? "", /HTTP 403/);
    assert.ok(manifest.latest.files);
    const entries = await readdir(backupDir);
    assert.ok(entries.includes(manifest.lastUploaded!.dump));
    assert.ok(entries.includes(manifest.lastUploaded!.files!));
    assert.ok(entries.includes(manifest.latest.dump));
    assert.ok(entries.includes(manifest.latest.files));

    // Also verify AbortSignal cancellation cleans up and does not block or corrupt the subsequent retry.
    const tC = new Date("2026-11-14T04:00:00Z");
    const tD = new Date("2026-11-15T04:00:00Z");
    let cStartedUpload!: () => void;
    const cUploadEntered = new Promise<void>((resolve) => {
      cStartedUpload = resolve;
    });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.includes("20261114")) {
        cStartedUpload();
        await new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
        });
      }
      return new Response("AccessDenied", { status: 403 });
    }) as typeof fetch;

    const ac = new AbortController();
    const promiseC = runBackup(tC, { signal: ac.signal });
    await cUploadEntered;
    ac.abort(new Error("job expired"));
    await assert.rejects(promiseC, /job expired/);
    await assert.rejects(runBackup(tD), /HTTP 403/);

    const manifestAfterCancel = await readLocalBackupManifest(backupDir);
    assert.ok(manifestAfterCancel);
    assert.equal(manifestAfterCancel.latest.uploaded, false);
    assert.ok(manifestAfterCancel.latest.files);
    const entriesAfterCancel = await readdir(backupDir);
    assert.ok(entriesAfterCancel.includes(manifestAfterCancel.latest.dump));
    assert.ok(entriesAfterCancel.includes(manifestAfterCancel.latest.files));
    assert.ok(entriesAfterCancel.includes(manifestAfterCancel.lastUploaded!.dump));
    assert.ok(entriesAfterCancel.includes(manifestAfterCancel.lastUploaded!.files!));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("corrupt local manifest is quarantined without losing existing backups or blocking subsequent publishes", async () => {
  const backupDir = path.join(config.dataDir, "backups");
  await save("uploads/corrupt-manifest.bin", Buffer.from("v1"));

  const day1 = new Date("2026-11-16T04:00:00Z");
  const day2 = new Date("2026-11-17T04:00:00Z");
  const day3 = new Date("2026-11-18T04:00:00Z");

  const s1 = await runBackup(day1);
  assert.equal(s1.uploaded, true);
  const m1 = await readLocalBackupManifest(backupDir);
  assert.ok(m1);

  const manifestPath = path.join(backupDir, `${stem}-latest.json`);
  const truncated = '{"latest":{"id":';
  await writeFile(manifestPath, truncated, "utf8");
  assert.equal(await readLocalBackupManifest(backupDir), null);

  await save("uploads/corrupt-manifest.bin", Buffer.from("v2"));
  const s2 = await runBackup(day2);
  assert.equal(s2.uploaded, true);
  assert.ok(s2.manifest);

  const m2 = await readLocalBackupManifest(backupDir);
  assert.ok(m2);
  assert.equal(m2.latest.uploaded, true);
  assert.equal(m2.lastUploaded?.id, m2.latest.id);

  const entries2 = await readdir(backupDir);
  const quarantineFiles = entries2.filter((name) => name.startsWith(`${stem}-latest.corrupt-`) && name.endsWith(".json"));
  assert.equal(quarantineFiles.length, 1);
  assert.equal(await readFile(path.join(backupDir, quarantineFiles[0]!), "utf8"), truncated);
  assert.ok(entries2.includes(m1.latest.dump), "prior dump must stay preserved across corrupt manifest recovery");
  assert.ok(entries2.includes(m1.latest.files!), "prior archive must stay preserved across corrupt manifest recovery");
  assert.ok(entries2.includes(m2.latest.dump));
  assert.ok(entries2.includes(m2.latest.files!));

  await save("uploads/corrupt-manifest.bin", Buffer.from("v3"));
  const s3 = await runBackup(day3);
  assert.equal(s3.uploaded, true);
  const m3 = await readLocalBackupManifest(backupDir);
  assert.ok(m3);
  assert.deepEqual(
    (await readdir(backupDir)).sort(),
    [m3.latest.dump, m3.latest.files!, `${stem}-latest.json`, quarantineFiles[0]!].sort(),
  );
});
