import { REGIONS, REGION_FILTER_KEYS } from "@aihot/industry/countries";
import { crossDayCoverageKey } from "@aihot/industry/coverage";
import { regionOfCountry } from "@aihot/industry/countries";
// Failure cases: a composite or mention folding into a fact; stale fact membership still folding;
// a future/withdrawn/unselected report affecting the anchor; filters choosing an anchor outside their
// own set; a later report moving a fact; equal-time standalone cards changing cursor order.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { InvalidCursorError } from "@aihot/backend/lib/cursor";
import { loadGroupReports } from "@aihot/backend/publication/groups";
import { loadPool } from "@aihot/backend/publication/pool";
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
      selected, eligible, visibility, channel, category, tags, country, region, fact_id)
      VALUES (${id}, ${sourceId}, ${analysis!.id}, ${id}, ${`https://example.org/${id}`}, ${time}, ${time}, ${time}, ${time},
        true, true, 'public', 'news', ${opts.category ?? "tenders"}, ${[prefix, ...opts.tags]}, ${opts.tags[0]}, ${opts.tags[0] === "全球" ? "全球" : regionOfCountry(opts.tags[0])}, ${opts.factId ?? null})`;
    if (opts.factId) {
      await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${opts.factId}, ${id}, 'report')`;
    }
    return id;
  };

  const eu = await add("eu", 10, { category: "tenders", tags: ["欧盟"] });
  const uk = await add("uk", 20, { category: "policy", tags: ["英国"] });
  const us = await add("us", 30, { category: "tenders", tags: ["美国"] });
  const na = await add("na", 35, { category: "projects", tags: ["加拿大"] });
  const latam = await add("latam", 40, { category: "projects", tags: ["巴西"] });
  const sa = await add("sa", 45, { category: "tenders", tags: ["智利"] });
  const me = await add("me", 50, { category: "tenders", tags: ["阿联酋"] });
  const au1 = await add("au1", 55, { category: "policy", tags: ["澳大利亚"] });
  const au2 = await add("au2", 60, { category: "tenders", tags: ["澳大利亚"] });
  const sea = await add("sea", 65, { category: "market", tags: ["新加坡"] });
  const cn = await add("cn", 68, { category: "policy", tags: ["中国"] });
  // One reading group with one UK report and one US report: region filtering keeps only matching reports.
  const grpUk = await add("grp-uk", 70, { source: prefix, category: "tenders", tags: ["英国"], factId: fact!.id });
  const grpUs = await add("grp-us", 75, { source: `${prefix}-s2`, category: "tenders", tags: ["美国"], factId: fact!.id });

  const ids = (res: Awaited<ReturnType<typeof loadTimeline>>) => res.cards.map((c) => c.item.id);
  const base = { channel: "all" as const, category: null, tag: prefix, now };

  assert.deepEqual(ids(await loadTimeline({ ...base, region: "欧洲" })), [grpUk, uk, eu]);
  assert.deepEqual(ids(await loadTimeline({ ...base, category: "tenders", region: "欧洲" })), [grpUk, eu]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "北美" })), [grpUs, na, us]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "拉美" })), [sa, latam]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "中东" })), [me]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "大洋洲" })), [au2, au1]);
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "亚太" })), [cn, sea]);

  const india = await add("india", 69, { category: "tenders", tags: ["印度"] });
  const global = await add("global", 69, { category: "tenders", tags: ["全球"] });
  assert.deepEqual(ids(await loadTimeline({ ...base, region: "南亚" })), [india]);
  for (const [country, region, expected] of [["中国", "亚太", [cn, sea]], ["印度", "南亚", [india]], ["澳大利亚", "大洋洲", [au2, au1]]] as const) {
    const byCountry = ids(await loadTimeline({ ...base, tag: country }));
    const byRegion = ids(await loadTimeline({ ...base, tag: null, region }));
    assert.deepEqual(byCountry, expected);
    assert.deepEqual(byRegion, expected);
    assert.ok(!byRegion.includes(global));
  }

  // Reading group expansion applies the same region filter.
  const euGroup = await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "欧洲" }, now);
  assert.deepEqual(euGroup?.reports.map((r) => r.id), [grpUk]);
  const usGroup = await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "北美" }, now);
  assert.deepEqual(usGroup?.reports.map((r) => r.id), [grpUs]);
  assert.equal(await loadGroupReports({ factPublicId: fact!.public_id, channel: "all", category: null, tag: prefix, region: "中东" }, now), null);

  // Cursor from one region cannot be reused for another region.
  const firstPage = await loadTimeline({ ...base, region: "欧洲", limit: 1 });
  assert.ok(firstPage.nextCursor);
  await assert.rejects(() => loadTimeline({ ...base, region: "北美", limit: 1, cursor: firstPage.nextCursor }), InvalidCursorError);
});

