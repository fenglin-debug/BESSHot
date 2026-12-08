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
    itemId: overrides.itemId ?? null,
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

test("SSR renders honest homepage value proposition, inline side-by-side QR report footer + brief button, and item inline QR card", async (t) => {
  const daily = sampleDaily();
  const quiet = sampleDaily({ key: "2026-12-07", issueNumber: 76, leadItemId: null, lead: { title: "今日安静，无大事发生", leadParagraph: "过去 24 小时无新增大事。" }, highlights: [], sections: [], flashes: [], metrics: { totalEvents: 0 } });
  const navIndex = [{ key: "2026-12-08", issueNumber: 77, title: daily.lead!.title }, { key: "2026-12-07", issueNumber: 76, title: quiet.lead!.title }];
  const web = await startWebServer(fakeApi((url) => {
    if (url.pathname === "/api/site/timeline") {
      return { filters: { channel: "all", category: null, tag: null }, cards: [], nextCursor: null, hot: null, dayCounts: {} };
    }
    if (url.pathname === "/api/site/reports/daily/latest-page") return { index: navIndex, report: daily };
    if (url.pathname === "/api/site/reports/daily/2026-12-08") return daily;
    if (url.pathname === "/api/site/reports/daily/2026-12-07") return quiet;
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

  // 2. Daily report footer (latest & detail): inline WeCom + WeChat MP QR cards + copy-brief button (no modal button)
  for (const path of ["/daily", "/daily/2026-12-08"]) {
    const html = await (await fetch(`${web.origin}${path}`)).text();
    const $ = cheerio.load(html);
    const footerButtons = $("article footer button").toArray().map((el) => $(el).text().trim());
    assert.deepEqual(footerButtons, ["复制群简报"], `${path} should keep only copy-brief button alongside inline QR cards`);
    const footerText = $("article footer").text();
    assert.ok(footerText.includes("储能精选群") && footerText.includes("风林手记"), `${path} renders WeCom and WeChat MP QR cards inline`);
    assert.equal($("article footer figure").length, 2, `${path} renders both QR figures side-by-side`);
    assert.ok(!/钒液流|寰泰/.test(html), `${path} stays industry-neutral`);
  }

  // Quiet day omits copy-brief button while keeping inline side-by-side QR cards
  const quietHtml = await (await fetch(`${web.origin}/daily/2026-12-07`)).text();
  const $quiet = cheerio.load(quietHtml);
  assert.deepEqual($quiet("article footer button").toArray().map((el) => $quiet(el).text().trim()), []);
  assert.equal($quiet("article footer figure").length, 2);

  // 3. Article detail page: inline side-by-side QR cards (no click-to-open modal button) + daily link
  const itemHtml = await (await fetch(`${web.origin}/items/summary-item`)).text();
  const $item = cheerio.load(itemHtml);
  const asideButtons = $item("article aside button").toArray().map((el) => $item(el).text().trim());
  assert.deepEqual(asideButtons, []);
  const asideText = $item("article aside").text();
  assert.ok(asideText.includes("储能精选群") && asideText.includes("风林手记"), "item footer renders WeCom and WeChat MP QR cards inline");
  assert.equal($item("article aside figure").length, 2, "item footer renders both QR figures side-by-side");
  assert.equal($item("article aside a[href='/daily']").text().trim(), "今日日报");
  assert.ok(!/钒液流|寰泰/.test(itemHtml), "item page stays industry-neutral");
});
