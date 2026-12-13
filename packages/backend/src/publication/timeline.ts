// Selected news timeline: fact anchors fold into same-day coverage of one event.
import { TENDER_COVERAGE, coverageBatchKey } from "@aihot/industry/coverage";
import { formatPowerCapacity } from "@aihot/contracts/units";
import type { CoverageReport, GroupInfo, TimelineCard, TimelineFilters, TimelineResponse } from "@aihot/contracts/site";
import { BEIJING_TIMEZONE, beijingDate, beijingMidnight } from "@aihot/contracts/time";
import { sql } from "../db.ts";
import { cachedByKey } from "../lib/cache.ts";
import { pickRepresentative, REPRESENTATIVE_COLUMNS, type RepresentativeRow } from "./representative.ts";
import { decodeCursor, encodeCursor, InvalidCursorError, queryBinding } from "../lib/cursor.ts";
import {
  ITEM_COLUMNS, ITEM_FROM, categoryCondition, channelCondition, facetCondition, regionCondition, tagCondition, toFeedItemSummary,
  type ItemRow,
} from "./items.ts";
import { parseProjectLead, projectLeadColumn } from "./project-lead.ts";
import { publicSourceName } from "./rules.ts";
import { compositeCondition, evidenceCondition, foldableSelectionCondition, listedCondition, ownFactEvidenceCondition, selectedCondition } from "./scope.ts";

export interface TimelineQuery extends TimelineFilters {
  cursor?: string | null;
  limit?: number;
  now?: Date;
}

interface GroupRow {
  gk: string;
  anchor: number;
  facts: number[];
  itemIds: string[];
  batch: string | null;
}

function filterSql(q: TimelineQuery) {
  return sql`${channelCondition(q.channel)} ${categoryCondition(q.category)} ${tagCondition(q.tag)} ${regionCondition(q.region)} ${facetCondition("tech", q.tech)} ${facetCondition("role", q.role)}`;
}

function binding(q: TimelineQuery): string {
  return queryBinding({ c: q.channel, k: q.category, t: q.tag, r: q.region ?? null, tech: q.tech ?? null, role: q.role ?? null });
}

/** The selected fact anchors are computed first. Follow-ups on another Beijing day get their own card. */
const groupedAnchors = cachedByKey(binding, (q: TimelineQuery) => queryGroupedAnchors(q, new Date()), { freshMs: 5000, maxStaleMs: 5000, maxKeys: 50 });

const BATCH_TEXT = sql`concat_ws(' ', p.title, CASE WHEN NOT p.suppress_original THEN p.original_title END, p.summary)`;
const batchCoverage = sql`CASE ${TENDER_COVERAGE.map((rule) => sql`
  WHEN p.category IN ('tenders', 'projects', 'policy', 'market')
    AND ${BATCH_TEXT} ~* ${rule.programme} AND ${BATCH_TEXT} ~* ${rule.batch} AND ${BATCH_TEXT} ~* ${rule.context}
    AND (NOT ${compositeCondition()} ${rule.relatedCompositeHeadline ? sql`OR p.title ~* ${rule.relatedCompositeHeadline}` : sql``})
    ${rule.excludedHeadline ? sql`AND concat_ws(' ', p.title, p.original_title) !~* ${rule.excludedHeadline}` : sql``}
    AND p.title !~* '开工|投运|并网|融资|签署EPC|正式运营|financial close|commissioned|groundbreaking|begins construction'
  THEN ${rule.key}::text`)} END`;

const TIMELINE_MAX_AGE_DAYS = 60;

