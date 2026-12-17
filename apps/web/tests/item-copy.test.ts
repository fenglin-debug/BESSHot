import { REGIONS, REGION_FILTER_KEYS } from "@aihot/industry/countries";
import { classifyGeography } from "@aihot/contracts/card-tags";
import type { ReportDetail } from "@aihot/contracts/reports";
// Failure mode: WeChat's in-app browser cannot save downloads, so the article offers "复制 Markdown" there
// instead; it copied with the async clipboard, which that browser does not have, and always failed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, expect, webkit, type Browser } from "@playwright/test";
import { FIXTURE_AT, fakeApi, feedItem, itemDetail, startWebServer, visit, type WebServer } from "./web-server.ts";

const markdown = "# 复制检查\n\n固定正文";
const qrSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#000"/></svg>`;

const goonumbla = {
  name: "Goonumbla",
  country: "Australia",
  owner: "FRV",
  stage: "awarded" as const,
  powerMw: 140,
  energyMwh: 1200,
};

const path = "/items/article-actions";
const trackedActions: string[] = [];
let web: WebServer;
let chrome: Browser;
before(async () => {
  web = await startWebServer(fakeApi(async (url, res, req) => {
    if (url.pathname === `/api/site${path}`) return itemDetail({ id: "article-actions", title: "菜单检查" });
    if (url.pathname === `${path}/markdown`) {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      return res.end(markdown);
    }
    if (url.pathname === "/api/site/timeline") {
      const region = url.searchParams.get("region");
      if (region && region !== "大洋洲") return { filters:{channel:"all", category:null, tag:null, region}, cards:[], nextCursor:null, hot:null, dayCounts:{} };
      return {
        filters: { channel: "all", category: null, tag: null, region: region ?? null },
        cards: [{
          key: "article-actions", anchorAt: FIXTURE_AT,
          item: feedItem({ id: "article-actions", title: "储能卡片分享测试", country: "澳大利亚", region: "大洋洲", reason: "该批授标的长时放电门槛约束系统报价，不能直接按四小时方案外推。", tags: ["长时储能", "业主开发商"] }),
          group: null,
          coverage: {
            title: "新南威尔士州第9轮长时储能授标",
            reports: [{ id: "frv", title: "FRV 获 1.2 GWh", source: { name: "FRV" }, project: goonumbla }],
            memberIds: ["article-actions", "frv"], sources: ["Fixture", "FRV"],
          },
        }],
        nextCursor: null,
        hot: [
          { rank: 1, title: "欧盟大储并网新规落地", heat: 13, trend: "up", storyPublicId: "story-1", regions: ["欧洲"], itemId: null, participants: [], participantCount: 3 },
          { rank: 2, title: "澳洲储能招标规模创新高", heat: 9, trend: "new", storyPublicId: "story-2", itemId: null, participants: [], participantCount: 2 },
        ],
        dayCounts: { "2026-10-04": 1 },
      };
    }
    if (url.pathname === "/api/site/pool" && url.searchParams.get("region") && url.searchParams.get("region") !== "大洋洲")
      return { filters:{channel:"all",category:null,tag:null,region:url.searchParams.get("region"),q:null,tab:"time"}, items:[], page:1,pageCount:1,total:0,todayCount:0,dayCounts:{},freshness:FIXTURE_AT };
    if (url.pathname === "/api/site/pool") return {
      filters: { channel: "all", category: null, tag: null, region: url.searchParams.get("region"), q: null, tab: "time" },
      items: [feedItem({ id: "article-actions", title: "澳大利亚 储能动态", country: "澳大利亚", region: "大洋洲", tags: ["招标"] })],
      page: 1, pageCount: 1, total: 1, todayCount: 1, freshness: FIXTURE_AT,
    };
    if (url.pathname === "/api/tracker/projects") return {
      projects: [], summary: {}, facets: { byRegion: {}, byStage: {}, byTechCategory: {} },
      filters: { region: null, stage: null, tech: null, confirmed: null, q: null },
    };
    if (url.pathname === "/api/site/contact") {
      return { wechatQr: "/contact/qr-wechat.svg", feishuQr: "/contact/qr-author.svg", makerAvatar: null };
    }
    if (url.pathname === "/contact/qr-wechat.svg" || url.pathname === "/contact/qr-author.svg") {
      res.setHeader("Content-Type", "image/svg+xml");
      return res.end(qrSvg);
    }
    if (url.pathname === "/api/growth/event") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { category?: string; action?: string };
        if (body.category === "action" && body.action) trackedActions.push(body.action);
      } catch {
        // ignore malformed payload
      }
      res.statusCode = 204;
      return res.end();
    }
  }));
  chrome = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL ?? "chromium" });
});
after(async () => { await chrome?.close(); await web?.stop(); });