test("the same day's tender awards share a card even before the reports have a shared fact", async () => {
  const prefix = "award-coverage-" + tag();
  const after = new Date("2026-12-11T16:00:00Z");
  const day = new Date("2026-12-10T00:00:00Z");
  const add = async (suffix: string, title: string, summary: string, at: Date, tags: string[], selected = true, region: string | null = "大洋洲") => {
    const id = prefix + "-" + suffix;
    const url = "https://example.test/" + suffix;
    await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${id}, ${suffix}, 'rss', 'T2')`;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
      VALUES (${id}, ${id}, ${id}, ${url}, ${title}, ${at}, ${at})`;
    await sql`INSERT INTO publications (article_id, source_id, title, summary, url, discovered_at, timeline_at, sort_at, visible_after,
      selected, eligible, visibility, channel, category, tags, search_text, region)
      VALUES (${id}, ${id}, ${title}, ${summary}, ${url}, ${at}, ${at}, ${at}, ${at}, ${selected}, true, 'public', 'news', 'tenders', ${[prefix, ...tags]}, ${title + " " + summary}, ${region})`;
    return id;
  };
  const overview = await add("overview", "新南威尔士州第 9 轮长时储能授标，合计 1.29 GW / 12.3 GWh", "授标结果", day, ["澳大利亚", "长时储能"]);
  const frv = await add("frv", "FRV 获 1.2 GWh", "新州第9轮长时储能授标结果", day, ["澳大利亚", "长时储能", "业主开发商"]);
  const edify = await add("edify", "Edify 获 3.78 GWh", "NSW Tender 8 and Tender 9 long-duration energy storage awards", day, ["澳大利亚", "长时储能"]);
  const later = await add("later", "Edify 获融资", "NSW Tender 9 long-duration energy storage awards", new Date("2026-12-11T00:00:00Z"), ["澳大利亚"]);
  const other = await add("india", "印度马哈拉施特拉邦 2 GW 储能招标", "", day, [], true, "南亚");
  const national = await add("federal", "澳大利亚 CIS 第 9 轮招标结果", "新州另行开展长时储能招标", day, ["澳大利亚"]);
  await add("different-round", "新州第10轮长时储能招标", "", day, ["澳大利亚", "长时储能"]);
  await add("unselected", "未发布的第9轮结果", "新州第9轮长时储能招标", day, ["澳大利亚"], false);
  const brazilDay = new Date("2026-12-08T00:00:00Z");
  const brazil = await add("brazil", "巴西第二轮储能拍卖签约824 MW", "容量储备拍卖出清", brazilDay, ["拉美"], true, "拉美");
  const brazilAward = await add("brazil-award", "开发商获两座储能项目", "Brazil capacity reserve auction for battery storage", brazilDay, ["拉美"], true, "拉美");
  const q = { channel: "all" as const, category: null, tag: prefix, now: after };

  const full = await loadTimeline(q);
  assert.deepEqual(full.dayCounts, { "2026-12-08": 1, "2026-12-10": 4, "2026-12-11": 1 });
  const tender = full.cards.find((card) => card.item.id === overview)!;
  assert.deepEqual(new Set(tender.coverage!.reports.map((report) => report.id)), new Set([edify, frv]));
  assert.equal(tender.coverage!.reports.find((report) => report.id === edify)?.scope?.zh, "涉及第 8、9 轮");
  assert.deepEqual(new Set(tender.coverage!.sources), new Set(["overview", "frv", "edify"]));
  assert.equal(full.cards[0]?.item.id, later);
  assert.ok(full.cards.some((card) => card.item.id === national));
  assert.deepEqual(full.cards.find((card) => card.item.id === brazil)?.coverage?.reports.map((report) => report.id), [brazilAward]);
  assert.deepEqual((await loadTimeline({ ...q, region: "南亚" })).cards.map((card) => card.item.id), [other]);
  assert.deepEqual((await loadTimeline({ ...q, tech: "ldes", role: "developer" })).cards.map((card) => card.item.id), [frv]);
  const search = await loadPool({ ...q, q: "储能", region: "大洋洲", tech: "ldes", role: "developer" });
  assert.deepEqual(search.items.map((item) => item.id), [frv]);
  const first = await loadTimeline({ ...q, limit: 1 });
  const rest = await loadTimeline({ ...q, cursor: first.nextCursor });
  assert.deepEqual([...first.cards, ...rest.cards], full.cards);
});

