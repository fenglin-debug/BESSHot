import { professionalComment } from "@aihot/industry/insights";
import { crossDayCoverageKey } from "@aihot/industry/coverage";
import { classifyGeography } from "@aihot/contracts/card-tags";
import { formatPowerCapacity } from "@aihot/contracts/units";
import { COUNTRIES, COUNTRY_TO_REGION, regionFilterTags, regionOfCountry } from "@aihot/contracts/taxonomy";
import assert from "node:assert/strict";
import { test } from "node:test";
import { looksZh, prefilterUser, understandUser } from "@aihot/backend/editorial/writing";
import { buildMaterial, buildScoreInput, normalizeAnalysis, normalizeStructure, scoresSelect, StructureSchema, type AnalyzeInputArticle } from "@aihot/backend/editorial/analyze";
import { groundProjectLead } from "@aihot/backend/editorial/project-lead";
import { isChineseBody, exportTranslation } from "@aihot/backend/publication/items";
import { stripTags } from "@aihot/backend/lib/text";
import { displayTag } from "@aihot/contracts/taxonomy";
import { extractCardTags } from "@aihot/contracts/card-tags";
import { clusterSameDayEvents } from "@aihot/contracts/dedup";

// Regression coverage for HTML attributes that contain `>` in real source pages.
test("stripTags ignores > inside quoted HTML attributes", () => {
  assert.equal(
    stripTags('<a title="Platforms > Xbox [11,780 articles]" href="/xbox">Xbox</a>'),
    "Xbox",
  );
  assert.equal(stripTags("<a title='Platforms > Xbox' href='/xbox'>A > B</a>"), "A > B");
  assert.equal(stripTags(`<a title = "don't > do" href = '/xbox'>Xbox</a>`), "Xbox");
  assert.equal(stripTags(`<a\ttitle\n=\f"Platforms > Xbox" href='/xbox'>Xbox</a>`), "Xbox");
});

test("stripTags does not pair quotes inside unquoted attribute values", () => {
  assert.equal(stripTags("<a title=don't>Xbox</a><p>next paragraph</p>"), "Xbox next paragraph");
  assert.equal(stripTags("<a title=don't>Xbox</a><p title=it's>next paragraph</p>"), "Xbox next paragraph");
  assert.equal(stripTags(`<a data-note=a='b title="Platforms > Xbox">Xbox</a>`), "Xbox");
});

test("stripTags keeps existing comment handling without swallowing following text", () => {
  for (const comment of ["<!-- note -->", "<!-->", "<!--->", "<!-- note --!>", "<!-- don't -->"]) {
    assert.equal(stripTags(`${comment}<p>visible article</p>`), "visible article");
  }
});

test("a comment that holds a tag ends at its own close, and its tail is not text", () => {
  // A feed escapes the markup it means to keep out of the page: the comment carries an image, so its body has a `>`.
  assert.equal(stripTags('<!-- <img src="a"> -->hello'), "hello");
  assert.equal(stripTags('<p>x</p><!-- <img src="a"> --><p>y</p>'), "x y");
  // A comment that never closes keeps the old first-`>` behavior, so its tail still shows.
  assert.equal(stripTags("a<!-- b > c"), "a c");
  // The other close a comment may carry: `--!>` ends it too, even with a tag before it.
  assert.equal(stripTags("<!-- a > b --!>tail"), "tail");
  // An empty comment closes at once, so a later comment's close does not take the text between them.
  assert.equal(stripTags("<!-->abc<!-- c -->d"), "abc d");
  assert.equal(stripTags("<!--->abc<!-- c -->d"), "abc d");
  // Each comment's close is found in one pass, so a long page of comments is not read again per comment.
  const page = Array.from({ length: 5000 }, (_, i) => `<!-- wp:paragraph --><p>Paragraph ${i}.</p><!-- /wp:paragraph -->`).join("");
  const begun = performance.now();
  assert.equal(stripTags(page).split(" ").length, 10000);
  assert.ok(performance.now() - begun < 500, "comments are stripped in one pass");
  // Comments that never close are not searched to the end again one by one either.
  const unclosed = Array.from({ length: 5000 }, (_, i) => `<!-- <img src="${i}.png"> caption ${i}`).join(" ");
  const started = performance.now();
  assert.equal(stripTags(unclosed).split(" ").length, 10000);
  assert.ok(performance.now() - started < 500, "unclosed comments are stripped in one pass");
});

