// Content processing: body extraction when the source needs it → analysis → publish → event grouping.
// Every article reaches the queues through queueProcessing, which records when it was queued. A failed
// step records when to try again and schedules that retry in the same transaction. The sweep
// recovers jobs that were never created or have waited half an hour. A provider outage makes
// an article wait and retry with backoff; only a permanent refusal or exhausted retries end in
// "failed", which the admin re-queues in bulk.
import type { PgBoss } from "pg-boss";
import { sql, type Db } from "../db.ts";
import { extractArticleBody, pageFetchable } from "../content/extract.ts";
import { analyzeArticle } from "../editorial/analyze.ts";
import { ANALYSIS_PURPOSES } from "../editorial/models.ts";
import { isHistorical } from "../content/materials.ts";
import { publishArticle, republishTx } from "../publication/publish.ts";
import { BudgetExceededError, failedReceiptId, failureKind } from "../providers/receipts.ts";
import { editorialPolicy } from "../modules.ts";
import { readsWhole, sourceFetchesBody } from "../sources/uses.ts";
import { shutdownSignal } from "../lib/shutdown.ts";
import { articlePriority, enqueue, QUEUES, work, type JobData } from "./queue.ts";

/** Minutes to wait after the n-th failed attempt; one more failure after the last ends in "failed". */
const RETRY_MINUTES = [5, 10, 20, 40, 60, 120, 240, 360];
/** Unusable model output is retried less: each retry is a paid call. */
const MAX_OUTPUT_FAILURES = 3;
/** Extraction gives up after this many errors and the article is judged on what it has. */
const MAX_EXTRACT_FAILURES = 3;
/** An article queued this long ago is queued again, in case its job was lost. */
const QUEUED_STALE = "30 minutes";

type Step = "extract" | "analyze";

interface Route {
  step: Step;
  /** Not an editorial source: no analysis; the post goes straight to event grouping as discussion evidence. */
  signal: boolean;
  historical: boolean;
}

/**
 * The article's next step: its body first while none is confirmed and the source asks for full text,
 * when there is only a title or a feed summary (the analysis judges the whole article), or when an X
 * post links an X Article (fetched before judging; a discussion post only while it is news, as
 * history adds no heat). A post of a source a module reads (sources.uses) is fetched like a report
 * while it is news: the module reads all of it.
 */
async function route(articleId: string, db: Db): Promise<Route | null> {
  const [row] = await db<{ body_status: string; participation_mode: string; kind: string; config: Record<string, unknown>; uses: string[]; url: string; bare: boolean; backfill: boolean; published_at: Date | null; discovered_at: Date }[]>`
    SELECT a.body_status, s.participation_mode, s.kind, s.config, s.uses, a.url, (coalesce(a.body_text, '') = '' AND a.x_post IS NULL) AS bare,
           a.backfill, a.published_at, a.discovered_at
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.id = ${articleId}`;
  if (!row) return null;
  const historical = isHistorical(row);
  const signal = row.participation_mode !== "editorial";
  const whole = readsWhole(row) && (!signal || !historical);
  const pending = row.body_status === "pending";
  const wantsBody = sourceFetchesBody(row.kind, row.config);
  const needsPage = whole && pageFetchable(row.url, row.kind) && (wantsBody || row.bare);
  const needsXArticle = row.kind === "x_search" && (whole || (row.participation_mode === "hot_signal" && !historical));
  return { step: pending && (needsPage || needsXArticle) ? "extract" : "analyze", signal, historical };
}

/**
 * The one way to hand an article to processing. `attemptTag` makes an explicit re-evaluation a new
 * (paid) request; the same tag reuses its receipt. With `db`, the job commits with the caller's write.
 * Posts of non-editorial sources skip the analysis queue: they only need recording and grouping.
 */
