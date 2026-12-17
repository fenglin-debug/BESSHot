// Standalone unit tests (no PostgreSQL) for honest poster copy, UTM attribution helper,
// copyable work-group briefing, and WeCom daily digest formatting & safety gates.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as cheerio from "cheerio";
import type { ReportCitation, ReportDetail } from "@aihot/contracts/reports";
import { beijingAt } from "@aihot/contracts/time";
import { config } from "@aihot/backend/config";
import { posterEtag, posterText } from "@aihot/backend/media/poster";
import { dailyDigestDedupeKey, pushDailyDigest, pushDueDailyDigest, wecomDailyDigestMarkdown } from "@aihot/backend/notify/daily-digest";
import { dailyUrl, itemUrl, withUtmSource } from "@aihot/backend/publication/links";
import { EDITION_TIMES, SITE } from "@aihot/site";
import { formatReportBrief, reportBriefUrl } from "../apps/web/app/features/report/brief.ts";
import { fakeApi, FIXTURE_AT, itemDetail, startWebServer } from "../apps/web/tests/web-server.ts";

function citation(overrides: Partial<ReportCitation> & { title: string }): ReportCitation {
  return {
    region: "欧洲", itemId: overrides.itemId ?? null,
    title: overrides.title,
    summary: overrides.summary ?? null,
    sourceName: overrides.sourceName ?? "ESS News",
    sourceUrl: overrides.sourceUrl ?? "https://example.com/original",
    sourceIconUrl: null,
    firstParty: overrides.firstParty ?? false,
    publishedAt: overrides.publishedAt ?? "2026-12-08T00:00:00.000Z",
    available: overrides.available ?? true,
  };
}

function sampleDaily(overrides: Partial<ReportDetail> = {}): ReportDetail {
  const c1 = citation({ itemId: "item-1", title: "英国批准首批 16 个长时储能项目，总规模 7.65 GW", sourceName: "Ofgem", sourceUrl: "https://www.ofgem.gov.uk/press-release/ldes", summary: "英国监管机构公布首批长时储能 Cap-and-Floor 入选名单。" });
  const c2 = citation({ itemId: "item-2", title: "澳大利亚 CIS 第 9 轮授标 6.5 GWh 储能项目", sourceName: "ESS News", sourceUrl: "https://www.ess-news.com/australia-cis" });
  const c3 = citation({ itemId: "item-3", title: "德国四家 TSO 联合批复大型储能并网", sourceName: "ESS News", sourceUrl: "https://www.ess-news.com/germany-tso" });
  const withdrawn = citation({ itemId: "item-gone", title: "已撤回的条目", sourceName: "Example", sourceUrl: "https://example.com/gone", available: false });
  return {
    kind: "daily",
    key: "2026-12-08",
    issueNumber: 77,
    title: `${SITE.name} 储能日报 · 2026-12-08`,
    generatedAt: "2026-12-08T00:01:00.000Z",
    lead: { title: c1.title, leadParagraph: c1.summary! },
    leadItemId: "item-1",
    overview: null,
    highlights: [c2, withdrawn, c3],
    sections: [
      { key: "policy", label: "政策与市场", summary: null, items: [c1, c2, c3, withdrawn] },
    ],
    flashes: [
      citation({ itemId: "item-4", title: "巴西首轮储能容量拍卖中标 2.17 GW", sourceName: "ESS News", sourceUrl: "https://www.ess-news.com/brazil-lrcap" }),
    ],
    cover: null,
    metrics: { totalEvents: 3, sourcesCount: 2, firstPartyEvents: 1 },
    readingMinutes: 3,
    prev: "2026-12-07",
    next: null,
    mentions: [],
    ...overrides,
  };
}