test("article share menu supports keyboard navigation and return focus on Escape", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 1366, height: 900 } });
  t.after(() => page.close());
  await visit(page, web.origin + path);
  const trigger = page.getByRole("button", { name: "分享", exact: true }).filter({ visible: true });
  // With a mouse there is no 分享链接: sharing would only copy the link, which 复制链接 does.
  const first = page.getByRole("menuitem", { name: "生成分享海报", exact: true });
  const second = page.getByRole("menuitem", { name: "复制链接", exact: true });
  const last = page.getByRole("menuitem", { name: "导出 Markdown", exact: true });
  await trigger.press("Enter");
  await expect(first).toBeFocused();
  await expect(page.getByRole("menuitem", { name: "分享链接", exact: true })).toHaveCount(0);
  await first.press("ArrowDown");
  await expect(second).toBeFocused();
  await second.press("End");
  await expect(last).toBeFocused();
  await last.press("ArrowDown");
  await expect(first).toBeFocused();
  await first.press("ArrowUp");
  await expect(last).toBeFocused();
  await last.press("Home");
  await expect(first).toBeFocused();
  await first.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press("ArrowUp");
  await expect(last).toBeFocused();
  await last.press("Shift+Tab");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press("Space");
  await expect(first).toBeFocused();
  await first.press("Tab");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).not.toBeFocused();
  await trigger.click();
  await expect(first).toBeFocused();
  await page.getByRole("heading", { name: "菜单检查", exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await trigger.press("ArrowDown");
  await expect(first).toBeFocused();
  await first.press("ArrowUp");
  await expect(last).toBeFocused();
  const download = page.waitForEvent("download");
  await last.press("Enter");
  assert.equal(await readFile((await (await download).path())!, "utf8"), markdown);
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await first.press("Enter");
  const poster = page.getByRole("dialog", { name: "分享海报", exact: true });
  await expect(poster).toBeVisible();
  await poster.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(poster).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

// Safari does not focus a button when it is pressed, so pressing the open menu's trigger takes focus to nothing.
test("in Safari, pressing the trigger of an open menu closes it", async (t) => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await visit(page, web.origin + path);
  const trigger = page.getByRole("button", { name: "分享", exact: true }).filter({ visible: true });
  await trigger.click();
  await expect(page.getByRole("menuitem", { name: "生成分享海报", exact: true })).toBeFocused();
  await trigger.click();
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("in WeChat, 复制 Markdown copies the article without the async clipboard", async (t) => {
  const context = await chrome.newContext({
    viewport: { width: 1366, height: 900 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50",
  });
  t.after(() => context.close());
  // As in WeChat: no async clipboard; a selection copy works, and what it copied is kept for the test.
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined });
    document.execCommand = (command: string) => {
      if (command !== "copy") return false;
      (window as { copied?: string }).copied = (document.activeElement as HTMLTextAreaElement | null)?.value;
      return true;
    };
  });
  const page = await context.newPage();
  await visit(page, web.origin + path);
  await page.getByRole("button", { name: "分享", exact: true }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: "复制 Markdown" }).click();
  await expect(page.getByRole("status")).toHaveText("Markdown 已复制");
  assert.equal(await page.evaluate(() => (window as { copied?: string }).copied), markdown);
});

