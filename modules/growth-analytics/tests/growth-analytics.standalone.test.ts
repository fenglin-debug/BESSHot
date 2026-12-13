import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { config } from "@aihot/backend/config";
import { migrationPlan } from "../../../scripts/migration-safety.ts";
import { BoundedRateLimiter, growthEventSchema } from "../api/routes.ts";
import { GrowthAggregator } from "../backend/aggregator.ts";
import moduleDeclaration from "../module.ts";
import { createGrowthServerModule } from "../server.ts";
import {
  buildGrowthCsv,
  classifyContentGroup,
  classifyMachineContentGroup,
  evaluateVisitWindow,
  normalizeActionTarget,
  normalizeReferrerHost,
  resolveAttribution,
  summarizeGrowthRows,
  type GrowthMetricRow,
} from "../shared.ts";

const MODULE_ROOT = path.resolve(import.meta.dirname, "..");

test("migrations 0200-0209 pass online migration-safety checks", () => {
  const dir = path.join(MODULE_ROOT, "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  assert.deepEqual(files, [
    "0200_growth_analytics_daily.sql",
    "0201_growth_analytics_daily_idx.sql",
  ]);
  const tablePlan = migrationPlan(readFileSync(path.join(dir, files[0]!), "utf8"));
  assert.equal(tablePlan.kind, "transaction");
  const indexPlan = migrationPlan(readFileSync(path.join(dir, files[1]!), "utf8"));
  assert.equal(indexPlan.kind, "index");
  assert.equal(indexPlan.table, "growth_metrics_daily");
});

test("module declaration registers admin growth page with nav and RegExp apiPaths", () => {
  assert.equal(moduleDeclaration.name, "growth-analytics");
  assert.ok(Array.isArray(moduleDeclaration.pages) && moduleDeclaration.pages.length === 1);
  const page = moduleDeclaration.pages[0]!;
  assert.ok(!("layout" in page));
  assert.equal(page.path, "growth");
  assert.equal(page.admin, true);
  assert.ok(typeof page.nav === "string" && page.nav.length > 0);
  assert.ok(moduleDeclaration.apiPaths?.every((re) => re instanceof RegExp));
  assert.ok(moduleDeclaration.apiPaths?.some((re) => re.test("/api/growth/event")));
  assert.ok(moduleDeclaration.apiPaths?.some((re) => re.test("/api/admin/growth/summary")));
});

test("evaluateVisitWindow tracks 28-day returning flag without user IDs", () => {
  // First visit ever
  const r1 = evaluateVisitWindow(null, "2026-12-01");
  assert.equal(r1.action, "first_visit");
  assert.deepEqual(r1.nextState, { lastDay: "2026-12-01", returning28d: false });
  assert.deepEqual(Object.keys(r1.nextState).sort(), ["lastDay", "returning28d"]);

  // Second page on the same first day stays first_visit
  const r2 = evaluateVisitWindow(r1.nextState, "2026-12-01");
  assert.equal(r2.action, "first_visit");
  assert.deepEqual(r2.nextState, { lastDay: "2026-12-01", returning28d: false });

  // Return 1 day later -> returning_28d
  const r3 = evaluateVisitWindow(r2.nextState, "2026-12-02");
  assert.equal(r3.action, "returning_28d");
  assert.deepEqual(r3.nextState, { lastDay: "2026-12-02", returning28d: true });

  // Second page on that returning day stays returning_28d
  const r4 = evaluateVisitWindow(r3.nextState, "2026-12-02");
  assert.equal(r4.action, "returning_28d");
  assert.deepEqual(r4.nextState, { lastDay: "2026-12-02", returning28d: true });

  // Exact 28-day boundary -> still returning_28d
  const r5 = evaluateVisitWindow(r4.nextState, "2026-12-30");
  assert.equal(r5.action, "returning_28d");

  // 29 days later -> outside 28d window, resets to first_visit
  const r6 = evaluateVisitWindow(r5.nextState, "2027-01-28");
  assert.equal(r6.action, "first_visit");
  assert.deepEqual(r6.nextState, { lastDay: "2027-01-28", returning28d: false });

  // Backward clock skew or corrupted storage degrades safely to first_visit
  const skewed = evaluateVisitWindow({ lastDay: "2026-12-10", returning28d: true }, "2026-12-08");
  assert.equal(skewed.action, "first_visit");
  const corrupt = evaluateVisitWindow({ lastDay: "not-a-date", returning28d: true }, "2026-12-08");
  assert.equal(corrupt.action, "first_visit");
});

