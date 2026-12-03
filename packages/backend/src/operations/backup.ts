// Database and file backups: a verified custom-format dump plus the uploaded files, sent
// to the existing object store (Tencent COS through its S3-compatible API, AWS Signature V4) under
// one retention prefix: monthly/ on the 1st, otherwise weekly/ on Sundays or daily/.
// Remote retention and abandoned multipart cleanup belong to bucket lifecycle rules (#401),
// without a second cleanup schedule in the framework.
import { execFile } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, link, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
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
// Keep only the latest verified local pair once uploaded to the object store.
const KEEP_LOCAL = 1;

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

async function rotateLocalBackups(dir: string, name: string, currentStamp: string, keepCount: number): Promise<void> {
  const escaped = escapeRegExp(name);
  const dumpRe = new RegExp(`^${escaped}-(\\d{12})\\.dump$`);
  const filesRe = new RegExp(`^${escaped}-files-(\\d{12})\\.tar\\.gz$`);
  const byStamp = new Map<string, string[]>();
  for (const entry of await readdir(dir)) {
    if (entry.startsWith(`${name}-`) && entry.endsWith(".part")) {
      await rm(path.join(dir, entry), { force: true });
      continue;
    }
    const stamp = dumpRe.exec(entry)?.[1] ?? filesRe.exec(entry)?.[1];
    if (!stamp) continue;
    const group = byStamp.get(stamp) ?? [];
    group.push(entry);
    byStamp.set(stamp, group);
  }
  const stamps = [...byStamp.keys()].sort().reverse();
  const kept = new Set(stamps.slice(0, keepCount));
  kept.add(currentStamp);
  for (const [stamp, entries] of byStamp) {
    if (kept.has(stamp)) continue;
    for (const entry of entries) await rm(path.join(dir, entry), { force: true });
  }
}

const EMPTY_SHA = hex("");
/** One part per request: 64 MB keeps a slow link from holding one open long enough to be cut. */
const PART_SIZE = 64 * 1024 * 1024;
/** Below this a single PUT is cheaper than three requests and just as reliable. */
const MULTIPART_FROM = 100 * 1024 * 1024;
const ATTEMPTS = 3;

