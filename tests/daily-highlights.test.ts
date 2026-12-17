// Two-layer daily report: core entries (selected + missedFacts) plus supplementary updates (picks)
// filling up to DAILY_TARGET = 3 total items. Failure cases:
// - a thin or zero-core daily fails to fill up to 3, or fills with items from the same event/week,
//   below their tier's dailyPickThresholds (T1 60, T1_5 65, T2 65), pending/no-value/candidate/composite/
//   summary-less/backfill/signal/outside-window reports, or breaks the combined PER_SOURCE = 2 cap;
// - same-event picks ignore representative authority (T1 beats T2);
// - a supplementary pick enters sections, metrics, weekly/monthly periodEntries, or formal leadItemId,
//   or blocks a later formal selection of the same event from entering the next daily's body;
// - a pick-only daily differs between loadReport, v1Daily, listReports, feedIssues, or leaks withdrawn picks;
// - a quiet day (no core entries and no qualifying picks) fills anything in or drops REPORTS.quiet.
import { editionAt, tag } from "./setup.ts";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { feedIssues, firstDaily, listReports, loadReport, v1Dailies, v1Daily } from "@aihot/backend/publication/reports";
import { wecomDailyDigestMarkdown } from "@aihot/backend/notify/daily-content";
import { composeDaily } from "@aihot/backend/reports/compose";
import { periodEntries } from "@aihot/backend/reports/edition";
import { mergeStoryInto } from "@aihot/backend/events/merge";
import { REPORTS } from "@aihot/site";
import { buildApp } from "../apps/api/src/app.ts";

