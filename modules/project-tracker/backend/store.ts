// PostgreSQL read/write layer for project-tracker.
import { audit, Conflict } from "@aihot/backend/audit";
import { sql, type Db } from "@aihot/backend/db";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import {
  CAPACITY_SCOPE_KINDS,
  TRACKER_DISCLAIMER,
  computeFacets,
  filterProjects,
  isCapacityScopeKind,
  isTrackerRegion,
  isTrackerStage,
  isTrackerTechCategory,
  mergeEvidence,
  mergeProjectRecord,
  summarizeProjects,
  type CapacityScopeKind,
  type TrackerEvidence,
  type TrackerFilter,
  type TrackerListResponse,
  type TrackerProject,
  type TrackerProjectInput,
  type TrackerRegion,
  type TrackerStage,
  type TrackerTechCategory,
} from "../shared.ts";
import type { TrackerProjectCreatePayload, TrackerProjectPatchPayload } from "./validation.ts";

interface TrackerProjectRow {
  slug: string;
  name: string;
  region: string;
  country: string;
  owner_developer: string | null;
  procurer_regulator: string | null;
  stage: string;
  tech_category: string;
  technology: string;
  power_mw: number | null;
  energy_mwh: number | null;
  duration_hours: number | null;
  scope_kind: string;
  capacity_scope: string;
  capacity_confirmed: boolean;
  next_milestone: string | null;
  evidence: unknown;
  verified_at: string | Date;
  notes: string | null;
  updated_at: Date | string;
}

function parseEvidence(raw: unknown): TrackerEvidence[] {
  const list = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(list)) return [];
  const items: TrackerEvidence[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.url !== "string" || !rec.url.trim()) continue;
    items.push({
      title: typeof rec.title === "string" ? rec.title : rec.url,
      source: typeof rec.source === "string" ? rec.source : "",
      url: rec.url,
      ...(typeof rec.publishedAt === "string" && rec.publishedAt.trim() ? { publishedAt: rec.publishedAt.trim() } : {}),
    });
  }
  return mergeEvidence([], items);
}

