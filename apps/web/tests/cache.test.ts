// Run after `npm run build -w @aihot/web`. Real production server/router, synthetic HTTP API only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { after, before, test } from "node:test";
import * as cheerio from "cheerio";
import { chromium } from "@playwright/test";
import { ABOUT, ADMIN, NAV } from "@aihot/site";
import { MODULES } from "@aihot/site/modules";
import { SIGN_IN_HOME } from "@aihot/contracts/admin";
import { ENGLISH } from "@aihot/contracts/english";
import { isPrivatePage } from "@aihot/contracts/http-policy";
import { browserReportPath } from "@aihot/contracts/pageviews";
import { CATEGORY_KEYS } from "@aihot/contracts/taxonomy";
import { UNSAFE_decodeViaTurboStream } from "react-router";
import { pollFor } from "../../../tests/poll.ts";
import { fakeApi, startWebServer, visit, type WebServer } from "./web-server.ts";

let web: WebServer;
let origin: string;
let deadline: number;
let contactQr = "/qr.png";
const apiCookies: Array<string | undefined> = [];
const pageviewReports: Array<{ path: string; source: string | null }> = [];
const api = fakeApi(async (url, res, req) => {
  apiCookies.push(req.headers.cookie);
  if (url.pathname === "/api/site/pageview" && req.method === "POST") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    pageviewReports.push({ path: payload.path, source: browserReportPath(req.headers, origin) });
    res.statusCode = 204;
    return res.end();
  }
  if (/^\/api\/site(?:\/en)?\/items\/long-lived(?:\/original)?$/.test(url.pathname)) return { id: "long-lived", title: url.pathname };
  // The English edition's answers (/api/site/en/…) as the Chinese ones here.
  if (url.pathname.startsWith("/api/site/en/")) url.pathname = url.pathname.replace("/api/site/en/", "/api/site/");
  if (url.pathname === "/api/site/timeline") {
    const filters = { channel: "all", category: url.searchParams.get("category"), tag: null };
    res.setHeader("X-Accel-Expires", `@${deadline}`);
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=30");
    return { filters, cards: [], nextCursor: null, dayCounts: [], hot: null };
  }
  if (url.pathname === "/api/site/hot") return { entries: [] };
  if (url.pathname === "/api/site/pool") {
    return { filters: { channel: "all", category: null, tag: null, q: null, tab: null }, items: [], tagTopics: {}, page: Number(url.searchParams.get("page") ?? 1), pageCount: 3, total: 0, todayCount: 0, freshness: new Date().toISOString() };
  }
  if (url.pathname === "/api/site/echo-client") return { forwarded: req.headers["x-forwarded-for"], real: req.headers["x-real-ip"] };
  if (url.pathname === "/api/site/download") {
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="article.md"');
    return res.end("# Article");
  }
  if (url.pathname === "/api/site/contact") return { wechatQr: contactQr, feishuQr: "/qr.png" };
  if (url.pathname === "/api/site/stories/merged") {
    res.statusCode = 308;
    return { mergedInto: "surviving-story" };
  }
  if (url.pathname.startsWith("/api/admin/")) {
    res.statusCode = 401;
    return { code: "not_found" };
  }
});

before(async () => {
  deadline = Math.floor(Date.now() / 1000) + 20;
  web = await startWebServer(api);
  origin = web.origin;
});
after(() => web.stop());

test("public pageviews require browser execution; automatic browsers and admin pages do not report", async () => {
  const start = pageviewReports.length;
  await fetch(origin + "/", { headers: { "user-agent": "curl/8.0" } });
  await fetch(origin + "/admin", { headers: { "user-agent": "curl/8.0" } });
  assert.equal(pageviewReports.length, start);
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL });
  try {
    const automated = await browser.newPage();
    await visit(automated, origin + "/");
    assert.equal(await automated.evaluate(() => navigator.webdriver), true);
    await automated.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(pageviewReports.length, start);
    await automated.close();

    // Browser test only: exercise the normal-user branch of the page's own webdriver check.
    const normal = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36" });
    await normal.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
    await visit(normal, origin + "/");
    await pollFor(() => pageviewReports.length === start + 1, "first browser beacon");
    assert.deepEqual(pageviewReports.at(-1), { path: "/", source: "/" });
    await normal.reload();
    await pollFor(() => pageviewReports.length === start + 2, "refresh browser beacon");
    assert.deepEqual(pageviewReports.at(-1), { path: "/", source: "/" });
    await normal.goto(origin + "/admin/login");
    await normal.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(pageviewReports.length, start + 2);
    await normal.close();
  } finally {
    await browser.close();
  }
});