test("current hotspots put the region after the title and show ranking trends", async (t) => {
  const page = await chrome.newPage();
  t.after(() => page.close());
  await visit(page, web.origin + "/");
  // HotTopics keeps ranking order and titles without raw heat numbers.
  const hotSection = page.getByRole("region", { name: "当前热点" });
  await expect(hotSection).toBeVisible();
  const hotItems = hotSection.locator("ol li a");
  await expect(hotItems).toHaveCount(2);
  await expect(hotItems.nth(0)).toContainText("欧盟大储并网新规落地");
  await expect(hotItems.nth(1)).toContainText("澳洲储能招标规模创新高");
  await expect(hotItems.first()).toHaveText(/欧盟大储并网新规落地\s*欧洲$/);
  await expect(hotItems.first().getByRole("img", { name: "热度上升" })).toBeVisible();
  await expect(hotItems.nth(1).getByText("新", { exact: true })).toBeVisible();
  assert.ok(!(await hotSection.textContent())?.includes("热度"), "HotTopics must not display raw heat numbers");
});

test("feed card share menu works without navigating", async (t) => {
  const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", {
      value: { writeText: async (text: string) => { (window as { copied?: string }).copied = text; } },
      configurable: true,
    });
  });
  const page = await context.newPage();
  // The tracker excludes automated visits. Exercise the reader branch against the local stub.
  await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  const start = trackedActions.length;
  await visit(page, `${web.origin}/`);

  // FeedItem share button opens menu without navigating to the article.
  const shareBtn = page.getByRole("button", { name: "分享", exact: true }).first();
  await shareBtn.click();
  await expect(page).toHaveURL(`${web.origin}/`);
  await expect(page.getByRole("menuitem", { name: "生成分享海报", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "复制链接", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "导出 Markdown", exact: true })).toBeVisible();

  await page.getByRole("menuitem", { name: "复制链接", exact: true }).click();
  await expect(page).toHaveURL(`${web.origin}/`);
  await expect(page.getByRole("status")).toHaveText("链接已复制");
  const copied = await page.evaluate(() => (window as { copied?: string }).copied);
  assert.ok(copied?.startsWith("储能卡片分享测试\n"), `unexpected clipboard text: ${copied}`);
  assert.ok(copied?.endsWith("/items/article-actions"), `unexpected clipboard url: ${copied}`);

  await shareBtn.click();
  await page.getByRole("menuitem", { name: "生成分享海报", exact: true }).click();
  await expect(page).toHaveURL(`${web.origin}/`);
  const poster = page.getByRole("dialog", { name: "分享海报", exact: true });
  await expect(poster).toBeVisible();
  await poster.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(poster).toHaveCount(0);

  await expect.poll(() => trackedActions.slice(start)).toEqual(expect.arrayContaining(["share:item-copy", "share:item-poster-open"]));
});

test("article page renders only the author WeChat QR on explicit subscription and reports QR view event", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 1280, height: 900 } });
  t.after(() => page.close());
  // The tracker excludes automated visits. Exercise the reader branch against the local stub.
  await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  const start = trackedActions.length;
  await visit(page, web.origin + path);

  const qr = page.getByRole("img", { name: "作者微信二维码", exact: true });
  await expect(qr).toHaveCount(0);
  await page.getByRole("main").getByRole("button", { name: "获取更多储能情报" }).click();
  const dialog = page.getByRole("dialog", { name: "链接作者，发现更多储能商机" });
  await expect(dialog).toBeVisible();
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute("src", "/contact/qr-author.svg");
  await expect(dialog.getByRole("img", { name: "微信公众号二维码" })).toHaveCount(0);
  await expect.poll(() => trackedActions.slice(start)).toEqual(expect.arrayContaining(["cta:item-join-open", "cta:qr-wecom-view"]));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

});

