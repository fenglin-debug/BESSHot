// About-page contact codes: replaceable from the admin without code changes (file names carry a content
// hash), or shipped with the site (site/brand/contact/qr-wechat…, qr-feishu…). The page shows a
// code only when set. The maker block can show the avatar of an X account the site follows as a source
// (ABOUT.maker).
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { ABOUT } from "@aihot/site";
import { config, REPO_ROOT } from "../config.ts";
import { sql } from "../db.ts";
import { proxiedImage } from "../media/imgproxy.ts";

export interface ContactSettings {
  wechatQr: string | null;
  feishuQr: string | null;
}

const PACK_CODES = path.join(REPO_ROOT, "site/brand/contact");

/** The packed QR filename for a slot in site/brand/contact/, or null when absent. */
export function packCodeFile(slot: "wechat" | "feishu"): string | null {
  return existsSync(PACK_CODES)
    ? readdirSync(PACK_CODES).sort().find((f) => f.startsWith(`qr-${slot}`) && /^[\w.-]+\.(png|jpe?g|webp)$/.test(f)) ?? null
    : null;
}

/** The pack's code for a slot, served under /contact/; none when the pack ships no such file. */
function packCode(slot: "wechat" | "feishu"): string | null {
  const file = packCodeFile(slot);
  return file ? `/contact/${file}` : null;
}

const DEFAULTS: ContactSettings = { wechatQr: packCode("wechat"), feishuQr: packCode("feishu") };

function normalizeContactQr(slot: "wechat" | "feishu", value: string | null | undefined): string | null {
  if (value === undefined) return DEFAULTS[`${slot}Qr`];
  if (value === null) return null;
  const legacy = /^\/contact\/(?:qr-)?(wechat|feishu)(?:-[0-9a-f]{8})?\.(png|jpe?g|webp)$/.exec(value);
  if (legacy && legacy[1] === slot) {
    const file = value.slice("/contact/".length);
    if (!existsSync(path.join(config.dataDir, "uploads", file)) && !existsSync(path.join(PACK_CODES, file))) {
      return DEFAULTS[`${slot}Qr`];
    }
  }
  return value;
}

export async function loadContact(): Promise<ContactSettings> {
  const [row] = await sql<{ value: Partial<ContactSettings> & { authorWechatQr?: string | null } }[]>`SELECT value FROM settings WHERE key = 'contact_qr'`;
  const stored = row?.value ?? {};
  return {
    wechatQr: normalizeContactQr("wechat", stored.wechatQr),
    // Older feishuQr uploads link to a group, never to the author.
    feishuQr: normalizeContactQr("feishu", stored.authorWechatQr),
  };
}

/** Saves about-page contact QR paths into settings (`contact_qr`). */
export async function saveContact(next: ContactSettings, actor: string): Promise<void> {
  await sql`INSERT INTO settings (key, value, updated_by) VALUES ('contact_qr', ${sql.json({ wechatQr: next.wechatQr, authorWechatQr: next.feishuQr })}, ${actor})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
}

/** The maker's avatar at 400px through the image proxy, or a packed contact/avatar.* file. */
export async function loadMakerAvatar(): Promise<string | null> {
  const packed = existsSync(PACK_CODES) ? readdirSync(PACK_CODES).sort().find((f) => /^avatar\.(png|jpe?g|webp)$/.test(f)) : undefined;
  if (packed) return `/contact/${packed}`;
  const sourceId = ABOUT.maker?.avatarSourceId;
  if (sourceId) {
    const [row] = await sql<{ icon_url: string | null }[]>`SELECT icon_url FROM sources WHERE id = ${sourceId}`;
    const icon = row?.icon_url?.replace(/_(normal|bigger|mini)(\.\w+)$/, "_400x400$2") ?? null;
    const proxied = proxiedImage(icon, "thumb");
    if (proxied) return proxied;
  }
  const file = existsSync(PACK_CODES) ? readdirSync(PACK_CODES).sort().find((f) => /^avatar\.(png|jpe?g|webp)$/.test(f)) : undefined;
  return file ? `/contact/${file}` : null;
}