test("timeline filters out articles older than 60 days by original publication time and sorts descending", async () => {
  const prefix = `timeline-age-${tag()}`;
  const now = new Date("2026-12-12T08:00:00Z");
  const recentPub = new Date("2026-12-10T08:00:00Z");
  const olderRecentPub = new Date("2026-11-01T08:00:00Z");
  const ancientPub = new Date("2023-03-15T08:00:00Z");
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${prefix}, ${prefix}, 'rss', 'T1')`;
  const add = async (suffix: string, publishedAt: Date, discoveredAt: Date) => {
    const id = `${prefix}-${suffix}`;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, published_at, discovered_at, timeline_at)
      VALUES (${id}, ${prefix}, ${id}, ${`https://example.org/${id}`}, ${id}, ${publishedAt}, ${discoveredAt}, ${discoveredAt})`;
    await sql`INSERT INTO publications (article_id, source_id, title, url, published_at, discovered_at, timeline_at, sort_at, visible_after,
      selected, eligible, visibility, channel, tags)
      VALUES (${id}, ${prefix}, ${id}, ${`https://example.org/${id}`}, ${publishedAt}, ${discoveredAt}, ${discoveredAt}, ${discoveredAt}, ${discoveredAt},
        true, true, 'public', 'news', ${[prefix]})`;
    return id;
  };
  const recent = await add("recent", recentPub, new Date("2026-12-11T00:00:00Z"));
  const olderRecent = await add("older-recent", olderRecentPub, new Date("2026-12-12T00:00:00Z"));
  await add("ancient", ancientPub, new Date("2026-12-12T01:00:00Z"));

  const res = await loadTimeline({ channel: "all", category: null, tag: prefix, now });
  assert.deepEqual(res.cards.map((c) => c.item.id), [recent, olderRecent]);
});

test("persisted region and cross-day event key govern both feed queries and date counts", async () => {
  const prefix = "cross-day-" + tag();
  const source = prefix;
  await sql`INSERT INTO sources (id,name,kind,tier) VALUES (${source}, ${source}, 'rss','T1')`;
  const now = new Date("2026-12-11T12:00:00Z");
  const add = async (suffix: string, title: string, day: string, region: string | null, country: string) => {
    const id = prefix + suffix;
    const time = new Date(day+"T10:00:00Z");
    await sql`INSERT INTO articles (id,source_id,identity_key,url,title,discovered_at,timeline_at) VALUES (${id},${source},${id},${"https://example.test/"+id},${title},${time},${time})`;
    await sql`INSERT INTO publications (article_id,source_id,title,summary,url,discovered_at,timeline_at,sort_at,visible_after,selected,eligible,visibility,channel,category,tags,country,region,coverage_key)
      VALUES (${id},${source},${title},${title},${"https://example.test/"+id},${time},${time},${time},${time},true,true,'public','news','projects',${[prefix]},${country},${region},${crossDayCoverageKey({title,day})})`;
    return id;
  };
  const first = await add("old","德国 12.4 GW 储能并网数据","2026-12-01","欧洲","全球");
  const follow = await add("new","德国 12,400 MW 储能并网申请","2026-12-09","欧洲","澳大利亚");
  const global = await add("global","全球电池包价格调查","2026-12-10","全球","全球");
  const f = {channel:"all" as const,category:null,tag:prefix,region:"欧洲" as const,now};
  const timeline = await loadTimeline(f);
  assert.equal(timeline.cards.length,1);
  assert.equal(timeline.cards[0]!.item.region,"欧洲");
  assert.ok(timeline.cards[0]!.coverage?.reports.some(r=>r.id===first || r.id===follow));
  assert.deepEqual(timeline.dayCounts,{"2026-12-09":1});
  const pool = await loadPool(f);
  assert.equal(pool.total,1);
  assert.equal(pool.items.length,1);
  assert.equal(pool.items[0]!.region,"欧洲");
  assert.equal(pool.items[0]!.relatedReports?.length,1);
  assert.ok(!pool.items.some(i=>i.id===global));
  assert.equal((await loadPool({...f,region:"大洋洲"})).total,0);
  const samples = [
    [REGIONS.NORTH_AMERICA, "美国 BAAJA 法案", "美国"],
    [REGIONS.LATIN_AMERICA, "巴西 LRCAP 容量拍卖", "巴西"],
    [REGIONS.MIDDLE_EAST, "DEWA 第七期光储招标", "阿联酋"],
    [REGIONS.AFRICA, "南非储能项目融资", "南非"],
    [REGIONS.APAC, "国家发改委并网新规", "中国"],
    [REGIONS.SOUTH_ASIA, "MERC 储能招标", "印度"],
    [REGIONS.OCEANIA, "新南威尔士第9轮长时储能招标", "澳大利亚"],
    [REGIONS.OCEANIA, "澳大利亚 CIS 招标", "澳大利亚"],
  ] as const;
  const expected = new Map<string, string[]>();
  for (const [i,[region,title,country]] of samples.entries()) {
    const id = await add("region-"+i,title,"2026-12-10",region,country);
    expected.set(region,[...(expected.get(region) ?? []),id]);
  }
  for (const region of REGION_FILTER_KEYS) {
    const t = await loadTimeline({...f,region});
    const p = await loadPool({...f,region});
    assert.ok(t.cards.length > 0 && p.items.length > 0);
    assert.ok(t.cards.every(c=>c.item.region===region));
    assert.ok(p.items.every(i=>i.region===region));
    assert.equal(t.cards.length,p.total);
    assert.equal(Object.values(t.dayCounts).reduce((a,b)=>a+b,0),p.total);
    if (region!==REGIONS.EUROPE) {
      assert.deepEqual(t.cards.map(c=>c.item.id).sort(),expected.get(region)!.sort());
      assert.deepEqual(p.items.map(i=>i.id).sort(),expected.get(region)!.sort());
    }
  }

});
