// Content-group delivery: WeCom group robots get markdown, Feishu still gets its interactive card,
// the WeCom valve skips without leaving the process, and a missing markdown payload is recorded
// once so Feishu-only subjects are not retried forever.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { deliverContent, ensureContentTargets, resendDelivery } from "@aihot/backend/notify/deliver";
import { dailyDigestDedupeKey, pushDailyDigest, pushDueDailyDigest } from "@aihot/backend/notify/daily-digest";
import { pushSelected } from "@aihot/backend/notify/selected";
import { clipWecomMarkdown, wecomMarkdown } from "@aihot/backend/notify/wecom";
import { publishArticle } from "@aihot/backend/publication/publish";
import { dailyUrl, itemUrl, withUtmSource } from "@aihot/backend/publication/links";
import { beijingAt } from "@aihot/contracts/time";
import { EDITION_TIMES, ITEM_COPY } from "@aihot/site";
import { tag } from "./setup.ts";

const T = tag();
const SOURCE = `test-notify-${T}`;
const WECOM = `wecom-test-${T}`;
const FEISHU = `feishu-test-${T}`;
const WECOM_URL = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-notify";
const FEISHU_URL = "https://open.feishu.cn/open-apis/bot/v2/hook/test-notify";

const posted: Array<{ url: string; body: unknown }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://qyapi.weixin.qq.com/") || url.startsWith("https://open.feishu.cn/open-apis/bot/")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    posted.push({ url, body });
    if (url.startsWith("https://qyapi.weixin.qq.com/")) return Response.json({ errcode: 0, errmsg: "ok" });
    return Response.json({ code: 0, msg: "ok" });
  }
  return realFetch(input, init);
}) as typeof fetch;

process.env.WECOM_PUSH_WEBHOOK_URL = WECOM_URL;
process.env.FEISHU_PUSH_WEBHOOK_URL = FEISHU_URL;

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
            VALUES (${SOURCE}, 'Notify test', 'rss', 'T1', 'editorial', true, true, '2100-01-01')`;
});

after(async () => {
  globalThis.fetch = realFetch;
  config.wecomContentPushEnabled = false;
  config.wecomDailyDigestEnabled = false;
  config.feishuContentPushEnabled = false;
  await sql`DELETE FROM deliveries WHERE target_key IN (${WECOM}, ${FEISHU})`;
  await sql`DELETE FROM notify_targets WHERE key IN (${WECOM}, ${FEISHU})`;
  await sql`DELETE FROM reports WHERE kind = 'daily' AND key IN ('2099-06-15', '2099-06-16')`;
  await stopBoss();
  await closeDb();
});

async function target(key: string, kind: "wecom_webhook" | "feishu_webhook", ref: string, enabledAt = new Date(Date.now() - 60_000)) {
  await sql`DELETE FROM deliveries WHERE target_key = ${key}`;
  await sql`DELETE FROM notify_targets WHERE key = ${key}`;
  await sql`
    INSERT INTO notify_targets (key, purpose, kind, enabled, enabled_at, config_ref, note)
    VALUES (${key}, 'content', ${kind}, true, ${enabledAt}, ${ref}, ${key})`;
}

let n = 0;
async function article(): Promise<string> {
  n += 1;
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/notify-${T}-${n}`, title: `Notify ${n}`,
    bodyText: `BODY-${T}-${n}`, bodyHtml: `<p>BODY-${T}-${n}</p>`, bodyStatus: "ok", via: "fetch", publishedAt: new Date(Date.now() - 60_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${articleId}, 1, 'rule', 'pass', 'projects', ${`标题${n}-${T}`}, ${`摘要${n}-${T}`}, ${`理由${n}-${T}`}, 90, true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  return articleId;
}

test("WeCom markdown keeps the title, reason, category and both links", () => {
  const { markdown: md } = wecomMarkdown({
    articleId: "art-1", title: "意大利招标出清", summary: "容量价格下降。", reason: "影响南欧项目回报",
    reasonLabel: "推荐理由", category: "招标采购", sourceName: "Terna", published: "12月2日发布", url: "https://example.com/terna",
  });
  assert.match(md, /\*\*意大利招标出清\*\*/);
  assert.match(md, /招标采购/);
  assert.match(md, /\*\*推荐理由\*\*：影响南欧项目回报/);
  assert.match(md, /Terna · 12月2日发布/);
  assert.match(md, /\[BESSHot 查看\]\(/);
  assert.ok(md.includes(itemUrl("art-1")));
  assert.match(md, /\[原文\]\(https:\/\/example.com\/terna\)/);
});

test("WeCom markdown is clipped to 4096 UTF-8 bytes", () => {
  const clipped = clipWecomMarkdown("储".repeat(2000));
  assert.ok(Buffer.byteLength(clipped, "utf8") <= 4096);
  assert.ok(clipped.endsWith("\n…"));
});

test("an enabled WeCom target receives markdown when its valve is on", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  const results = await deliverContent({
    subjectKind: "custom", subjectId: `s-${T}-1`, dedupeKey: `selected:article:s-${T}-1`,
    contentAt: new Date(), card: { header: { title: "card" } }, wecom: { markdown: "**标题**\n\n摘要" },
  });
  assert.deepEqual(results, [{ target: WECOM, status: "sent" }]);
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.url, WECOM_URL);
  assert.deepEqual(posted[0]!.body, { msgtype: "markdown", markdown: { content: "**标题**\n\n摘要" } });
  config.wecomContentPushEnabled = false;
});