const T = tag();
const MEDIA = `highlights-media-${T}`;
const OTHER = `highlights-other-${T}`;
const THIRD = `highlights-third-${T}`;
const OFFICIAL = `highlights-official-${T}`;
const SEMI = `highlights-semi-${T}`;
const SIGNAL = `highlights-signal-${T}`;
const app = await buildApp();
let n = 0;

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES
    (${MEDIA}, 'Media', 'rss', 'T2', 'editorial', '2100-01-01'),
    (${OTHER}, 'Other media', 'rss', 'T2', 'editorial', '2100-01-01'),
    (${THIRD}, 'Third media', 'rss', 'T2', 'editorial', '2100-01-01'),
    (${OFFICIAL}, 'Official Grid', 'rss', 'T1', 'editorial', '2100-01-01'),
    (${SEMI}, 'Semi Official', 'rss', 'T1_5', 'editorial', '2100-01-01'),
    (${SIGNAL}, 'Signal', 'rss', 'T2', 'hot_signal', '2100-01-01')`;
});
after(async () => { await app.close(); await stopBoss(); await closeDb(); });

/** `hours` before the edition time of `date`. */
const hoursBefore = (date: string, hours: number) => new Date(editionAt("daily", date).getTime() - hours * 3_600_000);

/** A report that arrived at `at`, scored `score` and selected or not, public from then on (a selection from `releasedAt`). */
async function report(
  title: string,
  at: Date,
  score: number,
  selected: boolean,
  source = MEDIA,
  releasedAt = at,
  opts: { scope?: string; summary?: string } = {},
): Promise<string> {
  const { articleId } = await upsertMaterial({
    sourceId: source,
    url: `https://example.com/${T}/${++n}`,
    title,
    bodyText: `${title} 正文`,
    bodyStatus: "ok",
    publishedAt: at,
    discoveredAt: at,
    via: "fetch",
  });
  await sql`UPDATE articles SET grouping_status = 'complete' WHERE id = ${articleId}`;
  const output = opts.scope ? { scope: opts.scope } : null;
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected, output)
    VALUES (${articleId}, 1, 'rule', 'pass', 'projects', ${title}, ${opts.summary ?? `${title}的摘要`}, ${score}, ${selected}, ${output ? sql.json(output) : null})`;
  const published = await publishArticle(articleId, { now: at, releasedAt });
  if (source !== SIGNAL) assert.deepEqual([published?.selected, published?.visibility], [selected, "public"], title);
  return articleId;
}

/** A fact of an event (a new event unless `story` is given), reported by `members`. */
async function fact(members: string[], story?: number): Promise<number> {
  const id = story ?? (await sql<{ id: number }[]>`INSERT INTO stories (public_id, title) VALUES (${randomUUID()}, '事件') RETURNING id`)[0]!.id;
  const [f] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${randomUUID()}, ${id}, '事实') RETURNING id`;
  for (const m of members) await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${f!.id}, ${m}, 'primary')`;
  await sql`UPDATE publications SET fact_id = ${f!.id}, story_id = ${id} WHERE article_id = ANY(${members})`;
  return id;
}

type Content = {
  lead: { title: string; leadParagraph: string } | null;
  leadItemId: string | null;
  highlights: string[];
  picks?: Array<{ itemId: string; title: string }>;
  metrics: Record<string, number>;
  sections: Array<{ items: Array<{ itemId: string; fillIn?: boolean }> }>;
  flashes: Array<{ itemId: string }>;
};
async function content(date: string): Promise<Content> {
  const [r] = await sql<{ content: Content }[]>`SELECT content FROM reports WHERE kind = 'daily' AND key = ${date}`;
  return r!.content;
}
const carried = (c: Content) => [...c.sections.flatMap((s) => s.items), ...c.flashes, ...(c.picks ?? [])].map((i) => i.itemId);

test("a thin issue fills supplementary picks up to 3 total with unified quality guards, authority preference, and combined per-source cap", async () => {
  const day = "2021-03-09";
  const earlier = await report("前一期的头条", hoursBefore(day, 30), 90, true);
  const covered = await fact([earlier]);
  await composeDaily("2021-03-08");

  const lead = await report("本期唯一的大事", hoursBefore(day, 5), 90, true, MEDIA);
  const leadStory = await fact([lead]);
  const sameAsLead = await report("头条事件的另一篇", hoursBefore(day, 4), 69, false, OTHER);
  await fact([sameAsLead], leadStory);

  // Same event reported by T2 (score 69) and T1 (score 65): T1 representative wins.
  const mediaBest = await report("同一招标媒体稿", hoursBefore(day, 3), 69, false, OTHER);
  const officialBest = await report("同一招标官方稿", hoursBefore(day, 2), 65, false, OFFICIAL);
  await fact([mediaBest, officialBest]);

  // Combined PER_SOURCE = 2 cap: MEDIA already has 1 in main (lead), so at most 1 more from MEDIA.
  const secondFromMedia = await report("媒体甲补充一", hoursBefore(day, 6), 67, false, MEDIA);
  await fact([secondFromMedia]);
  const thirdFromMedia = await report("媒体甲超限稿", hoursBefore(day, 7), 66, false, MEDIA);
  await fact([thirdFromMedia]);

  // Quality rejections:
  const belowT2 = await report("T2差一分的", hoursBefore(day, 2), 64, false, THIRD);
  const belowT15 = await report("T1_5差一分的", hoursBefore(day, 2), 64, false, SEMI);
  const composite = await report("一周储能合集", hoursBefore(day, 2), 69, false, THIRD, hoursBefore(day, 2), { scope: "composite" });
  const pending = await report("归组未完成", hoursBefore(day, 2), 69, false, THIRD);
  await sql`UPDATE articles SET grouping_status = 'pending' WHERE id = ${pending}`;
  const noValue = await report("无新增信息", hoursBefore(day, 2), 69, false, THIRD);
  await sql`UPDATE articles SET selection_adds_value = false WHERE id = ${noValue}`;
  const candidate = await report("待确认精选候选", hoursBefore(day, 2), 75, false, THIRD);
  await sql`UPDATE publications SET selection_candidate = true WHERE article_id = ${candidate}`;
  const followUp = await report("前一期事件的新进展", hoursBefore(day, 3), 68, false, THIRD);
  await fact([followUp], covered);
  const outside = await report("窗口之前的", hoursBefore(day, 25), 69, false, THIRD);
  const signal = await report("热度信源的", hoursBefore(day, 3), 69, false, SIGNAL);
  const nextIssues = await report("到截稿时刻才发布的精选", hoursBefore(day, 1), 95, true, OTHER, hoursBefore(day, 0));
  await fact([nextIssues]);

  await composeDaily(day);
  const c = await content(day);
  assert.equal(c.leadItemId, lead);
  assert.deepEqual(c.sections.flatMap((s) => s.items).map((i) => i.itemId), [lead], "only core entries enter sections");
  assert.deepEqual(c.picks?.map((p) => p.itemId), [officialBest, secondFromMedia], "fills to 3 total (1 main + 2 picks), preferring authoritative rep");
  assert.deepEqual(c.highlights, [officialBest, secondFromMedia]);
  for (const id of [mediaBest, sameAsLead, thirdFromMedia, belowT2, belowT15, composite, pending, noValue, candidate, followUp, outside, signal, nextIssues]) {
    assert.ok(!c.highlights.includes(id), id);
  }
  assert.equal(c.metrics.totalEvents, 1, "supplementary picks are not counted as core events");
  assert.equal(c.metrics.sourcesCount, 1);
  assert.deepEqual(await firstDaily(officialBest), { key: day, lead: false }, "a pick is listed in daily, never as formal lead");

  // Withdrawn after the issue: struck through on the page, omitted from v1 and RSS.
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${secondFromMedia}`;
  const site = (await loadReport("daily", day))!;
  assert.equal(site.leadItemId, lead, "withdrawal of a pick never changes formal lead");
  assert.deepEqual(site.highlights.map((h) => [h.itemId, h.available]), [[officialBest, true], [secondFromMedia, false]]);
  const v1 = (await v1Daily(day))!.report;
  assert.deepEqual(v1.highlights.map((h) => h.title), ["同一招标官方稿"]);
  const rss = (await feedIssues("daily", 50)).find((r) => r.key === day)!;
  assert.deepEqual(rss.sections.find((s) => s.label === "补充动态")?.items.map((i) => i.id), [officialBest]);
});