test("stripTags preserves existing spacing, entities, and hidden-content handling", () => {
  assert.equal(stripTags("<p>one</p><p>two</p>"), "one two");
  assert.equal(stripTags("a<br>b"), "a b");
  assert.equal(stripTags("<script>hidden</script><style>hidden</style><noscript>hidden</noscript>visible"), "visible");
  assert.equal(stripTags("&nbsp;&amp; &lt;code&gt; &quot;text&quot; &#39;one&apos;"), '& <code> "text" \'one\'');
});

test("stripTags keeps existing handling of incomplete tags and unclosed attribute quotes", () => {
  assert.equal(stripTags('text <a title="unfinished'), 'text <a title="unfinished');
  assert.equal(stripTags('text <a title="unfinished>visible'), "text");
  assert.equal(stripTags('<a ="unfinished>y">tail'), 'y">tail');
});

// Feeds escape text twice, so a title arrives as "AI&#8217;s leaders" and code as "mtime:&amp;lt;7d":
// character references are text too, and the text meant is what a reader expects.
test("stripTags decodes character references, also when a feed escaped them twice", () => {
  assert.equal(stripTags("AI&#8217;s leaders, AT&#038;T &#x2014; done&#8230;"), "AI’s leaders, AT&T — done…");
  assert.equal(stripTags("AI&amp;#8217;s &amp;lt;7d&gt;"), "AI’s <7d>");
  assert.equal(stripTags("Gemini &mdash; &ldquo;fast&rdquo; &amp;hellip; caf&eacute; 5&times;"), "Gemini — “fast” … café 5×");
  // Only references that end in a semicolon: an address keeps "&copy=" and an unknown name stays as written.
  assert.equal(stripTags("?a=1&copy=2 &unknown; AT&T"), "?a=1&copy=2 &unknown; AT&T");
});

test("writing and public reading agree about Chinese, including Japanese with kanji", () => {
  for (const body_text of ["新しい人工知能モデルを公開しました。", "人工知能 모델을 공개했습니다."]) {
    assert.equal(looksZh(body_text), false);
    for (const language of [null, "ja", "ko"]) {
      assert.equal(isChineseBody({ language, body_text }), false);
      assert.equal(exportTranslation({ language, body_text, tr_html: "<p>发布了新模型。</p>", tr_complete: true }), "<p>发布了新模型。</p>");
    }
  }
  assert.equal(isChineseBody({ language: "ja", body_text: "人工知能研究開発" }), false);
  assert.equal(isChineseBody({ language: null, body_text: "新的人工智能模型发布了。" }), true);
  assert.equal(isChineseBody({ language: "zh-Hans", body_text: "API" }), true);
  assert.equal(isChineseBody({ language: "en", body_text: "An English article quoting 人工智能." }), false);
});

// Issue #478: an English body that merely links to 「简体中文」 was read as Chinese, so its translation was
// skipped and no exit showed one. Long texts need a real share of Han; short strings keep the presence test.
test("a few Han characters in a long English body do not make it Chinese", () => {
  const english = "Let AI use your phone, fully offline. ".repeat(400);
  for (const body_text of [english + "简体中文", "This article has been translated to Chinese 简体中文. " + english]) {
    assert.equal(isChineseBody({ language: null, body_text }), false);
    assert.equal(exportTranslation({ language: null, body_text, tr_html: "<p>译文</p>", tr_complete: true }), "<p>译文</p>");
  }
  assert.equal(isChineseBody({ language: null, body_text: "这是一段真正用中文写成的长正文，讲的是模型与智能体。".repeat(120) }), true);
  // Chinese news full of product names and a link is about a quarter Han, and is still Chinese.
  const news = "10 月 1 日消息，昨日推送 26H2 更新后，微软在官网公布了 Windows 11 ISO 下载镜像，支持全新安装与升级。下载地址：https://www.microsoft.com/en-us/software-download/windows11?utm_source=feed&utm_medium=rss 。Microsoft Windows Insider Program 同步更新 Release Preview Channel。";
  assert.equal(isChineseBody({ language: null, body_text: news.repeat(2) }), true);
  assert.equal(isChineseBody({ language: "en", body_text: "这是一段真正用中文写成的长正文。".repeat(120) }), false);
  assert.equal(isChineseBody({ language: "zh", body_text: english }), true);
  assert.equal(isChineseBody({ language: null, body_text: "これはテストの文章です。".repeat(300) }), false);
  assert.equal(looksZh("BLA 开源发布"), true);
  assert.equal(looksZh("Hello 世界"), true);
});