export async function queueProcessing(articleId: string, opts: { step?: Step; attemptTag?: string; db?: Db } = {}): Promise<string | null> {
  if (!opts.db) return sql.begin(tx => queueProcessing(articleId, { ...opts, db: tx }));
  const db = opts.db;
  const r = await route(articleId, db);
  if (!r) return null;
  const step = opts.step ?? r.step;
  const [queued] = await db<{ revision: number; processing_attempt_tag: string | null; processing_retry_at: Date | null }[]>`
    UPDATE articles SET processing_queued_at = greatest(now(), processing_retry_at),
      processing_attempt_tag = coalesce(${opts.attemptTag ?? null}, processing_attempt_tag)
    WHERE id = ${articleId} RETURNING revision, processing_attempt_tag, processing_retry_at`;
  if (!queued) return null;
  // Extraction and the sweep only carry articleId; retain the current evaluation's paid identity.
  const attemptTag = queued.processing_attempt_tag ?? undefined;
  const startAfter = queued.processing_retry_at ?? undefined;
  const retryAt = startAfter?.toISOString();
  const job = { articleId, revision: queued.revision, ...(retryAt ? { retryAt } : {}) };
  // Waiting work must not suppress a changed revision or an explicit re-evaluation.
  const key = `${articleId}:${queued.revision}:${attemptTag ?? ""}`;
  const singletonKey = retryAt ? `${key}:${retryAt}` : key;
  if (step === "extract") return enqueue(QUEUES.extractBody, job,
    { singletonKey, priority: articlePriority({ historical: r.historical }), startAfter }, db);
  if (r.signal && !attemptTag) {
    return enqueue(QUEUES.groupSignal, { articleId, signalOnly: true }, { singletonKey: articleId, priority: articlePriority(r) }, db);
  }
  return enqueue(QUEUES.analyze, attemptTag ? { ...job, attemptTag } : job,
    { singletonKey, priority: articlePriority({ historical: r.historical }), startAfter }, db);
}

/**
 * Whether processed material goes on to event grouping: an editorial report its analysis passed
 * (history too, which groupArticle settles without founding events), or a discussion post while it is
 * news. Everything else is finished once processed, and its grouping stays pending.
 */
export function needsGrouping(m: { participationMode: string; historical: boolean; relevance?: string | null }): boolean {
  return m.participationMode === "editorial" ? m.relevance === "pass" : m.participationMode === "hot_signal" && !m.historical;
}

/**
 * A post of a non-editorial source: recorded (hot_signal material only feeds heat; isolated material
 * never reaches public surfaces). Returns whether it is discussion evidence to group.
 */
export async function settleNonEditorial(articleId: string): Promise<{ group: boolean }> {
  const [row] = await sql<{ participation_mode: string; backfill: boolean; published_at: Date | null; discovered_at: Date }[]>`
    UPDATE articles a SET processing_state = 'skipped', processing_attempts = 0, processing_retry_at = NULL, processing_queued_at = NULL
    FROM sources s WHERE s.id = a.source_id AND a.id = ${articleId} AND s.participation_mode <> 'editorial'
    RETURNING s.participation_mode, a.backfill, a.published_at, a.discovered_at`;
  if (!row) return { group: false };
  await publishArticle(articleId);
  return { group: needsGrouping({ participationMode: row.participation_mode, historical: isHistorical(row) }) };
}

async function processingInput(articleId: string) {
  const [row] = await sql<{ participation_mode: string; revision: number; processing_attempt_tag: string | null; processing_retry_at: Date | null;
    backfill: boolean; published_at: Date | null; discovered_at: Date }[]>`
    SELECT s.participation_mode, a.revision, a.processing_attempt_tag, a.processing_retry_at, a.backfill, a.published_at, a.discovered_at
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.id = ${articleId}`;
  return row ? { ...row, historical: isHistorical(row) } : null;
}

type ProcessingInput = NonNullable<Awaited<ReturnType<typeof processingInput>>>;
type QueuedAnalysis = Omit<JobData["content.analyze"], "articleId"> & { queued?: boolean };

/**
 * The analysis job: the article's current revision through analysis and publication; failures wait,
 * retry or end in "failed" (afterFailure). attemptTag makes an explicit re-evaluation a new (paid)
 * request; the same tag reuses its receipt.
 */
export async function processArticle(articleId: string, opts: QueuedAnalysis = {}): Promise<{ state: string; retryAt?: Date }> {
  const row = await processingInput(articleId);
  if (!row) return { state: "missing" };
  if ((opts.revision !== undefined && opts.revision !== row.revision)
    || ((opts.queued || opts.attemptTag !== undefined) && (opts.attemptTag ?? null) !== row.processing_attempt_tag)
    || (opts.queued && opts.retryAt !== row.processing_retry_at?.toISOString())) return { state: "stale" };
  try {
    return await processRevision(articleId, row);
  } catch (error) {
    return afterFailure(articleId, row, error);
  }
}