test("channel attribution and content group classification normalize UTM, referrer, and paths", () => {
  const fromUtm = resolveAttribution({
    search: "?utm_source=LinkedIn&utm_medium=Social&utm_campaign=UK_LDES",
    referrer: "https://www.google.com/search?q=bess",
    currentHost: "besshot.fenglinai.com",
    previous: null,
  });
  assert.equal(fromUtm.channel, "linkedin/social/uk_ldes");
  assert.equal(fromUtm.utmSource, "linkedin");
  assert.equal(fromUtm.referrerHost, "google.com");

  // Subsequent SPA navigation keeps session channel
  const kept = resolveAttribution({
    search: "",
    referrer: "",
    currentHost: "besshot.fenglinai.com",
    previous: fromUtm,
  });
  assert.equal(kept.channel, "linkedin/social/uk_ldes");

  // External referrer without UTM
  const fromRef = resolveAttribution({
    search: "",
    referrer: "https://www.ess-news.com/2026/12/05/example",
    currentHost: "besshot.fenglinai.com",
    previous: null,
  });
  assert.equal(fromRef.channel, "ess-news.com");

  // Same-host or non-HTTP referrer falls back to direct
  assert.equal(normalizeReferrerHost("https://besshot.fenglinai.com/daily", "besshot.fenglinai.com"), null);
  assert.equal(normalizeReferrerHost("javascript:alert(1)", "besshot.fenglinai.com"), null);
  const direct = resolveAttribution({
    search: "",
    referrer: "https://besshot.fenglinai.com/daily",
    currentHost: "besshot.fenglinai.com",
    previous: null,
  });
  assert.equal(direct.channel, "direct");

  // Content groups (including /en prefix and trailing slashes)
  assert.equal(classifyContentGroup("/"), "home");
  assert.equal(classifyContentGroup("/en"), "home");
  assert.equal(classifyContentGroup("/daily/2026-12-08"), "daily");
  assert.equal(classifyContentGroup("/en/weekly/2026-W49"), "weekly");
  assert.equal(classifyContentGroup("/monthly"), "monthly");
  assert.equal(classifyContentGroup("/items/abc123"), "item");
  assert.equal(classifyContentGroup("/story/st-01"), "story");
  assert.equal(classifyContentGroup("/topics/europe"), "topic");
  assert.equal(classifyContentGroup("/tracker"), "tracker");
  assert.equal(classifyContentGroup("/about"), "about");
  assert.equal(classifyContentGroup("/all"), "all");
  assert.equal(classifyContentGroup("/hot"), "hot");
  assert.equal(classifyContentGroup("/changelog"), "other");

  // Machine paths
  assert.equal(classifyMachineContentGroup("rss", "/feed/daily.xml"), "daily");
  assert.equal(classifyMachineContentGroup("rss", "/feed/category/policy.xml"), "topic");
  assert.equal(classifyMachineContentGroup("markdown", "/items/foo/markdown"), "item");
  assert.equal(classifyMachineContentGroup("v1_api", "/api/v1/items"), "all");
});