test("about keeps the official account alongside the author WeChat QR", async (t) => {
  const page = await chrome.newPage();
  t.after(() => page.close());
  await visit(page, web.origin + "/about");
  await expect(page.getByText("链接作者，发现更多储能商机")).toBeVisible();
  await expect(page.getByAltText("作者微信二维码")).toHaveAttribute("src", "/contact/qr-author.svg");
  await expect(page.getByAltText("微信公众号二维码")).toHaveAttribute("src", "/contact/qr-wechat.svg");
});

test("feed exposes clustered reporting and saves a project to the reader watchlist", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 1280, height: 900 } });
  t.after(() => page.close());
  await visit(page, web.origin + "/");
  await expect(page.getByRole("heading", { name: "新南威尔士州第9轮长时储能授标" })).toHaveCount(1);
  await page.getByRole("button", { name: "另外 1 家也报道了" }).click();
  await expect(page.getByRole("link", { name: "FRV 获 1.2 GWh" })).toBeVisible();
  await expect(page.getByRole("region", { name: "当前热点" }).getByText("欧洲", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="核心要点"]')).toContainText("长时放电门槛");

  await expect(page.getByRole("img", { name: "作者微信二维码", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "主导航" }).getByText("内容", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "获取更多储能情报" }).click();
  const dialog = page.getByRole("dialog", { name: "链接作者，发现更多储能商机" });
  await expect(dialog.getByRole("img", { name: "作者微信二维码", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();

  if (await page.getByRole("button", { name: "+ 跟踪此项目" }).count() === 0) return; // Optional tracker disabled in the default site build.
  await page.getByRole("button", { name: "+ 跟踪此项目" }).click();
  await page.getByRole("link", { name: "已跟踪 · 查看" }).click();
  const list = page.getByRole("region", { name: "我跟踪的项目" });
  await expect(list.getByRole("link", { name: "Goonumbla" })).toBeVisible();
  await expect(list).toContainText(/Australia · FRV · 已授标 · 140 MW · 1\.2 GWh/);
  await page.reload();
  await expect(list.getByRole("link", { name: "Goonumbla" })).toBeVisible();
  await list.getByRole("button", { name: "取消跟踪 Goonumbla" }).click();
  await expect(list.getByRole("link", { name: "Goonumbla" })).toHaveCount(0);
});

test("phone filter sheet composes technology, role and region on /all", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  t.after(() => page.close());
  await visit(page, web.origin + "/all");
  const openFilter = () => page.getByRole("button", { name: /^筛选/ }).click();
  const dialog = page.getByRole("dialog", { name: "筛选", exact: true });
  await openFilter();
  await dialog.getByRole("combobox", { name: "技术路线" }).selectOption("ldes");
  await expect(page).toHaveURL(/tech=ldes/);
  await openFilter();
  await dialog.getByRole("combobox", { name: "商业角色" }).selectOption("developer");
  await expect(page).toHaveURL(/tech=ldes&role=developer/);
  await openFilter();
  await dialog.getByRole("link", { name: "亚太", exact: true }).click();
  await expect(page).toHaveURL(/region=%E4%BA%9A%E5%A4%AA&tech=ldes&role=developer/);
});

test("desktop region toolbar is single-line and feed tags use bottom row", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 1440, height: 960 } });
  t.after(() => page.close());
  for (const base of ["/", "/all"]) {
    await visit(page, web.origin + base);
    const nav = page.getByRole("navigation", { name: "地区筛选" });
    const tabs = nav.locator("a");
    await expect(tabs).toHaveText(["全部", "欧洲", "北美", "拉美", "中东", "非洲", "亚太", "南亚", "大洋洲"]);
    const positions = await tabs.evaluateAll(els => els.map(el => ({ top: el.getBoundingClientRect().top, right: el.getBoundingClientRect().right })));
    assert.ok(positions.every(p => Math.abs(p.top - positions[0]!.top) < 1), "all region pills share one row");
    const search = await page.getByRole("search").boundingBox();
    assert.ok(search && positions.at(-1)!.right <= search.x + 1, "region pills do not overlap the unchanged search box");
    const card = page.locator("article[data-item-id]").first();
    const tags = card.locator('[aria-label="标签"]');
    await expect(tags).toBeVisible();
    assert.equal(await tags.getByRole("link", {name: "大洋洲", exact: true}).getAttribute("href"), await nav.getByRole("link", {name: "大洋洲", exact: true}).getAttribute("href"));
    assert.ok((await tags.getByRole("link").count()) <= 3);
    const tagBox = await tags.boundingBox();
    const heading = await card.getByRole("heading").first().boundingBox();
    assert.ok(tagBox && heading && tagBox.y >= heading.y + heading.height - 1);
    await expect(card.locator('img[alt=""]')).toHaveCount(0);
  }
});