async function queryGroupedAnchors(q: TimelineQuery, now: Date): Promise<GroupRow[]> {
  const cutoff = new Date(now.getTime() - TIMELINE_MAX_AGE_DAYS * 86_400_000);
  const rows = await sql<{ group_key: string; anchor_at: Date; fact_id: number | null; items: string[]; event_batch: string | null }[]>`
    WITH selected AS MATERIALIZED (
      SELECT p.article_id, coalesce(p.published_at, p.sort_at) AS effective_at,
        CASE WHEN ${ownFactEvidenceCondition()} AND ${foldableSelectionCondition()} THEN p.fact_id END AS fact_id,
        CASE WHEN ${foldableSelectionCondition()} THEN ${batchCoverage} END AS batch,
        CASE WHEN ${foldableSelectionCondition()} THEN p.coverage_key END AS coverage_key
      FROM publications p
      WHERE ${selectedCondition(now)} AND coalesce(p.published_at, p.timeline_at) >= ${cutoff} ${filterSql(q)}
    ), facts_or_items AS (
      SELECT fact_id, CASE WHEN fact_id IS NULL THEN article_id END AS single_id,
        min(effective_at) AS anchor_at, max(effective_at) AS latest_at, CASE WHEN count(DISTINCT batch) = 1 THEN min(batch) END AS batch,
        CASE WHEN count(DISTINCT coverage_key) = 1 THEN min(coverage_key) END AS coverage_key,
        array_agg(article_id ORDER BY article_id COLLATE "C") AS items
      FROM selected GROUP BY fact_id, CASE WHEN fact_id IS NULL THEN article_id END
    ), dated AS (
      SELECT x.*, st.id AS story_id, (anchor_at AT TIME ZONE ${BEIJING_TIMEZONE})::date AS day
      FROM facts_or_items x LEFT JOIN facts f ON f.id = x.fact_id
      LEFT JOIN stories st ON st.id = f.story_id AND st.merged_into IS NULL
    ), story_batches AS (
      SELECT story_id, day, min(batch) AS batch
      FROM dated WHERE story_id IS NOT NULL GROUP BY story_id, day HAVING count(DISTINCT batch) = 1
    ), keyed AS (
      SELECT d.*, CASE
        WHEN d.coverage_key IS NOT NULL THEN 't' || d.coverage_key
        WHEN coalesce(d.batch, b.batch) IS NOT NULL THEN 't' || coalesce(d.batch, b.batch) || ':' || d.day
        WHEN d.story_id IS NOT NULL THEN 's' || d.story_id || ':' || d.day
        WHEN d.fact_id IS NOT NULL THEN 'f' || d.fact_id ELSE 'a' || d.single_id
      END AS event_key, coalesce(split_part(d.coverage_key, ':', 1), d.batch, b.batch) AS event_batch
      FROM dated d LEFT JOIN story_batches b ON b.story_id = d.story_id AND b.day = d.day
    )
    SELECT CASE WHEN count(*) OVER (PARTITION BY event_key) = 1
          THEN CASE WHEN fact_id IS NOT NULL THEN 'f' || fact_id ELSE 'a' || single_id END
          ELSE event_key END AS group_key, CASE WHEN coverage_key IS NOT NULL THEN latest_at ELSE anchor_at END AS anchor_at, fact_id, items, event_batch
    FROM keyed`;
  const grouped = new Map<string, GroupRow>();
  for (const row of rows) {
    const anchor = row.anchor_at.getTime();
    const current = grouped.get(row.group_key);
    if (current) {
      current.anchor = current.gk.startsWith("t") && ["nsw-ldes-9", "de-grid-12400"].includes(coverageBatchKey(current.batch) ?? "") ? Math.max(current.anchor, anchor) : Math.min(current.anchor, anchor);
      if (row.fact_id !== null) current.facts.push(row.fact_id);
      current.itemIds.push(...row.items);
    } else {
      grouped.set(row.group_key, { gk: row.group_key, anchor, facts: row.fact_id === null ? [] : [row.fact_id], itemIds: row.items, batch: row.event_batch });
    }
  }
  return [...grouped.values()].sort((a, b) => b.anchor - a.anchor || (a.gk < b.gk ? 1 : a.gk > b.gk ? -1 : 0));
}