test("displayTag maps configured display labels and keeps ordinary tags", async () => {
  const { TAG_DISPLAY } = await import("@aihot/industry/taxonomy");
  for (const [raw, shown] of Object.entries(TAG_DISPLAY)) {
    assert.equal(displayTag(raw), shown);
  }
  assert.equal(displayTag("CATL"), "CATL");
});

test("formatPowerCapacity normalizes thousands separators, spaces, and paired slashes without touching URLs", () => {
  assert.equal(formatPowerCapacity("新南威尔士州第9轮授标1288MW/12302MWh"), "新南威尔士州第9轮授标1,288 MW / 12,302 MWh");
  assert.equal(formatPowerCapacity("总规模7.1GW，含1000MW独立储能与824.24MW项目"), "总规模7.1 GW，含1,000 MW独立储能与824.24 MW项目");
  assert.equal(formatPowerCapacity("1,288 MW / 12,302 MWh 已规范化"), "1,288 MW / 12,302 MWh 已规范化");
  assert.equal(formatPowerCapacity("详情见 https://example.org/1288MW-project 报道"), "详情见 https://example.org/1288MW-project 报道");
});

test("extractCardTags returns 1 required country/market, optional tech route, and 1 event/duration anchor (max 3)", () => {
  assert.deepEqual(
    extractCardTags({
      title: "新南威尔士州第 9 轮 8 小时液流电池长时储能招标授标", region: "大洋洲",
      summary: "合计 1,288 MW / 12,302 MWh",
      category: "tenders",
      tags: ["招标采购", "澳大利亚", "长时储能", "液流电池"],
    }).map((t) => t.label),
    ["大洋洲", "液流", "8h+ 长时"],
  );
  assert.deepEqual(
    extractCardTags({
      title: "德国储能项目完成 2 亿欧元融资", region: "欧洲",
      summary: "用于电网侧电池储能建设",
      category: "market",
      tags: ["市场融资", "欧洲"],
    }).map((t) => t.label),
    ["欧洲", "融资"],
  );
  assert.deepEqual(
    extractCardTags({
      title: "阿联酋 400 MW 磷酸铁锂储能电站正式投运", region: "中东",
      summary: "",
      category: "projects",
      tags: ["项目进展", "中东", "锂电BESS"],
    }).map((t) => t.label),
    ["中东", "锂电", "投运"],
  );
  // Media outlet country ("pv magazine Australia") must not override the project/policy country ("韩国").
  assert.deepEqual(
    extractCardTags({
      title: "KEPCO 推进韩国电网侧储能并网升级", region: "亚太",
      summary: "据 pv magazine Australia 报道，韩国电力公司（KEPCO）将在本地部署新一批储能系统。",
      category: "projects",
      tags: ["项目进展", "澳大利亚"],
    }).map((t) => t.label),
    ["亚太", "接网安排"],
  );
});

test("card tags distinguish approvals, launches, agreements and discharge from nearby context", () => {
  const tags = (title: string, category: string, summary?: string) => extractCardTags({ title, category, summary }).slice(1).map(t => t.tag);
  assert.deepEqual(tags("意大利批准26个储能项目", "projects"), ["获批"]);
  assert.deepEqual(tags("Fox ESS 发布 Avocado 户储产品", "tech"), ["技术产品"]);
  assert.deepEqual(tags("Fluence 与亿纬签署 206 GWh 电池供货框架协议", "supply-chain"), ["供货"]);
  assert.deepEqual(tags("构网型BESS通过80小时子阵列火灾测试", "tech"), ["技术产品"]);
  assert.deepEqual(tags("储能系统持续放电7.8小时", "tech"), ["技术产品"]);
  assert.deepEqual(tags("储能系统持续放电8小时", "tech"), ["8h+ 长时"]);
  assert.deepEqual(tags("LFP电芯配套的储能项目已正式投运", "projects"), ["锂电", "投运"]);
  assert.deepEqual(tags("储能系统连续供电9小时", "tech", "另需80小时进行设备安装"), ["8h+ 长时"]);
  assert.deepEqual(tags("储能项目签署并网协议，预计年底并网", "projects"), ["接网安排"]);
  assert.deepEqual(tags("市场竞争抬高储能项目风险", "market"), ["市场融资"]);
});