test("region pills link to the exact filter and both empty lists offer reset; card styles are neutral", async (t) => {
  const page = await chrome.newPage({ viewport: {width:1440,height:960} });
  t.after(() => page.close());
  for (const base of ["/", "/all"]) {
    await visit(page, web.origin+base);
    const tags = page.locator("article[data-item-id] [aria-label='标签']").first();
    const styles = await tags.locator("a").evaluateAll(els => els.map(el => {
      const css = getComputedStyle(el);
      return [css.backgroundColor,css.borderColor, css.color, css.height];
    }));
    assert.ok(styles.length>=2 && styles.every(v=>JSON.stringify(v)===JSON.stringify(styles[0])), "all labels use the same neutral visual treatment");
    await tags.getByRole("link",{name:"大洋洲",exact:true}).click();
    await expect(page).toHaveURL(/region=%E5%A4%A7%E6%B4%8B%E6%B4%B2/);
    await expect(tags.getByRole("link",{name:"大洋洲",exact:true})).toBeVisible();
    await page.getByRole("navigation",{name:"地区筛选"}).getByRole("link",{name:"中东",exact:true}).click();
    await expect(page).toHaveURL(/region=%E4%B8%AD%E4%B8%9C/);
    await expect(page.locator("article[data-item-id]")).toHaveCount(0);
    await page.getByRole("link",{name:"重置筛选",exact:true}).click();
    await expect(page).toHaveURL(web.origin+base);
    await expect(tags).toBeVisible();
  }
});

