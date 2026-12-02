// Database and file backups: a verified custom-format dump plus the uploaded files, sent
// to the existing object store (Tencent COS through its S3-compatible API, AWS Signature V4) under
// daily/ (Sundays also weekly/, the 1st also monthly/). A few local copies are kept.
import { execFile } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { config, credential } from "../config.ts";
import { sql } from "../db.ts";
import { redactJobError } from "../lib/redact.ts";

const run = promisify(execFile);
const KEEP_LOCAL = 3;

interface Store {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
  endpoint: string;
}

/** The object store credentials are complete, so a dump can be uploaded. */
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

function store(): Store | null {
  const get = (k: string) => process.env[k] || credential("integrations", k) || null;
  const secretId = get("DB_BACKUP_STORE_SECRET_ID");
  const secretKey = get("DB_BACKUP_STORE_SECRET_KEY");
  const bucket = get("DB_BACKUP_STORE_BUCKET");
  const region = get("DB_BACKUP_STORE_REGION");
  if (!secretId || !secretKey || !bucket || !region) return null;
  const domain = get("DB_BACKUP_STORE_DOMAIN");
  return { secretId, secretKey, bucket, region, endpoint: domain ? `https://${domain.replace(/^https?:\/\//, "")}` : `https://${bucket}.cos.${region}.myqcloud.com` };
}

const hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();

/** AWS Signature V4 headers for one request (exported for the test vector check). */
export function signV4(opts: {
  method: string; url: URL; region: string; service?: string; accessKey: string; secretKey: string; payloadHash: string; headers?: Record<string, string>; now?: Date;
}): Record<string, string> {
  const now = opts.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const service = opts.service ?? "s3";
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

const PG_PARAMS: Record<string, string> = {
  sslmode: "PGSSLMODE",
  sslrootcert: "PGSSLROOTCERT",
  sslcert: "PGSSLCERT",
  sslkey: "PGSSLKEY",
  application_name: "PGAPPNAME",
  options: "PGOPTIONS",
  gssencmode: "PGGSSENCMODE",
  channel_binding: "PGCHANNELBINDING",
  target_session_attrs: "PGTARGETSESSIONATTRS",
};

interface DumpTarget {
  host: string;
  port: string;
  database: string;
  user: string;
  password: string;
  extra: NodeJS.ProcessEnv;
}

/** pgpass field: backslash and colon are escaped. */
export function pgpassField(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:");
}

/** One pgpass line for this connection. Exported so the failure test can check the file. */
export function pgpassLine(target: Pick<DumpTarget, "host" | "port" | "database" | "user" | "password">): string {
  return `${pgpassField(target.host)}:${pgpassField(target.port)}:${pgpassField(target.database)}:${pgpassField(target.user)}:${pgpassField(target.password)}\n`;
}

/** Connection pieces for pg_dump. The password is not part of the argument list. */
export function databaseTarget(databaseUrl: string): DumpTarget {
  let u: URL;
  try {
    u = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new Error("DATABASE_URL must be a postgres URL");
  const database = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!database) throw new Error("DATABASE_URL is missing a database name");
  if (!u.hostname) throw new Error("DATABASE_URL is missing a host");
  const extra: NodeJS.ProcessEnv = {};
  for (const [name, value] of u.searchParams) {
    const key = PG_PARAMS[name];
    if (!key) throw new Error(`Unsupported database URL parameter ${name}`);
    extra[key] = value;
  }
  return { host: u.hostname, port: u.port || "5432", database, user: userinfo(u.username), password: userinfo(u.password), extra };
}

/** Node's URL userinfo is still percent-encoded. pgpass needs the password pg_dump will type. */
function userinfo(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("DATABASE_URL userinfo is not valid percent-encoding");
  }
}

function secretVariants(password: string): string[] {
  if (password.length < 4) return [];
  const encoded = encodeURIComponent(password);
  return encoded === password ? [password] : [password, encoded];
}

export interface PreparedDump {
  args: string[];
  env: NodeJS.ProcessEnv;
  secrets: string[];
  close: () => Promise<void>;
}

/**
 * A mode-0600 pgpass file plus argv that does not contain the password. `close` deletes the file;
 * call it even when pg_dump fails.
 */
export async function prepareDump(databaseUrl: string): Promise<PreparedDump> {
  const target = databaseTarget(databaseUrl);
  const dir = await mkdtemp(path.join(tmpdir(), "aihot-pgpass-"));
  const file = path.join(dir, "pgpass");
  await writeFile(file, pgpassLine(target), { mode: 0o600 });
  await chmod(file, 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, ...target.extra, PGPASSFILE: file };
  delete env.DATABASE_URL;
  delete env.PGPASSWORD;
  const args = ["-h", target.host, "-p", target.port];
  if (target.user) args.push("-U", target.user);
  args.push("-d", target.database);
  return {
    args,
    env,
    secrets: secretVariants(target.password),
    close: () => rm(dir, { recursive: true, force: true }),
  };
}

