import { REGIONS, normalizeCountry, legacyRegion, type PublicationRegion } from "@aihot/industry/countries";
import { crossDayCoverageKey } from "@aihot/industry/coverage";
import { beijingDate } from "@aihot/contracts/time";
// Dry-run by default. No model calls or push; migrate before applying.
import { sql, closeDb } from "@aihot/backend/db";
import { classifyGeography } from "@aihot/contracts/card-tags";
import { withGeographicTags } from "@aihot/contracts/taxonomy";
import { collapseWhitespace } from "@aihot/backend/lib/text";
import { displayTags, publicSourceName } from "@aihot/backend/publication/rules";
const apply = process.argv.includes("--apply");
const startup = process.argv.includes("--if-needed");
const repairKey = "repair.country-region.0204";

async function repair() {
  let after = "", scanned = 0, changed = 0, updated = 0, conflicts = 0;
  const counts: Record<string, number> = {};
  const projected = new Map<string, { country: string | null; region: PublicationRegion | null }>();
  const unresolved: Array<{ id: string; title: string }> = [];
  for (;;) {
    const rows = await sql<{ id: string; title: string; summary: string | null; original_title: string | null; body: string | null; country: string | null; region: string | null; coverage_key: string | null; published_at: Date | null; timeline_at: Date; tags: string[]; row_version: string; source_name: string; subjects: string[] | null; output: { country?: string; project?: { country?: string } } | null }[]>`
      SELECT p.article_id AS id, p.title, p.summary, p.original_title, p.country, p.region, p.coverage_key, p.published_at, p.timeline_at, p.tags,
        CASE WHEN NOT p.suppress_original THEN coalesce(a.body_text, a.x_post->>'text', a.title) END AS body,
        p.xmin::text AS row_version, s.name AS source_name, an.subjects, an.output
      FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
      LEFT JOIN analyses an ON an.id = p.analysis_id
      WHERE p.article_id > ${after} ORDER BY p.article_id LIMIT 200`;
    if (!rows.length) break;
    for (const row of rows) {
      const { country, region } = classifyGeography({ title: row.title, summary: row.summary, originalTitle: row.original_title, body: row.body, country: normalizeCountry(row.output?.country) && normalizeCountry(row.output?.country) !== REGIONS.GLOBAL ? row.output?.country : row.country, project: row.output?.project });
      if (!apply) projected.set(row.id, { country, region });
      const tags = withGeographicTags(row.tags, country, region);
      const coverageKey = crossDayCoverageKey({ title: row.title, summary: row.summary, originalTitle: row.original_title, body: row.body, day: beijingDate(row.published_at ?? row.timeline_at) });
      counts[region ?? "unresolved"] = (counts[region ?? "unresolved"] ?? 0) + 1;
      if (!region && unresolved.length < 30) unresolved.push({ id: row.id, title: row.title });
      scanned++;
      if (row.country === country && row.region === region && row.coverage_key === coverageKey && JSON.stringify(tags) === JSON.stringify(row.tags)) continue;
      changed++;
      if (apply) {
        const direct = collapseWhitespace([row.title, row.original_title, row.summary, publicSourceName(row.source_name), ...displayTags(tags), ...(row.subjects ?? [])].filter(Boolean).join(" ")).toLowerCase();
        const success = await sql.begin(async tx => {
          const result = await tx`UPDATE publications SET country = ${country}, region = ${region}, coverage_key = ${coverageKey}, tags = ${tags}, search_text = ${direct}, updated_at = now()
            WHERE article_id = ${row.id} AND xmin::text = ${row.row_version}`;
          if (result.count !== 1) return false;
          await tx`UPDATE pool_search SET direct = ${direct} WHERE article_id = ${row.id}`;
          return true;
        });
        if (success) updated++; else conflicts++;
      }
    }
    after = rows.at(-1)!.id;
    console.log({ scanned, changed, updated, conflicts, apply });
  }
  // Editions contain frozen JSON citations, some older than the publication table. Repair them too.
  let reportScanned = 0, reportChanged = 0, reportUpdated = 0, reportUnresolved = 0;
  type Snapshot = Record<string, any>;
  for (let offset = 0; ; offset += 100) {
    const reports = await sql<{kind: string; key: string; content: Snapshot; row_version: string}[]>`
      SELECT kind, key, content, xmin::text AS row_version FROM reports ORDER BY kind, key LIMIT 100 OFFSET ${offset}`;
    if (!reports.length) break;
    for (const report of reports) {
      const content = report.content;
      const roots: Snapshot[] = [
        ...(content.sections ?? []).flatMap((s: Snapshot) => s.items ?? []),
        ...(content.themes ?? []).flatMap((s: Snapshot) => s.storyRefs ?? []),
        ...(content.flashes ?? []), ...(content.picks ?? []),
      ];
      const entries = roots.flatMap(e => [e, ...(e.related ?? [])]).filter(e => e && typeof e.title === "string");
      const ids = [...new Set(entries.map(e => e.itemId).filter((id): id is string => typeof id === "string"))];
      const pubs = ids.length ? await sql<{id: string; country: string | null; region: PublicationRegion | null}[]>`
        SELECT article_id AS id, country, region FROM publications WHERE article_id = ANY(${ids}::text[])` : [];
      const byId = new Map(pubs.map(p => [p.id, p]));
      let dirty = false;
      for (const e of entries) {
        const pub = projected.get(e.itemId) ?? byId.get(e.itemId);
        const inferred = pub ? null : classifyGeography({title: e.title, summary: e.summary, country: e.country});
        const g = pub ?? { country: inferred?.country ?? null, region: inferred?.region ?? legacyRegion(e.region) };
        if (!g.region) reportUnresolved++;
        if (e.region === g.region && e.country === g.country) continue;
        dirty = true;
        e.region = g.region;
        e.country = g.country;
      }
      reportScanned++;
      if (!dirty) continue;
      reportChanged++;
      if (apply) {
        const result = await sql`UPDATE reports SET content = ${sql.json(content)} WHERE kind = ${report.kind} AND key = ${report.key} AND xmin::text = ${report.row_version}`;
        if (result.count === 1) reportUpdated++; else conflicts++;
      }
    }
  }
  console.log(JSON.stringify({ scanned, changed, updated, conflicts, apply, counts, unresolved, reportScanned, reportChanged, reportUpdated, reportUnresolved }, null, 2));
  if (apply && conflicts) throw new Error("Concurrent update during region repair; retry before starting API");
  if (apply) {
    const invalid = await sql<{count: number}[]>`SELECT count(*)::int AS count FROM publications
      WHERE region IS NOT NULL AND NOT (region = ANY(${Object.values(REGIONS)}::text[]))`;
    if (invalid[0]?.count) throw new Error("Noncanonical regions remain after repair");
    await sql`ALTER TABLE publications VALIDATE CONSTRAINT publications_region_enum`;
    await sql`INSERT INTO settings (key, value) VALUES (${repairKey}, 'true'::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  }
}

try {
  if (startup && !apply) throw new Error("--if-needed requires --apply");
  if (startup && (await sql`SELECT 1 FROM settings WHERE key = ${repairKey} AND value = 'true'::jsonb`).length) {
    console.log("Country, region and coverage repair already complete");
  } else {
    await repair();
  }
} finally { await closeDb(); }