test("clusterSameDayEvents merges multi-source same-day duplicates across BESS project/product events", () => {
  const clusters = clusterSameDayEvents(
    [
      { id: "a1", day: "2026-12-10", title: "FRV Australia Goonumbla 1.2 GWh BESS wins NSW award", sourceName: "Source A", selected: true },
      { id: "a2", day: "2026-12-10", title: "Goonumbla 1,200 MWh storage project secured by FRV", sourceName: "Source B" },
      { id: "b1", day: "2026-12-10", title: "湖州 8 MW 熔盐储热项目正式投运", sourceName: "Source A" },
      { id: "b2", day: "2026-12-10", title: "浙江湖州 8MW 熔盐储热示范工程并网", sourceName: "Source C" },
      { id: "c1", day: "2026-12-10", title: "Fox ESS launches Avocado residential battery", sourceName: "Source A" },
      { id: "c2", day: "2026-12-10", title: "Fox ESS debuts Avocado home storage system", sourceName: "Source B" },
      { id: "d1", day: "2026-12-10", title: "Enphase partners with WeaveGrid on VPP", sourceName: "Source A" },
      { id: "d2", day: "2026-12-10", title: "WeaveGrid and Enphase expand utility battery program", sourceName: "Source B" },
    ],
    (x) => x,
  );
  assert.equal(clusters.length, 4);
  assert.deepEqual(clusters.map((c) => [c.primary.id, c.related.map((r) => r.id)]), [
    ["a1", ["a2"]],
    ["b1", ["b2"]],
    ["c1", ["c2"]],
    ["d1", ["d2"]],
  ]);
});

test("weak matches cannot join different known facts or invent a common date", () => {
  const title = "同一开发商在德国推进 100 MW 储能项目";
  const input = [
    { id: "start", day: "2026-12-02", title, sourceName: "A", factId: 21 },
    { id: "bridge", day: "2026-12-02", title, sourceName: "B" },
    { id: "complete", day: "2026-12-02", title, sourceName: "C", factId: 22 },
    { id: "unknown-a", day: null, title, sourceName: "D" },
    { id: "unknown-b", day: null, title, sourceName: "E" },
    { id: "next-week", day: "2026-12-09", title, sourceName: "F" },
  ];
  const groups = clusterSameDayEvents(input, x => x).map(g => [g.primary.id, ...g.related.map(r => r.id)]);
  assert.deepEqual(groups, [["start", "bridge"], ["complete"], ["unknown-a"], ["unknown-b"], ["next-week"]]);
});


test("country labels map to exactly one geographic filter, with global excluded", () => {
  const allRegions = [...new Set(Object.values(COUNTRY_TO_REGION).filter(r => r !== null))];
  for (const country of COUNTRIES) {
    const matching = allRegions.filter(region => regionFilterTags(region).includes(country));
    assert.deepEqual(matching, country === "全球" ? [] : [COUNTRY_TO_REGION[country]]);
    if (country !== "全球") assert.equal(extractCardTags({ title: "项目进展", region: COUNTRY_TO_REGION[country] })[0]?.region, COUNTRY_TO_REGION[country]);
  }
  assert.equal(regionOfCountry("中国"), "亚太");
  assert.equal(regionOfCountry("印度"), "南亚");
  assert.equal(regionOfCountry("澳大利亚"), "大洋洲");
  assert.equal(regionOfCountry("全球"), null);
  assert.deepEqual(extractCardTags({ title: "BNEF：2026 年电池包均价上涨 5%", region: "全球", country: "全球", category: "supply-chain" }).map(t => t.label), ["全球", "报告"]);
  assert.ok(!extractCardTags({ title: "五座大型电池项目中标，储能时长均超唯一抽水蓄能项目", country: "澳大利亚", tags: ["抽蓄"] }).some(t => t.tag === "锂电"));
});


