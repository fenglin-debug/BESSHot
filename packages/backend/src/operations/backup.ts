// Database and file backups: a verified custom-format dump plus the uploaded files, sent
// to the existing object store (Tencent COS through its S3-compatible API, AWS Signature V4) under
// one retention prefix: monthly/ on the 1st, otherwise weekly/ on Sundays or daily/.
// Remote retention and abandoned multipart cleanup belong to bucket lifecycle rules (#401),
// without a second cleanup schedule in the framework.
import { execFile } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createGunzip } from "node:zlib";
import { beijingDate, beijingWeekday } from "@aihot/contracts/time";
import { config } from "../config.ts";
import { sql } from "../db.ts";
import { redactJobError } from "../lib/redact.ts";
import { FEEDBACK_SCREENSHOTS_DIR, referencedLocalScreenshots, screenshotsForwarded } from "./feedback.ts";

const run = promisify(execFile);

export interface Store {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
  endpoint: string;
}

/** Backups run where the object store is configured (production); development never uploads. */
export function backupConfigured(): boolean {
  return store() !== null;
}

/**
 * Whether this deployment must keep an offsite copy. Set explicitly in production.
 * Unset means yes when NODE_ENV=production, so a half-filled store cannot turn the job and the alert off together.
 * OFFSITE_BACKUP_REQUIRED=false opts out.
 */
export function offsiteBackupRequired(): boolean {
  const flag = process.env.OFFSITE_BACKUP_REQUIRED;
  if (flag === "true") return true;
  if (flag === "false") return false;
  return process.env.NODE_ENV === "production";
}

/** The daily job is registered when an upload is possible or an offsite copy is required. */
export function backupScheduled(): boolean {
  return backupConfigured() || offsiteBackupRequired();
}

/** The object store, from the environment (backend.env); named one by one so the template check sees them. */
function store(): Store | null {
  const secretId = process.env.DB_BACKUP_STORE_SECRET_ID;
  const secretKey = process.env.DB_BACKUP_STORE_SECRET_KEY;
  const bucket = process.env.DB_BACKUP_STORE_BUCKET;
  const region = process.env.DB_BACKUP_STORE_REGION;
  if (!secretId || !secretKey || !bucket || !region) return null;
  const domain = process.env.DB_BACKUP_STORE_DOMAIN;
  return { secretId, secretKey, bucket, region, endpoint: domain ? `https://${domain.replace(/^https?:\/\//, "")}` : `https://${bucket}.cos.${region}.myqcloud.com` };
}

const hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();

/** AWS Signature V4 headers for one S3 request. */
function signV4(opts: {
  method: string; url: URL; region: string; accessKey: string; secretKey: string; payloadHash: string; headers?: Record<string, string>;
}): Record<string, string> {
  const amzDate = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const service = "s3";
  const headers: Record<string, string> = { ...(opts.headers ?? {}), host: opts.url.host, "x-amz-content-sha256": opts.payloadHash, "x-amz-date": amzDate };
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canonicalQuery = [...opts.url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const canonicalPath = opts.url.pathname.split("/").map((s) => encodeURIComponent(decodeURIComponent(s))).join("/");
  const canonical = [opts.method, canonicalPath, canonicalQuery, names.map((n) => `${n}:${lower[n]}\n`).join(""), names.join(";"), opts.payloadHash].join("\n");
  const scope = `${day}/${opts.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, hex(canonical)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${opts.secretKey}`, day), opts.region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

async function fileSha256(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

async function verifyGzipArchive(file: string): Promise<void> {
  let bytes = 0;
  await pipeline(
    createReadStream(file),
    createGunzip(),
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        callback();
      },
    }),
  );
  if (bytes === 0) throw new Error("empty gzip archive");
}

async function stageFile(src: string, dest: string): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await link(src, dest);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EXDEV" || code === "EPERM" || code === "EOPNOTSUPP") {
      await copyFile(src, dest);
      return;
    }
    throw error;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function backupDbName(): string {
  return sql.options.database.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function manifestFileName(name: string): string {
  return `${name}-latest.json`;
}

function isValidLocalEntry(value: unknown): value is LocalBackupEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<LocalBackupEntry>;
  return (
    typeof entry.id === "string" && entry.id.length > 0 &&
    typeof entry.at === "string" && entry.at.length > 0 &&
    typeof entry.dump === "string" && entry.dump.length > 0 &&
    (entry.files === null || (typeof entry.files === "string" && entry.files.length > 0)) &&
    typeof entry.uploaded === "boolean"
  );
}

