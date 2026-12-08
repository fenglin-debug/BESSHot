// Failure mode: WeChat's in-app browser cannot save downloads, so the article offers "复制 Markdown" there
// instead; it copied with the async clipboard, which that browser does not have, and always failed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, expect, webkit, type Browser } from "@playwright/test";
import { FIXTURE_AT, fakeApi, feedItem, itemDetail, startWebServer, visit, type WebServer } from "./web-server.ts";

const markdown = "# 复制检查\n\n固定正文";
const qrSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#000"/></svg>`;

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
      return {
        filters: { channel: "all", category: null, tag: null },
        cards: [{ key: "article-actions", anchorAt: FIXTURE_AT, item: feedItem({ id: "article-actions", title: "储能卡片分享测试" }), group: null }],
        nextCursor: null,
        hot: [
          { rank: 1, title: "欧盟大储并网新规落地", heat: 13, trend: "up", storyPublicId: "story-1", itemId: null, participants: [], participantCount: 3 },
          { rank: 2, title: "澳洲储能招标规模创新高", heat: 9, trend: "new", storyPublicId: "story-2", itemId: null, participants: [], participantCount: 2 },
        ],
        dayCounts: { "2026-10-04": 1 },
      };
    }
    if (url.pathname === "/api/site/contact") {
      return { wechatQr: "/contact/qr-wechat.svg", feishuQr: "/contact/qr-wecom.svg", makerAvatar: null };
    }
    if (url.pathname === "/contact/qr-wechat.svg" || url.pathname === "/contact/qr-wecom.svg") {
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
  chrome = await chromium.launch({ channel: "chromium" });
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

test("feed card share menu works without navigating and HotTopics omits raw heat numbers", async (t) => {
  const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", {
      value: { writeText: async (text: string) => { (window as { copied?: string }).copied = text; } },
      configurable: true,
    });
  });
  const page = await context.newPage();
  const start = trackedActions.length;
  await visit(page, `${web.origin}/`);

  // HotTopics keeps ranking order and titles without raw heat numbers.
  const hotSection = page.getByRole("region", { name: "当前热点" });
  await expect(hotSection).toBeVisible();
  const hotItems = hotSection.locator("ol li a");
  await expect(hotItems).toHaveCount(2);
  await expect(hotItems.nth(0)).toContainText("欧盟大储并网新规落地");
  await expect(hotItems.nth(1)).toContainText("澳洲储能招标规模创新高");
  assert.ok(!(await hotSection.textContent())?.includes("热度"), "HotTopics must not display raw heat numbers");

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

test("article page renders WeCom and WeChat MP QR codes inline without clicking and reports QR view events", async (t) => {
  const page = await chrome.newPage({ viewport: { width: 1280, height: 900 } });
  t.after(() => page.close());
  const start = trackedActions.length;
  await visit(page, web.origin + path);

  const wecomQr = page.getByRole("img", { name: "企业微信二维码", exact: true });
  const wechatQr = page.getByRole("img", { name: "微信公众号二维码", exact: true });
  await wecomQr.scrollIntoViewIfNeeded();
  await expect(wecomQr).toBeVisible();
  await expect(wechatQr).toBeVisible();
  await expect.poll(() => trackedActions.slice(start)).toEqual(expect.arrayContaining(["cta:qr-wecom-view", "cta:qr-wechat-view"]));
});