test("soft target of 3 total: 2 core fills 1 pick, 3 core fills none, and 0 core with 0 qualified publishes quiet day", async () => {
  const twoCore = "2021-04-06";
  const a1 = await report("头条", hoursBefore(twoCore, 9), 92, true, MEDIA);
  const a2 = await report("第二件大事", hoursBefore(twoCore, 8), 90, true, OTHER);
  const p1 = await report("补充第一", hoursBefore(twoCore, 3), 68, false, THIRD);
  const p2 = await report("补充第二", hoursBefore(twoCore, 4), 66, false, OFFICIAL);
  for (const id of [a1, a2, p1, p2]) await fact([id]);
  await composeDaily(twoCore);
  const c2 = await content(twoCore);
  assert.equal(c2.leadItemId, a1);
  assert.deepEqual(c2.picks?.map((p) => p.itemId), [p1], "2 core entries need only 1 supplementary pick to reach 3");
  assert.deepEqual(c2.highlights, [a2, p1]);

  const threeCore = "2021-04-13";
  const own: string[] = [];
  for (const [i, source] of [MEDIA, OTHER, THIRD].entries()) {
    own.push(await report(`大事 ${i}`, hoursBefore(threeCore, 9 - i), 90 - i, true, source));
  }
  const extra = await report("没必要补的", hoursBefore(threeCore, 3), 69, false, OFFICIAL);
  for (const id of [...own, extra]) await fact([id]);
  await composeDaily(threeCore);
  const c3 = await content(threeCore);
  assert.deepEqual(c3.highlights, own.slice(1));
  assert.equal(c3.picks, undefined, "3 core entries already meet the soft target of 3");

  const quiet = "2021-04-20";
  const lowT2 = await report("低于T2补选线", hoursBefore(quiet, 3), 64, false, MEDIA);
  const lowT1 = await report("低于T1补选线", hoursBefore(quiet, 2), 59, false, OFFICIAL);
  await fact([lowT2]);
  await fact([lowT1]);
  await composeDaily(quiet);
  const q = await content(quiet);
  assert.equal(q.leadItemId, null);
  assert.equal(q.lead?.title, REPORTS.quiet.title);
  assert.deepEqual(q.highlights, []);
  assert.equal(q.picks, undefined);
});

