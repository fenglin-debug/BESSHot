// Failure cases: a composite or mention folding into a fact; stale fact membership still folding;
// a future/withdrawn/unselected report affecting the anchor; filters choosing an anchor outside their
// own set; a later report moving a fact; equal-time standalone cards changing cursor order.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { InvalidCursorError } from "@aihot/backend/lib/cursor";
import { loadGroupReports } from "@aihot/backend/publication/groups";
import { loadTimeline } from "@aihot/backend/publication/timeline";

after(closeDb);

test("timeline grouping preserves evidence scope and filter-local anchors", async () => {
  const prefix = `timeline-scope-${tag()}`;
  const at = new Date("2026-01-01T00:00:00Z");
  const now = new Date(+at + 100_000);
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${prefix}, ${prefix}, 'rss', 'T1')`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, title) VALUES (${prefix}, ${prefix}) RETURNING id`;
  const add = async (suffix: string, seconds: number, options: { role?: string; scope?: string; channel?: string; visibility?: string; selected?: boolean; future?: boolean; missing?: boolean; standalone?: boolean } = {}) => {
    const id = `${prefix}-${suffix}`;
    const time = new Date(+at + seconds * 1000);
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
      VALUES (${id}, ${prefix}, ${id}, ${`https://example.org/${id}`}, ${id}, ${time}, ${time})`;
    const [analysis] = await sql<{ id: number }[]>`INSERT INTO analyses (article_id, input_revision, origin, output)
      VALUES (${id}, 1, 'rule', ${sql.json(options.scope ? { scope: options.scope } : {})}) RETURNING id`;
    await sql`INSERT INTO publications (article_id, source_id, analysis_id, title, url, discovered_at, timeline_at, sort_at, visible_after,
      selected, eligible, visibility, channel, tags, fact_id)
      VALUES (${id}, ${prefix}, ${analysis!.id}, ${id}, ${`https://example.org/${id}`}, ${time}, ${time}, ${time}, ${options.future ? new Date(+now + 1) : time},
        ${options.selected ?? true}, true, ${options.visibility ?? "public"}, ${options.channel ?? "news"}, ${[prefix]}, ${options.standalone ? null : fact!.id})`;
    if (!options.missing && !options.standalone) await sql`INSERT INTO fact_articles (fact_id, article_id, role)
      VALUES (${fact!.id}, ${id}, ${options.role ?? "report"})`;
    return id;
  };
  await add("old-report", 0);
  await add("x-report", 10, { channel: "x" });
  const standalone = [
    await add("composite", 20, { scope: "composite" }),
    await add("mention", 30, { role: "mention" }),
    await add("removed", 40, { missing: true }),
    await add("standalone-a", 50, { standalone: true }),
    await add("standalone-z", 50, { standalone: true }),
  ];
  await add("future", -50, { future: true });
  await add("withdrawn", -40, { visibility: "withdrawn" });
  await add("unselected", -30, { selected: false });
  const filters = { channel: "all" as const, category: null, tag: prefix, now };
  const full = await loadTimeline(filters);
  assert.deepEqual(full.cards.map(card => card.key), [...standalone.reverse().map(id => `a${id}`), `f:${prefix}`]);
  assert.equal(full.cards.at(-1)!.anchorAt, at.toISOString());
  assert.deepEqual(new Set(full.cards.at(-1)!.group!.memberIds), new Set([`${prefix}-old-report`, `${prefix}-x-report`]));
  const filtered = await loadTimeline({ ...filters, channel: "x" });
  assert.deepEqual(filtered.cards.map(card => [card.key, card.anchorAt]), [[`f:${prefix}`, new Date(+at + 10_000).toISOString()]]);
  const news = await loadTimeline({ ...filters, channel: "news" });
  assert.deepEqual(news.cards.find(card => card.key === `f:${prefix}`)!.group!.memberIds, [`${prefix}-old-report`]);
  const paged = [];
  let cursor: string | null = null;
  do {
    const page = await loadTimeline({ ...filters, cursor, limit: 2 });
    paged.push(...page.cards);
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(JSON.stringify(paged), JSON.stringify(full.cards));
});

test("timeline and reading groups filter consistently by region tag mappings and compose with category", async () => {
  const prefix = `timeline-region-${tag()}`;
  const at = new Date("2026-01-02T00:00:00Z");
  const now = new Date(+at + 100_000);
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${prefix}, ${prefix}, 'rss', 'T1'), (${`${prefix}-s2`}, ${`${prefix}-s2`}, 'rss', 'T2')`;
  const [fact] = await sql<{ id: number; public_id: string }[]>`INSERT INTO facts (public_id, title) VALUES (${prefix}, ${prefix}) RETURNING id, public_id`;
  const add = async (suffix: string, seconds: number, opts: { source?: string; category?: string; tags: string[]; factId?: number | null }) => {
    const id = `${prefix}-${suffix}`;
    const time = new Date(+at + seconds * 1000);
    const sourceId = opts.source ?? prefix;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
      VALUES (${id}, ${sourceId}, ${id}, ${`https://example.org/${id}`}, ${id}, ${time}, ${time})`;
    const [analysis] = await sql<{ id: number }[]>`INSERT INTO analyses (article_id, input_revision, origin, output)
      VALUES (${id}, 1, 'rule', ${sql.json({})}) RETURNING id`;
    await sql`INSERT INTO publications (article_id, source_id, analysis_id, title, url, discovered_at, timeline_at, sort_at, visible_after,
      selected, eligible, visibility, channel, category, tags, fact_id)
      VALUES (${id}, ${sourceId}, ${analysis!.id}, ${id}, ${`https://example.org/${id}`}, ${time}, ${time}, ${time}, ${time},
        true, true, 'public', 'news', ${opts.category ?? "tenders"}, ${[prefix, ...opts.tags]}, ${opts.factId ?? null})`;
    if (opts.factId) {
      await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${opts.factId}, ${id}, 'report')`;
    }
    return id;
  };

  const eu = await add("eu", 10, { category: "tenders", tags: ["欧洲"] });
  const uk = await add("uk", 20, { category: "policy", tags: ["英国"] });
  const us = await add("us", 30, { category: "tenders", tags: ["美国"] });
  const na = await add("na", 35, { category: "projects", tags: ["北美"] });
  const latam = await add("latam", 40, { category: "projects", tags: ["拉美"] });
  const sa = await add("sa", 45, { category: "tenders", tags: ["南美"] });
  const me = await add("me", 50, { category: "tenders", tags: ["中东"] });
  const au1 = await add("au1", 55, { category: "policy", tags: ["澳大利亚"] });
  const au2 = await add("au2", 60, { category: "tenders", tags: ["澳洲"] });
  const sea = await add("sea", 65, { category: "market", tags: ["东南亚"] });
  // One reading group with one UK report and one US report: region filtering keeps only matching reports.
  const grpUk = await add("grp-uk", 70, { source: prefix, category: "tenders", tags: ["英国"], factId: fact!.id });
  const grpUs = await add("grp-us", 75, { source: `${prefix}-s2`, category: "tenders", tags: ["美国"], factId: fact!.id });

  const ids = (res: Awaited<ReturnType<typeof loadTimeline>>) => res.cards.map((c) => c.item.id);
  const base = { channel: "all" as const, category: null, tag: prefix, now };

  assert.deepEqual(ids(await loadTimeline({ ...base, region: "europe" })), [grpUk, uk, eu]);
  assert.deepEqual(ids(await loadTimeline({ ...base, category: "tenders", region: "europe" })), [grpUk, eu]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "north-america" })), [grpUs, na, us]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "south-america" })), [sa, latam]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "middle-east" })), [me]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "australia" })), [au2, au1]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "southeast-asia" })), [sea]);

  // Reading group expansion applies the same region filter.
  const euGroup = await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "europe" }, now);
  assert.deepEqual(euGroup?.reports.map((r) => r.id), [grpUk]);
  const usGroup = await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "north-america" }, now);
  assert.deepEqual(usGroup?.reports.map((r) => r.id), [grpUs]);
  assert.equal(await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "middle-east" }, now), null);

  // Cursor from one region cannot be reused for another region.
  const firstPage = await loadTimeline({ ...base, region: "europe", limit: 1 });
  assert.ok(firstPage.nextCursor);
  await assert.rejects(() => loadTimeline({ ...base, region: "north-america", limit: 1, cursor: firstPage.nextCursor }), InvalidCursorError);
});
