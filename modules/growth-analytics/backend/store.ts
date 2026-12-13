// PostgreSQL persistence and read queries for daily anonymous growth metrics.
import { addDays, beijingDate } from "@aihot/contracts/time";
import { sql } from "@aihot/backend/db";
import {
  summarizeGrowthRows,
  type ContentGroup,
  type GrowthCategory,
  type GrowthMetricRow,
  type GrowthSummary,
} from "../shared.ts";

/** Batched upsert of daily metric deltas in one statement (no per-request hot-row lock). */
export async function writeGrowthDeltas(rows: readonly GrowthMetricRow[]): Promise<void> {
  if (rows.length === 0) return;
  const days = rows.map((r) => r.day);
  const categories = rows.map((r) => r.category);
  const channels = rows.map((r) => r.channel);
  const contentGroups = rows.map((r) => r.contentGroup);
  const actions = rows.map((r) => r.action);
  const counts = rows.map((r) => r.count);

  await sql`
    INSERT INTO growth_metrics_daily (day, category, channel, content_group, action, count, updated_at)
    SELECT d, cat, ch, cg, act, cnt, now()
    FROM unnest(
      ${days}::date[],
      ${categories}::text[],
      ${channels}::text[],
      ${contentGroups}::text[],
      ${actions}::text[],
      ${counts}::bigint[]
    ) AS v(d, cat, ch, cg, act, cnt)
    ON CONFLICT (day, category, channel, content_group, action)
    DO UPDATE SET
      count = growth_metrics_daily.count + EXCLUDED.count,
      updated_at = now()
  `;
}

interface DailyDbRow {
  day: string;
  category: GrowthCategory;
  channel: string;
  content_group: ContentGroup;
  action: string;
  count: number;
  updated_at: Date | string;
}

/** Loads an aggregated growth summary for the trailing `days` Beijing calendar days (inclusive of today). */
export async function loadGrowthSummary(days = 7, now = new Date()): Promise<GrowthSummary> {
  const clampedDays = Math.min(Math.max(Math.trunc(days) || 7, 1), 90);
  const endDay = beijingDate(now);
  const startDay = addDays(endDay, -(clampedDays - 1));

  const dbRows = await sql<DailyDbRow[]>`
    SELECT
      to_char(day, 'YYYY-MM-DD') AS day,
      category,
      channel,
      content_group,
      action,
      count,
      updated_at
    FROM growth_metrics_daily
    WHERE content_group <> 'agent' AND (category <> 'machine' OR action IN ('rss', 'markdown', 'v1_api')) AND day >= ${startDay}::date AND day <= ${endDay}::date
    ORDER BY day DESC, category ASC, channel ASC, content_group ASC, action ASC
  `;

  let latestMs = -1;
  const rows: GrowthMetricRow[] = dbRows.map((r) => {
    const ms = new Date(r.updated_at).getTime();
    if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
    return {
      day: r.day,
      category: r.category,
      channel: r.channel,
      contentGroup: r.content_group,
      action: r.action,
      count: Number(r.count) || 0,
    };
  });

  const lastUpdatedAt = latestMs >= 0 ? new Date(latestMs).toISOString() : null;
  return summarizeGrowthRows(rows, clampedDays, startDay, endDay, lastUpdatedAt);
}