test("a zero-core daily with qualifying picks keeps sections empty, distinguishes visual lead from formal lead, skips weekly compilation, and never blocks next day's formal selection", async () => {
  const day = "2021-06-08";
  const at = hoursBefore(day, 4);
  const pending = await report("归组未完成", at, 69, false, OTHER);
  await sql`UPDATE articles SET grouping_status = 'pending' WHERE id = ${pending}`;
  const duplicate = await report("无新增信息", at, 69, false, OTHER);
  await sql`UPDATE articles SET selection_adds_value = false WHERE id = ${duplicate}`;
  const archived = await report("首轮导入", at, 69, false, OTHER);
  await sql`UPDATE publications SET backfill = true WHERE article_id = ${archived}`;
  const composite = await report("多事件汇总", at, 69, false, OTHER, at, { scope: "composite" });

  // 3 valid picks across sources, including T1 at 60 and T2 at 65-69; 3rd from MEDIA capped by PER_SOURCE = 2.
  const p1 = await report("澳洲光储融资进展", at, 69, false, MEDIA);
  const p1Dup = await report("同一项目另一篇", at, 68, false, OTHER);
  await fact([p1, p1Dup]);
  const p2 = await report("波兰独立储能投运", at, 66, false, MEDIA);
  await fact([p2]);
  const pMediaThird = await report("媒体甲第三篇应被限流", at, 65, false, MEDIA);
  await fact([pMediaThird]);
  const p3 = await report("电网公司并网公告", at, 60, false, OFFICIAL);
  await fact([p3]);

  await composeDaily(day);
  const issue = await content(day);
  assert.equal(issue.leadItemId, null, "supplementary pick is never a formal leadItemId");
  assert.equal(issue.lead, null, "pick-only daily derives visual lead dynamically for withdrawal safety");
  assert.deepEqual(issue.sections, [], "supplementary picks never enter sections");
  assert.equal(issue.metrics.totalEvents, 0);
  assert.deepEqual(issue.picks?.map((p) => p.itemId), [p1, p2, p3]);
  assert.deepEqual(issue.highlights, [p1, p2, p3]);
  assert.ok(!carried(issue).includes(pMediaThird), "combined PER_SOURCE=2 cap applies to pick-only days");
  for (const bad of [pending, duplicate, archived, composite]) assert.ok(!carried(issue).includes(bad), bad);
  assert.equal((await sql`SELECT selected FROM publications WHERE article_id = ${p1}`)[0]!.selected, false);

  // Outlets stay consistent and never promote a pick to formal lead.
  const site = (await loadReport("daily", day))!;
  assert.equal(site.leadItemId, null);
  assert.equal(site.lead?.title, "澳洲光储融资进展");
  assert.equal(site.lead?.leadParagraph, "澳洲光储融资进展的摘要");
  assert.deepEqual(site.highlights.map((h) => h.itemId), [p1, p2, p3]);
  const v1 = (await v1Daily(day))!.report;
  assert.equal(v1.lead?.title, "澳洲光储融资进展");
  assert.deepEqual(v1.highlights.map((h) => h.id), [p1, p2, p3]);
  assert.equal((await listReports("daily")).find((r) => r.key === day)?.title, "澳洲光储融资进展");
  const rss = (await feedIssues("daily", 50)).find((r) => r.key === day)!;
  assert.equal(rss.headline, "澳洲光储融资进展");
  assert.equal(rss.leadParagraph, "澳洲光储融资进展的摘要");
  assert.deepEqual(rss.sections[0]?.items.map((i) => i.id), [p1, p2, p3]);
  assert.deepEqual(await firstDaily(p1), { key: day, lead: false });

  // Weekly compilation ignores pick-only daily entries.
  const weekly = await periodEntries("2021-06-07", "2021-06-13");
  assert.equal(weekly.entries.length, 0);
  assert.equal(weekly.hasEntries, false);

  // Next day: official selected news on the SAME event as p1 enters sections cleanly!
  const nextDay = "2021-06-09";
  const officialFollow = await report("澳洲光储项目官方确认", hoursBefore(nextDay, 4), 88, true, OFFICIAL);
  const [fRow] = await sql<{ fact_id: number; story_id: number }[]>`SELECT fact_id, story_id FROM publications WHERE article_id = ${p1}`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fRow!.fact_id}, ${officialFollow}, 'primary')`;
  await sql`UPDATE publications SET fact_id = ${fRow!.fact_id}, story_id = ${fRow!.story_id} WHERE article_id = ${officialFollow}`;
  await composeDaily(nextDay);
  const nextIssue = await content(nextDay);
  assert.equal(nextIssue.leadItemId, officialFollow, "yesterday's pick-only item never blocks today's formal selection");

  // Withdrawing the first pick advances visual headline to the second pick cleanly.
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${p1}`;
  const afterWithdraw = (await loadReport("daily", day))!;
  assert.equal(afterWithdraw.leadItemId, null);
  assert.equal(afterWithdraw.lead?.title, "波兰独立储能投运");
  assert.equal((await v1Daily(day))!.report.lead?.title, "波兰独立储能投运");
  assert.equal((await feedIssues("daily", 50)).find((r) => r.key === day)?.headline, "波兰独立储能投运");
  assert.equal(await firstDaily(p1), null);
});