test("all eight region tabs select exactly the canonical first pill on both feeds and daily renders those same regions", async (t) => {
  const titles = [
    "德国 50Hertz 并网规则", "美国 BAAJA 法案", "巴西 LRCAP 容量拍卖", "DEWA 第七期光储授标",
    "南非储能项目融资", "国家发改委并网新规", "印度 MERC 储能招标",
    "新南威尔士州第9轮长时储能招标", "澳大利亚 CIS 第9轮招标", "FRV Australia Goonumbla 项目授标", "Edify Energy 获储能项目授标",
    "BNEF 全球电池包均价调查",
  ];
  const items = titles.map((title, index) => feedItem({id: `geo-${index}`, title, ...classifyGeography({title}), tags: ["招标"]}));
  assert.ok(items.every(i => i.region), "all grounded fixtures classified");
  const citations = items.map(i => ({
    itemId: i.id, title: i.title, region: i.region, country: i.country, summary: i.summary, sourceName: "Fixture",
    sourceUrl: "https://example.org/original/" + i.id, sourceIconUrl: null, publishedAt: FIXTURE_AT, firstParty: false, available: true,
  }));
  const report: ReportDetail = {
    kind: "daily", key: "2026-10-04", issueNumber: 1, title: "储能日报测试", generatedAt: FIXTURE_AT,
    lead: {title: citations[0]!.title, leadParagraph: "固定摘要"}, leadItemId: items[0]!.id, overview: null,
    highlights: citations.slice(0, 3), sections: [{label: "储能动态", summary: null, items: citations}], flashes: [], cover: null,
    metrics: {}, readingMinutes: 2, prev: null, next: null, mentions: [],
  };
  const received: string[] = [];
  const server = await startWebServer(fakeApi(url => {
    const region = url.searchParams.get("region");
    const matching = items.filter(item => !region || item.region === region);
    const filters = { channel:"all", category:null, tag:null, region, q:null, tab:"time" };
    const dayCounts = {"2026-10-04": matching.length};
    if (url.pathname === "/api/site/timeline") {
      if (region) received.push(region);
      return {filters, cards:matching.map(item=>({key:item.id,anchorAt:FIXTURE_AT,item,group:null})),nextCursor:null,hot:null,dayCounts};
    }
    if (url.pathname === "/api/site/pool") {
      if (region) received.push(region);
      return {filters, items:matching,page:1,pageCount:1,total:matching.length,todayCount:matching.length,dayCounts,freshness:FIXTURE_AT};
    }
    if (url.pathname.startsWith("/api/site/reports/daily/")) return { report, index: [{key: report.key, issueNumber: 1, title: report.title}] };
  }));
  t.after(()=>server.stop());
  const page = await chrome.newPage({viewport:{width:1440,height:960}});
  t.after(()=>page.close());
  for (const base of ["/", "/all"]) {
    await visit(page, server.origin + base);
    const nav = page.getByRole("navigation",{name:"地区筛选"});
    for (const region of REGION_FILTER_KEYS) {
      await nav.getByRole("link",{name:region,exact:true}).click();
      await expect.poll(()=>new URL(page.url()).searchParams.get("region")).toBe(region);
      await expect(nav.getByRole("link",{name:region,exact:true})).toHaveAttribute("aria-current","page");
      const expected=items.filter(i=>i.region===region);
      const cards=page.locator("article[data-item-id]");
      await expect(cards).toHaveCount(expected.length);
      await expect(page.locator('[data-day="2026-10-04"] .num:visible')).toHaveText(String(expected.length));
      const first=cards.locator('[aria-label="标签"] > :first-child');
      await expect(first).toHaveText(expected.map(()=>region));
      const actual=await cards.evaluateAll(els=>els.map(el=>el.getAttribute("data-item-id")).sort());
      assert.deepEqual(actual,expected.map(i=>i.id).sort());
      for (const el of await first.all()) await expect(el).toBeVisible();
    }
    await nav.getByRole("link",{name:"全部",exact:true}).click();
    await expect(page.locator("article[data-item-id]")).toHaveCount(items.length);
    const first=page.locator('article[data-item-id] [aria-label="标签"] > :first-child');
    assert.ok((await first.allTextContents()).includes(REGIONS.GLOBAL));
  }
  await visit(page, server.origin+"/daily");
  const first=page.locator('main [aria-label="标签"] > :first-child');
  // Daily folds same-event sources, but never loses the geography of a displayed card.
  const labels=await first.allTextContents();
  for (const region of [...REGION_FILTER_KEYS,REGIONS.GLOBAL]) assert.ok(labels.includes(region), `daily has ${region}`);
  for (const el of await first.all()) await expect(el).toBeVisible();
  const styles=await page.locator('main [aria-label="标签"] > *').evaluateAll(els=>els.map(el=>{
    const css=getComputedStyle(el); return [css.backgroundColor,css.borderColor,css.color,css.height];
  }));
  assert.ok(styles.length>8 && styles.every(s=>JSON.stringify(s)===JSON.stringify(styles[0])));
  for (const region of REGION_FILTER_KEYS) assert.ok(received.filter(r=>r===region).length>=2);
});