/** Retrying the same part number replaces that part. Do not replay initiation, which creates a new upload. */
async function putPart(send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await send();
      if (res.ok || (res.status < 500 && res.status !== 429) || attempt === ATTEMPTS) return res;
      await res.body?.cancel();
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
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
  limits: { partSize?: number; threshold?: number } = {},
): Promise<void> {
  const url = new URL(`${s.endpoint}/${key}`);
  if (size < (limits.threshold ?? MULTIPART_FROM)) {
    const headers = signV4({ method: "PUT", url, region: s.region, accessKey: s.secretId, secretKey: s.secretKey, payloadHash: sha, headers: { "content-length": String(size), "content-type": "application/octet-stream" } });
    const res = await fetch(url, { method: "PUT", headers, body: createReadStream(file) as never, duplex: "half", signal: AbortSignal.timeout(60 * 60_000) } as RequestInit);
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
    method: "POST", headers: sign("POST", create, EMPTY_SHA, { "content-type": "application/octet-stream" }),
    signal: AbortSignal.timeout(60_000),
  });
  const uploadId = created.ok ? /<UploadId>([^<]+)<\/UploadId>/.exec(await created.text())?.[1] : undefined;
  if (!uploadId) throw new Error(`backup multipart ${key}: could not start (HTTP ${created.status})`);
  const uploadUrl = new URL(url);
  uploadUrl.searchParams.set("uploadId", uploadId);

  try {
    // 2. The parts, one request each.
    const parts: Array<{ number: number; etag: string }> = [];
    for (let number = 1, offset = 0; offset < size; number++, offset += partSize) {
      const length = Math.min(partSize, size - offset);
      const body = await readPart(file, offset, length);
      const target = new URL(url);
      target.searchParams.set("partNumber", String(number));
      target.searchParams.set("uploadId", uploadId);
      const partSha = hex(body);
      const res = await putPart(() => fetch(target, {
        method: "PUT", headers: sign("PUT", target, partSha, { "content-length": String(body.length), "content-type": "application/octet-stream" }),
        body: body as never, signal: AbortSignal.timeout(10 * 60_000),
      }));
      const etag = res.headers.get("etag");
      if (!res.ok || !etag) throw new Error(`backup multipart ${key} part ${number}: HTTP ${res.status}${etag ? "" : " without an ETag"}`);
      parts.push({ number, etag });
    }
    // 3. The store joins the parts only when every ETag is listed back.
    const xml = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.number}</PartNumber><ETag>${p.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
    const headers = sign("POST", uploadUrl, hex(xml), { "content-length": String(Buffer.byteLength(xml)), "content-type": "application/xml" });
    // COS can send HTTP 200 and keep the response open for minutes while it joins the parts.
    const res = await fetch(uploadUrl, { method: "POST", headers, body: xml, signal: AbortSignal.timeout(10 * 60_000) });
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

export async function runBackup(now = new Date()) {
  const s = store();
  const dir = path.join(config.dataDir, "backups");
  await mkdir(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const runId = randomUUID().slice(0, 8);
  // Named after the database ("news_db" → news-db-…), so two databases backed up into one store stay apart.
  const name = sql.options.database.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const dump = path.join(dir, `${name}-${stamp}.dump`);
  const dumpTmp = path.join(dir, `.tmp-${name}-${stamp}-${runId}.dump`);
  const files = path.join(dir, `${name}-files-${stamp}.tar.gz`);
  const filesTmp = path.join(dir, `.tmp-${name}-files-${stamp}-${runId}.tar.gz`);
  const stageDir = path.join(dir, `.stage-${name}-${stamp}-${runId}`);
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
        await run("pg_dump", ["--format=custom", "--compress=6", "--no-owner", "--exclude-table-data=analytics_events", `--snapshot=${snapshot}`, "--file", dumpTmp, connection.href], { env: dumpEnv, maxBuffer: 16 * 1024 * 1024 });
      } catch (error) {
        throw new Error(redactJobError(String(error), secrets));
      }
    } finally {
      if (screenshotLocked) await conn`SELECT pg_advisory_unlock(hashtext('backup.feedback_screenshots'))`.catch(() => {});
      if (snapshotTx) await conn`ROLLBACK`.catch(() => {});
      conn.release();
    }

    // Verify before shipping: the archive must list cleanly.
    await run("pg_restore", ["--list", dumpTmp], { maxBuffer: 64 * 1024 * 1024 });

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
            await rm(filesTmp, { force: true });
            await run("tar", ["-czf", filesTmp, ...tarArgs]);
            await verifyGzipArchive(filesTmp);
          };
          await pack().catch(() => pack());
          hasFiles = true;
        }
      } catch (error: unknown) {
        await rm(filesTmp, { force: true });
        filesError = captureFilesError(error);
      }
    }

    const out: Array<{ key: string; bytes: number; sha256: string }> = [];
    const today = beijingDate(now);
    const prefix = today.endsWith("-01") ? "monthly" : beijingWeekday(today) === "星期日" ? "weekly" : "daily";
    const ship = hasFiles && !filesError
      ? [{ path: dumpTmp, name: path.basename(dump) }, { path: filesTmp, name: path.basename(files) }]
      : [{ path: dumpTmp, name: path.basename(dump) }];
    let uploadFailed = false;
    try {
      for (const item of ship) {
        const size = (await stat(item.path)).size;
        const sha = await fileSha256(item.path);
        // The chosen prefix carries the file's retention class.
        const key = `${prefix}/${item.name}`;
        if (s) await upload(s, key, item.path, sha, size);
        out.push({ key: s ? key : `local-only:${item.name}`, bytes: size, sha256: sha });
      }
    } catch (error) {
      uploadFailed = true;
      throw error;
    } finally {
      if (!uploadFailed && !filesError) {
        await rename(dumpTmp, dump);
        if (hasFiles) await rename(filesTmp, files);
        else await rm(files, { force: true });
        await rotateLocalBackups(dir, name, stamp, KEEP_LOCAL);
      } else if (!uploadFailed && filesError) {
        const dumpRe = new RegExp(`^${escapeRegExp(name)}-(\\d{12})\\.dump$`);
        const hasAnyExistingDump = (await readdir(dir)).some(entry => dumpRe.test(entry));
        if (!hasAnyExistingDump) await rename(dumpTmp, dump);
      }
    }
    const summary = { at: now.toISOString(), uploaded: !!s && !filesError, objects: out, ...(filesError ? { filesError } : {}) };
    await sql`INSERT INTO settings (key, value, updated_by) VALUES ('backup.last', ${sql.json(summary as never)}, 'backup')
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    if (!s) throw new Error("backup made locally but not uploaded: object store credentials are not configured");
    if (filesError) throw new Error(`database backed up, but the file archive failed: ${filesError}`);
    return summary;
  } finally {
    await rm(stageDir, { recursive: true, force: true });
    await rm(dumpTmp, { force: true });
    await rm(filesTmp, { force: true });
  }
}

export interface BackupSummary {
  at: string;
  uploaded: boolean;
  filesError?: string;
}

/** Reads the latest recorded backup status from settings (`backup.last`). */
export async function lastBackupStatus(): Promise<BackupSummary | null> {
  const [row] = await sql<{ value: BackupSummary }[]>`SELECT value FROM settings WHERE key = 'backup.last'`;
  return row?.value ?? null;
}
