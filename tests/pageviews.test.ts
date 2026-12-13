// Clean PV/UV database behavior and historical counter preservation.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { config } from "@aihot/backend/config";
import { loadPageviews, recordPageview, prunePageviewState } from "@aihot/backend/site/pageviews";
import { beijingDate } from "@aihot/contracts/time";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
after(async () => {
  await app.close();
  await closeDb();
});

beforeEach(async () => {
  await sql`DELETE FROM pageview_recent_pages`;
  await sql`DELETE FROM pageview_visitor_days`;
  await sql`DELETE FROM pageview_clean_days`;
  await sql`DELETE FROM pageview_days`;
});

const ip = "203.0.113.70";
const ua = "Mozilla/5.0 Chrome/145.0 Safari/537.36";
const time = new Date("2026-12-12T09:00:00+08:00");
const later = (seconds: number) => new Date(time.getTime() + seconds * 1000);

test("PV dedupes by visitor and page over 30 seconds; UV dedupes for the day", async () => {
  assert.equal(await recordPageview(ip, ua, "/", time), true);
  assert.equal(await recordPageview(ip, ua, "/", later(29)), false);
  assert.equal(await recordPageview(ip, ua, "/daily", later(29)), true);
  assert.equal(await recordPageview(ip, ua, "/", later(30)), true);
  assert.equal(await recordPageview(ip, ua + " Mobile", "/", later(30)), true);
  const stats = await loadPageviews(time);
  assert.equal(stats.day, beijingDate(time));
  assert.equal(stats.todayPv, 4);
  assert.equal(stats.todayUv, 2);
  assert.equal(stats.filtered.duplicate, 1);
  assert.equal(stats.totalPv, 4);
  assert.equal(stats.totalUv, 2);
});

test("concurrent reports count once; concurrent distinct pages for one visitor count one UV", async () => {
  const accepted = await Promise.all(Array.from({ length: 8 }, () => recordPageview(ip, ua, "/", time)));
  assert.equal(accepted.filter(Boolean).length, 1);
  await Promise.all(["/daily", "/all"].map(path => recordPageview(ip, ua, path, time)));
  const stats = await loadPageviews(time);
  assert.equal(stats.todayPv, 3);
  assert.equal(stats.todayUv, 1);
  assert.equal(stats.filtered.duplicate, 7);
});

test("new Beijing day counts new UV; purge hashes but not clean aggregates or legacy rows", async () => {
  await sql`INSERT INTO pageview_days (day, views) VALUES ('2026-12-12', 955), ('2026-12-11', 208)`;
  await recordPageview(ip, ua, "/", time);
  const nextDay = later(86400);
  await recordPageview(ip, ua, "/", nextDay);
  const hashes = await sql`SELECT visitor_hash FROM pageview_visitor_days ORDER BY day`;
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0]!.visitor_hash, hashes[1]!.visitor_hash);
  assert.ok(hashes.every(r => /^[0-9a-f]{64}$/.test(r.visitor_hash)));
  await prunePageviewState(nextDay);
  assert.equal((await sql`SELECT * FROM pageview_visitor_days`).length, 1);
  assert.equal((await sql`SELECT * FROM pageview_recent_pages`).length, 1);
  const stats = await loadPageviews(nextDay);
  assert.equal(stats.todayPv, 1);
  assert.equal(stats.todayUv, 1);
  assert.equal(stats.totalPv, 2);
  assert.equal(stats.totalUv, 2);
  assert.equal(stats.legacyToday, 0);
  assert.equal(stats.legacyTotal, 1163);
});

test("POST accepts verified reader reports and rejects bot, private pages and legacy empty reports", async () => {
  const origin = new URL(config.siteUrl).origin;
  const headers = { "x-real-ip": ip, "user-agent": ua, origin, referer: origin + "/", "sec-fetch-site": "same-origin" };
  const post = (path: string, extra = {}) => app.inject({ method: "POST", url: "/api/site/pageview", headers: { ...headers, ...extra }, payload: { path } });
  assert.equal((await post("/")).statusCode, 204);
  assert.equal((await post("/")).statusCode, 204);
  assert.equal((await post("/", { "user-agent": ua + " meta-webindexer/1.1" })).statusCode, 204);
  assert.equal((await post("/admin", { referer: origin + "/admin" })).statusCode, 204);
  assert.equal((await app.inject({ method: "POST", url: "/api/site/pageview", headers })).statusCode, 204);
  await app.inject({ method: "GET", url: "/api/health" });
  await app.inject({ method: "GET", url: "/api/site/pageview", headers });
  const stats = await loadPageviews();
  assert.equal(stats.todayPv, 1);
  assert.equal(stats.todayUv, 1);
  assert.deepEqual(stats.filtered, { bot: 1, invalid: 2, duplicate: 1, rateLimited: 0 });
  assert.equal(stats.legacyTotal, 0);
});
