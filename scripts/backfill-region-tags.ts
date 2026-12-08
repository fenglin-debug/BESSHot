// Historical region-tag backfill & accuracy audit script (rule-based, zero LLM calls, idempotent).
// Defaults to --dry-run (read-only audit report). Pass --apply to update latest analyses.tags in
// batches and re-project publications through republishTx without triggering external notifications.
//
// Usage:
//   node --env-file=.env scripts/backfill-region-tags.ts [--dry-run] [--apply] [--batch-size 100]
//     [--limit 500] [--source rss-ofgem] [--only-selected] [--replace-existing] [--samples 5]
//     [--json .data/region-backfill-audit.json]
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import { republishTx } from "@aihot/backend/publication/publish";
import { SERVER_MODULES } from "@aihot/site/modules/server";
import {
  buildBackfillAudit,
  classifyArticleRegions,
  formatBackfillAudit,
  mergeRegionTags,
  type AuditRecord,
} from "./backfill-region-tags-core.ts";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    apply: { type: "boolean", default: false },
    "batch-size": { type: "string", default: "100" },
    limit: { type: "string" },
    source: { type: "string" },
    "only-selected": { type: "boolean", default: false },
    "replace-existing": { type: "boolean", default: false },
    samples: { type: "string", default: "5" },
    json: { type: "string" },
  },
});

if (values["dry-run"] && values.apply) {
  console.error("Cannot pass both --dry-run and --apply.");
  process.exit(2);
}

const apply = Boolean(values.apply);
const batchSize = Math.max(1, Math.min(1000, Number.parseInt(values["batch-size"] ?? "100", 10) || 100));
const limit = values.limit ? Math.max(1, Number.parseInt(values.limit, 10) || 0) : null;
const sampleLimit = Math.max(0, Number.parseInt(values.samples ?? "5", 10) || 5);
const sourceFilter = values.source?.trim() || null;
const onlySelected = Boolean(values["only-selected"]);
const replaceExisting = Boolean(values["replace-existing"]);

interface CandidateRow {
  article_id: string;
  source_id: string;
  url: string;
  original_title: string;
  excerpt: string | null;
  body_text: string | null;
  pub_title: string | null;
  pub_summary: string | null;
  pub_selected: boolean;
  analysis_id: number | null;
  analysis_tags: string[] | null;
  analysis_title_zh: string | null;
  analysis_summary_zh: string | null;
  override_fields: Record<string, unknown> | null;
}

installModules(SERVER_MODULES);

const records: AuditRecord[] = [];
let afterId = "";
let batchNum = 0;
let republished = 0;

try {
  for (;;) {
    const remaining = limit === null ? batchSize : Math.min(batchSize, limit - records.length);
    if (remaining <= 0) break;

    const rows = await sql<CandidateRow[]>`
      SELECT
        a.id AS article_id,
        a.source_id,
        a.url,
        a.title AS original_title,
        a.excerpt,
        left(coalesce(a.body_text, ''), 1600) AS body_text,
        p.title AS pub_title,
        p.summary AS pub_summary,
        coalesce(p.selected, false) AS pub_selected,
        an.id AS analysis_id,
        an.tags AS analysis_tags,
        an.title_zh AS analysis_title_zh,
        an.summary_zh AS analysis_summary_zh,
        eo.fields AS override_fields
      FROM articles a
      LEFT JOIN publications p ON p.article_id = a.id
      LEFT JOIN LATERAL (
        SELECT id, tags, title_zh, summary_zh
        FROM analyses
        WHERE article_id = a.id
        ORDER BY input_revision DESC, id DESC
        LIMIT 1
      ) an ON true
      LEFT JOIN editorial_overrides eo ON eo.article_id = a.id
      WHERE a.id > ${afterId}
        ${sourceFilter ? sql`AND a.source_id = ${sourceFilter}` : sql``}
        ${onlySelected ? sql`AND p.selected = true` : sql``}
      ORDER BY a.id ASC
      LIMIT ${remaining}`;

    if (rows.length === 0) break;
    batchNum += 1;

    const toApply: Array<{ articleId: string; analysisId: number; tags: string[] }> = [];

    for (const row of rows) {
      const displayTitle = row.pub_title || row.analysis_title_zh || row.original_title;
      const summary = row.pub_summary || row.analysis_summary_zh || null;
      const classification = classifyArticleRegions({
        articleId: row.article_id,
        sourceId: row.source_id,
        url: row.url,
        title: displayTitle,
        originalTitle: row.original_title,
        summary,
        excerpt: row.excerpt,
        bodyText: row.body_text,
      });

      const manualTags = Array.isArray(row.override_fields?.tags) ? (row.override_fields!.tags as string[]) : null;
      if (manualTags) {
        records.push({
          articleId: row.article_id,
          sourceId: row.source_id,
          title: displayTitle,
          selected: row.pub_selected,
          beforeTags: manualTags,
          afterTags: manualTags,
          classification,
          action: "skipped_manual_override",
        });
        continue;
      }

      if (row.analysis_id === null || !row.analysis_tags) {
        records.push({
          articleId: row.article_id,
          sourceId: row.source_id,
          title: displayTitle,
          selected: row.pub_selected,
          beforeTags: [],
          afterTags: [],
          classification,
          action: "skipped_no_analysis",
        });
        continue;
      }

      const merged = mergeRegionTags(row.analysis_tags, classification.regions, { replaceExisting });
      if (merged.skippedExisting) {
        records.push({
          articleId: row.article_id,
          sourceId: row.source_id,
          title: displayTitle,
          selected: row.pub_selected,
          beforeTags: row.analysis_tags,
          afterTags: merged.tags,
          classification,
          action: "skipped_existing_region",
        });
        continue;
      }

      records.push({
        articleId: row.article_id,
        sourceId: row.source_id,
        title: displayTitle,
        selected: row.pub_selected,
        beforeTags: row.analysis_tags,
        afterTags: merged.tags,
        classification,
        action: merged.changed ? "update" : "unchanged",
      });

      if (merged.changed) {
        toApply.push({ articleId: row.article_id, analysisId: Number(row.analysis_id), tags: merged.tags });
      }
    }

    if (apply && toApply.length > 0) {
      for (const item of toApply) {
        const res = await sql.begin(async (tx) => {
          await tx`UPDATE analyses SET tags = ${item.tags} WHERE id = ${item.analysisId}`;
          return republishTx(tx, item.articleId);
        });
        if (res?.changed) republished += 1;
      }
    }

    afterId = rows[rows.length - 1]!.article_id;
    console.error(`[batch ${batchNum}] scanned=${records.length} batch_updates=${toApply.length}${apply ? ` republished=${republished}` : ""}`);
  }

  const audit = buildBackfillAudit(records, sampleLimit);
  console.log(formatBackfillAudit(audit, { apply, republished }));

  if (values.json) {
    const outPath = path.resolve(values.json);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify({ apply, republished, audit, records }, null, 2), "utf8");
    console.error(`Audit JSON written to ${outPath}`);
  }
} finally {
  await stopBoss();
  await closeDb();
}