test("geography uses event locations and verified jurisdiction signals, never an old global default", () => {
  const cases = [
    ["NSW 第9轮长时储能招标", "大洋洲"], ["澳大利亚 CIS 招标", "大洋洲"],
    ["FRV Australia Goonumbla 项目授标", "大洋洲"], ["Edify Energy 获储能项目授标", "大洋洲"],
    ["DEWA 第七期光储授标 Masdar", "中东"], ["沙特项目投运", "中东"],
    ["50Hertz、Amprion、TenneT、TransnetBW 发布并网申请数据", "欧洲"],
    ["Return 获储能项目融资", "欧洲"], ["Giga Storage 完成融资", "欧洲"], ["Ofgem 发布容量市场规则", "欧洲"],
    ["PSE 公布 MARI 市场安排", "欧洲"], ["MACSE 拍卖出清", "欧洲"],
    ["LRCAP 容量拍卖", "拉美"], ["BAAJA 法案通过", "北美"],
    ["MERC / MSEDCL 马哈拉施特拉邦招标", "南亚"], ["国家发改委出台并网新规", "亚太"],
    ["BNEF：2026 年电池包均价上涨 5%", "全球"],
  ] as const;
  for (const [title, region] of cases) assert.equal(classifyGeography({ title, country: "全球" }).region, region, title);
  assert.equal(classifyGeography({ title: "大型储能项目获批", body: "The project will be deployed in Brazil.", country: "全球" }).region, "拉美");
  assert.equal(classifyGeography({ title: "中国厂商向澳大利亚项目交付储能系统" }).region, "大洋洲");
  assert.equal(classifyGeography({ title: "电池新品发布", country: "全球" }).region, null);
  assert.equal(classifyGeography({ title: "德国全球领先储能技术年度报告", country: "全球" }).region, "欧洲");
  assert.equal(extractCardTags({ title: "澳大利亚项目", region: "欧洲" })[0]?.label, "欧洲", "render persisted region, not a second inference");
  assert.equal(extractCardTags({ title: "未知项目", region: null })[0]?.label, "地区待核实");
  assert.equal(extractCardTags({ title: "澳大利亚项目", region: null })[0]?.label, "地区待核实", "UI cannot invent a region that SQL cannot match");
});
test("explicit event coverage folds across days, but unrelated rounds and milestones are separate", () => {
  const input = [
    { id: "g1", day: "2026-12-01", title: "德国四家电网运营商公布 12.4 GW 并网数据", sourceName: "Media" },
    { id: "g2", day: "2026-12-09", title: "德国 12,400 MW 储能并网申请", sourceName: "Media" },
    { id: "n1", day: "2026-12-08", title: "NSW 第9轮长时储能招标 Goonumbla 中标", sourceName: "Media" },
    { id: "n2", day: "2026-12-10", title: "新南威尔士第9轮长时储能招标共12.3 GWh", sourceName: "Other" },
    { id: "n8", day: "2026-12-08", title: "NSW 第8轮长时储能招标", sourceName: "Other" },
    { id: "cod", day: "2026-12-10", title: "德国 12.4 GW 数据中的某储能项目投运", sourceName: "Other" },
  ];
  assert.equal(crossDayCoverageKey(input[0]!), crossDayCoverageKey(input[1]!));
  assert.equal(crossDayCoverageKey(input[4]!), null);
  assert.equal(crossDayCoverageKey(input[5]!), null);
  const groups = clusterSameDayEvents(input, x => x);
  assert.deepEqual(groups.map(g => [g.primary.id, ...g.related.map(r => r.id)]), [["g1", "g2"], ["n2", "n1"], ["n8"], ["cod"]]);
});
test("formatting preserves the stated power, energy, and duration", () => {
  assert.equal(formatPowerCapacity("总规模1288MW/12302MWh"), "总规模1,288 MW / 12,302 MWh");
  assert.equal(formatPowerCapacity("某园区1GW光伏配储，储能放电8小时"), "某园区1 GW光伏配储，储能放电8小时");
  assert.equal(formatPowerCapacity("一期1.2GWh，组合规模1.3GWh"), "一期1.2 GWh，组合规模1.3 GWh");
});