test("poster copy accurately reflects summary-only vs fulltext articles", () => {
  const base = {
    url: withUtmSource(itemUrl("art-1"), "poster"),
    kicker: "政策与市场",
    title: "英国批准首批长时储能项目",
    summary: "首批 16 个项目覆盖多种长时储能路线。",
    source: "Ofgem",
    date: "2026-12-08",
    score: 88,
  };
  assert.equal(posterText(base).read, "查看中文要点与原始出处", "default omits full-text claim");
  assert.equal(posterText({ ...base, hasFulltext: false }).read, "查看中文要点与原始出处");
  assert.equal(posterText({ ...base, hasFulltext: true }).read, "阅读全文、中文译文与原文链接");
  assert.equal(posterText({ ...base, lang: "en", hasFulltext: false }).read, "The summary and a link to the original");
  assert.equal(posterText({ ...base, lang: "en", hasFulltext: true }).read, "Full text, summary and a link to the original");
  assert.notEqual(posterEtag({ ...base, hasFulltext: false }), posterEtag({ ...base, hasFulltext: true }));
});

test("withUtmSource appends attribution without altering canonical helpers or dropping existing params", () => {
  const canonical = itemUrl("art-42");
  assert.ok(!canonical.includes("utm_source"), "canonical itemUrl stays clean");
  const tagged = withUtmSource(canonical, "poster");
  assert.equal(new URL(tagged).searchParams.get("utm_source"), "poster");
  assert.equal(new URL(tagged).pathname, new URL(canonical).pathname);

  const existing = withUtmSource("https://besshot.fenglinai.com/daily/2026-12-08?foo=1#top", "wecom_daily");
  assert.equal(existing, "https://besshot.fenglinai.com/daily/2026-12-08?foo=1&utm_source=wecom_daily#top");
});

test("formatReportBrief builds a concise, source-attributed work-group briefing with copy_brief attribution", () => {
  const report = sampleDaily();
  const text = formatReportBrief(report, "https://besshot.fenglinai.com");
  assert.ok(text.includes(`【${SITE.name} 储能日报｜2026-12-08】`), text);
  assert.ok(text.includes("1. 英国批准首批 16 个长时储能项目，总规模 7.65 GW（Ofgem）"), text);
  assert.ok(text.includes("2. 澳大利亚 CIS 第 9 轮授标 6.5 GWh 储能项目（ESS News）"), text);
  assert.ok(text.includes("3. 德国四家 TSO 联合批复大型储能并网（ESS News）"), text);
  assert.ok(text.includes("4. 巴西首轮储能容量拍卖中标 2.17 GW（ESS News）"), text);
  assert.ok(!text.includes("已撤回的条目"), "withdrawn items are omitted");
  assert.ok(text.includes("https://besshot.fenglinai.com/daily/2026-12-08?utm_source=copy_brief"), text);
  assert.equal(reportBriefUrl(report, "https://besshot.fenglinai.com/"), "https://besshot.fenglinai.com/daily/2026-12-08?utm_source=copy_brief");
});