test("GrowthAggregator batches deltas, flushes at maxKeys cap, converts to Beijing date, and recovers on writer error", async () => {
  const written: GrowthMetricRow[][] = [];
  let failOnce = false;
  // 2026-12-08T16:30:00Z is 2026-12-09 00:30 Beijing time (verifies timezone-independent UTC+8 conversion).
  const fixedNow = new Date("2026-12-08T16:30:00Z");

  const agg = new GrowthAggregator({
    flushIntervalMs: 60_000,
    maxKeys: 3,
    maxPendingKeys: 10,
    now: () => fixedNow,
    onError: () => {},
    writer: async (rows) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("db unavailable");
      }
      written.push([...rows]);
    },
  });

  agg.record({ category: "visit", channel: "linkedin", contentGroup: "daily", action: "first_visit" });
  agg.record({ category: "visit", channel: "linkedin", contentGroup: "daily", action: "first_visit" });
  agg.record({ category: "action", channel: "linkedin", contentGroup: "daily", action: "cta:report-join-open" });
  assert.equal(agg.pendingKeys, 2);
  assert.equal(written.length, 0);

  // 3rd distinct key hits maxKeys = 3 -> triggers immediate async flush
  agg.record({ category: "action", channel: "linkedin", contentGroup: "daily", action: "cta:qr-wecom-view" });
  await agg.flush();
  assert.equal(written.length, 1);
  assert.equal(agg.pendingKeys, 0);

  const batch = written[0]!;
  assert.equal(batch.length, 3);
  assert.ok(batch.every((r) => r.day === "2026-12-09"));
  const visits = batch.find((r) => r.category === "visit");
  assert.equal(visits?.count, 2);

  // Transient writer failure retains deltas for the next flush
  failOnce = true;
  agg.record({ category: "machine", channel: "machine", contentGroup: "daily", action: "rss" }, 4);
  await agg.flush();
  assert.equal(agg.pendingKeys, 1);
  assert.equal(written.length, 1);

  await agg.stop();
  assert.equal(agg.pendingKeys, 0);
  assert.equal(written.length, 2);
  assert.equal(written[1]![0]!.count, 4);
});

test("Zod schema and BoundedRateLimiter enforce strict validation and bounded flood protection", () => {
  assert.equal(growthEventSchema.safeParse({
    category: "visit",
    channel: "copy_brief",
    contentGroup: "daily",
    action: "returning_28d",
  }).success, true);

  for (const target of [
    "cta:report-join-open",
    "cta:item-join-open",
    "cta:qr-wecom-view",
    "cta:qr-wechat-view",
    "share:report-copy-brief",
    "share:item-poster-open",
    "share:item-copy",
    "outbound:report-original",
    "outbound:item-original",
    "tracker:filter-region",
  ]) {
    assert.equal(normalizeActionTarget(target), target);
    assert.equal(growthEventSchema.safeParse({
      category: "action",
      channel: "direct",
      contentGroup: "daily",
      action: target,
    }).success, true, `expected ${target} to pass`);
  }

  // Machine events cannot be posted via public beacon
  assert.equal(growthEventSchema.safeParse({
    category: "machine",
    channel: "machine",
    contentGroup: "home",
    action: "rss",
  }).success, false);

  // Unknown properties, invalid action prefixes, and unsafe channels are rejected
  assert.equal(growthEventSchema.safeParse({
    category: "visit",
    channel: "direct",
    contentGroup: "home",
    action: "first_visit",
    userId: "should-fail",
  }).success, false);
  assert.equal(growthEventSchema.safeParse({
    category: "action",
    channel: "direct",
    contentGroup: "home",
    action: "unknown:foo",
  }).success, false);
  assert.equal(growthEventSchema.safeParse({
    category: "visit",
    channel: "bad channel with spaces",
    contentGroup: "home",
    action: "first_visit",
  }).success, false);

  // Bounded rate limiter
  let clock = 1_000_000;
  const limiter = new BoundedRateLimiter({ windowMs: 60_000, limit: 2, maxBuckets: 2, now: () => clock });
  assert.equal(limiter.allow("client-a"), true);
  assert.equal(limiter.allow("client-a"), true);
  assert.equal(limiter.allow("client-a"), false);
  assert.equal(limiter.allow("client-b"), true);
  // 3rd client exceeds maxBuckets=2 and triggers bounded eviction without unbounded growth
  assert.equal(limiter.allow("client-c"), true);
  assert.ok(limiter.size <= 2);
  // Window expiry allows again
  clock += 60_001;
  assert.equal(limiter.allow("client-a"), true);
});

