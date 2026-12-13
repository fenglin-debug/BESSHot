// Clean pageviews, separate from the original daily counter. Identifiers are scoped to a Beijing day.
import { createHmac } from "node:crypto";
import type { AdminPageviews } from "@aihot/contracts/admin";
import { beijingDate } from "@aihot/contracts/time";
import { credential } from "../config.ts";
import { sql, type Db } from "../db.ts";

export type PageviewRejection = "bot" | "invalid" | "duplicate" | "rateLimited";

function hash(parts: string[]): string {
  const key = credential("auth", "SESSION_SECRET");
  if (!key) throw new Error("SESSION_SECRET is not configured");
  return createHmac("sha256", key).update(JSON.stringify(["pageviews-v2", ...parts])).digest("hex");
}

function increment(db: Db, day: string, pv: number, uv: number, rejected?: PageviewRejection) {
  return db`
    INSERT INTO pageview_clean_days (day, pv, uv, bot, invalid, duplicate, rate_limited)
    VALUES (${day}::date, ${pv}, ${uv}, ${Number(rejected === "bot")}, ${Number(rejected === "invalid")},
            ${Number(rejected === "duplicate")}, ${Number(rejected === "rateLimited")})
    ON CONFLICT (day) DO UPDATE SET
      pv = pageview_clean_days.pv + EXCLUDED.pv, uv = pageview_clean_days.uv + EXCLUDED.uv,
      bot = pageview_clean_days.bot + EXCLUDED.bot, invalid = pageview_clean_days.invalid + EXCLUDED.invalid,
      duplicate = pageview_clean_days.duplicate + EXCLUDED.duplicate,
      rate_limited = pageview_clean_days.rate_limited + EXCLUDED.rate_limited`;
}

export async function recordFilteredPageview(reason: PageviewRejection, now = new Date()): Promise<void> {
  await increment(sql, beijingDate(now), 0, 0, reason);
}

/** The row conflict covers concurrent arrivals as well as refreshes and API restarts. */
export async function recordPageview(ip: string, ua: string, path: string, now = new Date()): Promise<boolean> {
  const day = beijingDate(now);
  const visitor = hash(["visitor", day, ip, ua]);
  const page = hash(["page", day, path]);
  return sql.begin(async tx => {
    const accepted = await tx`
      INSERT INTO pageview_recent_pages (day, visitor_hash, page_hash, last_at)
      VALUES (${day}::date, ${visitor}, ${page}, ${now})
      ON CONFLICT (day, visitor_hash, page_hash) DO UPDATE SET last_at = EXCLUDED.last_at
      WHERE pageview_recent_pages.last_at <= EXCLUDED.last_at - interval '30 seconds'
      RETURNING 1`;
    if (!accepted.length) {
      await increment(tx, day, 0, 0, "duplicate");
      return false;
    }
    const first = await tx`
      INSERT INTO pageview_visitor_days (day, visitor_hash) VALUES (${day}::date, ${visitor})
      ON CONFLICT DO NOTHING RETURNING 1`;
    await increment(tx, day, 1, first.length ? 1 : 0);
    return true;
  });
}

/** Daily aggregates stay; hashes from earlier days are no longer needed. */
export async function prunePageviewState(now = new Date()): Promise<void> {
  const day = beijingDate(now);
  await sql.begin(async tx => {
    await tx`DELETE FROM pageview_recent_pages WHERE day < ${day}::date`;
    await tx`DELETE FROM pageview_visitor_days WHERE day < ${day}::date`;
  });
}

export async function loadPageviews(now = new Date()): Promise<AdminPageviews> {
  const day = beijingDate(now);
  const [row] = await sql<{
    today_pv: number; today_uv: number; total_pv: number; total_uv: number;
    legacy_today: number; legacy_total: number; bot: number; invalid: number; duplicate: number; rate_limited: number;
  }[]>`
    SELECT
      coalesce(sum(pv) FILTER (WHERE day = ${day}::date), 0)::bigint AS today_pv,
      coalesce(sum(uv) FILTER (WHERE day = ${day}::date), 0)::bigint AS today_uv,
      coalesce(sum(pv), 0)::bigint AS total_pv, coalesce(sum(uv), 0)::bigint AS total_uv,
      coalesce(sum(bot) FILTER (WHERE day = ${day}::date), 0)::bigint AS bot,
      coalesce(sum(invalid) FILTER (WHERE day = ${day}::date), 0)::bigint AS invalid,
      coalesce(sum(duplicate) FILTER (WHERE day = ${day}::date), 0)::bigint AS duplicate,
      coalesce(sum(rate_limited) FILTER (WHERE day = ${day}::date), 0)::bigint AS rate_limited,
      coalesce((SELECT views FROM pageview_days WHERE day = ${day}::date), 0)::bigint AS legacy_today,
      coalesce((SELECT sum(views) FROM pageview_days), 0)::bigint AS legacy_total
    FROM pageview_clean_days`;
  return {
    day, todayPv: row!.today_pv, todayUv: row!.today_uv, totalPv: row!.total_pv, totalUv: row!.total_uv,
    legacyToday: row!.legacy_today, legacyTotal: row!.legacy_total,
    filtered: { bot: row!.bot, invalid: row!.invalid, duplicate: row!.duplicate, rateLimited: row!.rate_limited },
  };
}