test("wecomDailyDigestMarkdown preserves original source links, omits withdrawn items, tags utm_source=wecom_daily, and skips quiet days", () => {
  const report = sampleDaily();
  const result = wecomDailyDigestMarkdown(report);
  assert.ok(result);
  const md = result.markdown;
  assert.ok(md.includes("2026-12-08（第 77 期）"), md);
  assert.ok(md.includes("**头条**：英国批准首批 16 个长时储能项目，总规模 7.65 GW（Ofgem · [原文](https://www.ofgem.gov.uk/press-release/ldes)）"), md);
  assert.ok(md.includes("澳大利亚 CIS 第 9 轮授标 6.5 GWh 储能项目（ESS News · [原文](https://www.ess-news.com/australia-cis)）"), md);
  assert.ok(!md.includes("已撤回的条目"), "withdrawn items are excluded");
  assert.ok(md.includes(withUtmSource(dailyUrl("2026-12-08"), "wecom_daily")), md);
  assert.ok(Buffer.byteLength(md, "utf8") <= 4096, "stays within WeCom 4096-byte markdown cap");
  assert.equal(dailyDigestDedupeKey("2026-12-08"), "daily_report:2026-12-08");

  const quiet = sampleDaily({ leadItemId: null, highlights: [], sections: [], flashes: [], metrics: { totalEvents: 0 } });
  assert.equal(wecomDailyDigestMarkdown(quiet), null, "quiet day yields no digest");

  // Thin daily with supplementary picks shows both core and supplementary count.
  const supp1 = citation({ itemId: "supp-1", title: "波兰 150 MW / 300 MWh 储能项目投运", summary: "项目正式投入商业运行。", sourceName: "ESS News" });
  const supp2 = citation({ itemId: "supp-2", title: "得州 240 MW / 480 MWh 储能完成融资关闭", summary: "项目获得银团项目融资。", sourceName: "Energy-Storage.News" });
  const thin = sampleDaily({
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [report.sections[0]!.items[0]!] }],
    highlights: [supp1, supp2],
    flashes: [],
    metrics: { totalEvents: 1, sourcesCount: 1, firstPartyEvents: 1 },
  });
  const thinMd = wecomDailyDigestMarkdown(thin)!.markdown;
  assert.ok(thinMd.includes("共 1 件大事 · 2 条补充动态"), thinMd);
  assert.ok(thinMd.includes("**头条**：英国批准首批 16 个长时储能项目"), thinMd);
  assert.ok(thinMd.includes("波兰 150 MW / 300 MWh 储能项目投运"), thinMd);

  // Pick-only daily uses honest non-headline copy instead of calling picks 大事/头条.
  const pickOnly = sampleDaily({
    leadItemId: null,
    lead: { title: supp1.title, leadParagraph: supp1.summary! },
    sections: [],
    flashes: [],
    highlights: [supp1, supp2],
    metrics: { totalEvents: 0 },
  });
  const pickOnlyMd = wecomDailyDigestMarkdown(pickOnly)!.markdown;
  assert.ok(pickOnlyMd.includes("共 2 条值得关注的动态"), pickOnlyMd);
  assert.ok(pickOnlyMd.includes("**值得关注**：波兰 150 MW / 300 MWh 储能项目投运"), pickOnlyMd);
  assert.ok(pickOnlyMd.includes("**更多动态**"), pickOnlyMd);
  assert.ok(!pickOnlyMd.includes("**头条**"), pickOnlyMd);
  assert.ok(!pickOnlyMd.includes("件大事"), pickOnlyMd);

  // Withdrawn sole formal lead + flash + supplementary picks: WeCom and brief both lead with flash, not pick or 头条.
  const withdrawnLead = citation({ itemId: "gone-lead", title: "已撤回的唯一正式头条", available: false });
  const liveFlash = citation({ itemId: "live-flash", title: "德国电网发布跟进快讯", summary: "德国电网公布最新并网排期。", sourceName: "Terna" });
  const flashFallback = sampleDaily({
    leadItemId: null,
    lead: { title: liveFlash.title, leadParagraph: liveFlash.summary! },
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [withdrawnLead] }],
    flashes: [liveFlash],
    highlights: [supp1, supp2],
    metrics: { totalEvents: 0 },
  });
  const flashMd = wecomDailyDigestMarkdown(flashFallback)!.markdown;
  assert.ok(flashMd.includes("共 1 条快讯 · 2 条补充动态"), flashMd);
  assert.ok(flashMd.includes("**快讯**：德国电网发布跟进快讯"), flashMd);
  assert.ok(!flashMd.includes("**头条**"), flashMd);
  const flashBrief = formatReportBrief(flashFallback, "https://besshot.fenglinai.com");
  assert.ok(flashBrief.includes("1. 德国电网发布跟进快讯（Terna）"), flashBrief);
  assert.ok(flashBrief.includes("2. 波兰 150 MW / 300 MWh 储能项目投运（ESS News）"), flashBrief);
});

test("daily digest safety valve defaults off and rejects non-today or pre-edition runs without touching DB", async () => {
  assert.equal(config.wecomDailyDigestEnabled, false, "WECOM_DAILY_DIGEST_ENABLED defaults to false");
  const atEdition = new Date(beijingAt("2026-12-08", EDITION_TIMES.daily).getTime() + 5 * 60_000);
  const beforeEdition = new Date(beijingAt("2026-12-08", EDITION_TIMES.daily).getTime() - 5 * 60_000);

  assert.deepEqual(await pushDailyDigest("2026-12-08", atEdition), { status: "skipped", reason: "daily digest disabled" });
  assert.deepEqual(await pushDueDailyDigest(atEdition), { status: "skipped", reason: "daily digest disabled" });

  config.wecomDailyDigestEnabled = true;
  try {
    assert.deepEqual(await pushDailyDigest("2026-12-07", atEdition), { status: "skipped", reason: "not today" });
    assert.deepEqual(await pushDueDailyDigest(beforeEdition), { status: "skipped", reason: "before edition time" });
  } finally {
    config.wecomDailyDigestEnabled = false;
  }
});