function isValidLocalManifest(value: unknown): value is LocalBackupManifest {
  if (!value || typeof value !== "object") return false;
  const manifest = value as Partial<LocalBackupManifest>;
  if (!isValidLocalEntry(manifest.latest)) return false;
  return manifest.lastUploaded === undefined || isValidLocalEntry(manifest.lastUploaded);
}

function manifestFiles(manifest: LocalBackupManifest): Set<string> {
  const files = new Set<string>([manifest.latest.dump]);
  if (manifest.latest.files) files.add(manifest.latest.files);
  if (manifest.lastUploaded) {
    files.add(manifest.lastUploaded.dump);
    if (manifest.lastUploaded.files) files.add(manifest.lastUploaded.files);
  }
  return files;
}

/** Reads the local backup manifest from `dir`, returning null when absent or invalid. */
export async function readLocalBackupManifest(
  dir = path.join(config.dataDir, "backups"),
  name = backupDbName(),
): Promise<LocalBackupManifest | null> {
  try {
    const raw = await readFile(path.join(dir, manifestFileName(name)), "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isValidLocalManifest(parsed) ? parsed : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function loadOrQuarantineLocalManifest(
  dir: string,
  name: string,
  backupId: string,
): Promise<{ manifest: LocalBackupManifest | null; quarantined: string | null }> {
  const target = path.join(dir, manifestFileName(name));
  let raw: string;
  try {
    raw = await readFile(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { manifest: null, quarantined: null };
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidLocalManifest(parsed)) return { manifest: parsed, quarantined: null };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const quarantined = path.join(dir, `${name}-latest.corrupt-${backupId}.json`);
  await rename(target, quarantined);
  return { manifest: null, quarantined };
}

async function entryFilesExist(dir: string, entry: LocalBackupEntry): Promise<boolean> {
  try {
    await stat(path.join(dir, entry.dump));
    if (entry.files) await stat(path.join(dir, entry.files));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

const localBackupLocks = new Map<string, Promise<void>>();

async function waitForUnlock(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!signal) {
    await promise;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Serialize backup publication, upload, and cleanup per database name across both in-process
 * callers (via an in-memory promise chain) and worker processes (via a PostgreSQL advisory lock).
 */
async function withBackupLock<T>(name: string, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
  while (true) {
    const prev = localBackupLocks.get(name);
    if (!prev) break;
    await waitForUnlock(prev, signal);
  }
  let releaseLocal!: () => void;
  const mine = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  localBackupLocks.set(name, mine);

  let lockConn: Awaited<ReturnType<typeof sql.reserve>> | null = null;
  let dbLocked = false;
  try {
    signal?.throwIfAborted();
    lockConn = await sql.reserve();
    await lockConn`SELECT pg_advisory_lock(hashtextextended(${`backup.run:${name}`}, 0))`;
    dbLocked = true;
    signal?.throwIfAborted();
    return await fn();
  } finally {
    if (dbLocked && lockConn) {
      await lockConn`SELECT pg_advisory_unlock(hashtextextended(${`backup.run:${name}`}, 0))`.catch(() => {});
    }
    lockConn?.release();
    if (localBackupLocks.get(name) === mine) localBackupLocks.delete(name);
    releaseLocal();
  }
}

async function writeManifestAtomic(dir: string, name: string, runId: string, manifest: LocalBackupManifest): Promise<void> {
  const target = path.join(dir, manifestFileName(name));
  const tmp = path.join(dir, `.tmp-${name}-latest-${runId}.json`);
  try {
    await writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

async function removeBackupEntryFiles(dir: string, entry: LocalBackupEntry, keepFiles: Set<string>): Promise<void> {
  if (!keepFiles.has(entry.dump)) await rm(path.join(dir, entry.dump), { force: true });
  if (entry.files && !keepFiles.has(entry.files)) await rm(path.join(dir, entry.files), { force: true });
}

async function rotateLocalBackups(dir: string, name: string, manifest: LocalBackupManifest): Promise<void> {
  const escaped = escapeRegExp(name);
  const dumpRe = new RegExp(`^${escaped}-(\\d{12}(?:-[0-9a-f]{8})?)\\.dump$`);
  const filesRe = new RegExp(`^${escaped}-files-(\\d{12}(?:-[0-9a-f]{8})?)\\.tar\\.gz$`);
  const keep = manifestFiles(manifest);
  for (const entry of await readdir(dir)) {
    if (entry.startsWith(`${name}-`) && entry.endsWith(".part")) {
      await rm(path.join(dir, entry), { force: true });
      continue;
    }
    if ((dumpRe.test(entry) || filesRe.test(entry)) && !keep.has(entry)) {
      await rm(path.join(dir, entry), { force: true });
    }
  }
}

const EMPTY_SHA = hex("");
/** One part per request: 64 MB keeps a slow link from holding one open long enough to be cut. */
const PART_SIZE = 64 * 1024 * 1024;
/** Below this a single PUT is cheaper than three requests and just as reliable. */
const MULTIPART_FROM = 100 * 1024 * 1024;
const ATTEMPTS = 3;

function fetchSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  return signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs);
}

/** Retrying the same part number replaces that part. Do not replay initiation, which creates a new upload. */
async function putPart(send: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const res = await send();
      if (res.ok || (res.status < 500 && res.status !== 429) || attempt === ATTEMPTS) return res;
      await res.body?.cancel();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (attempt === ATTEMPTS) throw error;
    }
    if (signal?.aborted) throw signal.reason;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, attempt * 1_000);
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal!.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

/** The bytes of one part, buffered so it can be signed and retried. */
async function readPart(file: string, start: number, length: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(file, { start, end: start + length - 1 })) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/**
 * Upload one file. A dump can outgrow what a single PUT survives: on a slow link the store answers 502
 * or drops the connection halfway, so above MULTIPART_FROM the file goes up in parts, each retried on
 * its own.
 */
export async function upload(
  s: Store, key: string, file: string, sha: string, size: number,
  limits: { partSize?: number; threshold?: number; signal?: AbortSignal; contentType?: string } = {},
): Promise<void> {
  limits.signal?.throwIfAborted();
  const contentType = limits.contentType ?? "application/octet-stream";
  const url = new URL(`${s.endpoint}/${key}`);
  if (size < (limits.threshold ?? MULTIPART_FROM)) {
    const headers = signV4({ method: "PUT", url, region: s.region, accessKey: s.secretId, secretKey: s.secretKey, payloadHash: sha, headers: { "content-length": String(size), "content-type": contentType } });
    const res = await fetch(url, { method: "PUT", headers, body: createReadStream(file) as never, duplex: "half", signal: fetchSignal(60 * 60_000, limits.signal) } as RequestInit);
    if (!res.ok) throw new Error(`backup upload ${key}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    return;
  }

  const partSize = limits.partSize ?? PART_SIZE;
  const sign = (method: string, target: URL, payloadHash: string, headers: Record<string, string>) =>
    signV4({ method, url: target, region: s.region, accessKey: s.secretId, secretKey: s.secretKey, payloadHash, headers });

  // 1. Where the parts go.
  const create = new URL(url);
  create.searchParams.set("uploads", "");
  const created = await fetch(create, {
    method: "POST", headers: sign("POST", create, EMPTY_SHA, { "content-type": contentType }),
    signal: fetchSignal(60_000, limits.signal),
  });
  const uploadId = created.ok ? /<UploadId>([^<]+)<\/UploadId>/.exec(await created.text())?.[1] : undefined;
  if (!uploadId) throw new Error(`backup multipart ${key}: could not start (HTTP ${created.status})`);
  const uploadUrl = new URL(url);
  uploadUrl.searchParams.set("uploadId", uploadId);

  try {
    // 2. The parts, one request each.
    const parts: Array<{ number: number; etag: string }> = [];
    for (let number = 1, offset = 0; offset < size; number++, offset += partSize) {
      limits.signal?.throwIfAborted();
      const length = Math.min(partSize, size - offset);
      const body = await readPart(file, offset, length);
      const target = new URL(url);
      target.searchParams.set("partNumber", String(number));
      target.searchParams.set("uploadId", uploadId);
      const partSha = hex(body);
      const res = await putPart(() => fetch(target, {
        method: "PUT", headers: sign("PUT", target, partSha, { "content-length": String(body.length), "content-type": "application/octet-stream" }),
        body: body as never, signal: fetchSignal(10 * 60_000, limits.signal),
      }), limits.signal);
      const etag = res.headers.get("etag");
      if (!res.ok || !etag) throw new Error(`backup multipart ${key} part ${number}: HTTP ${res.status}${etag ? "" : " without an ETag"}`);
      parts.push({ number, etag });
    }
    limits.signal?.throwIfAborted();
    // 3. The store joins the parts only when every ETag is listed back.
    const xml = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.number}</PartNumber><ETag>${p.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
    const headers = sign("POST", uploadUrl, hex(xml), { "content-length": String(Buffer.byteLength(xml)), "content-type": "application/xml" });
    // COS can send HTTP 200 and keep the response open for minutes while it joins the parts.
    const res = await fetch(uploadUrl, { method: "POST", headers, body: xml, signal: fetchSignal(10 * 60_000, limits.signal) });
    const answer = (await res.text()).trim().replace(/^<\?xml[^>]*\?>\s*/, "");
    if (!res.ok || !/^<CompleteMultipartUploadResult(?:\s[^>]*)?>[\s\S]*<\/CompleteMultipartUploadResult>$/.test(answer)) {
      const code = /<Code>([A-Za-z0-9]+)<\/Code>/.exec(answer)?.[1];
      throw new Error(`backup multipart ${key}: HTTP ${res.status}${code ? ` ${code}` : " without a complete upload result"}`);
    }
  } catch (error) {
    try {
      const canceled = await fetch(uploadUrl, {
        method: "DELETE", headers: sign("DELETE", uploadUrl, EMPTY_SHA, {}), signal: AbortSignal.timeout(60_000),
      });
      await canceled.body?.cancel();
      if (!canceled.ok && canceled.status !== 404) throw new Error(`HTTP ${canceled.status}`);
    } catch (abortError) {
      throw new Error(`${error}; abort multipart failed: ${abortError}`, { cause: error });
    }
    throw error;
  }
}

export async function runBackup(now = new Date(), opts: { signal?: AbortSignal } = {}) {
  const signal = opts.signal;
  // Named after the database ("news_db" → news-db-…), so two databases backed up into one store stay apart.
  const name = backupDbName();
  return withBackupLock(name, signal, async () => {
    const s = store();
    const dir = path.join(config.dataDir, "backups");
    await mkdir(dir, { recursive: true });
    const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const runId = randomUUID().slice(0, 8);
    const backupId = `${stamp}-${runId}`;
    const dumpName = `${name}-${backupId}.dump`;
    const filesName = `${name}-files-${backupId}.tar.gz`;
    const remoteManifestName = `${name}-${backupId}.json`;
    const dump = path.join(dir, dumpName);
    const dumpTmp = path.join(dir, `.tmp-${dumpName}`);
    const files = path.join(dir, filesName);
    const filesTmp = path.join(dir, `.tmp-${filesName}`);
    const remoteManifestTmp = path.join(dir, `.tmp-${remoteManifestName}`);
    const stageDir = path.join(dir, `.stage-${name}-${backupId}`);
    // execFile includes argv in failures. Give libpq credentials through its environment so neither
    // process listings nor a failed job's stored error contain them; keep other connection options.
    const connection = new URL(config.databaseUrl);
    const secrets: string[] = [];
    const dumpEnv = { ...process.env,
      ...(connection.username ? { PGUSER: decodeURIComponent(connection.username) } : {}),
      ...(connection.password ? { PGPASSWORD: decodeURIComponent(connection.password) } : {}),
    };
    if (connection.password) secrets.push(decodeURIComponent(connection.password));
    connection.username = connection.password = "";
    // libpq decodes percent escapes but not form-style '+'. Keep non-credential options byte-for-byte.
    connection.search = connection.search.slice(1).split("&").filter(option => {
      const separator = option.indexOf("=");
      const key = decodeURIComponent(option.slice(0, separator));
      if (key !== "user" && key !== "password") return true;
      const value = decodeURIComponent(option.slice(separator + 1));
      dumpEnv[key === "user" ? "PGUSER" : "PGPASSWORD"] = value;
      if (key === "password" && value) secrets.push(value);
      return false;
    }).join("&");

    const inspectDir = async (rel: string): Promise<boolean> => {
      const info = await stat(path.join(config.dataDir, rel)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!info) return false;
      if (!info.isDirectory()) throw new Error(`backup ${rel} path is not a directory`);
      return true;
    };
    const captureFilesError = (error: unknown) => {
      // tar's own words: the message starts with the whole command line, which can fill the excerpt.
      const stderr = (error as { stderr?: unknown })?.stderr;
      return String(typeof stderr === "string" && stderr.trim() ? stderr.trim() : error instanceof Error ? error.message : error).slice(0, 300);
    };

    let filesError: string | null = null;
    let stagedScreenshots = false;
    let hasFiles = false;

    try {
      // Pin screenshots to the exact database snapshot exported for pg_dump so a concurrent Feishu
      // transfer cannot remove a local: file before it is staged while leaving local: inside the dump.
      const conn = await sql.reserve();
      let screenshotLocked = false;
      let snapshotTx = false;
      try {
        await conn`SELECT pg_advisory_lock(hashtext('backup.feedback_screenshots'))`;
        screenshotLocked = true;
        await conn`BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
        snapshotTx = true;
        const [{ snapshot }] = await conn<{ snapshot: string }[]>`SELECT pg_export_snapshot() AS snapshot`;

        try {
          const referenced = await referencedLocalScreenshots(conn);
          const shotsRoot = path.join(config.dataDir, FEEDBACK_SCREENSHOTS_DIR);
          const hasShotsDir = await inspectDir(FEEDBACK_SCREENSHOTS_DIR);
          if (!hasShotsDir) {
            if (referenced.size > 0) {
              throw new Error(`missing referenced feedback screenshot: ${[...referenced].sort()[0]!}`);
            }
          } else if (!screenshotsForwarded()) {
            const entries = await readdir(shotsRoot, { recursive: true, withFileTypes: true });
            const present = new Set<string>();
            for (const entry of entries) {
              if (entry.isDirectory()) continue;
              const rel = path.relative(shotsRoot, path.join(entry.parentPath, entry.name));
              await stageFile(path.join(shotsRoot, rel), path.join(stageDir, FEEDBACK_SCREENSHOTS_DIR, rel));
              stagedScreenshots = true;
              if (!rel.includes(path.sep) && !rel.includes("/")) present.add(entry.name);
            }
            for (const fileName of [...referenced].sort()) {
              if (!present.has(fileName)) throw new Error(`missing referenced feedback screenshot: ${fileName}`);
            }
          } else if (referenced.size > 0) {
            const entries = await readdir(shotsRoot, { withFileTypes: true });
            const present = new Set(entries.filter(entry => !entry.isDirectory()).map(entry => entry.name));
            for (const fileName of [...referenced].sort()) {
              if (!present.has(fileName)) throw new Error(`missing referenced feedback screenshot: ${fileName}`);
              await stageFile(path.join(shotsRoot, fileName), path.join(stageDir, FEEDBACK_SCREENSHOTS_DIR, fileName));
              stagedScreenshots = true;
            }
          }
        } catch (error: unknown) {
          if (signal?.aborted) throw error;
          filesError = captureFilesError(error);
        } finally {
          if (screenshotLocked) {
            await conn`SELECT pg_advisory_unlock(hashtext('backup.feedback_screenshots'))`.catch(() => {});
            screenshotLocked = false;
          }
        }

        // Raw analytics events keep their table but not their rows: the privacy notice keeps them 30 days, a backup
        // lives up to 100, and their daily aggregates and visitor states are tables of their own.
        try {
          await rm(dumpTmp, { force: true });
          await run("pg_dump", ["--format=custom", "--compress=6", "--no-owner", "--exclude-table-data=analytics_events", `--snapshot=${snapshot}`, "--file", dumpTmp, connection.href], { env: dumpEnv, maxBuffer: 16 * 1024 * 1024, signal });
        } catch (error) {
          if (signal?.aborted) throw error;
          throw new Error(redactJobError(String(error), secrets));
        }
      } finally {
        if (screenshotLocked) await conn`SELECT pg_advisory_unlock(hashtext('backup.feedback_screenshots'))`.catch(() => {});
        if (snapshotTx) await conn`ROLLBACK`.catch(() => {});
        conn.release();
      }

      // Verify before shipping: the archive must list cleanly.
      // A readable directory does not prove the data blocks can be decompressed. Decode the archive
      // without a database connection or a second copy of the dump on disk.
      await run("pg_restore", ["--exit-on-error", "--file", devNull, dumpTmp], { signal });

      if (!filesError) {
        try {
          const tarArgs: string[] = [];
          if (await inspectDir("uploads")) {
            if ((await readdir(path.join(config.dataDir, "uploads"), { recursive: true, withFileTypes: true })).some(entry => !entry.isDirectory())) {
              tarArgs.push("-C", config.dataDir, "uploads");
            }
          }
          if (stagedScreenshots) {
            tarArgs.push("-C", stageDir, FEEDBACK_SCREENSHOTS_DIR);
          }
          if (tarArgs.length) {
            const pack = async () => {
              signal?.throwIfAborted();
              await rm(filesTmp, { force: true });
              await run("tar", ["-czf", filesTmp, ...tarArgs], { signal });
              await verifyGzipArchive(filesTmp);
            };
            await pack().catch((err) => {
              if (signal?.aborted) throw err;
              return pack();
            });
            hasFiles = true;
          }
        } catch (error: unknown) {
          if (signal?.aborted) throw error;
          await rm(filesTmp, { force: true });
          filesError = captureFilesError(error);
        }
      }

      signal?.throwIfAborted();
      const { manifest: prevManifest, quarantined } = await loadOrQuarantineLocalManifest(dir, name, backupId);
      const entry: LocalBackupEntry = {
        id: backupId,
        at: now.toISOString(),
        dump: dumpName,
        files: hasFiles && !filesError ? filesName : null,
        uploaded: false,
      };

      const ship: Array<{ path: string; name: string }> = [];
      if (!filesError) {
        let dumpMoved = false;
        let filesMoved = false;
        try {
          await rename(dumpTmp, dump);
          dumpMoved = true;
          if (hasFiles) {
            await rename(filesTmp, files);
            filesMoved = true;
          }
          await writeManifestAtomic(dir, name, runId, {
            latest: entry,
            ...(prevManifest?.lastUploaded ? { lastUploaded: prevManifest.lastUploaded } : {}),
          });
        } catch (error) {
          if (filesMoved) await rm(files, { force: true }).catch(() => {});
          if (dumpMoved) await rm(dump, { force: true }).catch(() => {});
          throw error;
        }
        if (prevManifest && !prevManifest.latest.uploaded && prevManifest.latest.id !== prevManifest.lastUploaded?.id) {
          const keep = manifestFiles({ latest: entry, ...(prevManifest.lastUploaded ? { lastUploaded: prevManifest.lastUploaded } : {}) });
          await removeBackupEntryFiles(dir, prevManifest.latest, keep);
        }
        ship.push({ path: dump, name: dumpName });
        if (hasFiles) ship.push({ path: files, name: filesName });
      } else {
        const dumpRe = new RegExp(`^${escapeRegExp(name)}-(\\d{12}(?:-[0-9a-f]{8})?)\\.dump$`);
        const hasAnyExistingDump = prevManifest !== null || (await readdir(dir)).some(file => dumpRe.test(file));
        let dumpPath = dumpTmp;
        if (!hasAnyExistingDump) {
          await rename(dumpTmp, dump);
          dumpPath = dump;
        }
        ship.push({ path: dumpPath, name: dumpName });
      }

      const out: RemoteBackupObject[] = [];
      const today = beijingDate(now);
      const prefix = today.endsWith("-01") ? "monthly" : beijingWeekday(today) === "星期日" ? "weekly" : "daily";
      const recordSummary = async (summary: BackupSummary) => {
        await sql`INSERT INTO settings (key, value, updated_by) VALUES ('backup.last', ${sql.json(summary as never)}, 'backup')
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
      };

      let caughtUploadError: unknown = null;
      let remoteManifest: RemoteBackupObject | undefined;
      try {
        for (const item of ship) {
          signal?.throwIfAborted();
          const size = (await stat(item.path)).size;
          const sha = await fileSha256(item.path);
          // The chosen prefix carries the file's retention class.
          const key = `${prefix}/${item.name}`;
          if (s) await upload(s, key, item.path, sha, size, { signal });
          out.push({ key: s ? key : `local-only:${item.name}`, bytes: size, sha256: sha });
        }
        if (s && !filesError) {
          signal?.throwIfAborted();
          const dumpObj = out.find((o) => o.key.endsWith(".dump"));
          if (!dumpObj) throw new Error("missing uploaded dump object");
          const filesObj = hasFiles ? (out.find((o) => o.key.endsWith(".tar.gz")) ?? null) : null;
          const completion: RemoteBackupManifest = {
            version: 1,
            id: backupId,
            database: name,
            at: now.toISOString(),
            complete: true,
            dump: dumpObj,
            files: filesObj,
          };
          const body = `${JSON.stringify(completion, null, 2)}\n`;
          await writeFile(remoteManifestTmp, body, "utf8");
          const bytes = Buffer.byteLength(body);
          const sha = hex(body);
          const manifestKey = `${prefix}/${remoteManifestName}`;
          await upload(s, manifestKey, remoteManifestTmp, sha, bytes, { signal, contentType: "application/json" });
          remoteManifest = { key: manifestKey, bytes, sha256: sha };
        }
      } catch (error) {
        caughtUploadError = error;
      }

      if (caughtUploadError) {
        const uploadError = caughtUploadError instanceof Error ? caughtUploadError.message : String(caughtUploadError);
        if (!filesError) {
          const currentManifest = await readLocalBackupManifest(dir, name);
          if (!currentManifest || currentManifest.latest.id === entry.id) {
            const lastUploaded = currentManifest?.lastUploaded ?? prevManifest?.lastUploaded;
            await writeManifestAtomic(dir, name, runId, {
              latest: { ...entry, uploaded: false, uploadError },
              ...(lastUploaded ? { lastUploaded } : {}),
            });
          }
        }
        await recordSummary({
          at: now.toISOString(),
          uploaded: false,
          objects: out,
          ...(filesError ? { filesError } : {}),
          uploadError,
        });
        throw caughtUploadError;
      }

      if (!filesError && s) {
        signal?.throwIfAborted();
        const uploadedEntry: LocalBackupEntry = { ...entry, uploaded: true };
        const currentManifest = await readLocalBackupManifest(dir, name);
        const ownFilesPresent = await entryFilesExist(dir, entry);
        if (!currentManifest || currentManifest.latest.id === entry.id) {
          if (ownFilesPresent) {
            const uploadedManifest: LocalBackupManifest = { latest: uploadedEntry, lastUploaded: uploadedEntry };
            await writeManifestAtomic(dir, name, runId, uploadedManifest);
            if (!quarantined) await rotateLocalBackups(dir, name, uploadedManifest);
          }
        } else if (ownFilesPresent && (!currentManifest.lastUploaded || uploadedEntry.at >= currentManifest.lastUploaded.at)) {
          const mergedManifest: LocalBackupManifest = {
            latest: currentManifest.latest,
            lastUploaded: uploadedEntry,
          };
          await writeManifestAtomic(dir, name, runId, mergedManifest);
          if (!quarantined) await rotateLocalBackups(dir, name, mergedManifest);
        }
      }

      const summary: BackupSummary = {
        at: now.toISOString(),
        uploaded: !!s && !filesError,
        objects: out,
        ...(remoteManifest ? { manifest: remoteManifest } : {}),
        ...(filesError ? { filesError } : {}),
      };
      await recordSummary(summary);
      if (!s) throw new Error("backup made locally but not uploaded: object store credentials are not configured");
      if (filesError) throw new Error(`database backed up, but the file archive failed: ${filesError}`);
      return summary;
    } finally {
      await rm(stageDir, { recursive: true, force: true });
      await rm(dumpTmp, { force: true });
      await rm(filesTmp, { force: true });
      await rm(remoteManifestTmp, { force: true });
    }
  });
}

export interface RemoteBackupObject {
  key: string;
  bytes: number;
  sha256: string;
}

export interface RemoteBackupManifest {
  version: 1;
  id: string;
  database: string;
  at: string;
  complete: true;
  dump: RemoteBackupObject;
  files: RemoteBackupObject | null;
}

export interface LocalBackupEntry {
  id: string;
  at: string;
  dump: string;
  files: string | null;
  uploaded: boolean;
  uploadError?: string;
}

export interface LocalBackupManifest {
  latest: LocalBackupEntry;
  lastUploaded?: LocalBackupEntry;
}

export interface BackupSummary {
  at: string;
  uploaded: boolean;
  objects?: RemoteBackupObject[];
  manifest?: RemoteBackupObject;
  filesError?: string;
  uploadError?: string;
}

/** Reads the latest recorded backup status from settings (`backup.last`). */
export async function lastBackupStatus(): Promise<BackupSummary | null> {
  const [row] = await sql<{ value: BackupSummary }[]>`SELECT value FROM settings WHERE key = 'backup.last'`;
  return row?.value ?? null;
}