test("HTTP ingestion, machine exit hooks, Fastify onClose flush, and summary isolation work end-to-end", async () => {
  const persisted: GrowthMetricRow[] = [];
  const fixedNow = new Date("2026-12-08T03:00:00Z"); // 2026-12-08 11:00 Beijing
  const agg = new GrowthAggregator({
    flushIntervalMs: 60_000,
    maxKeys: 100,
    now: () => fixedNow,
    writer: async (rows) => {
      persisted.push(...rows);
    },
  });
  const limiter = new BoundedRateLimiter({ windowMs: 60_000, limit: 5, now: () => fixedNow.getTime() });
  const serverMod = createGrowthServerModule({
    aggregator: agg,
    rateLimiter: limiter,
    loadSummary: async (days) => summarizeGrowthRows(persisted, days, "2026-12-02", "2026-12-08", fixedNow.toISOString()),
  });

  const app = Fastify();
  serverMod.http?.(app);
  await app.ready();
  const origin = new URL(config.siteUrl).origin;
  const browserHeaders = { "user-agent": "Mozilla/5.0 Chrome/145 Safari/537.36", origin, referer: origin + "/daily", "sec-fetch-site": "same-origin" };

  // Human visit + modal open + WeCom QR shown (strictly separate!) + WeChat QR shown + copy brief
  const events = [
    { category: "visit", channel: "linkedin", contentGroup: "daily", action: "first_visit" },
    { category: "visit", channel: "linkedin", contentGroup: "daily", action: "returning_28d" },
    { category: "action", channel: "linkedin", contentGroup: "daily", action: "cta:report-join-open" },
    { category: "action", channel: "linkedin", contentGroup: "daily", action: "cta:qr-wecom-view" },
    { category: "action", channel: "copy_brief", contentGroup: "item", action: "cta:item-join-open" },
  ];
  // A JS-running crawler and a non-page report must not pollute human metrics.
  for (const headers of [
    { ...browserHeaders, "user-agent": "Mozilla/5.0 meta-webindexer/1.1", "x-real-ip": "198.51.100.10" },
    { ...browserHeaders, referer: origin + "/admin", "x-real-ip": "198.51.100.10" },
  ]) {
    assert.equal((await app.inject({ method: "POST", url: "/api/growth/event", headers, payload: events[0] })).statusCode, 204);
  }
  for (const payload of events) {
    const res = await app.inject({
      method: "POST",
      url: "/api/growth/event",
      headers: { ...browserHeaders, "x-real-ip": "198.51.100.10" },
      payload,
    });
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers["cache-control"], "no-store");
  }

  // 6th request from same IP hits rate limit (limit=5)
  const limited = await app.inject({
    method: "POST",
    url: "/api/growth/event",
    headers: { ...browserHeaders, "x-real-ip": "198.51.100.10" },
    payload: events[0],
  });
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers["retry-after"], "60");

  // Another client can still post valid events; invalid payload gets 400
  const invalid = await app.inject({
    method: "POST",
    url: "/api/growth/event",
    headers: { ...browserHeaders, "x-real-ip": "198.51.100.11" },
    payload: { category: "machine", channel: "machine", contentGroup: "home", action: "rss" },
  });
  assert.equal(invalid.statusCode, 400);

  const valid2 = await app.inject({
    method: "POST",
    url: "/api/growth/event",
    headers: { ...browserHeaders, "x-real-ip": "198.51.100.11" },
    payload: { category: "action", channel: "copy_brief", contentGroup: "daily", action: "share:report-copy-brief" },
  });
  assert.equal(valid2.statusCode, 204);

  const valid3 = await app.inject({
    method: "POST",
    url: "/api/growth/event",
    headers: { ...browserHeaders, "x-real-ip": "198.51.100.11" },
    payload: { category: "action", channel: "direct", contentGroup: "daily", action: "cta:qr-wechat-view" },
  });
  assert.equal(valid3.statusCode, 204);

  const valid4 = await app.inject({
    method: "POST",
    url: "/api/growth/event",
    headers: { ...browserHeaders, "x-real-ip": "198.51.100.11" },
    payload: { category: "action", channel: "direct", contentGroup: "tracker", action: "tracker:evidence-click" },
  });
  assert.equal(valid4.statusCode, 204);

  // Machine exits via exitServed and requestAnswered
  serverMod.on?.exitServed?.("rss", { raw: { url: "/feed/daily.xml?utm_source=feedly" }, headers: {} } as unknown as FastifyRequest);
  serverMod.on?.requestAnswered?.(
    { method: "GET", raw: { url: "/items/foo/markdown" }, headers: {} } as unknown as FastifyRequest,
    { statusCode: 200 } as unknown as FastifyReply,
    "/items/foo/markdown",
  );
  serverMod.on?.requestAnswered?.(
    { method: "GET", raw: { url: "/api/v1/items" }, headers: {} } as unknown as FastifyRequest,
    { statusCode: 200 } as unknown as FastifyReply,
    "/api/v1/items",
  );
  // Ignored: internal SSR request, 404 response, and non-machine route
  serverMod.on?.requestAnswered?.(
    { method: "GET", raw: { url: "/api/v1/items" }, headers: { "x-aihot-ssr": "1" } } as unknown as FastifyRequest,
    { statusCode: 200 } as unknown as FastifyReply,
    "/api/v1/items",
  );
  serverMod.on?.requestAnswered?.(
    { method: "GET", raw: { url: "/api/v1/missing" }, headers: {} } as unknown as FastifyRequest,
    { statusCode: 404 } as unknown as FastifyReply,
    "/api/v1/missing",
  );
  serverMod.on?.requestAnswered?.(
    { method: "GET", raw: { url: "/api/site/home" }, headers: {} } as unknown as FastifyRequest,
    { statusCode: 200 } as unknown as FastifyReply,
    "/api/site/home",
  );

  // Unauthenticated admin summary request is rejected with 401 and no-store
  const unauthSummary = await app.inject({
    method: "GET",
    url: "/api/admin/growth/summary?days=7",
  });
  assert.equal(unauthSummary.statusCode, 401);
  assert.equal(unauthSummary.headers["cache-control"], "no-store");

  // Fastify onClose automatically flushes all pending in-memory deltas
  assert.equal(persisted.length, 0);
  await app.close();
  assert.ok(persisted.length > 0);

  const summary = summarizeGrowthRows(persisted, 7, "2026-12-02", "2026-12-08", fixedNow.toISOString());
  // Human visits isolated from machine exits
  assert.equal(summary.visits.total, 2);
  assert.equal(summary.visits.firstVisit, 1);
  assert.equal(summary.visits.returning28d, 1);
  assert.equal(summary.visits.returningRate, 0.5);

  // Funnel stages cleanly separated (modal open vs WeCom QR vs WeChat QR vs copy brief vs tracker)
  assert.equal(summary.funnel.modalOpen, 2); // report-join-open + item-join-open
  assert.equal(summary.funnel.qrWecomView, 1);
  assert.equal(summary.funnel.qrWechatView, 1);
  assert.equal(summary.funnel.qrTotalView, 2);
  assert.equal(summary.funnel.copyBrief, 1);
  assert.equal(summary.funnel.trackerActions, 1);

  // Machine exits cleanly separated
  assert.equal(summary.machine.total, 3);
  assert.equal(summary.machine.rss, 1);
  assert.equal(summary.machine.markdown, 1);
  assert.equal(summary.machine.v1Api, 1);

  // Channel table excludes machine rows
  assert.equal(summary.channels.some((c) => c.channel === "machine" || c.channel === "feedly"), false);
  const linkedin = summary.channels.find((c) => c.channel === "linkedin");
  assert.equal(linkedin?.visits, 2);
  assert.equal(linkedin?.modalOpen, 1);
  assert.equal(linkedin?.qrShown, 1);

  // CSV export escapes headers and rows cleanly
  const csv = buildGrowthCsv([
    { day: "2026-12-08", category: "visit", channel: "=cmd", contentGroup: "daily", action: "first_visit", count: 3 },
  ]);
  assert.ok(csv.startsWith("day,category,channel,content_group,action,count\r\n"));
  assert.ok(csv.includes("'=cmd"));
});