test("SSR renders honest homepage value proposition, click-to-subscribe report footer + brief button, and item subscription strip", async (t) => {
  const daily = sampleDaily();
  const supp1 = citation({ itemId: "supp-1", title: "波兰 150 MW / 300 MWh 储能项目投运", summary: "波兰独立储能电站完成并网并投运。", sourceName: "ESS News" });
  const supp2 = citation({ itemId: "supp-2", title: "智利 400 MW 储能获 EIB 贷款支持", summary: "欧洲投资银行提供长期项目贷款。", sourceName: "pv magazine" });
  const thin = sampleDaily({
    key: "2026-12-06",
    issueNumber: 75,
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [daily.sections[0]!.items[0]!] }],
    highlights: [supp1, supp2],
    flashes: [],
    metrics: { totalEvents: 1, sourcesCount: 1, firstPartyEvents: 1 },
  });
  const pickOnly = sampleDaily({
    key: "2026-12-05",
    issueNumber: 74,
    leadItemId: null,
    lead: { title: supp1.title, leadParagraph: supp1.summary! },
    sections: [],
    flashes: [],
    highlights: [supp1, supp2],
    metrics: { totalEvents: 0 },
  });
  const withdrawnFormal = citation({ itemId: "gone-formal", title: "已撤回的正式头条", available: false });
  const withdrawnToPick = sampleDaily({
    key: "2026-12-04",
    issueNumber: 73,
    leadItemId: null,
    lead: { title: supp1.title, leadParagraph: supp1.summary! },
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [withdrawnFormal] }],
    flashes: [],
    highlights: [supp1, supp2],
    metrics: { totalEvents: 0 },
  });
  const withdrawnToFlash = sampleDaily({
    key: "2026-12-03",
    issueNumber: 72,
    leadItemId: null,
    lead: { title: "德国电网发布跟进快讯", leadParagraph: "德国电网公布最新并网排期。" },
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [withdrawnFormal] }],
    flashes: [citation({ itemId: "live-flash", title: "德国电网发布跟进快讯", summary: "德国电网公布最新并网排期。", sourceName: "Terna" })],
    highlights: [supp1, supp2],
    metrics: { totalEvents: 0 },
  });
  const allWithdrawn = sampleDaily({
    key: "2026-12-02",
    issueNumber: 71,
    leadItemId: null,
    lead: { title: "今日暂无新增重要动态", leadParagraph: "" },
    sections: [{ key: "policy", label: "政策与市场", summary: null, items: [withdrawnFormal] }],
    flashes: [],
    highlights: [{ ...supp1, available: false }],
    metrics: { totalEvents: 0 },
  });
  const quiet = sampleDaily({ key: "2026-12-07", issueNumber: 76, leadItemId: null, lead: { title: "今日暂无新增重要动态", leadParagraph: "截至北京时间 12 月 7 日 08:00，本期监测范围内暂无达到日报收录标准的新增事件。" }, highlights: [], sections: [], flashes: [], metrics: { totalEvents: 0 } });
  const navIndex = [{ key: "2026-12-08", issueNumber: 77, title: daily.lead!.title }, { key: "2026-12-07", issueNumber: 76, title: quiet.lead!.title }, { key: "2026-12-06", issueNumber: 75, title: thin.lead!.title }, { key: "2026-12-05", issueNumber: 74, title: pickOnly.lead!.title }];
  const web = await startWebServer(fakeApi((url) => {
    if (url.pathname === "/api/site/timeline") {
      return { filters: { channel: "all", category: null, tag: null }, cards: [], nextCursor: null, hot: null, dayCounts: {} };
    }
    if (url.pathname === "/api/site/reports/daily/latest-page") return { index: navIndex, report: daily };
    if (url.pathname === "/api/site/reports/daily/2026-12-08") return daily;
    if (url.pathname === "/api/site/reports/daily/2026-12-07") return quiet;
    if (url.pathname === "/api/site/reports/daily/2026-12-06") return thin;
    if (url.pathname === "/api/site/reports/daily/2026-12-05") return pickOnly;
    if (url.pathname === "/api/site/reports/daily/2026-12-04") return withdrawnToPick;
    if (url.pathname === "/api/site/reports/daily/2026-12-03") return withdrawnToFlash;
    if (url.pathname === "/api/site/reports/daily/2026-12-02") return allWithdrawn;
    if (url.pathname.startsWith("/api/site/reports/daily/navigation/")) return { items: navIndex };
    if (url.pathname === "/api/site/items/summary-item") {
      return itemDetail({ id: "summary-item", title: "海外储能招标动态", readingMode: "summary-only", body: null, hasTranslation: false, markdownAvailable: false });
    }
    if (url.pathname === "/api/site/items/summary-item/followups") return { items: [], more: false };
    if (url.pathname === "/api/site/contact") return { wechatQr: "/contact/qr-wechat.png", feishuQr: "/contact/qr-feishu.png", makerAvatar: null };
    if (url.pathname === "/api/site/stats") return { sources: 22, items: 100, selected: 10, dailies: 10, day: { collected: 5, selected: 1 }, sourceKinds: {}, sampleSources: [], latest: [], updatedAt: FIXTURE_AT };
  }));
  t.after(() => web.stop());

  // 1. Homepage value proposition
  const homeHtml = await (await fetch(`${web.origin}/`)).text();
  const $home = cheerio.load(homeHtml);
  assert.equal($home("h1").text().trim(), "精选");
  assert.ok(homeHtml.includes("面向全球储能行业从业者与出海团队"));
  assert.ok(homeHtml.includes("海外储能政策、招标、项目与产业链动态"));
  assert.ok(homeHtml.includes("免费免注册"));
  assert.ok(!homeHtml.includes("30+ 官方一手源"), "must not fabricate inflated source claims");
  assert.ok(!/钒液流|寰泰/.test(homeHtml), "must remain strictly industry-neutral");

  // 2. Latest and historical daily editions defer all QR images until explicit subscription.
  for (const path of ["/daily", "/daily/2026-12-08"]) {
    const html = await (await fetch(`${web.origin}${path}`)).text();
    const $ = cheerio.load(html);
    const footerButtons = $("article footer button").toArray().map((el) => $(el).text().trim());
    assert.deepEqual(footerButtons, ["复制群简报", "订阅每日 08:00 日报"]);
    assert.ok($("article footer").text().includes("每天 08:00 同步纯文字储能晨报"));
    assert.equal($("article footer figure").length, 0);
    assert.equal($('article footer img').length, 0);
    assert.ok(!/钒液流|寰泰/.test(html), `${path} stays industry-neutral`);
  }

  // Thin daily renders supplementary picks visibly on web, matching brief/WeCom.
  const thinHtml = await (await fetch(`${web.origin}/daily/2026-12-06`)).text();
  const $thin = cheerio.load(thinHtml);
  assert.ok(thinHtml.includes("补充动态"), "thin daily shows supplementary section heading");
  assert.ok(thinHtml.includes("波兰 150 MW / 300 MWh 储能项目投运"), "supplementary pick 1 is visible on web");
  assert.ok(thinHtml.includes("智利 400 MW 储能获 EIB 贷款支持"), "supplementary pick 2 is visible on web");
  assert.equal($thin("section[aria-label='今日重点关注'] li").length, 3, "quick summary lists core lead + 2 supplementary picks");

  // Pick-only daily renders first pick as visual top story (not quiet, not formal 头条) and keeps copy-brief action.
  const pickOnlyHtml = await (await fetch(`${web.origin}/daily/2026-12-05`)).text();
  const $pickOnly = cheerio.load(pickOnlyHtml);
  assert.ok(pickOnlyHtml.includes("值得关注"), "pick-only daily labels visual lead honestly");
  assert.ok(pickOnlyHtml.includes("更多值得关注的动态"), "remaining picks render below visual lead");
  assert.match($pickOnly("article header").text(), /2\s*条值得关注的动态/, "masthead reflects supplementary count");
  assert.equal($pickOnly("section[aria-label='头版']").length, 0, "pick-only daily is not rendered as quiet");
  assert.deepEqual($pickOnly("article footer button").toArray().map((el) => $pickOnly(el).text().trim()), ["复制群简报", "订阅每日 08:00 日报"]);

  // Withdrawn sole formal lead + 2 supplementary picks: Pick 1 appears once as visual lead (no duplicate), masthead shows 0 大事 / 2 值得关注的动态, withdrawn formal stays struck through.
  const withdrawnToPickHtml = await (await fetch(`${web.origin}/daily/2026-12-04`)).text();
  const $wPick = cheerio.load(withdrawnToPickHtml);
  assert.match($wPick("article header").text(), /2\s*条值得关注的动态/, "masthead omits withdrawn formal event count");
  assert.doesNotMatch($wPick("article header").text(), /件大事/, "withdrawn formal event is not counted as 大事");
  assert.equal($wPick("section[aria-label='值得关注'] h2").text().trim(), supp1.title, "pick 1 becomes visual lead");
  assert.equal($wPick("#daily-supplementary article").length, 1, "pick 1 is not duplicated in supplementary list");
  assert.ok($wPick("#daily-supplementary").text().includes(supp2.title));
  assert.ok($wPick("#daily-other .line-through").text().includes("已撤回的正式头条"), "withdrawn formal entry stays struck through");

  // Withdrawn sole formal lead + flash + 2 picks: flash becomes visual lead (no duplicate) and both picks stay in 补充动态.
  const withdrawnToFlashHtml = await (await fetch(`${web.origin}/daily/2026-12-03`)).text();
  const $wFlash = cheerio.load(withdrawnToFlashHtml);
  assert.match($wFlash("article header").text(), /1\s*条快讯/, "masthead counts available flash");
  assert.match($wFlash("article header").text(), /2\s*条补充动态/);
  assert.equal($wFlash("section[aria-label='快讯'] h2").text().trim(), "德国电网发布跟进快讯");
  assert.equal($wFlash("#daily-supplementary article").length, 2);

  // All entries withdrawn: enters quiet state instead of showing "这一天的 1 件储能大事".
  const allWithdrawnHtml = await (await fetch(`${web.origin}/daily/2026-12-02`)).text();
  const $allW = cheerio.load(allWithdrawnHtml);
  assert.equal($allW("section[aria-label='头版'] h2").text().trim(), "今日暂无新增重要动态");
  assert.ok(!allWithdrawnHtml.includes("这一天的 1 件储能大事"), "never fabricates a core story count when all entries are withdrawn");
  assert.deepEqual($allW("article footer button").toArray().map((el) => $allW(el).text().trim()), ["订阅每日 08:00 日报"]);

  // Quiet day keeps subscription without a copy-brief action and guides readers to /all.
  const quietHtml = await (await fetch(`${web.origin}/daily/2026-12-07`)).text();
  const $quiet = cheerio.load(quietHtml);
  assert.ok(quietHtml.includes("今日暂无新增重要动态"));
  assert.equal($quiet("section[aria-label='头版'] a[href='/all']").text().trim(), "查看全部储能动态 →");
  assert.deepEqual($quiet("article footer button").toArray().map((el) => $quiet(el).text().trim()), ["订阅每日 08:00 日报"]);
  assert.equal($quiet("article footer figure").length, 0);

  // 3. Item details offer the subscription trigger and link, not inline QR figures.
  const itemHtml = await (await fetch(`${web.origin}/items/summary-item`)).text();
  const $item = cheerio.load(itemHtml);
  const asideButtons = $item("article [role=region][aria-label=日报订阅] button").toArray().map((el) => $item(el).text().trim());
  assert.deepEqual(asideButtons, ["订阅每日 08:00 日报"]);
  assert.ok($item("article [role=region][aria-label=日报订阅]").text().includes("每天 08:00 同步纯文字储能晨报"));
  assert.equal($item("article [role=region][aria-label=日报订阅] figure").length, 0);
  assert.equal($item("article [role=region][aria-label=日报订阅] a[href='/daily']").text().trim(), "先读今日日报");
  assert.ok(!/钒液流|寰泰/.test(itemHtml), "item page stays industry-neutral");
});