test("scoring stays source-blind while writing and extraction retain the original closing condition", () => {
  const quote = "Only bids with eight hours of guaranteed discharge qualify.";
  const article: AnalyzeInputArticle = {
    id: "tender", revision: 1, title: "Storage tender", author: null, url: "https://example.org/tender",
    publishedAt: new Date("2026-12-01T01:00:00Z"), xPost: null, media: [], excerpt: null,
    source: { name: "Tender authority", kind: "rss", tier: "T1", firstParty: true },
    bodyText: "The storage tender has opened. ".repeat(350) + quote,
  };
  const score = buildScoreInput(article);
  assert.equal(score, buildScoreInput({ ...article, source: { ...article.source, name: "Another source", tier: "T2", firstParty: false } }));
  for (const text of [score, prefilterUser(article), buildMaterial(article), understandUser(article)]) assert.ok(text.includes(quote));
  const structure = normalizeStructure(StructureSchema.parse({
    category: "tenders", country: "德国", tags: ["招标采购", "长时储能"], subjects: ["fluence"], scope: "single",
    fact: { title: "储能招标", conditions: [{ quote }, { quote: "All storage bids qualify." }] },
  }), article);
  const scores = { threshold: 65, values: [64, 66], receiptIds: [1, 2], reused: false, model: "stub" };
  const result = normalizeAnalysis({
    prefilter: { label: "PASS", reason: "储能招标", receiptId: 3, model: "stub", reused: false },
    structure: { ...structure, receiptId: 4, model: "stub", reused: false }, scores,
    writing: { kind: "understand", titleZh: "储能招标", summaryZh: "投标需保证八小时放电。", reasonZh: null,
      receiptIds: [5], model: "stub", reused: false, itemType: "tender_award", authorRole: "principal" },
  });
  assert.equal(result.selected, true);
  assert.equal(scoresSelect({ ...scores, values: [65] }), false);
  assert.equal(scoresSelect({ ...scores, values: [64, 65] }), false);
  assert.deepEqual(result.tags, ["招标采购", "长时储能", "Fluence"]);
  assert.deepEqual(result.fact?.conditions, [{ text: quote, quote }]);
});

test("project claims need the named storage asset, phase and current action in the quote", () => {
  const candidate = { name: "Beacon 一期", country: null, owner: null, stage: "operation" as const, powerMw: 600, energyMwh: 1200 };
  const interpret = (quote: string, changes: Partial<typeof candidate> = {}) =>
    groundProjectLead({ ...candidate, ...changes, quote }, q => q);
  const grounded = interpret("Beacon 一期已投运，含950 MW光伏及600 MW / 1200 MWh电池储能。");
  assert.deepEqual(grounded, candidate);
  const pvOnly = interpret("Beacon 一期为600 MW光伏配储，预计两年后正式投运。");
  assert.ok(pvOnly);
  assert.deepEqual([pvOnly.powerMw, pvOnly.energyMwh, pvOnly.stage], [null, null, null]);
  const wrongPhase = interpret("Beacon 一期已有储能，二期在建且额定600 MW / 1200 MWh电池储能。");
  assert.ok(wrongPhase);
  assert.deepEqual([wrongPhase.powerMw, wrongPhase.energyMwh, wrongPhase.stage], [null, null, null]);
  const mixedEvidence = interpret("Beacon 一期储能获批。附近另一储能厂已经正式投运，额定600 MW / 1200 MWh。");
  assert.ok(mixedEvidence);
  assert.deepEqual([mixedEvidence.powerMw, mixedEvidence.energyMwh, mixedEvidence.stage], [null, null, null]);
});

test("professional annotation describes the relevant transaction", () => {
  const note = professionalComment({ title: "DEWA 第七期光储项目授标", summary: "公布项目电价", reason: "电价与规模数据可供比较。" });
  assert.ok(note && note.includes("独立储能") && !note.includes("可供比较"));
  assert.equal(professionalComment({ title: "普通产品发布", reason: "值得关注" }), null);
});