test("the WeCom valve records skipped and does not call the robot", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = false;
  const results = await deliverContent({
    subjectKind: "custom", subjectId: `s-${T}-2`, dedupeKey: `selected:article:s-${T}-2`,
    contentAt: new Date(), card: {}, wecom: { markdown: "**标题**" },
  });
  assert.deepEqual(results, [{ target: WECOM, status: "skipped" }]);
  assert.equal(posted.length, 0);
});

test("a WeCom target without markdown is skipped once and not retried", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  const req = {
    subjectKind: "custom" as const, subjectId: `e-${T}`, dedupeKey: `custom:${T}:e:announce`,
    contentAt: new Date(), card: { header: { title: "notice" } },
  };
  assert.deepEqual(await deliverContent(req), [{ target: WECOM, status: "skipped" }]);
  assert.deepEqual(await deliverContent(req), []);
  assert.equal(posted.length, 0);
  const [row] = await sql<{ status: string; response: string | null }[]>`SELECT status, response FROM deliveries WHERE target_key = ${WECOM} AND dedupe_key = ${req.dedupeKey}`;
  assert.deepEqual(row, { status: "skipped", response: "no message for this channel" });
  config.wecomContentPushEnabled = false;
});

test("Feishu still posts an interactive card while WeCom posts markdown", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  await target(FEISHU, "feishu_webhook", "FEISHU_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  config.feishuContentPushEnabled = true;
  const card = { header: { title: { tag: "plain_text", content: "飞书标题" } } };
  const results = await deliverContent({
    subjectKind: "custom", subjectId: `s-${T}-3`, dedupeKey: `selected:article:s-${T}-3`,
    contentAt: new Date(), card, wecom: { markdown: "**飞书标题**" },
  });
  assert.equal(results.filter((r) => r.status === "sent").length, 2);
  const wecom = posted.find((p) => p.url === WECOM_URL);
  const feishu = posted.find((p) => p.url === FEISHU_URL);
  assert.deepEqual(wecom?.body, { msgtype: "markdown", markdown: { content: "**飞书标题**" } });
  assert.deepEqual(feishu?.body, { msg_type: "interactive", card });
  config.wecomContentPushEnabled = false;
  config.feishuContentPushEnabled = false;
});

test("content older than enabled_at is not back-filled", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL", new Date());
  config.wecomContentPushEnabled = true;
  const results = await deliverContent({
    subjectKind: "custom", subjectId: `s-${T}-old`, dedupeKey: `selected:article:s-${T}-old`,
    contentAt: new Date(Date.now() - 3600_000), card: {}, wecom: { markdown: "**旧文**" },
  });
  assert.deepEqual(results, []);
  assert.equal(posted.length, 0);
  config.wecomContentPushEnabled = false;
});

test("resend posts the stored WeCom markdown", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  await deliverContent({
    subjectKind: "custom", subjectId: `s-${T}-fail`, dedupeKey: `selected:article:s-${T}-fail`,
    contentAt: new Date(), card: {}, wecom: { markdown: "**补发**" },
  });
  const [row] = await sql<{ id: number }[]>`SELECT id FROM deliveries WHERE target_key = ${WECOM} AND dedupe_key = ${`selected:article:s-${T}-fail`}`;
  await sql`UPDATE deliveries SET status = 'failed' WHERE id = ${row!.id}`;
  posted.length = 0;
  assert.deepEqual(await resendDelivery(row!.id), { status: "sent" });
  assert.deepEqual(posted[0]!.body, { msgtype: "markdown", markdown: { content: "**补发**" } });
  config.wecomContentPushEnabled = false;
});

test("a live selected item is pushed to WeCom as markdown", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  const id = await article();
  const outcome = await pushSelected(id);
  assert.equal(outcome.status, "pushed");
  const body = posted[0]!.body as { msgtype: string; markdown: { content: string } };
  assert.equal(body.msgtype, "markdown");
  assert.match(body.markdown.content, /\*\*标题\d+-/);
  assert.ok(body.markdown.content.includes(ITEM_COPY.reasonLabel));
  assert.match(body.markdown.content, /项目进展/);
  assert.ok(body.markdown.content.includes(itemUrl(id)));
  config.wecomContentPushEnabled = false;
});