test("public route subsets produce the same complete navigation data; filters still differ", async () => {
  const answers = await Promise.all(["", "?_routes=root", "?_routes=routes%2Fhome", "?_routes=unknown"].map(async (query) => {
    const res = await fetch(`${origin}/_.data${query}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Cache-Control")!, /^public,/);
    assert.equal(res.headers.get("X-Accel-Expires"), `@${deadline}`);
    assert.doesNotMatch(res.headers.get("Cache-Control")!, /stale/);
    const body = await res.text();
    assert.ok(body.includes("root") && body.includes("routes/home"));
    return body;
  }));
  assert.ok(answers.every((body) => body === answers[0]));
  const category = CATEGORY_KEYS.at(-1)!;
  const filtered = await fetch(`${origin}/_.data?category=${category}&_routes=root`);
  const body = await filtered.text();
  assert.ok(body.includes(category));
  assert.notEqual(body, answers[0]);
});

test("navigation streams are plain text for download managers, including errors", async () => {
  for (const [pathname, status] of [["/_.data?_routes=root", 200], ["/items/missing.data", 404]] as const) {
    const res = await fetch(origin + pathname);
    assert.equal(res.status, status, pathname);
    assert.equal(res.headers.get("Content-Type"), "text/plain; charset=utf-8", pathname);
    assert.equal(res.headers.get("Content-Disposition"), null, pathname);
    assert.ok((await res.text()).length > 0, pathname);
  }
  const download = await fetch(origin + "/api/site/download");
  assert.equal(download.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(download.headers.get("Content-Disposition"), 'attachment; filename="article.md"');
  assert.equal(await download.text(), "# Article");
});

test("HTML and navigation share freshness; cookies do not personalize public results", async () => {
  const html = await fetch(`${origin}/`);
  assert.equal(html.status, 200);
  assert.equal(html.headers.get("X-Accel-Expires"), `@${deadline}`);
  assert.match(await html.text(), /精选/);
  // The api's deadline also fixes the result's own expiry, so reads seconds apart compare byte for byte.
  const plain = await fetch(`${origin}/_.data`);
  const signedIn = await fetch(`${origin}/_.data?_routes=root`, { headers: { cookie: "admin_session=private; reader=returning" } });
  assert.match(plain.headers.get("Cache-Control")!, /^public,/);
  assert.equal(plain.headers.get("X-Accel-Expires"), `@${deadline}`);
  assert.equal(signedIn.headers.get("Set-Cookie"), null);
  assert.equal(await signedIn.text(), await plain.text());
  assert.ok(apiCookies.every((cookie) => !cookie));
});

test("missing routes cannot be hidden by a root-only request; errors and redirects stay uncached", async () => {
  for (const pathname of ["/items/missing.data?_routes=root", "/does-not-exist.data?_routes=root", "/items/missing"]) {
    const res = await fetch(origin + pathname);
    assert.equal(res.status, 404, pathname);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.equal(res.headers.get("X-Accel-Expires"), "0");
    await res.text();
  }
  for (const [pathname, target] of [["/story/merged.data?_routes=root", "/story/surviving-story"], ["/_.data?q=search&_routes=root", "/all?q=search"]]) {
    const res = await fetch(origin + pathname);
    assert.equal(res.status, 202);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.match(await res.text(), new RegExp(target.replace("?", "\\?")));
  }
});

test("admin data and actions never become public cache entries", async () => {
  if (ADMIN) {
    const admin = await fetch(`${origin}/admin/sources.data?_routes=admin-layout`);
    assert.equal(admin.status, 202);
    assert.equal(admin.headers.get("Cache-Control"), "private, no-store");
    assert.equal(admin.headers.get("X-Accel-Expires"), "0");
    assert.match(await admin.text(), /api\/auth\/login/);
  } else {
    const none = await fetch(`${origin}/admin/sources`);
    assert.equal(none.status, 404, "a site without admin pages has none");
    await none.text();
  }
  const action = await fetch(`${origin}/hot.data`, { method: "POST" });
  assert.equal(action.status, 405);
  assert.equal(action.headers.get("Cache-Control"), "private, no-store");
  assert.equal(action.headers.get("X-Accel-Expires"), "0");
  await action.text();
});

test("gray pages are private like the admin's, whatever their route asks for", async () => {
  for (const pathname of ["/preview", "/preview/", "/preview/models", "/Preview/models", "/admin", "/admin/runs", "/admin/expiry"]) assert.equal(isPrivatePage(pathname), true, pathname);
  for (const pathname of ["/", "/previews", "/all", "/items/preview", "/administer"]) assert.equal(isPrivatePage(pathname), false, pathname);
  for (const pathname of ["/preview/missing", "/preview/missing.data", "/preview/missing.data?_routes=root"]) {
    const res = await fetch(origin + pathname);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store", pathname);
    assert.equal(res.headers.get("X-Accel-Expires"), "0", pathname);
    await res.text();
  }
});

test("browser freshness shares the selected deadline and never renews an expired upstream result", async () => {
  const savedDeadline = deadline;
  try {
    deadline = Math.floor(Date.now() / 1000) + 20;
    for (const pathname of ["/", "/_.data?_routes=routes%2Fhome"]) {
      const res = await fetch(origin + pathname);
      const cc = res.headers.get("Cache-Control")!;
      const browser = Number(cc.match(/(?:^|,)\s*max-age=(\d+)/)![1]);
      const shared = Number(cc.match(/(?:^|,)\s*s-maxage=(\d+)/)![1]);
      assert.ok(browser > 0 && browser === shared);
      assert.ok(Date.parse(res.headers.get("Date")!) / 1000 + browser <= deadline);
      assert.equal(res.headers.get("X-Accel-Expires"), `@${deadline}`);
      assert.match(cc, /must-revalidate/);
      assert.doesNotMatch(cc, /stale/);
      await res.text();
    }
    deadline = Math.floor(Date.now() / 1000) - 1;
    await Promise.all(["/", "/_.data?_routes=routes%2Fhome"].map(async (pathname) => {
      const res = await fetch(origin + pathname);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Cache-Control"), "no-cache");
      assert.equal(res.headers.get("X-Accel-Expires"), "0");
      await res.text();
    }));
  } finally {
    deadline = savedDeadline;
  }
});

// A withdrawal purges the list pages at their bare addresses (modules/ops/backend/purge.ts): a filtered or later page
// is an entry of its own at the edge, gone only when it expires. Check every language the site serves.
test("filtered and later list pages stay in shared caches a minute at most", async () => {
  const pathnames = ["/?tag=x", "/?category=policy", "/_.data?tag=x", "/all?page=2", "/all.data?page=2"];
  if (ENGLISH) pathnames.push("/en?tag=x", "/en.data?tag=x", "/en/all?page=2", "/en/all.data?page=2");
  const savedDeadline = deadline;
  try {
    deadline = Math.floor(Date.now() / 1000) + 3600;
    for (const pathname of pathnames) {
      const res = await fetch(origin + pathname);
      const cc = res.headers.get("Cache-Control") ?? "";
      assert.equal(res.status, 200, pathname);
      const shared = Number(cc.match(/(?:^|,)\s*s-maxage=(\d+)/)?.[1] ?? 0);
      assert.ok(shared <= 60, `${pathname}: ${cc}. A withdrawal clears this page only when it expires (purge.ts): keep it within a minute.`);
      await res.text();
    }
  } finally {
    deadline = savedDeadline;
  }
});

test("article editions read the chosen text and share the same browser and edge lifetimes", async () => {
  const item = "/items/long-lived";
  const editions: Array<[string, string]> = [[item, item], [item + "/original", item + "/original"]];
  if (ENGLISH) editions.push(["/en" + item, "/en" + item], ["/en" + item + "/original", "/en" + item]);
  for (const [page, source] of editions) {
    const res = await fetch(origin + page + ".data");
    assert.equal(res.status, 200, page);
    const cc = res.headers.get("Cache-Control")!;
    assert.equal(Number(cc.match(/(?:^|,)\s*max-age=(\d+)/)![1]), 300, page);
    assert.ok(Number(cc.match(/(?:^|,)\s*s-maxage=(\d+)/)![1]) > 300, page);
    assert.ok((await res.text()).includes(JSON.stringify("/api/site" + source)), page);
  }
});

// A CDN in front revalidates each copy as it expires; an unchanged page must cost a 304, not the page again, even
// though its clock values (expiresAt, serverNow) moved since the copy was rendered.
test("an unchanged shared page answers revalidation with an empty 304; a changed one is sent again", async () => {
  for (const pathname of ["/about", "/items/long-lived.data"]) {
    const first = await fetch(origin + pathname);
    const tag = first.headers.get("ETag") ?? "";
    assert.match(tag, /^W\/"p-[0-9a-f]{16}"$/, pathname);
    const clock = (body: string) => body.match(/expiresAt\\?",(\d+)/)?.[1];
    const rendered = clock(await first.text());
    assert.ok(rendered, `${pathname} carries a clock value`);
    // A later render of the same content, once its clock value has moved on.
    await pollFor(async () => {
      const later = await fetch(origin + pathname);
      return later.headers.get("ETag") === tag && clock(await later.text()) !== rendered;
    }, `${pathname} rendered with a later clock value`);
    const again = await fetch(origin + pathname, { headers: { "If-None-Match": tag } });
    assert.equal(again.status, 304, pathname);
    assert.equal(await again.text(), "");
    assert.equal(again.headers.get("ETag"), tag);
    assert.match(again.headers.get("Cache-Control")!, /^public, max-age=\d+, s-maxage=\d+, must-revalidate$/, pathname);
    const stale = await fetch(origin + pathname, { headers: { "If-None-Match": 'W/"p-0000000000000000"' } });
    assert.equal(stale.status, 200, pathname);
    assert.equal(Number(stale.headers.get("Content-Length")), Buffer.byteLength(await stale.text()), pathname);
  }
  const before = await fetch(`${origin}/about`);
  const tag = before.headers.get("ETag")!;
  await before.text();
  contactQr = "/qr-new.png";
  try {
    const changed = await fetch(`${origin}/about`, { headers: { "If-None-Match": tag } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get("ETag"), tag);
    assert.match(await changed.text(), /qr-new\.png/);
  } finally {
    contactQr = "/qr.png";
  }
  for (const pathname of ["/items/missing", "/items/missing.data"]) {
    const missing = await fetch(origin + pathname);
    assert.equal(missing.status, 404, pathname);
    assert.equal(missing.headers.get("ETag"), null, `${pathname}: only shared successful pages carry a fingerprint`);
    const body = await missing.text();
    if (pathname === "/items/missing") {
      assert.match(body, /文章不存在/);
      assert.doesNotMatch(body, /<script|modulepreload|stylesheet|api\/site\/track/i);
    }
  }
});

// A tab opened before a page lost its loader still asks for that page's result, and its router rejects
// a missing one before React's release recovery can run.
test("a page without a loader still answers navigation with an empty result", async () => {
  const res = await fetch(`${origin}/terms.data?_routes=routes%2Fterms`);
  assert.equal(res.status, 200);
  const { value } = await UNSAFE_decodeViaTurboStream(res.body!, globalThis);
  const result = value as Record<string, { data: unknown }>;
  assert.ok("routes/terms" in result, "an already open router must be able to unwrap its requested route");
  assert.equal(result["routes/terms"]!.data, null);
});

test("browser caching preserves noindex and private sign-in responses", async () => {
  const feedback = await fetch(origin + "/feedback");
  assert.equal(feedback.status, 200);
  assert.match(await feedback.text(), /name="robots" content="noindex/);
  assert.equal(feedback.headers.get("Cache-Control"), "public, max-age=300, s-maxage=300, must-revalidate");
  const login = await fetch(origin + "/admin/login");
  assert.equal(login.status, ADMIN ? 200 : 404, "a site without admin pages has no admin sign-in either");
  assert.equal(login.headers.get("Cache-Control"), "private, no-store");
  if (ADMIN) assert.equal(login.headers.get("X-Robots-Tag"), "noindex, nofollow");
  await login.text();
});

test("a signed-in admin is sent past the sign-in page", { skip: !ADMIN && "this site has no admin pages" }, async () => {
  const api = fakeApi((url, res, req) => {
    if (url.pathname === "/api/admin/me") {
      if (req.headers.cookie?.includes("aihot_admin=fixture")) return { name: "Fixture admin", csrf: "fixture", dev: false };
      res.statusCode = 401;
      return { code: "unauthorized" };
    }
    if (url.pathname === "/api/auth/options") return { password: true };
  });
  const signedIn = await startWebServer(api);
  try {
    const res = await fetch(`${signedIn.origin}/admin/login?return=%2Fadmin%2Fcontent`, { headers: { cookie: "aihot_admin=fixture" }, redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/admin/content");
    await res.text();
    for (const [target, location] of [["javascript:alert(1)", SIGN_IN_HOME], ["//evil.example/admin", SIGN_IN_HOME], ["/x/..//evil.example", SIGN_IN_HOME], ["https://evil.example/admin", "/admin"], ["/free-preview", "/free-preview"]]) {
      const away = await fetch(`${signedIn.origin}/admin/login?return=${encodeURIComponent(target!)}`, { headers: { cookie: "aihot_admin=fixture" }, redirect: "manual" });
      assert.equal(away.headers.get("location"), location, target);
      await away.text();
    }
    const anonymous = await fetch(`${signedIn.origin}/admin/login?return=%2Fadmin`, { redirect: "manual" });
    assert.equal(anonymous.status, 200, "without a session the page still offers the password sign-in");
    await anonymous.text();
  } finally {
    await signedIn.stop();
  }
});

test("admin navigation lists module admin pages and links back to /admin", { skip: !ADMIN && "this site has no admin pages" }, async () => {
  const moduleAdminPages = MODULES.flatMap((m) =>
    (m.pages ?? []).flatMap((p) => ("layout" in p || !p.admin || p.path.includes(":") ? [] : [{ to: `/admin/${p.path}`, label: p.nav ?? p.path }])),
  );
  const authed = (cookie: string | undefined) => cookie?.includes("aihot_admin=fixture") ?? false;
  const adminApi = fakeApi((url, res, req) => {
    if (!url.pathname.startsWith("/api/admin/")) return;
    if (!authed(req.headers.cookie)) {
      res.statusCode = 401;
      return { code: "unauthorized" };
    }
    if (url.pathname === "/api/admin/me") return { name: "Fixture admin", csrf: "fixture", dev: false };
    if (url.pathname === "/api/admin/page-access") return { name: "Fixture admin" };
    if (url.pathname === "/api/admin/nav-counts") return {};
    if (url.pathname === "/api/admin/pageviews") return { day: "2026-10-04", todayPv: 45, todayUv: 23, totalPv: 123, totalUv: 67, legacyToday: 10, legacyTotal: 321, filtered: { bot: 12, invalid: 2, duplicate: 3, rateLimited: 1 } };
    if (url.pathname === "/api/admin/audit") return { rows: [], page: 1 };
    if (url.pathname === "/api/admin/growth/summary") {
      return {
        window: { days: 7, startDay: "2026-09-28", endDay: "2026-10-04", lastUpdatedAt: null },
        visits: { total: 0, firstVisit: 0, returning28d: 0, returningRate: 0 },
        funnel: { totalActions: 0, modalOpen: 0, qrWecomView: 0, qrWechatView: 0, qrTotalView: 0, copyBrief: 0, posterOpen: 0, itemCopy: 0, outboundOriginal: 0, trackerActions: 0, byAction: [] },
        machine: { total: 0, rss: 0, markdown: 0, v1Api: 0, bySurface: [] },
        channels: [], contentGroups: [], daily: [], rawRows: [],
      };
    }
    if (url.pathname === "/api/admin/tracker/projects") {
      return {
        projects: [], total: 0,
        summary: {
          totalProjects: 0, confirmedCount: 0, plannedOrPendingCount: 0,
          totalPowerMw: 0, confirmedPowerMw: 0, powerDisclosedCount: 0,
          totalEnergyMwh: 0, confirmedEnergyMwh: 0, energyDisclosedCount: 0,
          countriesCount: 0, latestVerifiedAt: null,
        },
      };
    }
  });
  const srv = await startWebServer(adminApi);
  const headers = { cookie: "aihot_admin=fixture" };
  try {
    const audit = await fetch(`${srv.origin}/admin/audit`, { headers });
    assert.equal(audit.status, 200, srv.logs());
    const $main = cheerio.load(await audit.text());
    assert.match($main("aside").text(), /今日 UV \/ PV\s*23 \/ 45/);
    assert.match($main("aside").text(), /累计 UV \/ PV\s*67 \/ 123/);
    assert.match($main("aside").text(), /今日过滤\s*18（Bot 12）/);
    assert.match($main("aside").text(), /旧口径累计 PV\s*321/);
    const desktopNav = $main("aside nav");
    const mobileNav = $main("nav").filter((_, el) => $main(el).closest("aside").length === 0);
    assert.equal(desktopNav.find('a[href="/admin/sources"]').length, 1);
    assert.equal(mobileNav.find('a[href="/admin/sources"]').length, 1);
    for (const entry of moduleAdminPages) {
      assert.equal(desktopNav.find(`a[href="${entry.to}"]`).text().trim(), entry.label, `desktop sidebar links to ${entry.to}`);
      assert.equal(mobileNav.find(`a[href="${entry.to}"]`).text().trim(), entry.label, `mobile nav links to ${entry.to}`);
    }
    assert.equal($main("aside").text().includes("模块"), moduleAdminPages.length > 0);

    const adminRoot = await fetch(`${srv.origin}/admin`, { headers, redirect: "manual" });
    assert.equal(adminRoot.status, 302);
    assert.equal(adminRoot.headers.get("location"), "/admin/sources");
    await adminRoot.text();

    const mockedModuleRoutes = new Set(["/admin/tracker", "/admin/growth"]);
    for (const entry of moduleAdminPages.filter((p) => mockedModuleRoutes.has(p.to))) {
      const page = await fetch(`${srv.origin}${entry.to}`, { headers });
      assert.equal(page.status, 200, `${entry.to}: ${srv.logs()}`);
      const $mod = cheerio.load(await page.text());
      const modAside = $mod("aside");
      const modMobile = $mod("body").clone();
      modMobile.find("aside, main").remove();
      assert.equal(modAside.find('a[href="/admin"]').text().trim(), "返回主后台", `${entry.to} desktop sidebar links back to /admin`);
      assert.equal(modAside.find('a[href="/"]').length, 1, `${entry.to} desktop sidebar keeps home link`);
      assert.equal(modMobile.find('a[href="/admin"]').text().trim(), "返回主后台", `${entry.to} mobile bar links back to /admin`);
      assert.equal(modMobile.find('a[href="/"]').length, 1, `${entry.to} mobile bar keeps home link`);
      for (const sibling of moduleAdminPages) {
        assert.equal(modAside.find(`nav a[href="${sibling.to}"]`).text().trim(), sibling.label);
        if (moduleAdminPages.length > 1) {
          assert.equal(modMobile.find(`nav a[href="${sibling.to}"]`).text().trim(), sibling.label);
        }
      }
    }
  } finally {
    await srv.stop();
  }
});

test("a visitor cannot name its own address to the api without a trusted proxy in front", async () => {
  const res = await fetch(`${origin}/api/site/echo-client`, { headers: { "X-Forwarded-For": "6.6.6.6", "X-Real-IP": "6.6.6.6" } });
  assert.deepEqual(await res.json(), { forwarded: "127.0.0.1", real: "127.0.0.1" });
});

// The real listener must own its ephemeral port; reserving and releasing one before spawn races
// another CI process. Canonical URLs still have to identify the listener's actual address.
test("a web server assigned port zero serves its own canonical address", async () => {
  const ephemeral = await startWebServer(fakeApi(), { WEB_PORT: "0", SITE_URL: "http://127.0.0.1:0" });
  try {
    const response = await fetch(`${ephemeral.origin}/about`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(`rel="canonical" href="${ephemeral.origin}/about"`));
  } finally { await ephemeral.stop(); }
});

test("public routes turn upstream 503 into 503 instead of 500", async () => {
  const routeApi = fakeApi((url, res) => {
    if (url.pathname === "/api/site/reports/daily/2026-10-15") {
      return {
        kind: "daily", key: "2026-10-15", title: "日报", generatedAt: new Date().toISOString(),
        lead: null, leadItemId: null, overview: null, sections: [], flashes: [], metrics: {},
      };
    }
    if ([
      "/api/site/changelog",
      "/api/site/reports/daily",
      "/api/site/topics",
      "/api/site/reports/daily/navigation/2026-10-15",
    ].includes(url.pathname)) {
      res.statusCode = 503;
      return { code: "unavailable" };
    }
  });
  const srv = await startWebServer(routeApi);
  try {
    for (const pathname of ["/changelog", "/daily/archive", "/topics", "/daily/2026-10-15"]) {
      const res = await fetch(srv.origin + pathname);
      assert.equal(res.status, 503, pathname);
      assert.equal(res.headers.get("Cache-Control"), "private, no-store", pathname);
      await res.text();
    }
  } finally {
    await srv.stop();
  }
});

test("the API proxy closes an unfinished upstream stream when the reader disconnects", { timeout: 10_000 }, async () => {
  const api = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.write("first chunk");
  });
  const closed = once(api, "connection").then(([socket]) => once(socket, "close"));
  const server = await startWebServer(api);
  try {
    const controller = new AbortController();
    const response = await fetch(server.origin + "/api/site/slow", { signal: controller.signal });
    const reader = response.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "first chunk");
    controller.abort();
    await Promise.race([closed, new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("upstream connection remained open")), 2_000);
      timer.unref();
    })]);
  } finally {
    await server.stop();
  }
});

test("public navigation honors NAV.hidden, labels 我的收藏 consistently, and renders current about copy", async () => {
  const hidden = new Set<string>(NAV.hidden);
  const navApi = fakeApi((url) => {
    if (url.pathname === "/api/site/timeline") {
      return { filters: { channel: "all", category: null, tag: null }, cards: [], nextCursor: null, dayCounts: {}, hot: null };
    }
    if (url.pathname === "/api/site/hot") return { computedAt: "2026-10-04T08:00:00.000Z", windowHours: 48, entries: [] };
    if (url.pathname === "/api/site/topics") return { groups: [], topics: [] };
    if (url.pathname === "/api/site/topics/europe") {
      return {
        topic: { slug: "europe", name: "欧洲市场", group: "field", groupName: "市场方向", definition: "欧洲动态", brand: null, total: 1, poolTotal: 1, recent: 1, latest: null, indexable: true },
        modules: {}, items: [], tagTopics: {}, page: 1, pageCount: 1, pageSize: 20,
      };
    }
    if (url.pathname === "/api/site/stories/demo") {
      return {
        publicId: "demo", title: "示范事件", status: "settled", reportCount: 1, sourceCount: 1,
        firstReportAt: "2026-10-04T08:00:00.000Z", latestAt: "2026-10-04T08:00:00.000Z",
        digest: null, digestUpdatedAt: null, summary: null, excerpt: null, latest: null, latestReport: null,
        whyHot: { participants48h: 0, newParticipants6h: 0, recentReports24h: 0, observationComplete: true, rank: null },
        developments: [], officialReports: [], timeline: [], heat: [], related: [], topics: [], mentions: [],
      };
    }
    if (url.pathname === "/api/site/contact") return { wechatQr: "/qr-wechat.png", feishuQr: "/qr-wecom.png", makerAvatar: null };
    if (url.pathname === "/api/site/stats") return null;
  });
  const srv = await startWebServer(navApi);
  try {
    const homeRes = await fetch(`${srv.origin}/`);
    assert.equal(homeRes.status, 200, srv.logs());
    const $home = cheerio.load(await homeRes.text());
    const mainNavs = $home('aside nav[aria-label="主导航"]');
    assert.equal(mainNavs.length, 2, "renders both narrow rail and wide desktop sidebar");
    const wideNav = mainNavs.filter((_, el) => $home(el).find('a[href="/starred"]').length > 0);
    const railNav = mainNavs.filter((_, el) => $home(el).find('a[href="/starred"]').length === 0);
    const tabBar = $home('nav[aria-label="底部导航"]');

    assert.equal(wideNav.find('a[href="/starred"]').text().trim(), "我的收藏");
    assert.equal(wideNav.find('a[href="/hot"]').length, hidden.has("/hot") ? 0 : 1);
    assert.equal(wideNav.find('a[href="/topics"]').length, hidden.has("/topics") ? 0 : 1);
    assert.equal(railNav.find('a[href="/hot"]').length, hidden.has("/hot") ? 0 : 1);
    assert.equal(tabBar.find('a[href="/hot"]').length, hidden.has("/hot") ? 0 : 1);
    assert.ok(tabBar.find('a[href="/"]').length === 1 && tabBar.find('a[href="/daily"]').length === 1 && tabBar.find('a[href="/more"]').length === 1);

    const moreRes = await fetch(`${srv.origin}/more`);
    assert.equal(moreRes.status, 200);
    const $more = cheerio.load(await moreRes.text());
    assert.equal($more('main a[href="/starred"]').text().trim(), "我的收藏");
    assert.equal($more('main a[href="/topics"]').length, hidden.has("/topics") ? 0 : 1);

    const starredRes = await fetch(`${srv.origin}/starred`);
    assert.equal(starredRes.status, 200);
    const $starred = cheerio.load(await starredRes.text());
    assert.equal($starred("h1").text().trim(), "我的收藏");
    assert.match($starred("title").text(), /我的收藏/);

    // Hidden routes remain directly reachable and route their back links to / when hidden.
    for (const pathname of ["/hot", "/topics", "/topics/europe", "/story/demo"]) {
      const res = await fetch(`${srv.origin}${pathname}`);
      assert.equal(res.status, 200, pathname);
      const $page = cheerio.load(await res.text());
      if (pathname === "/topics/europe" && hidden.has("/topics")) {
        assert.equal($page('main a[href="/topics"]').length, 0, "topic detail back link leaves hidden /topics");
      }
      if (pathname === "/story/demo" && hidden.has("/hot")) {
        assert.equal($page('main a[href="/hot"]').length, 0, "story detail back link leaves hidden /hot");
      }
    }

    const aboutRes = await fetch(`${srv.origin}/about`);
    assert.equal(aboutRes.status, 200);
    const $about = cheerio.load(await aboutRes.text());
    const aboutText = $about("main").text();
    assert.ok(aboutText.includes(ABOUT.steps.collect));
    assert.ok(aboutText.includes(ABOUT.steps.store));
    assert.ok(aboutText.includes(ABOUT.steps.select));
    assert.ok(aboutText.includes(ABOUT.steps.publish));
    assert.doesNotMatch(aboutText, /热点榜就是从这里算出来的/);
  } finally {
    await srv.stop();
  }
});