async function processRevision(articleId: string, row: ProcessingInput): Promise<{ state: string }> {
  if (row.participation_mode !== "editorial") {
    // Normally queued straight for grouping (queueProcessing); an explicit re-evaluation lands here.
    const { group } = await settleNonEditorial(articleId);
    if (group) await enqueue(QUEUES.groupSignal, { articleId, signalOnly: true }, { singletonKey: articleId, priority: articlePriority({ signal: true, historical: row.historical }) });
    return { state: "skipped" };
  }
  const result = await analyzeArticle(articleId, {
    attemptTag: row.processing_attempt_tag ?? undefined,
    expected: { revision: row.revision, attemptTag: row.processing_attempt_tag },
  });
  if (!result) return { state: "missing" };
  if (result.stale) return { state: "stale" }; // the newer revision or evaluation has its own job
  // Only a title or a feed summary: extraction queues the analysis again.
  if (result.needsBody || !result.output) {
    await queueProcessing(articleId, { step: "extract" });
    return { state: "fetching-body" };
  }
  const relevance = result.output.relevance;
  return sql.begin(async tx => {
    const [current] = await tx`SELECT 1 FROM articles WHERE id = ${articleId} AND revision = ${row.revision}
      AND processing_attempt_tag IS NOT DISTINCT FROM ${row.processing_attempt_tag}
      AND date_trunc('milliseconds', processing_retry_at) IS NOT DISTINCT FROM ${row.processing_retry_at} FOR UPDATE`;
    if (!current) return { state: "stale" };
    await republishTx(tx, articleId);
    if (needsGrouping({ participationMode: row.participation_mode, historical: row.historical, relevance })) {
      await enqueue(QUEUES.group, { articleId }, { singletonKey: articleId, priority: articlePriority({ signal: false, historical: row.historical }) }, tx);
    }
    await tx`UPDATE articles SET processing_attempts = 0, processing_retry_at = NULL, processing_queued_at = NULL WHERE id = ${articleId}`;
    return { state: relevance };
  });
}

/** Waits and retries for passing trouble; marks "failed" for refusals and exhausted retries. */
async function afterFailure(articleId: string, input: ProcessingInput, error: unknown): Promise<{ state: string; retryAt?: Date }> {
  // Let pg-boss retry this job after restart, reusing settled receipts. A deploy is not an article
  // failure and must neither consume processing_attempts nor turn an incomplete chain terminal.
  if (shutdownSignal.signal.aborted) throw error;
  const message = String(error instanceof Error ? error.message : error).slice(0, 500);
  const kind = failureKind(error);
  return sql.begin(async tx => {
    const [a] = await tx<{ processing_attempts: number }[]>`
      SELECT processing_attempts FROM articles WHERE id = ${articleId} AND revision = ${input.revision}
        AND processing_attempt_tag IS NOT DISTINCT FROM ${input.processing_attempt_tag}
        AND date_trunc('milliseconds', processing_retry_at) IS NOT DISTINCT FROM ${input.processing_retry_at}
      FOR UPDATE`;
    if (!a) return { state: "stale" };
    const waiting = kind === "busy" || kind === "budget";
    const attempts = a.processing_attempts + (waiting || kind === "unknown" ? 0 : 1);
    const exhausted = attempts > RETRY_MINUTES.length || (kind === "unusable" && attempts >= MAX_OUTPUT_FAILURES);
    if (kind === "unknown" || kind === "refused" || exhausted) {
      // A possibly billed request waits for the existing audited receipt recovery.
      const detail = kind === "unknown" ? `receipt ${failedReceiptId(error)} outcome unknown` : message;
      await tx`UPDATE articles SET processing_state = 'failed', processing_error = ${detail}, processing_attempts = ${attempts},
                 processing_retry_at = NULL, processing_queued_at = NULL WHERE id = ${articleId}`;
      return { state: kind === "unknown" ? "unknown-receipt" : "failed" };
    }
    const seconds = waiting ? (error instanceof BudgetExceededError ? error.retryAfterSeconds : 60) : RETRY_MINUTES[attempts - 1]! * 60;
    const retryAt = new Date(Date.now() + seconds * 1000);
    await tx`UPDATE articles SET processing_state = 'new', processing_error = ${message}, processing_attempts = ${attempts},
               processing_retry_at = ${retryAt}, processing_queued_at = NULL WHERE id = ${articleId}`;
    await queueProcessing(articleId, { step: "analyze", db: tx });
    return { state: waiting ? "waiting" : "retrying", retryAt };
  });
}

export async function registerContentJobs(boss: PgBoss) {
  // A successful fetch proves work was ready. Let that slot check again without waiting a full
  // poll interval. Empty polls and uncaught failures still use the existing two-second pace.
  for (let slot = 0; slot < 6; slot++) {
    let workerId: string | undefined;
    workerId = await work(boss, QUEUES.analyze, { pollingIntervalSeconds: 2 }, async ({ articleId, ...job }) => {
      const result = await processArticle(articleId, { ...job, queued: true });
      if (workerId) boss.notifyWorker(workerId);
      return result;
    });
  }
}

/**
 * Body extraction before analysis. Failures are retried a few times; after that the article is judged
 * on the excerpt it has ("unconfirmed" body, never a wrong one).
 */
