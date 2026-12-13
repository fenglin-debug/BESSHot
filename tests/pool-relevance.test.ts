// Relevance rewrites must keep every term mandatory across direct/body fields, retain the
// title and whole-company boosts, deduplicate company/text matches, and preserve filters,
// release scope, literal LIKE characters, tie ordering and empty-page totals.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { loadPool, searchTerms } from "@aihot/backend/publication/pool";
import { v1Items } from "@aihot/backend/publication/v1";
import type { CategoryKey } from "@aihot/contracts/taxonomy";

const T = `relevance-${tag()}`;
const now = new Date("2026-01-01T12:00:00Z");
const id = (suffix: string) => `${T}-${suffix}`;
const query = (q: string) => ({ channel: "all" as const, category: null, tag: null, tab: "relevance" as const, q, now });
after(closeDb);
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${T}, ${T}, 'rss', 'T1')`;
});

async function add(suffix: string, direct: string, body: string, options: {
  title?: string; age?: number; channel?: "news" | "x"; category?: CategoryKey; tags?: string[];
  visibility?: string; eligible?: boolean; future?: boolean; noSearchRow?: boolean;
  summary?: string; originalTitle?: string; suppressOriginal?: boolean; country?: string; region?: string;
} = {}) {
  const at = new Date(+now - (options.age ?? 60) * 1000);
  await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
    VALUES (${id(suffix)}, ${T}, ${id(suffix)}, ${`https://example.org/${id(suffix)}`}, ${options.title ?? "neutral"}, ${at}, ${at})`;
  await sql`INSERT INTO publications (article_id, title, original_title, summary, suppress_original, source_id, channel, category, tags, url, discovered_at, timeline_at, sort_at,
    selected, eligible, visibility, visible_after, search_text, country, region)
    VALUES (${id(suffix)}, ${options.title ?? "neutral"}, ${options.originalTitle ?? null}, ${options.summary ?? null}, ${options.suppressOriginal ?? false},
      ${T}, ${options.channel ?? "news"}, ${options.category ?? "policy"}, ${options.tags ?? []},
      ${`https://example.org/${id(suffix)}`}, ${at}, ${at}, ${at}, ${options.future ?? false}, ${options.eligible ?? true},
      ${options.visibility ?? "public"}, ${options.future ? new Date(+now + 60_000) : at}, ${direct}, ${options.country ?? null}, ${options.region ?? null})`;
  if (!options.noSearchRow) await sql`INSERT INTO pool_search (article_id, direct, body) VALUES (${id(suffix)}, ${direct}, ${body})`;
}

test("short and multi-term relevance keep cross-field AND and deterministic score ties", async () => {
  await add("title", "zx qy", "zx qy", { title: "ZX QY", age: 100 });
  await add("cross-a", "zx", "qy", { age: 50 });
  await add("cross-z", "zx", "qy", { age: 50 });
  await add("body", "", "zx qy", { age: 1 });
  await add("partial", "zx", "zx", { age: 10 });
  await add("withdrawn", "zx qy", "zx qy", { visibility: "withdrawn" });
  await add("future", "zx qy", "zx qy", { future: true });
  await add("ineligible", "zx qy", "zx qy", { eligible: false });
  const multi = await loadPool(query("zx qy"));
  assert.deepEqual(multi.items.map(item => item.id), ["title", "cross-z", "cross-a", "body"].map(id));
  assert.equal(multi.total, 4);
  const single = await loadPool(query("zx"));
  assert.deepEqual(single.items.map(item => item.id), ["title", "partial", "cross-z", "cross-a", "body"].map(id));
  const beyond = await loadPool({ ...query("zx qy"), page: 2 });
  assert.deepEqual([beyond.items, beyond.total, beyond.pageCount], [[], 4, 1]);
});

test("company relevance retains tag-only candidates, boosts and unique totals", async () => {
  await add("company-both", "catl", "catl", { title: "CATL", tags: ["entity:catl"], age: 100 });
  await add("company-tag", "", "", { tags: ["entity:catl"], noSearchRow: true, age: 1 });
  await add("company-text", "catl qy", "catl", { title: "CATL", age: 60 });
  await add("company-low", "catl", "", { age: 1 });
  await add("company-withdrawn", "catl", "catl", { tags: ["entity:catl"], visibility: "withdrawn" });
  const company = await loadPool(query("CATL"));
  assert.deepEqual(company.items.map(item => item.id), ["company-both", "company-tag", "company-text", "company-low"].map(id));
  assert.equal(company.total, 4, "the text-and-tag candidate counts once");
  const multi = await loadPool(query("catl qy"));
  assert.deepEqual(multi.items.map(item => item.id), [id("company-text")], "only the whole company alias expands the candidates");
});

test("relevance retains combined filters and literal LIKE characters", async () => {
  await add("filtered", "uv", "uv", { channel: "x", category: "tenders", tags: [T] });
  await add("wrong-channel", "uv", "uv", { category: "tenders", tags: [T] });
  await add("wrong-category", "uv", "uv", { channel: "x", tags: [T] });
  await add("wrong-tag", "uv", "uv", { channel: "x", category: "tenders" });
  const filtered = await loadPool({ ...query("uv"), channel: "x", category: "tenders", tag: T });
  assert.deepEqual(filtered.items.map(item => item.id), [id("filtered")]);
  await add("literal", "qx%_\\z", "");
  await add("wildcard-lookalike", "qx-anything-z", "");
  assert.deepEqual((await loadPool(query("qx%_\\z"))).items.map(item => item.id), [id("literal")]);
});

test("search terms split where Han meets a Latin word, not before digits", () => {
  assert.deepEqual(searchTerms("多模态RAG"), ["多模态", "rag"]);
  assert.deepEqual(searchTerms("claude code更新 gpt-5 deepseek v4"), ["claude", "code", "更新", "gpt-5", "deepseek", "v4"]);
  assert.deepEqual(searchTerms("v4版本"), ["v4", "版本"]);
  assert.deepEqual(searchTerms("10月"), ["10月"]);
});

test("published card keys select the same evidence in browsing and both search orders", async () => {
  const token = "card-filter-token";
  const fixtures: Array<[string, string, CategoryKey, string, string[]?]> = [
    ["permit", "项目取得开发许可并获批", "projects", "获批", ["并网"]],
    ["connected", "电池储能项目成功并网", "projects", "并网"],
    ["fire-test", "储能舱通过80小时火灾测试", "tech", "技术产品", ["长时储能"]],
    ["eight-hr", "该电池储能平台可持续放电8小时", "tech", "8h+ 长时"],
    ["lithium", "新型LFP电芯产品发布", "tech", "锂电"],
    ["product", "发布工商业储能新品", "tech", "技术产品"],
    ["supply", "两家公司签署供货框架协议", "supply-chain", "供货"],
  ];
  for (const [suffix, title, category, , tags] of fixtures) await add(suffix, token, "", { title, category, tags });
  await add("private-evidence", token, "", {
    title: "产品说明", category: "tech", originalTitle: "Lithium-ion product", suppressOriginal: true,
  });

  const unfiltered = await loadPool(query(token));
  for (const [suffix, , , expected] of fixtures) {
    const item = unfiltered.items.find(row => row.id === id(suffix));
    assert.ok(item, suffix);
    const cardKey = item.cardTagKeys?.find(key => key.tag === expected);
    assert.ok(cardKey, expected);
    const filter = cardKey.category ? { category: cardKey.category, tag: null } : { category: null, tag: cardKey.tag };
    for (const tab of ["time", "relevance"] as const) {
      const result = await loadPool({ ...query(token), ...filter, tab });
      assert.ok(result.items.some(row => row.id === item.id), `${expected}: ${tab}`);
      if (expected === "8h+ 长时") assert.deepEqual(result.items.map(row => row.id), [id("eight-hr")]);
      if (expected === "并网") assert.deepEqual(result.items.map(row => row.id), [id("connected")]);
      if (expected === "锂电") assert.deepEqual(result.items.map(row => row.id), [id("lithium")]);
    }
    const browse = await loadPool({ ...query(""), ...filter });
    assert.ok(browse.items.some(row => row.id === item.id), expected);
  }
});

test("public search needs a plain Latin term to start a word in the body", async () => {
  await add("kv-word", "", "a kv pipeline");
  await add("kv-han", "", "多模态kv系统");
  await add("kv-inside", "", "an mkv file");
  await add("kv-direct", "mkv", "");
  const result = await v1Items({ mode: "all", window: "24h", by: "timeline", category: null, q: "kv", limit: 40, cursor: null }, now);
  assert.deepEqual(result.items.map(item => item.id).sort(), ["kv-direct", "kv-han", "kv-word"].map(id).sort());
});

test("equal relevance ranks a seated selected item, then the higher score, then the newest", async () => {
  await add("tie-new", "wq", "", { age: 1 });
  await add("tie-score", "wq", "", { age: 30 });
  await add("tie-selected", "wq", "", { age: 50 });
  await add("tie-unseated", "wq", "", { age: 40 });
  await sql`UPDATE publications SET score = 80 WHERE article_id = ${id("tie-score")}`;
  await sql`UPDATE publications SET selected = true, score = 10 WHERE article_id = ${id("tie-selected")}`;
  await sql`UPDATE publications SET selected = true, seat = false, score = 5 WHERE article_id = ${id("tie-unseated")}`;
  const result = await loadPool(query("wq"));
  assert.deepEqual(result.items.map(item => item.id), ["tie-selected", "tie-score", "tie-unseated", "tie-new"].map(id));
  assert.equal(result.total, 4);
});

test("pool browse, time search, and relevance search filter by region and compose with category", async () => {
  const token = `regtok-${tag()}`;
  await add("reg-eu", `${token} europe tender`, `${token} europe body`, { category: "tenders", tags: [T], country: "德国", region: "欧洲", age: 40 });
  await add("reg-uk", `${token} uk policy`, `${token} uk body`, { category: "policy", tags: [T], country: "英国", region: "欧洲", age: 30 });
  await add("reg-sa", `${token} latam tender`, `${token} latam body`, { category: "tenders", tags: [T], country: "巴西", region: "拉美", age: 20 });
  await add("reg-au", `${token} au tender`, `${token} au body`, { category: "tenders", tags: [T], country: "澳大利亚", region: "大洋洲", age: 10 });
  await add("reg-legacy", `${token} unclear location`, "", { category: "tenders", tags: [T, "欧洲"], age: 10 });

  // SQL browse path (no q)
  const euBrowse = await loadPool({ channel: "all", category: null, tag: T, region: "欧洲", now });
  assert.deepEqual(euBrowse.items.map((i) => i.id), [id("reg-uk"), id("reg-eu")]);
  assert.equal(euBrowse.total, 2);
  assert.equal(euBrowse.filters.region, "欧洲");

  const euTenders = await loadPool({ channel: "all", category: "tenders", tag: T, region: "欧洲", now });
  assert.deepEqual(euTenders.items.map((i) => i.id), [id("reg-eu")]);
  assert.equal(euTenders.total, 1);

  // In-memory search-index path (both time and relevance tabs)
  for (const tab of ["time", "relevance"] as const) {
    const euSearch = await loadPool({ channel: "all", category: null, tag: T, region: "欧洲", q: token, tab, now });
    assert.deepEqual(new Set(euSearch.items.map((i) => i.id)), new Set([id("reg-eu"), id("reg-uk")]), tab);
    assert.equal(euSearch.total, 2, tab);

    const saSearch = await loadPool({ channel: "all", category: "tenders", tag: T, region: "拉美", q: token, tab, now });
    assert.deepEqual(saSearch.items.map((i) => i.id), [id("reg-sa")], tab);
    assert.equal(saSearch.total, 1, tab);

    const auSearch = await loadPool({ channel: "all", category: null, tag: T, region: "大洋洲", q: token, tab, now });
    assert.deepEqual(auSearch.items.map((i) => i.id), [id("reg-au")], tab);
    const apacSearch = await loadPool({ channel: "all", category: null, tag: T, region: "亚太", q: token, tab, now });
    assert.deepEqual(apacSearch.items, [], tab);
  }
});