function formatDateColumn(value: string | Date): string {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function rowToProject(row: TrackerProjectRow): TrackerProject {
  const region: TrackerRegion = isTrackerRegion(row.region) ? row.region : "global";
  const stage: TrackerStage = isTrackerStage(row.stage) ? row.stage : "policy_shortlist";
  const techCategory: TrackerTechCategory = isTrackerTechCategory(row.tech_category) ? row.tech_category : "undisclosed";
  const scopeKind: CapacityScopeKind = isCapacityScopeKind(row.scope_kind) ? row.scope_kind : CAPACITY_SCOPE_KINDS[0];
  return {
    slug: row.slug,
    name: row.name,
    region,
    country: row.country,
    ownerDeveloper: row.owner_developer ?? null,
    procurerRegulator: row.procurer_regulator ?? null,
    stage,
    techCategory,
    technology: row.technology,
    powerMw: row.power_mw === null || row.power_mw === undefined ? null : Number(row.power_mw),
    energyMwh: row.energy_mwh === null || row.energy_mwh === undefined ? null : Number(row.energy_mwh),
    durationHours: row.duration_hours === null || row.duration_hours === undefined ? null : Number(row.duration_hours),
    scopeKind,
    capacityScope: row.capacity_scope,
    capacityConfirmed: Boolean(row.capacity_confirmed),
    nextMilestone: row.next_milestone ?? null,
    evidence: parseEvidence(row.evidence),
    verifiedAt: formatDateColumn(row.verified_at),
    notes: row.notes ?? null,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function projectToInput(project: TrackerProject): TrackerProjectInput {
  return {
    slug: project.slug,
    name: project.name,
    region: project.region,
    country: project.country,
    ownerDeveloper: project.ownerDeveloper,
    procurerRegulator: project.procurerRegulator,
    stage: project.stage,
    techCategory: project.techCategory,
    technology: project.technology,
    powerMw: project.powerMw,
    energyMwh: project.energyMwh,
    durationHours: project.durationHours,
    scopeKind: project.scopeKind,
    capacityScope: project.capacityScope,
    capacityConfirmed: project.capacityConfirmed,
    nextMilestone: project.nextMilestone,
    evidence: project.evidence,
    verifiedAt: project.verifiedAt,
    notes: project.notes,
  };
}

export async function listAllProjects(db: Db = sql): Promise<TrackerProject[]> {
  const rows = await db<TrackerProjectRow[]>`
    SELECT slug, name, region, country, owner_developer, procurer_regulator,
           stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
           scope_kind, capacity_scope, capacity_confirmed, next_milestone,
           evidence, verified_at::text AS verified_at, notes, updated_at
    FROM tracker_projects
    ORDER BY verified_at DESC, updated_at DESC, slug ASC
    LIMIT 500
  `;
  return rows.map(rowToProject);
}

export async function listProjects(filter: TrackerFilter = {}, db: Db = sql): Promise<TrackerListResponse> {
  const all = await listAllProjects(db);
  const filtered = filterProjects(all, filter);
  return {
    schemaVersion: 1,
    projects: filtered,
    summary: summarizeProjects(filtered),
    facets: computeFacets(all),
    filters: {
      region: filter.region ?? null,
      stage: filter.stage ?? null,
      tech: filter.tech ?? null,
      confirmed: filter.confirmed ?? null,
      q: filter.q?.trim() || null,
    },
    disclaimer: TRACKER_DISCLAIMER.zh,
  };
}

export async function getProjectBySlug(slug: string, db: Db = sql): Promise<TrackerProject | null> {
  const [row] = await db<TrackerProjectRow[]>`
    SELECT slug, name, region, country, owner_developer, procurer_regulator,
           stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
           scope_kind, capacity_scope, capacity_confirmed, next_milestone,
           evidence, verified_at::text AS verified_at, notes, updated_at
    FROM tracker_projects
    WHERE slug = ${slug}
  `;
  return row ? rowToProject(row) : null;
}

/** Serialize edits of the same slug, including two writers that both start before it exists. */
function writeProject<T>(slug: string, write: (db: Db) => Promise<T>): Promise<T> {
  return sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'tracker.project:' + slug}, 0))`;
    return write(tx);
  }) as Promise<T>;
}

export async function createOrMergeProject(
  payload: TrackerProjectCreatePayload,
  opts: { actor: string; requestId?: string },
): Promise<{ project: TrackerProject; created: boolean }> {
  const { mergeIfExists = false, reason = null, ...incoming } = payload;
  const normalizedIncoming: TrackerProjectInput = {
    ...incoming,
    evidence: mergeEvidence([], incoming.evidence),
  };

  return writeProject(normalizedIncoming.slug, async (tx) => {
    const existing = await getProjectBySlug(normalizedIncoming.slug, tx);
    if (existing) {
      if (!mergeIfExists) {
        throw new Conflict(`项目标识 "${normalizedIncoming.slug}" 已存在；如需补充新媒体证据或更新阶段，请编辑原记录或开启合并模式，避免重复计数。`);
      }
      const merged = mergeProjectRecord(projectToInput(existing), normalizedIncoming);
      const [row] = await tx<TrackerProjectRow[]>`
        UPDATE tracker_projects
        SET name = ${merged.name},
            region = ${merged.region},
            country = ${merged.country},
            owner_developer = ${merged.ownerDeveloper},
            procurer_regulator = ${merged.procurerRegulator},
            stage = ${merged.stage},
            tech_category = ${merged.techCategory},
            technology = ${merged.technology},
            power_mw = ${merged.powerMw},
            energy_mwh = ${merged.energyMwh},
            duration_hours = ${merged.durationHours},
            scope_kind = ${merged.scopeKind},
            capacity_scope = ${merged.capacityScope},
            capacity_confirmed = ${merged.capacityConfirmed},
            next_milestone = ${merged.nextMilestone},
            evidence = ${tx.json(merged.evidence as never)},
            verified_at = ${merged.verifiedAt}::date,
            notes = ${merged.notes},
            updated_at = now()
        WHERE slug = ${merged.slug}
        RETURNING slug, name, region, country, owner_developer, procurer_regulator,
                  stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
                  scope_kind, capacity_scope, capacity_confirmed, next_milestone,
                  evidence, verified_at::text AS verified_at, notes, updated_at
      `;
      const updated = rowToProject(row!);
      await audit(opts.actor, "tracker.merge", `tracker:${updated.slug}`, reason, existing, updated, { db: tx, requestId: opts.requestId });
      return { project: updated, created: false };
    }

    const [row] = await tx<TrackerProjectRow[]>`
      INSERT INTO tracker_projects (
        slug, name, region, country, owner_developer, procurer_regulator,
        stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
        scope_kind, capacity_scope, capacity_confirmed, next_milestone,
        evidence, verified_at, notes
      ) VALUES (
        ${normalizedIncoming.slug}, ${normalizedIncoming.name}, ${normalizedIncoming.region}, ${normalizedIncoming.country},
        ${normalizedIncoming.ownerDeveloper}, ${normalizedIncoming.procurerRegulator},
        ${normalizedIncoming.stage}, ${normalizedIncoming.techCategory}, ${normalizedIncoming.technology},
        ${normalizedIncoming.powerMw}, ${normalizedIncoming.energyMwh}, ${normalizedIncoming.durationHours},
        ${normalizedIncoming.scopeKind}, ${normalizedIncoming.capacityScope}, ${normalizedIncoming.capacityConfirmed},
        ${normalizedIncoming.nextMilestone}, ${tx.json(normalizedIncoming.evidence as never)},
        ${normalizedIncoming.verifiedAt}::date, ${normalizedIncoming.notes}
      )
      RETURNING slug, name, region, country, owner_developer, procurer_regulator,
                stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
                scope_kind, capacity_scope, capacity_confirmed, next_milestone,
                evidence, verified_at::text AS verified_at, notes, updated_at
    `;
    const created = rowToProject(row!);
    await audit(opts.actor, "tracker.create", `tracker:${created.slug}`, reason, null, created, { db: tx, requestId: opts.requestId });
    return { project: created, created: true };
  });
}

export async function updateProject(
  slug: string,
  patch: TrackerProjectPatchPayload,
  opts: { actor: string; requestId?: string },
): Promise<TrackerProject | null> {
  return writeProject(slug, async (tx) => {
    const existing = await getProjectBySlug(slug, tx);
    if (!existing) return null;

    const baseEvidence = patch.evidence !== undefined ? mergeEvidence([], patch.evidence) : existing.evidence;
    const nextEvidence = patch.appendEvidence ? mergeEvidence(baseEvidence, patch.appendEvidence) : baseEvidence;
    const stage = patch.stage ?? existing.stage;
    const scopeKind = patch.scopeKind ?? existing.scopeKind;
    const capacityScope = patch.capacityScope ?? existing.capacityScope;
    const sameScope = stage === existing.stage && scopeKind === existing.scopeKind && capacityScope === existing.capacityScope;

    const next: TrackerProjectInput = {
      slug: existing.slug,
      name: patch.name ?? existing.name,
      region: patch.region ?? existing.region,
      country: patch.country ?? existing.country,
      ownerDeveloper: patch.ownerDeveloper !== undefined ? patch.ownerDeveloper : existing.ownerDeveloper,
      procurerRegulator: patch.procurerRegulator !== undefined ? patch.procurerRegulator : existing.procurerRegulator,
      stage,
      techCategory: patch.techCategory ?? existing.techCategory,
      technology: patch.technology ?? existing.technology,
      powerMw: patch.powerMw !== undefined ? patch.powerMw : sameScope ? existing.powerMw : null,
      energyMwh: patch.energyMwh !== undefined ? patch.energyMwh : sameScope ? existing.energyMwh : null,
      durationHours: patch.durationHours !== undefined ? patch.durationHours : sameScope ? existing.durationHours : null,
      scopeKind,
      capacityScope,
      capacityConfirmed: patch.capacityConfirmed ?? (sameScope && existing.capacityConfirmed),
      nextMilestone: patch.nextMilestone !== undefined ? patch.nextMilestone : sameScope ? existing.nextMilestone : null,
      evidence: nextEvidence,
      verifiedAt: patch.verifiedAt ?? existing.verifiedAt,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
    };

    const [row] = await tx<TrackerProjectRow[]>`
      UPDATE tracker_projects
      SET name = ${next.name},
          region = ${next.region},
          country = ${next.country},
          owner_developer = ${next.ownerDeveloper},
          procurer_regulator = ${next.procurerRegulator},
          stage = ${next.stage},
          tech_category = ${next.techCategory},
          technology = ${next.technology},
          power_mw = ${next.powerMw},
          energy_mwh = ${next.energyMwh},
          duration_hours = ${next.durationHours},
          scope_kind = ${next.scopeKind},
          capacity_scope = ${next.capacityScope},
          capacity_confirmed = ${next.capacityConfirmed},
          next_milestone = ${next.nextMilestone},
          evidence = ${tx.json(next.evidence as never)},
          verified_at = ${next.verifiedAt}::date,
          notes = ${next.notes},
          updated_at = now()
      WHERE slug = ${slug}
      RETURNING slug, name, region, country, owner_developer, procurer_regulator,
                stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
                scope_kind, capacity_scope, capacity_confirmed, next_milestone,
                evidence, verified_at::text AS verified_at, notes, updated_at
    `;
    const updated = rowToProject(row!);
    await audit(opts.actor, "tracker.update", `tracker:${slug}`, patch.reason ?? null, existing, updated, { db: tx, requestId: opts.requestId });
    return updated;
  });
}

export async function removeProject(
  slug: string,
  opts: { actor: string; reason?: string | null; requestId?: string },
): Promise<boolean> {
  return writeProject(slug, async (tx) => {
    const existing = await getProjectBySlug(slug, tx);
    if (!existing) return false;
    await tx`DELETE FROM tracker_projects WHERE slug = ${slug}`;
    await audit(opts.actor, "tracker.delete", `tracker:${slug}`, opts.reason ?? null, existing, null, { db: tx, requestId: opts.requestId });
    return true;
  });
}

export async function trackerSitemapInfo(db: Db = sql): Promise<{ lastmod: Date | null; revision: string }> {
  const rows = await db<{ slug: string; verified_at: string; updated_at: Date }[]>`
    SELECT slug, verified_at::text AS verified_at, updated_at
    FROM tracker_projects
    ORDER BY slug ASC
  `;
  let lastmod: Date | null = null;
  for (const row of rows) {
    if (!lastmod || row.updated_at > lastmod) lastmod = row.updated_at;
  }
  return {
    lastmod,
    revision: sha256(stableJson(rows.map((r) => [r.slug, r.verified_at, r.updated_at.toISOString()]))),
  };
}
