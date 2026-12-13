import { ProjectLeadSchema } from "../editorial/project-lead.ts";
import { sql } from "../db.ts";

export function projectLeadColumn() {
  return sql`CASE WHEN NOT p.suppress_original THEN (
    SELECT an.output->'project' FROM analyses an WHERE an.id = p.analysis_id
  ) END`;
}

export function parseProjectLead(value: unknown) {
  return ProjectLeadSchema.safeParse(value).data ?? null;
}