function commandFailed(error: unknown, secrets: string[]): Error {
  const message = redactJobError(error instanceof Error ? error.message : String(error), secrets).slice(0, 4000);
  return new Error(message || "backup command failed");
}

interface CommandCall {
  file: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  maxBuffer: number;
}

async function execCommand(call: CommandCall): Promise<void> {
  await run(call.file, call.args, { env: call.env, maxBuffer: call.maxBuffer });
}

function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.PGPASSWORD;
  return env;
}

async function upload(s: Store, key: string, file: string, sha: string, size: number) {
  const url = new URL(`${s.endpoint}/${key}`);
  const headers = signV4({ method: "PUT", url, region: s.region, accessKey: s.secretId, secretKey: s.secretKey, payloadHash: sha, headers: { "content-length": String(size), "content-type": "application/octet-stream" } });
  const res = await fetch(url, { method: "PUT", headers, body: createReadStream(file) as never, duplex: "half", signal: AbortSignal.timeout(60 * 60_000) } as RequestInit);
  if (!res.ok) throw new Error(`backup upload ${key}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
}

export async function runBackup(now = new Date(), exec: (call: CommandCall) => Promise<void> = execCommand) {
  const s = store();
  const dir = path.join(config.dataDir, "backups");
  await mkdir(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const dump = path.join(dir, `aihot-${stamp}.dump`);
  const prepared = await prepareDump(config.databaseUrl);
  try {
    await exec({
      file: "pg_dump",
      args: [...prepared.args, "--format=custom", "--compress=6", "--no-owner", "--file", dump],
      env: prepared.env,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    throw commandFailed(error, prepared.secrets);
  } finally {
    await prepared.close();
  }
  // Verify before shipping: the archive must list cleanly. The password file is already gone.
  await exec({ file: "pg_restore", args: ["--list", dump], env: childEnv(), maxBuffer: 64 * 1024 * 1024 });
  const files = path.join(dir, `aihot-files-${stamp}.tar.gz`);
  // An empty archive only when there is nothing to keep. A failure to read or pack existing files is
  // tried once more and otherwise reported: the database dump still ships, but the run fails.
  const kept: string[] = [];
  // Feedback screenshots waiting to be forwarded are not kept: the privacy notice keeps only Feishu image keys.
  for (const d of ["uploads"]) if (await stat(path.join(config.dataDir, d)).then((i) => i.isDirectory(), () => false)) kept.push(d);
  let filesError: string | null = null;
  const packEnv = childEnv();
  if (!kept.length) await exec({ file: "tar", args: ["-czf", files, "-T", "/dev/null"], env: packEnv, maxBuffer: 16 * 1024 * 1024 });
  else {
    const pack = () => exec({ file: "tar", args: ["-czf", files, "-C", config.dataDir, ...kept], env: packEnv, maxBuffer: 16 * 1024 * 1024 });
    await pack().catch(() => pack()).catch((error: unknown) => {
      filesError = redactJobError(error instanceof Error ? error.message : String(error)).slice(0, 300);
    });
  }
  const out: Array<{ key: string; bytes: number; sha256: string }> = [];
  const bj = new Date(now.getTime() + 8 * 3600_000);
  const prefixes = ["daily"];
  if (bj.getUTCDay() === 0) prefixes.push("weekly");
  if (bj.getUTCDate() === 1) prefixes.push("monthly");
  for (const file of filesError ? [dump] : [dump, files]) {
    const size = (await stat(file)).size;
    const sha = await fileSha256(file);
    for (const p of prefixes) {
      // One prefix per retention class (daily/, weekly/, monthly/): a store's lifecycle rules can expire
      // each on its own schedule.
      const key = `${p}/${path.basename(file)}`;
      if (s) await upload(s, key, file, sha, size);
      out.push({ key: s ? key : `local-only:${path.basename(file)}`, bytes: size, sha256: sha });
    }
  }
  // Local copies: keep the newest few of each kind.
  for (const kind of ["aihot-2", "aihot-files-"]) {
    const list = (await readdir(dir)).filter((f) => f.startsWith(kind)).sort().reverse();
    for (const f of list.slice(KEEP_LOCAL)) await rm(path.join(dir, f), { force: true });
  }
  const summary = { at: now.toISOString(), uploaded: !!s && !filesError, objects: out, ...(filesError ? { filesError } : {}) };
  await sql`INSERT INTO settings (key, value, updated_by) VALUES ('backup.last', ${sql.json(summary as never)}, 'backup')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  if (!s) throw new Error("backup made locally but not uploaded: object store credentials are not configured");
  if (filesError) throw new Error(`database backed up, but the file archive failed: ${filesError}`);
  return summary;
}
