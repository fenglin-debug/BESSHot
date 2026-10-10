// Public page-open counter: one increment per open, stored by Beijing calendar day. Nothing about the
// visitor is kept. The admin reads today's row and the sum of all days.
import { beijingDate } from "@aihot/contracts/time";
import { sql } from "../db.ts";

export async function recordPageview(now = new Date()): Promise<void> {
  const day = beijingDate(now);
  await sql`
    INSERT INTO pageview_days (day, views) VALUES (${day}::date, 1)
    ON CONFLICT (day) DO UPDATE SET views = pageview_days.views + 1`;
}

export async function loadPageviews(now = new Date()): Promise<{ day: string; today: number; total: number }> {
  const day = beijingDate(now);
  const [row] = await sql<{ today: number; total: number }[]>`
    SELECT coalesce((SELECT views FROM pageview_days WHERE day = ${day}::date), 0)::int AS today,
           coalesce((SELECT sum(views) FROM pageview_days), 0)::int AS total`;
  return { day, today: row?.today ?? 0, total: row?.total ?? 0 };
}
