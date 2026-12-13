import { normalizeRegionFilter } from "@aihot/contracts/taxonomy";
import { poolCoverageKey } from "./coverage-key.ts";
// Public pool (/all) with numeric pages, and search in its two orderings.
import type { PoolResponse, TimelineFilters } from "@aihot/contracts/site";
import { normalizeCountry } from "@aihot/industry/countries";
import { findCardTagRule, UNCLASSIFIED_CARD_TAG } from "@aihot/contracts/card-tags";
import { clusterSameDayEvents } from "@aihot/contracts/dedup";
import { BEIJING_TIMEZONE, beijingDate, beijingMidnight } from "@aihot/contracts/time";
import { one, sql, type Db } from "../db.ts";
import { sharedSearch } from "../lib/cache.ts";
import {
  categoryCondition, channelCondition, facetCondition, ITEM_COLUMNS, ITEM_FROM, regionCondition, seatHolders, tagCondition, toFeedItemSummary,
  type ItemRow,
} from "./items.ts";
import { browsedCondition, listedCondition } from "./scope.ts";
import { searchPoolIds } from "./search-index.ts";
import { tagTopics, TOPICS } from "./topics.ts";

export const POOL_PAGE_SIZE = 20;
export const POOL_MAX_PAGES = 50;

export class SearchBusyError extends Error {
  readonly retryAfter: number;
  constructor(retryAfter: number) {
    super("search capacity exhausted");
    this.retryAfter = retryAfter;
  }
}

// Search capacity guard: bounded concurrency with a short queue. Overflow answers 503 + Retry-After
// instead of letting machine traffic drag list browsing down.
const MAX_CONCURRENT_SEARCHES = 4;
const MAX_QUEUED_SEARCHES = 8;
let running = 0;
const waiters: Array<() => void> = [];

export async function withSearchCapacity<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_SEARCHES) {
    if (waiters.length >= MAX_QUEUED_SEARCHES) throw new SearchBusyError(5);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.indexOf(go);
        if (i >= 0) waiters.splice(i, 1);
        reject(new SearchBusyError(5));
      }, 3000);
      const go = () => {
        clearTimeout(timer);
        resolve();
      };
      waiters.push(go);
    });
  }
  running += 1;
  try {
    return await fn(sql);
  } finally {
    running -= 1;
    waiters.shift()?.();
  }
}

