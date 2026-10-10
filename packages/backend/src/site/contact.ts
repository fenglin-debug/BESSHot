// About-page contact codes: replaceable from the admin without code changes (file names carry a content
// hash), or shipped in the industry pack (industry/brand/contact/). The page shows a code only when set.
// The maker block can show the avatar of an X account the site follows as a source (ABOUT.maker), or a
// packed file named avatar.* in industry/brand/contact/.
import { existsSync } from "node:fs";
import path from "node:path";
import { ABOUT } from "@aihot/industry/site";
import { REPO_ROOT } from "../config.ts";
import { sql } from "../db.ts";
import { proxiedImage } from "../media/imgproxy.ts";

export interface ContactSettings {
  wechatQr: string | null;
  feishuQr: string | null;
}

const DEFAULTS: ContactSettings = { wechatQr: null, feishuQr: null };

function packedContact(fileBase: string): string | null {
  const dir = path.join(REPO_ROOT, "industry/brand/contact");
  for (const ext of ["png", "jpg", "jpeg", "webp"]) {
    const name = `${fileBase}.${ext}`;
    if (existsSync(path.join(dir, name))) return `/contact/${name}`;
  }
  return null;
}

export async function loadContact(): Promise<ContactSettings> {
  const [row] = await sql<{ value: Partial<ContactSettings> }[]>`SELECT value FROM settings WHERE key = 'contact_qr'`;
  const stored = row?.value ?? {};
  return {
    wechatQr: stored.wechatQr || packedContact("wechat"),
    feishuQr: stored.feishuQr || packedContact("feishu"),
  };
}

/** The maker's avatar: X source icon through the image proxy, else a packed contact/avatar.* file. */
export async function loadMakerAvatar(): Promise<string | null> {
  const sourceId = ABOUT.maker?.avatarSourceId;
  if (sourceId) {
    const [row] = await sql<{ icon_url: string | null }[]>`SELECT icon_url FROM sources WHERE id = ${sourceId}`;
    const icon = row?.icon_url?.replace(/_(normal|bigger|mini)(\.\w+)$/, "_400x400$2") ?? null;
    const proxied = proxiedImage(icon, "thumb");
    if (proxied) return proxied;
  }
  return packedContact("avatar");
}