test("ensureContentTargets inserts the WeCom row disabled", async () => {
  await ensureContentTargets();
  const [row] = await sql<{ kind: string; enabled: boolean; config_ref: string | null }[]>`
    SELECT kind, enabled, config_ref FROM notify_targets WHERE key = 'wecom-content-main'`;
  assert.deepEqual(row, { kind: "wecom_webhook", enabled: false, config_ref: "WECOM_PUSH_WEBHOOK_URL" });
});

test("pushSelected delays a selected article until visible_after has passed", async () => {
  posted.length = 0;
  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL");
  config.wecomContentPushEnabled = true;
  const id = await article();
  const now = new Date();
  const visibleAfter = new Date(now.getTime() + 10 * 60_000);
  await sql`UPDATE publications SET visible_after = ${visibleAfter} WHERE article_id = ${id}`;

  const held = await pushSelected(id, now);
  assert.equal(held.status, "retry");
  if (held.status === "retry") {
    assert.equal(held.reason, "release gate");
    assert.equal(held.after.getTime(), visibleAfter.getTime() + 5_000);
  }
  assert.equal(posted.length, 0);

  const pushed = await pushSelected(id, new Date(visibleAfter.getTime() + 5_000));
  assert.equal(pushed.status, "pushed");
  assert.equal(posted.length, 1);

  posted.length = 0;
  const unreleased = await article();
  await sql`UPDATE publications SET visible_after = NULL WHERE article_id = ${unreleased}`;
  assert.deepEqual(await pushSelected(unreleased), { status: "skipped", reason: "not released" });
  assert.equal(posted.length, 0);
  config.wecomContentPushEnabled = false;
});

