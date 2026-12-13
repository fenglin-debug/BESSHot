import { sql } from "../db.ts";
import { foldableSelectionCondition, ownFactEvidenceCondition } from "./scope.ts";

/** Exact programme identity or confirmed fact, otherwise the article itself. */
export function poolCoverageKey() {
  return sql`CASE
    WHEN ${foldableSelectionCondition()} AND p.coverage_key IS NOT NULL THEN 'e:' || p.coverage_key
    WHEN ${foldableSelectionCondition()} AND p.fact_id IS NOT NULL AND ${ownFactEvidenceCondition()} THEN 'f:' || p.fact_id
    ELSE 'a:' || p.article_id END`;
}
