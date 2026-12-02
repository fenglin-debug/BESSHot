// WeCom group-robot webhook for content groups. Markdown is the card format the robot accepts;
// the payload stored on a delivery is `{ markdown }`, so a resend posts the same shape.
// Uses Feishu's sendWebhook outcome rules (HTTP 2xx and errcode 0). Markdown is clipped to 4096 bytes.
import { SITE } from "@aihot/site";
import { itemUrl } from "../publication/links.ts";
import { sendWebhook } from "./feishu.ts";

const MARKDOWN_MAX_BYTES = 4096;

export interface WecomContent {
  title: string;
  category: string | null;
  sourceName: string;
  published: string;
  summary: string | null;
  reason: string | null;
  reasonLabel: string;
  articleId: string;
  url: string;
}

export function clipWecomMarkdown(content: string, max = MARKDOWN_MAX_BYTES): string {
  if (Buffer.byteLength(content, "utf8") <= max) return content;
  const ellipsis = "\n…";
  const budget = max - Buffer.byteLength(ellipsis, "utf8");
  let lo = 0;
  let hi = content.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(content.slice(0, mid), "utf8") <= budget) lo = mid;
    else hi = mid - 1;
  }
  return content.slice(0, lo) + ellipsis;
}

export function wecomMarkdownFrom(payload: unknown): string {
  if (typeof payload === "string") return payload;
  if (payload && typeof payload === "object" && "markdown" in payload) {
    const value = (payload as { markdown: unknown }).markdown;
    if (typeof value === "string") return value;
  }
  return "";
}

/** A link target ends at the first ")" or space: percent-encode them so original URLs stay whole. */
const href = (url: string) => url.replace(/[()<> ]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function wecomMarkdown(c: WecomContent): { markdown: string } {
  const text = [
    `**${c.title}**`,
    c.category ? `<font color="comment">${c.category}</font>` : null,
    `${c.sourceName} · ${c.published}`,
    c.summary || null,
    c.reason ? `**${c.reasonLabel}**：${c.reason}` : null,
    `[${SITE.name} 查看](${href(itemUrl(c.articleId))})  [原文](${href(c.url)})`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { markdown: clipWecomMarkdown(text) };
}

export function postWecom(url: string, message: unknown): Promise<{ status: "sent" | "failed" | "unknown"; body: string }> {
  const markdown = clipWecomMarkdown(wecomMarkdownFrom(message));
  return sendWebhook(url, { msgtype: "markdown", markdown: { content: markdown } }, (json) => json?.errcode);
}