/** Search terms: whitespace separated, lower-cased, LIKE metacharacters escaped. */
export function searchTerms(q: string): string[] {
  return q
    .toLowerCase()
    // "多模态RAG" means 多模态 and rag: split where Han meets a Latin word. Digits alone stay attached,
    // so "10月" is still one term rather than 10 and 月.
    .replace(/(\p{Script=Han})(?=[a-z])/gu, "$1 ")
    .replace(/([a-z][a-z0-9]*)(?=\p{Script=Han})/gu, "$1 ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((t) => t.replace(/[\\%_]/g, (m) => `\\${m}`));
}

const normalizeAlias = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The company a whole query names: a company topic's slug, full name,
 * each part of "OpenAI / ChatGPT" and its other names. Then the search also takes the articles about
 * that company (their subject tag), so "claude" finds Anthropic's news that never writes the word.
 * Only the whole query counts: "deepseek v4" stays a text search, not all of DeepSeek.
 */
function queryEntityTag(q: string): string | null {
  const want = normalizeAlias(q);
  if (!want) return null;
  const topic = TOPICS.find((t) => t.entityId && t.aliases.some((a) => normalizeAlias(a) === want));
  return topic ? `entity:${topic.entityId}` : null;
}

export interface PoolQuery extends TimelineFilters {
  q?: string | null;
  tab?: "time" | "relevance";
  page?: number;
  now?: Date;
}

// Identical searches share their read before taking search capacity.
const searchPool = sharedSearch(
  (q: PoolQuery) => JSON.stringify([q.channel, q.category, q.tag, q.region ?? null, q.tech ?? null, q.role ?? null, q.q, q.tab, q.page]),
  queryPool, (q) => !!q.q?.trim(),
);

export function loadPool(query: PoolQuery): Promise<PoolResponse> {
  return searchPool(query, query.now);
}

async function queryPool(query: PoolQuery, now: Date): Promise<PoolResponse> {
  const page = Math.min(Math.max(query.page ?? 1, 1), POOL_MAX_PAGES);
  const q = query.q?.trim() || null;
  const tab = q && query.tab === "relevance" ? "relevance" : "time";
  const terms = q ? searchTerms(q) : [];
  const entityTag = q ? queryEntityTag(q) : null;
  const facets = sql`${regionCondition(query.region)} ${facetCondition("tech", query.tech)} ${facetCondition("role", query.role)}`;
  const filters = sql`${channelCondition(query.channel)} ${categoryCondition(query.category)} ${tagCondition(query.tag)} ${facets}`;
  const checkTagInSql = Boolean(query.tag && (query.tag === UNCLASSIFIED_CARD_TAG || normalizeCountry(query.tag) || normalizeRegionFilter(query.tag) || findCardTagRule(query.tag)));
  const checkFacetsInSql = Boolean(query.tech || query.role || query.region || checkTagInSql);
  const searchFacetSql = checkTagInSql ? sql`${facets} ${tagCondition(query.tag)}` : facets;
  const offset = (page - 1) * POOL_PAGE_SIZE;
  const cap = POOL_MAX_PAGES * POOL_PAGE_SIZE;
  const today = beijingDate(now);
  const freshness = sql`(SELECT max(p.updated_at) FROM publications p WHERE p.eligible)`;

  type Metadata = { today_count: number; updated_at: Date | null; day_counts?: Record<string, number> };
  type PageRows = { rows: ItemRow[]; groups: string[][]; total: number; meta?: Metadata };

  const run = async (db: Db): Promise<PageRows> => {
    if (!q || terms.length === 0) {
      // All counts and page keys use one snapshot. Collect member arrays only for this page.
      const meta = one(await db<(Metadata & { groups: string[][]; total: number })[]>`
        WITH candidates AS MATERIALIZED (
          SELECT p.article_id, p.timeline_at, ${poolCoverageKey()} AS group_key
          FROM publications p WHERE ${browsedCondition(now)} ${filters}
        ), events AS MATERIALIZED (
          SELECT group_key, max(timeline_at) AS latest_at FROM candidates GROUP BY group_key
        ), page AS (
          SELECT group_key, latest_at FROM events ORDER BY latest_at DESC, group_key DESC
          LIMIT ${POOL_PAGE_SIZE} OFFSET ${offset}
        ), page_members AS (
          SELECT page.group_key, page.latest_at,
            array_agg(c.article_id ORDER BY c.timeline_at DESC, c.article_id DESC) AS ids
          FROM page JOIN candidates c USING (group_key) GROUP BY page.group_key, page.latest_at
        ), days AS (
          SELECT (latest_at AT TIME ZONE ${BEIJING_TIMEZONE})::date AS day, count(*) AS n
          FROM events GROUP BY day
        )
        SELECT (SELECT coalesce(jsonb_agg(ids ORDER BY latest_at DESC, group_key DESC), '[]'::jsonb) FROM page_members) AS groups,
          least(coalesce(sum(n), 0), ${cap})::int AS total,
          coalesce(sum(n) FILTER (WHERE day >= ${today}::date), 0)::int AS today_count,
          jsonb_object_agg(day::text, n) AS day_counts,
          ${freshness} AS updated_at
        FROM days`);
      const groups = meta.groups;
      const ids = groups.flat();
      const rows = ids.length ? await db<ItemRow[]>`SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
        WHERE p.article_id = ANY(${ids}::text[]) AND ${browsedCondition(now)} ${filters}` : [];
      return { rows, groups, total: meta.total, meta };
    }

    const { ids, groups, total } = await searchPoolIds(db, {
      terms,
      entityTag,
      tab,
      filters: { channel: query.channel, category: query.category, tag: checkTagInSql ? null : query.tag, region: checkFacetsInSql ? null : query.region },
      facetSql: checkFacetsInSql ? searchFacetSql : undefined,
      now,
      offset,
      limit: POOL_PAGE_SIZE,
      cap,
    });
    if (ids.length === 0) return { rows: [] as ItemRow[], groups, total };
    const hydrated = await db<ItemRow[]>`
      SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE p.article_id = ANY(${ids}::text[]) AND ${listedCondition(now)} ${filters}`;
    const byId = new Map(hydrated.map((r) => [r.id, r]));
    const rows = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return { rows, groups, total };
  };

  const { rows, groups, total, meta: browseMeta } = q ? await withSearchCapacity(run) : await run(sql);
  const meta = browseMeta ?? one(await sql<Metadata[]>`
    SELECT (SELECT count(*) FROM (SELECT DISTINCT ${poolCoverageKey()} FROM publications p
      WHERE ${browsedCondition(now)} AND p.timeline_at >= ${beijingMidnight(today)} ${filters}) grouped_today) AS today_count,
      ${freshness} AS updated_at`);

  const holders = await seatHolders(rows, now);
  const rawItems = rows.map((r) => ({
    row: r,
    summary: holders.has(r.id) ? { ...toFeedItemSummary(r), reason: null, sameEvent: holders.get(r.id)! } : toFeedItemSummary(r),
  }));
  const byId = new Map(rawItems.map(r => [r.row.id, r]));
  const clusters = groups.flatMap(ids => clusterSameDayEvents(ids.flatMap(id => byId.get(id) ?? []), (entry) => ({
    id: entry.row.id,
    day: beijingDate(entry.row.timeline_at),
    title: entry.summary.title,
    summary: entry.summary.summary,
    sourceName: entry.summary.source.name,
    factId: entry.row.fact_id, coverageKey: entry.row.coverage_key, originalTitle: entry.row.original_title,
    score: entry.summary.score,
    selected: entry.summary.selected,
  })));
  const items = clusters.map(({ primary, related }) =>
    related.length > 0
      ? {
          ...primary.summary,
          timelineAt: new Date(Math.max(primary.row.timeline_at.getTime(), ...related.map(r => r.row.timeline_at.getTime()))).toISOString(),
          relatedReports: related.map((r) => ({ id: r.summary.id, title: r.summary.title, source: r.summary.source, project: r.summary.project })),
        }
      : primary.summary,
  );
  const dayCounts = q || !items.length ? undefined : meta.day_counts;
  return {
    filters: { channel: query.channel, category: query.category, tag: query.tag, region: query.region ?? null, tech: query.tech ?? null, role: query.role ?? null, q, tab },
    items,
    tagTopics: tagTopics([...new Set(items.flatMap((i) => i.tags))]),
    page,
    pageCount: Math.min(POOL_MAX_PAGES, Math.max(1, Math.ceil(total / POOL_PAGE_SIZE))),
    total,
    todayCount: Number(meta.today_count), dayCounts,
    freshness: (meta.updated_at ?? now).toISOString(),
  };
}
