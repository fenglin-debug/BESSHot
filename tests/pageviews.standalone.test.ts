import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { pageviewPath, isBotUserAgent } from "@aihot/contracts/pageviews";
import { registerPageviews } from "../apps/api/src/routes/pageviews.ts";
import { readFileSync } from "node:fs";
import { migrationPlan } from "../scripts/migration-safety.ts";

test("clean statistics use new online-safe migrations without overwriting the legacy table", () => {
  for (const f of ["0205_pageview_clean_days.sql", "0206_pageview_visitor_days.sql", "0207_pageview_recent_pages.sql"]) {
    assert.equal(migrationPlan(readFileSync(new URL(`../database/migrations/${f}`, import.meta.url), "utf8")).kind, "transaction");
  }
});

test("pageview allowlist covers readers and excludes private pages, machine exits and assets", () => {
  for (const path of ["/", "/all", "/daily/2026-12-12", "/items/abc-123", "/items/abc/original", "/tracker"]) {
    assert.equal(pageviewPath(path), path);
  }
  for (const path of ["/admin", "/ADMIN/login", "/admin/growth", "/preview/test", "/api/site/meta", "/api/health", "/robots.txt", "/sitemap.xml", "/feed.xml", "/assets/main.js", "/items/main.css", "/items/abc/markdown", "/agent", "/all/search-busy", "/not-a-page", "//all", "/all?x=1"]) {
    assert.equal(pageviewPath(path), null, path);
  }
  assert.equal(pageviewPath("/all/"), "/all");
});

test("bot UA filter catches production Meta variants and other automation markers", () => {
  for (const ua of ["", " ", "Mozilla/5.0 (compatible; meta-webindexer/1.1)", "Mozilla/5.0 Chrome/145 (compatible; META-WEBINDEXER/1.1)", "GPTBot", "ClaudeBot", "Bytespider", "HeadlessChrome", "Playwright", "Puppeteer", "curl/8.0", "wget", "python-requests", "node-fetch", "facebookexternalhit", "Go-http-client"]) {
    assert.equal(isBotUserAgent(ua), true, ua);
  }
  assert.equal(isBotUserAgent(undefined), true);
  assert.equal(isBotUserAgent("Mozilla/5.0 Chrome/145 Safari/537.36"), false);
});

test("only verified reader POST reports reach the counter, and flood rejections remain bounded", async () => {
  const siteUrl = "https://besshot.example";
  const accepted: string[] = [];
  const rejected: string[] = [];
  const app = Fastify();
  registerPageviews(app, {
    siteUrl,
    record: async (_ip, _ua, path) => { accepted.push(path); return true; },
    reject: async reason => { rejected.push(reason); },
  });
  try {
    const headers = { "x-real-ip": "203.0.113.70", "user-agent": "Mozilla/5.0 Chrome/145", origin: siteUrl, referer: siteUrl + "/", "sec-fetch-site": "same-origin" };
    const post = (path: string, extra = {}) => app.inject({ method: "POST", url: "/api/site/pageview", headers: { ...headers, ...extra }, payload: { path } });
    await app.inject({ method: "GET", url: "/" });
    await app.inject({ method: "GET", url: "/admin" });
    await app.inject({ method: "GET", url: "/api/site/pageview" });
    assert.equal(accepted.length, 0);
    await post("/", { "user-agent": "curl/8" });
    await post("/", { "user-agent": "Mozilla/5.0 meta-webindexer/1.1" });
    await post("/admin", { referer: siteUrl + "/admin" });
    await post("/", { origin: "https://elsewhere.example" });
    await post("/", { referer: "https://elsewhere.example/" });
    await post("/daily");
    await post("/", { "sec-fetch-site": "cross-site" });
    await post("/", { origin: "", "sec-fetch-site": "" });
    await app.inject({ method: "POST", url: "/api/site/pageview", headers });
    assert.deepEqual(rejected, ["bot", "bot", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid"]);
    for (let i = 0; i < 61; i++) assert.equal((await post("/")).statusCode, 204);
    assert.equal(accepted.length, 60);
    assert.equal(rejected.at(-1), "rateLimited");
  } finally {
    await app.close();
  }
});