/** Counts requested Beijing days over anchors already sorted newest first. */
export function countTimelineDays(grouped: readonly { anchor: number }[], days: ReadonlySet<string>): Record<string, number> {
  const firstBelow = (bound: number) => {
    let lo = 0, hi = grouped.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (grouped[mid]!.anchor >= bound) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const counts: Record<string, number> = {};
  for (const day of days) {
    const start = beijingMidnight(day).getTime();
    const count = firstBelow(start) - firstBelow(start + 86_400_000);
    if (count) counts[day] = count;
  }
  return counts;
}

export async function loadTimeline(q: TimelineQuery): Promise<Omit<TimelineResponse, "hot">> {
  const now = q.now ?? new Date();
  const limit = Math.min(Math.max(q.limit ?? 20, 1), 40);
  const bind = binding(q);
  let after: { a: number; g: string } | null = null;
  if (q.cursor) {
    const c = decodeCursor<{ a: number; g: string; b: string }>("tl2", q.cursor);
    if (c.b !== bind || typeof c.a !== "number" || typeof c.g !== "string") throw new InvalidCursorError("cursor does not match this query");
    after = { a: c.a, g: c.g };
  }

  // A given clock (tests, replays) reads afresh.
  const grouped = q.now ? await queryGroupedAnchors(q, now) : await groupedAnchors(q);
  const start = after ? grouped.findIndex((g) => g.anchor < after!.a || (g.anchor === after!.a && g.gk < after!.g)) : 0;
  const groups = start < 0 ? [] : grouped.slice(start, start + limit + 1);
  const page = groups.slice(0, limit);
  const hasMore = groups.length > limit;
  const factIds = [...new Set(page.flatMap((g) => g.facts))];
  const itemIds = [...new Set(page.flatMap((g) => g.itemIds))];

  type Member = RepresentativeRow & {
    id: string;
    fact_id: number | null;
    fact_public_id: string | null;
    story_title: string | null;
    title: string;
    coverage_text: string;
    source_id: string;
    source_name: string;
    project: unknown;
  };
  const [members, pool] = await Promise.all([
    itemIds.length ? sql<Member[]>`
      SELECT p.article_id AS id, p.fact_id, f.public_id AS fact_public_id, st.title AS story_title,
        p.title, ${BATCH_TEXT} AS coverage_text, p.body_mode, p.score, p.timeline_at,
        p.source_id, s.name AS source_name, ${projectLeadColumn()} AS project, ${REPRESENTATIVE_COLUMNS}
      FROM publications p JOIN sources s ON s.id = p.source_id LEFT JOIN facts f ON f.id = p.fact_id
      LEFT JOIN stories st ON st.id = f.story_id AND st.merged_into IS NULL
      WHERE p.article_id IN ${sql(itemIds)} AND ${selectedCondition(now)} ${filterSql(q)}` : [],
    factIds.length ? sql<{ fact_id: number; article_id: string; source_id: string; source_name: string; title: string; coverage_text: string; project: unknown }[]>`
      SELECT fa.fact_id, p.article_id, p.source_id, s.name AS source_name, p.title, ${BATCH_TEXT} AS coverage_text, ${projectLeadColumn()} AS project
      FROM fact_articles fa JOIN publications p ON p.article_id = fa.article_id JOIN sources s ON s.id = p.source_id
      WHERE fa.fact_id IN ${sql(factIds)} AND ${evidenceCondition()} AND ${listedCondition(now)} ${filterSql(q)}
      ORDER BY p.timeline_at, p.article_id` : [],
  ]);
  const byItem = new Map(members.map((m) => [m.id, m]));
  const byFact = Map.groupBy(pool, (report) => report.fact_id);

  const planned = page.flatMap((g) => {
    const candidates = g.itemIds.flatMap((id) => byItem.get(id) ?? []);
    if (!candidates.length) return [];
    const clustered = g.gk.startsWith("s") || g.gk.startsWith("t");
    // Portfolio-level reporting goes first when a batch has both an overview and project-by-project coverage.
    const portfolio = /共计|总计|合计|总规模|[0-9]+\s*个(中标|项目)|\b(total|combined|across)\b/i;
    const batchRule = TENDER_COVERAGE.find((rule) => rule.key === g.batch);
    const overviewPattern = batchRule?.overviewHeadline;
    const namedOverview = overviewPattern ? candidates.filter((m) => overviewPattern.test(m.title)) : [];
    const overallHeadlines = g.batch ? candidates.filter((m) => portfolio.test(m.title)) : [];
    const overallCopy = g.batch ? candidates.filter((m) => portfolio.test(m.coverage_text)) : [];
    const representativeScope = [namedOverview, overallHeadlines, overallCopy, candidates].find((list) => list.length)!;
    const scaleAndTariff = representativeScope.filter(m => /\d\s*(?:MW|GW|MWh|GWh)/i.test(m.coverage_text) && /电价|出清价|tariff|clearing price/i.test(m.coverage_text));
    const rep = pickRepresentative(scaleAndTariff.length ? scaleAndTariff : representativeScope);
    const reports = g.facts.flatMap((id) => byFact.get(id) ?? []);
    const memberIds = candidates.map((m) => m.id);
    const inlineCoverage = (clustered && candidates.length > 1) || (g.batch !== null && reports.length > 1);
    const group: GroupInfo | null = !inlineCoverage && g.facts.length && rep.fact_public_id && reports.length > 1 ? {
      factId: rep.fact_public_id,
      additionalSourceCount: new Set(reports.filter((r) => r.source_id !== rep.source_id).map((r) => r.source_id)).size,
      reportCount: reports.length,
      memberIds,
    } : null;
    const coverageRows = new Map<string, CoverageReport>();
    if (inlineCoverage) {
      const addReport = (id: string, report: Pick<Member, "title" | "source_id" | "source_name" | "project" | "coverage_text">) => {
        if (id === rep.id || coverageRows.has(id)) return;
        const crossRound = batchRule?.crossRound;
        coverageRows.set(id, {
          id,
          title: formatPowerCapacity(report.title),
          source: { id: report.source_id, name: publicSourceName(report.source_name) },
          project: parseProjectLead(report.project),
          ...(crossRound?.matches.test(report.coverage_text) && { scope: crossRound.label }),
        });
      };
      for (const candidate of candidates) addReport(candidate.id, candidate);
      for (const report of reports) addReport(report.article_id, report);
    }
    const coverage = inlineCoverage ? {
      title: formatPowerCapacity(g.batch ? rep.title : rep.story_title ?? rep.title),
      memberIds,
      sources: [...new Set([...candidates.map((m) => m.source_name), ...reports.map((r) => r.source_name)].map(publicSourceName))],
      reports: [...coverageRows.values()],
    } : null;
    const key = !clustered && g.facts.length && rep.fact_public_id ? 'f:' + rep.fact_public_id : g.gk;
    return [{ key, anchorAt: new Date(g.anchor).toISOString(), id: rep.id, group, coverage }];
  });

  // Recheck scope when hydrating: a withdrawal may commit after the narrow representative read.
  const rows = new Map(planned.length ? (await sql<ItemRow[]>`
    SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE p.article_id IN ${sql(planned.map((p) => p.id))}
      AND ${selectedCondition(now)} ${filterSql(q)}`).map((row) => [row.id, row]) : []);
  const cards: TimelineCard[] = planned.flatMap(({ id, key, anchorAt, group, coverage }) => {
    const row = rows.get(id);
    if (!row) return [];
    return [{ key, anchorAt, item: toFeedItemSummary(row), group, ...(coverage ? { coverage } : {}) }];
  });

  // Day header counts for the days on this page, over the full grouped set.
  const days = new Set(page.map((g) => beijingDate(g.anchor)));
  const dayCounts = countTimelineDays(grouped, days);

  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor("tl2", { a: last.anchor, g: last.gk, b: bind }) : null;
  return { filters: { channel: q.channel, category: q.category, tag: q.tag, region: q.region ?? null, tech: q.tech ?? null, role: q.role ?? null }, cards, nextCursor, dayCounts };
}
