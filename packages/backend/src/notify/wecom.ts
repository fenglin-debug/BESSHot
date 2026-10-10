// WeCom group-robot webhook for content groups. Markdown is the card format the robot accepts;
// the payload stored on a delivery is `{ markdown }`, so a resend posts the same text.
// Success is HTTP 2xx and errcode 0. Markdown is clipped to the robot's 4096-byte limit.

const MARKDOWN_MAX_BYTES = 4096;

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
  if (payload && typeof payload === "object" && "markdown" in payload) {
    const value = (payload as { markdown: unknown }).markdown;
    if (typeof value === "string") return value;
  }
  return "";
}

export async function postWecomWebhook(url: string, markdown: string): Promise<{ ok: boolean; status: number; body: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ msgtype: "markdown", markdown: { content: clipWecomMarkdown(markdown) } }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text();
  let ok = res.ok;
  try {
    const json = JSON.parse(body) as { errcode?: number };
    ok = ok && json.errcode === 0;
  } catch {
    // non-JSON body
  }
  return { ok, status: res.status, body: body.slice(0, 500) };
}