test("periodEntries does not award lead/highlight bonuses to fillIn entries", async () => {
  const day = "2021-07-06";
  const at = hoursBefore(day, 5);
  const fill = await report("补漏头条", at, 68, true, MEDIA);
  const formal = await report("正式精选", at, 70, true, OTHER);
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at)
    VALUES ('daily', ${day}, ${hoursBefore(day, 24)}, ${editionAt("daily", day)}, ${sql.json({
      date: day,
      leadItemId: fill,
      highlights: [formal],
      sections: [{ label: "项目与并网", items: [
        { itemId: fill, title: "补漏头条", sources: 1, fillIn: true },
        { itemId: formal, title: "正式精选", sources: 1 },
      ] }],
    } as never)}, now())`;
  const { entries } = await periodEntries("2021-07-05", "2021-07-11");
  assert.deepEqual(entries.map((e) => e.itemId), [formal, fill], "fillIn lead gets no +6 bonus to outrank higher-scoring formal selection");
});

test("the highlights never keep a selection out of the next issue, and never show an event twice in a week", async () => {
  const day = "2021-05-04";
  const lead = await report("周日的头条", hoursBefore(day, 5), 90, true, MEDIA);
  await fact([lead]);
  const shown = await report("周日看点第一", hoursBefore(day, 3), 69, false, OTHER);
  const shownStory = await fact([shown]);
  const merged = await report("周日看点第二", hoursBefore(day, 5), 67, false, THIRD);
  const mergedStory = await fact([merged]);
  await composeDaily(day);
  assert.deepEqual((await content(day)).highlights, [shown, merged]);

  const next = "2021-05-05";
  const monday = await report("周一的头条", hoursBefore(next, 5), 90, true, MEDIA);
  await fact([monday]);
  // The same news, now from its official source and selected: the body carries it in full.
  const official = await report("同一件事的官方消息", hoursBefore(next, 4), 95, true, OFFICIAL);
  const [f] = await sql<{ fact_id: number }[]>`SELECT fact_id FROM publications WHERE article_id = ${shown}`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${f!.fact_id}, ${official}, 'primary')`;
  await sql`UPDATE publications SET fact_id = ${f!.fact_id}, story_id = ${shownStory} WHERE article_id = ${official}`;
  const fresh = await report("周一新的值得看的", hoursBefore(next, 6), 66, false, THIRD);
  await fact([fresh]);
  // The second highlight's event has since been merged into an event with a new report.
  const joined = await report("合并进来的事件的新报道", hoursBefore(next, 2), 69, false, OTHER);
  await mergeStoryInto(mergedStory, await fact([joined]), "test", "test");
  await composeDaily(next);
  const c = await content(next);
  assert.ok(c.sections.flatMap((s) => s.items).some((i) => i.itemId === official), "shown only as a pick the day before");
  assert.deepEqual(c.picks?.map((p) => p.itemId), [fresh], "an event the week's picks showed is not shown again, even after merge");
});

