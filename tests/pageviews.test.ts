// Public page-open counter: each record adds one to today's Beijing day and to the all-time sum;
// a POST to /api/site/pageview is 204 and counts; leftover days from other tests are not assumed.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { loadPageviews, recordPageview } from "@aihot/backend/site/pageviews";
import { beijingDate } from "@aihot/contracts/time";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
after(async () => {
  await app.close();
  await closeDb();
});

before(async () => {
  await sql`DELETE FROM pageview_days`;
});

test("recording a view increments today and the all-time total", async () => {
  const before = await loadPageviews();
  await recordPageview();
  await recordPageview();
  const after = await loadPageviews();
  assert.equal(after.day, beijingDate(new Date()));
  assert.equal(after.today, before.today + 2);
  assert.equal(after.total, before.total + 2);
});

test("yesterday's views sit in the total and not in today", async () => {
  await sql`DELETE FROM pageview_days`;
  await sql`INSERT INTO pageview_days (day, views) VALUES (${"2000-01-01"}::date, 7)`;
  await recordPageview();
  const after = await loadPageviews();
  assert.equal(after.today, 1);
  assert.equal(after.total, 8);
});

test("POST /api/site/pageview is 204 and counts once", async () => {
  await sql`DELETE FROM pageview_days`;
  const res = await app.inject({ method: "POST", url: "/api/site/pageview", headers: { "x-real-ip": "203.0.113.70" } });
  assert.equal(res.statusCode, 204, res.body);
  assert.deepEqual(await loadPageviews(), { day: beijingDate(new Date()), today: 1, total: 1 });
});