test("WeCom daily digest is gated by WECOM_DAILY_DIGEST_ENABLED, deduplicated per date, and ignores backfills or quiet days", async () => {
  const date = "2099-06-15";
  const quietDate = "2099-06-16";
  const atEdition = new Date(beijingAt(date, EDITION_TIMES.daily).getTime() + 5 * 60_000);
  const beforeEdition = new Date(beijingAt(date, EDITION_TIMES.daily).getTime() - 5 * 60_000);
  const generatedAt = new Date(beijingAt(date, EDITION_TIMES.daily).getTime() + 60_000);

  await sql`DELETE FROM reports WHERE kind = 'daily' AND key IN (${date}, ${quietDate})`;
  await sql`INSERT INTO reports (kind, key, issue_number, window_start, window_end, content, generated_at)
    VALUES ('daily', ${date}, 901, ${new Date(generatedAt.getTime() - 86400_000)}, ${generatedAt}, ${sql.json({
      date,
      lead: { title: "英国批准首批长时储能项目", leadParagraph: "Ofgem 公布首批 16 个入选项目。" },
      leadItemId: null,
      highlights: [],
      sections: [{
        key: "policy",
        label: "政策与市场",
        items: [
          { itemId: null, title: "英国批准首批长时储能项目", summary: "Ofgem 公布首批 16 个入选项目。", sourceName: "Ofgem", sourceUrl: "https://www.ofgem.gov.uk/example" },
          { itemId: null, title: "澳大利亚 CIS 授标 6.5 GWh 储能", summary: "17 个项目获得支持。", sourceName: "ESS News", sourceUrl: "https://www.ess-news.com/example" },
        ],
      }],
      flashes: [],
      metrics: { totalEvents: 2, sourcesCount: 2, firstPartyEvents: 1 },
    })}, ${generatedAt})`;
  await sql`INSERT INTO reports (kind, key, issue_number, window_start, window_end, content, generated_at)
    VALUES ('daily', ${quietDate}, 902, ${generatedAt}, ${new Date(generatedAt.getTime() + 86400_000)}, ${sql.json({
      date: quietDate,
      lead: { title: "今日安静，无大事发生", leadParagraph: "过去 24 小时无新增大事。" },
      leadItemId: null,
      highlights: [],
      sections: [],
      flashes: [],
      metrics: { totalEvents: 0, sourcesCount: 0, firstPartyEvents: 0 },
    })}, ${new Date(generatedAt.getTime() + 86400_000)})`;

  await target(WECOM, "wecom_webhook", "WECOM_PUSH_WEBHOOK_URL", new Date(generatedAt.getTime() - 3600_000));
  await target(FEISHU, "feishu_webhook", "FEISHU_PUSH_WEBHOOK_URL", new Date(generatedAt.getTime() - 3600_000));

  try {
    // Safety valve OFF by default: never sends.
    posted.length = 0;
    config.wecomDailyDigestEnabled = false;
    config.wecomContentPushEnabled = false;
    config.feishuContentPushEnabled = true;
    assert.deepEqual(await pushDailyDigest(date, atEdition), { status: "skipped", reason: "daily digest disabled" });
    assert.equal(posted.length, 0);

    // Valve ON (even while WECOM_CONTENT_PUSH_ENABLED is OFF): sends once to WeCom only.
    config.wecomDailyDigestEnabled = true;
    assert.deepEqual(await pushDueDailyDigest(beforeEdition), { status: "skipped", reason: "before edition time" });
    assert.equal(posted.length, 0);

    const first = await pushDueDailyDigest(atEdition);
    assert.equal(first.status, "pushed");
    assert.equal(posted.length, 1, "only WeCom target receives daily digest, not Feishu");
    assert.equal(posted[0]!.url, WECOM_URL);
    const md = (posted[0]!.body as { markdown: { content: string } }).markdown.content;
    assert.match(md, /英国批准首批长时储能项目/);
    assert.match(md, /Ofgem/);
    assert.match(md, /https:\/\/www\.ofgem\.gov\.uk\/example/);
    assert.ok(md.includes(withUtmSource(dailyUrl(date), "wecom_daily")));

    const [delivery] = await sql<{ subject_kind: string; subject_id: string; dedupe_key: string; status: string }[]>`
      SELECT subject_kind, subject_id, dedupe_key, status FROM deliveries WHERE target_key = ${WECOM} AND dedupe_key = ${dailyDigestDedupeKey(date)}`;
    assert.deepEqual(delivery, { subject_kind: "daily_report", subject_id: date, dedupe_key: `daily_report:${date}`, status: "sent" });

    // Retry / regeneration on the same date never double-sends.
    posted.length = 0;
    const second = await pushDailyDigest(date, atEdition);
    assert.equal(second.status, "skipped");
    assert.equal(posted.length, 0);

    // Backfill date (different Beijing day) is skipped.
    assert.deepEqual(await pushDailyDigest(date, new Date(atEdition.getTime() + 86400_000)), { status: "skipped", reason: "not today" });
    assert.equal(posted.length, 0);

    // Quiet day is skipped without pushing empty message.
    assert.deepEqual(await pushDailyDigest(quietDate, new Date(atEdition.getTime() + 86400_000)), { status: "skipped", reason: "quiet day" });
    assert.equal(posted.length, 0);

    // An operator confirmed that the first push is missing. Recovery re-reads the issue.
    const [stored] = await sql<{ id: number }[]>`
      UPDATE deliveries SET status = 'failed' WHERE target_key = ${WECOM} AND dedupe_key = ${dailyDigestDedupeKey(date)} RETURNING id`;
    const [issue] = await sql`SELECT id, revision, content FROM reports WHERE kind = 'daily' AND key = ${date}`;
    await sql`INSERT INTO report_revisions (report_id, revision, content, generated_at, reason)
      VALUES (${issue!.id}, ${issue!.revision}, ${sql.json(issue!.content)}, ${generatedAt}, 'test correction')`;
    const corrected = {
      sections: [{ label: "勘误", items: [{ itemId: null, title: "批准规模更正为 12 个项目", summary: "来源修正。", sourceName: "Ofgem", sourceUrl: "https://www.ofgem.gov.uk/revised" }] }],
    };
    await sql`UPDATE reports SET revision = revision + 1, generated_at = generated_at + interval '2 minutes',
      content = ${sql.json(corrected)} WHERE id = ${issue!.id}`;
    await sql`UPDATE notify_targets SET enabled_at = ${new Date(generatedAt.getTime() + 60_000)} WHERE key = ${WECOM}`;
    await assert.rejects(resendDelivery(stored!.id), /不再符合推送条件/, "a revision does not backfill a group enabled after initial release");
    await sql`UPDATE notify_targets SET enabled_at = ${new Date(generatedAt.getTime() - 60_000)} WHERE key = ${WECOM}`;
    assert.deepEqual(await resendDelivery(stored!.id), { status: "sent" });
    const correctedMessage = (posted.at(-1)!.body as { markdown: { content: string } }).markdown.content;
    assert.match(correctedMessage, /批准规模更正为 12 个项目/);
    assert.doesNotMatch(correctedMessage, /首批 16 个入选项目/);
    posted.length = 0;
    await sql`UPDATE deliveries SET status = 'unknown' WHERE id = ${stored!.id}`;
    await sql`UPDATE reports SET content = '{"sections":[]}'::jsonb WHERE id = ${issue!.id}`;
    await assert.rejects(resendDelivery(stored!.id), /不再符合推送条件/, "recovery cannot send an obsolete body after its public contents disappear");
    assert.equal(posted.length, 0);
  } finally {
    config.wecomDailyDigestEnabled = false;
    config.feishuContentPushEnabled = false;
  }
});