test("withdrawing the sole formal lead keeps metrics, summaries, and lead order identical across web, v1, RSS, and WeCom", async () => {
  // Case 1: 1 formal lead (withdrawn) + 2 supplementary picks -> all outlets fall back to Pick A with its frozen summary and 0 totalEvents.
  const dayA = "2021-08-10";
  const atA = hoursBefore(dayA, 4);
  const formalA = await report("将被撤回的唯一头条", atA, 90, true, MEDIA);
  const pickA1 = await report("撤稿补位动态甲", atA, 69, false, OTHER);
  const pickA2 = await report("撤稿补位动态乙", atA, 67, false, THIRD);
  for (const id of [formalA, pickA1, pickA2]) await fact([id]);
  await composeDaily(dayA);
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${formalA}`;

  const siteA = (await loadReport("daily", dayA))!;
  const v1A = (await v1Daily(dayA))!.report;
  const idxA = (await v1Dailies(50)).items.find((r) => r.date === dayA)!;
  const rssA = (await feedIssues("daily", 50)).find((r) => r.key === dayA)!;
  assert.equal(siteA.leadItemId, null);
  assert.equal(siteA.metrics.totalEvents, 0, "withdrawn formal entry is not counted as an active event");
  for (const [name, pair] of Object.entries({
    site: [siteA.lead?.title, siteA.lead?.leadParagraph],
    v1: [v1A.lead?.title, v1A.lead?.leadParagraph],
    index: [idxA.leadTitle, idxA.leadParagraph],
    rss: [rssA.headline, rssA.leadParagraph],
  })) {
    assert.deepEqual(pair, ["撤稿补位动态甲", "撤稿补位动态甲的摘要"], name);
  }
  const wecomA = wecomDailyDigestMarkdown(siteA)!.markdown;
  assert.ok(wecomA.includes("**值得关注**：撤稿补位动态甲"), wecomA);
  assert.ok(wecomA.includes("共 2 条值得关注的动态"), wecomA);

  // Withdrawing the remaining picks as well yields quiet state everywhere.
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ANY(${[pickA1, pickA2]})`;
  const siteQuiet = (await loadReport("daily", dayA))!;
  assert.equal(siteQuiet.metrics.totalEvents, 0);
  assert.equal(siteQuiet.lead?.title, REPORTS.quiet.title);
  assert.equal((await v1Daily(dayA))!.report.lead?.title, REPORTS.quiet.title);
  assert.equal((await feedIssues("daily", 50)).find((r) => r.key === dayA)?.headline, REPORTS.quiet.title);
  assert.equal(wecomDailyDigestMarkdown(siteQuiet), null);

  // Case 2: 1 formal lead (withdrawn) + 1 follow-up flash + 2 supplementary picks -> every outlet leads with the flash and its frozen summary.
  const dayB = "2021-08-12";
  const atB = hoursBefore(dayB, 4);
  const formalB = await report("将被撤回的头条乙", atB, 92, true, MEDIA);
  const flashB = await report("项目最新跟进快讯", atB, 85, true, OTHER);
  const pickB1 = await report("补充动态丙", atB, 68, false, THIRD);
  const pickB2 = await report("补充动态丁", atB, 66, false, OFFICIAL);
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at)
    VALUES ('daily', ${dayB}, ${hoursBefore(dayB, 24)}, ${editionAt("daily", dayB)}, ${sql.json({
      date: dayB,
      leadItemId: formalB,
      lead: { title: "将被撤回的头条乙", leadParagraph: "将被撤回的头条乙的摘要" },
      highlights: [pickB1, pickB2],
      picks: [
        { itemId: pickB1, title: "补充动态丙", summary: "补充动态丙的摘要", sourceName: "Third media", sourceUrl: "https://example.com/b1", sourceId: THIRD, firstParty: false, role: "媒体", score: 68, publishedAt: atB.toISOString() },
        { itemId: pickB2, title: "补充动态丁", summary: "补充动态丁的摘要", sourceName: "Official Grid", sourceUrl: "https://example.com/b2", sourceId: OFFICIAL, firstParty: true, role: "官方", score: 66, publishedAt: atB.toISOString() },
      ],
      sections: [{ key: "projects", label: "项目与并网", items: [
        { itemId: formalB, title: "将被撤回的头条乙", summary: "将被撤回的头条乙的摘要", sourceName: "Media", sourceUrl: "https://example.com/fb", sourceId: MEDIA, firstParty: false, role: "媒体", score: 92, publishedAt: atB.toISOString(), sources: 1 },
      ] }],
      flashes: [
        { itemId: flashB, title: "项目最新跟进快讯", summary: "项目最新跟进快讯的摘要", sourceName: "Other media", sourceUrl: "https://example.com/fl", sourceId: OTHER, firstParty: false, role: "媒体", score: 85, publishedAt: atB.toISOString(), sources: 1 },
      ],
      metrics: { totalEvents: 1, sourcesCount: 1, firstPartyEvents: 0 },
    } as never)}, now())`;
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${formalB}`;

  const siteB = (await loadReport("daily", dayB))!;
  const v1B = (await v1Daily(dayB))!.report;
  const idxB = (await v1Dailies(50)).items.find((r) => r.date === dayB)!;
  const rssB = (await feedIssues("daily", 50)).find((r) => r.key === dayB)!;
  assert.equal(siteB.metrics.totalEvents, 0);
  for (const [name, pair] of Object.entries({
    site: [siteB.lead?.title, siteB.lead?.leadParagraph],
    v1: [v1B.lead?.title, v1B.lead?.leadParagraph],
    index: [idxB.leadTitle, idxB.leadParagraph],
    rss: [rssB.headline, rssB.leadParagraph],
  })) {
    assert.deepEqual(pair, ["项目最新跟进快讯", "项目最新跟进快讯的摘要"], name);
  }
  const wecomB = wecomDailyDigestMarkdown(siteB)!.markdown;
  assert.ok(wecomB.includes("**快讯**：项目最新跟进快讯"), wecomB);
  assert.ok(wecomB.includes("共 1 条快讯 · 2 条补充动态"), wecomB);
  assert.ok(!wecomB.includes("**头条**"), wecomB);
});