export async function registerExtractionJobs(boss: PgBoss) {
  await work(boss, QUEUES.extractBody, { localConcurrency: 4, pollingIntervalSeconds: 2 }, async ({ articleId, revision, retryAt }) => {
    const [input] = await sql<{ revision: number; processing_retry_at: Date | null }[]>`
      SELECT revision, processing_retry_at FROM articles WHERE id = ${articleId}`;
    if (!input) return { state: "missing" };
    if ((revision !== undefined && revision !== input.revision) || retryAt !== input.processing_retry_at?.toISOString()) return { state: "stale" };
    try {
      const state = await extractArticleBody(articleId);
      // Extraction's failures do not count against the analysis that follows (a new revision starts over anyway).
      if (state !== "skipped") await sql`UPDATE articles SET processing_attempts = 0, processing_retry_at = NULL WHERE id = ${articleId} AND revision = ${input.revision}`;
      // A newer revision may still need a body after this task's result was discarded.
      await queueProcessing(articleId);
      return { state };
    } catch (error) {
      // A deploy is not the article's failure: pg-boss retries this job after the restart, as for analysis.
      if (shutdownSignal.signal.aborted) throw error;
      const message = String(error instanceof Error ? error.message : error).slice(0, 500);
      return sql.begin(async tx => {
        const due = new Date(Date.now() + 10 * 60_000);
        const [a] = await tx<{ processing_attempts: number }[]>`
          UPDATE articles SET processing_attempts = processing_attempts + 1, processing_error = ${`extract: ${message}`},
            processing_queued_at = NULL, processing_retry_at = ${due}
          WHERE id = ${articleId} AND revision = ${input.revision} AND body_status <> 'ok'
            AND date_trunc('milliseconds', processing_retry_at) IS NOT DISTINCT FROM ${input.processing_retry_at}
          RETURNING processing_attempts`;
        if (!a) {
          await queueProcessing(articleId, { db: tx });
          return { state: "skipped" };
        }
        if (a.processing_attempts < MAX_EXTRACT_FAILURES) {
          await queueProcessing(articleId, { step: "extract", db: tx });
          return { state: "retrying", retryAt: due };
        }
        await tx`UPDATE articles SET body_status = 'unconfirmed', processing_attempts = 0, processing_retry_at = NULL
          WHERE id = ${articleId} AND body_status = 'pending'`;
        await queueProcessing(articleId, { db: tx });
        return { state: "unconfirmed" };
      });
    }
  });
}

/**
 * The recovery sweep: due articles whose job was never created or whose job has waited half an hour
 * (pg-boss refuses the duplicate while it still exists). Returns the jobs actually created.
 */
export async function sweepUnprocessed(): Promise<{ enqueued: number }> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM articles
    WHERE processing_state = 'new' AND created_at < now() - interval '3 minutes'
      AND (processing_retry_at IS NULL OR processing_retry_at <= now())
      AND (processing_queued_at IS NULL OR processing_queued_at < now() - ${QUEUED_STALE}::interval)
    ORDER BY discovered_at DESC LIMIT 500`;
  let enqueued = 0;
  for (const r of rows) if (await queueProcessing(r.id)) enqueued += 1;
  return { enqueued };
}

/**
 * After a receipt is released (operations/recover.ts), the article that stopped on it goes straight
 * back to processing: one action, not two. Returns whether it was queued.
 */
export async function resumeAfterRelease(receipt: { purpose: string; subject: string | null }, db: Db): Promise<boolean> {
  const isAnalysisStep = ANALYSIS_PURPOSES.has(receipt.purpose) || Boolean(editorialPolicy().analysisPurposes?.includes(receipt.purpose));
  const article = isAnalysisStep ? /^article:([^@:#]+)/.exec(receipt.subject ?? "")?.[1] : undefined;
  if (!article) return false;
  const [a] = await db`UPDATE articles SET processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL
                        WHERE id = ${article} AND processing_state = 'failed' RETURNING id`;
  return !!a && !!(await queueProcessing(article, { step: "analyze", db }));
}

/** How the runs page groups failures: the message with ids and numbers masked. */
export const failureGroupSql = (column = "processing_error") =>
  sql.unsafe(`regexp_replace(left(coalesce(${column}, '(no message)'), 120), '[0-9a-f]{8,}|[0-9]{4,}', '…', 'g')`);

/**
 * Admin: failed articles of the last 30 days back into processing, all or one failure group. The
 * first ones are queued now; the sweep picks up the rest within minutes.
 */
export async function requeueFailed(group: string | null): Promise<{ requeued: number }> {
  const rows = await sql<{ id: string }[]>`
    UPDATE articles SET processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL
    WHERE processing_state = 'failed' AND discovered_at > now() - interval '30 days'
      AND (${group}::text IS NULL OR ${failureGroupSql()} = ${group})
    RETURNING id`;
  for (const r of rows.slice(0, 500)) await queueProcessing(r.id);
  return { requeued: rows.length };
}
