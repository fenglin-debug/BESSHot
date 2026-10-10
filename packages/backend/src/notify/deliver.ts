// Content-group deliveries (Feishu custom-bot webhooks and WeCom group robots): selected cards
// and reset pushes. One row per target and dedupe key, so nothing is pushed twice; an outcome we
// cannot know ("unknown") is never retried automatically; content older than a target's enabled_at
// is never back-filled. FEISHU_CONTENT_PUSH_ENABLED and WECOM_CONTENT_PUSH_ENABLED are the safety
// valves: off, deliveries are recorded as skipped and nothing leaves the process.
import { config, credential } from "../config.ts";
import { sql } from "../db.ts";
import { postWebhook } from "./feishu.ts";
import { postWecomWebhook, wecomMarkdownFrom } from "./wecom.ts";

export interface DeliveryRequest {
  subjectKind: "codex_reset" | "selected";
  subjectId: string;
  dedupeKey: string;
  /** When the underlying content appeared; older than a target's enabled_at means skip. */
  contentAt: Date;
  card: unknown;
  /** WeCom group-robot markdown; omitted for Feishu-only subjects (they are skipped on WeCom). */
  markdown?: string;
}

type TargetKind = "feishu_webhook" | "feishu_chat" | "log" | "wecom_webhook";

interface Target {
  key: string;
  kind: TargetKind;
  enabled_at: Date | null;
  config_ref: string | null;
}

function contentPushOn(kind: string): boolean {
  if (kind === "feishu_webhook") return config.feishuContentPushEnabled;
  if (kind === "wecom_webhook") return config.wecomContentPushEnabled;
  return false;
}

function payloadFor(kind: string, req: DeliveryRequest): unknown {
  if (kind === "wecom_webhook") return { markdown: req.markdown ?? "" };
  return req.card;
}

async function postToTarget(kind: string, url: string, payload: unknown): Promise<{ ok: boolean; status: number; body: string }> {
  if (kind === "feishu_webhook") return postWebhook(url, payload);
  if (kind === "wecom_webhook") return postWecomWebhook(url, wecomMarkdownFrom(payload));
  throw new Error(`unsupported notify kind ${kind}`);
}

async function attemptSend(id: number, kind: string, url: string, payload: unknown): Promise<string> {
  await sql`UPDATE deliveries SET status = 'sending', attempts = attempts + 1, updated_at = now() WHERE id = ${id}`;
  try {
    const res = await postToTarget(kind, url, payload);
    // An error code on HTTP 200, or a 4xx, is a definite rejection; 5xx may have gone through.
    const status = res.ok ? "sent" : res.status < 500 ? "failed" : "unknown";
    await sql`UPDATE deliveries SET status = ${status}, response = ${res.body.slice(0, 500)}, sent_at = ${res.ok ? new Date() : null}, updated_at = now() WHERE id = ${id}`;
    return status;
  } catch (error) {
    // Timeout or connection loss after sending may still have delivered: never resend.
    await sql`UPDATE deliveries SET status = 'unknown', response = ${String(error).slice(0, 500)}, updated_at = now() WHERE id = ${id}`;
    return "unknown";
  }
}

/** Default content targets; they start disabled and are switched on in production only. */
export async function ensureContentTargets() {
  await sql`
    INSERT INTO notify_targets (key, purpose, kind, enabled, config_ref, note) VALUES
      ('feishu-content-main', 'content', 'feishu_webhook', false, 'FEISHU_PUSH_WEBHOOK_URL', '飞书内容主群'),
      ('feishu-content-mirror', 'content', 'feishu_webhook', false, 'FEISHU_PUSH_MIRROR_WEBHOOK_URL', '飞书内容镜像群'),
      ('wecom-content-main', 'content', 'wecom_webhook', false, 'WECOM_PUSH_WEBHOOK_URL', '企业微信内容群')
    ON CONFLICT (key) DO NOTHING`;
}

export async function deliverContent(req: DeliveryRequest): Promise<Array<{ target: string; status: string }>> {
  const targets = await sql<Target[]>`SELECT key, kind, enabled_at, config_ref FROM notify_targets WHERE purpose = 'content' AND enabled`;
  const results: Array<{ target: string; status: string }> = [];
  for (const t of targets) {
    if (t.enabled_at && req.contentAt < t.enabled_at) continue;
    const skipReason = t.kind === "wecom_webhook" && !req.markdown ? "no markdown payload" : !contentPushOn(t.kind) ? "content push disabled" : null;
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO deliveries (target_key, subject_kind, subject_id, dedupe_key, status, payload)
      VALUES (${t.key}, ${req.subjectKind}, ${req.subjectId}, ${req.dedupeKey}, 'pending', ${sql.json(payloadFor(t.kind, req) as never)})
      ON CONFLICT (target_key, dedupe_key) DO NOTHING RETURNING id`;
    if (!row) continue; // already delivered, skipped or in doubt
    if (skipReason) {
      await sql`UPDATE deliveries SET status = 'skipped', response = ${skipReason}, updated_at = now() WHERE id = ${row.id}`;
      results.push({ target: t.key, status: "skipped" });
      continue;
    }
    const url = t.config_ref ? credential("integrations", t.config_ref) : undefined;
    if (!url) {
      await sql`UPDATE deliveries SET status = 'failed', response = 'webhook not configured', updated_at = now() WHERE id = ${row.id}`;
      results.push({ target: t.key, status: "failed" });
      continue;
    }
    results.push({ target: t.key, status: await attemptSend(row.id, t.kind, url, payloadFor(t.kind, req)) });
  }
  return results;
}

/**
 * Sends a stored delivery again after an operator checked the group and found it missing. Only
 * for deliveries in doubt or definitely failed; the safety valve still applies.
 */
export async function resendDelivery(id: number): Promise<{ status: string }> {
  const [d] = await sql<{ status: string; payload: unknown; target_key: string; config_ref: string | null; kind: string }[]>`
    SELECT d.status, d.payload, d.target_key, t.config_ref, t.kind FROM deliveries d JOIN notify_targets t ON t.key = d.target_key WHERE d.id = ${id}`;
  if (!d) throw new Error(`delivery ${id} not found`);
  if (d.status !== "unknown" && d.status !== "failed") throw new Error(`delivery ${id} is ${d.status}`);
  if (!contentPushOn(d.kind)) throw new Error("content push is disabled in this environment");
  const url = d.config_ref ? credential("integrations", d.config_ref) : undefined;
  if (!url) throw new Error("webhook not configured");
  return { status: await attemptSend(id, d.kind, url, d.payload) };
}

/**
 * Deliveries a stopped process left half way: "sending" may have reached the group, so it becomes
 * "unknown" (alerted, resolved in the admin); "pending" never left, so it becomes "failed" (the
 * admin can send it). Nothing is re-sent automatically.
 */
export async function markStaleDeliveries(): Promise<{ unknown: number; failed: number }> {
  const cutoff = new Date(Date.now() - 15 * 60_000);
  const unknown = await sql`UPDATE deliveries SET status = 'unknown', response = coalesce(response, '发送中进程中断，是否送达未知'), updated_at = now()
                            WHERE status = 'sending' AND updated_at < ${cutoff}`;
  const failed = await sql`UPDATE deliveries SET status = 'failed', response = coalesce(response, '发送前进程中断，没有发出'), updated_at = now()
                           WHERE status = 'pending' AND updated_at < ${cutoff}`;
  return { unknown: unknown.count, failed: failed.count };
}
