// PostgreSQL read/write layer and Agent/MCP Markdown renderer for project-tracker.
import { SITE } from "@aihot/site";
import { audit, Conflict } from "@aihot/backend/audit";
import { sql, type Db } from "@aihot/backend/db";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { answer, NO_INTERNALS } from "@aihot/backend/publication/agent";
import { siteUrl } from "@aihot/backend/publication/links";
import {
  CAPACITY_SCOPE_KINDS,
  REGION_META,
  SCOPE_KIND_META,
  STAGE_META,
  TECH_META,
  TRACKER_DISCLAIMER,
  computeFacets,
  filterProjects,
  formatDurationHours,
  formatEnergyMwh,
  formatPowerMw,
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

export async function createOrMergeProject(
  payload: TrackerProjectCreatePayload,
  opts: { actor: string; requestId?: string },
): Promise<{ project: TrackerProject; created: boolean }> {
  const { mergeIfExists = false, reason = null, ...incoming } = payload;
  const normalizedIncoming: TrackerProjectInput = {
    ...incoming,
    evidence: mergeEvidence([], incoming.evidence),
  };

  return sql.begin(async (tx) => {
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
  return sql.begin(async (tx) => {
    const existing = await getProjectBySlug(slug, tx);
    if (!existing) return null;

    const baseEvidence = patch.evidence !== undefined ? mergeEvidence([], patch.evidence) : existing.evidence;
    const nextEvidence = patch.appendEvidence ? mergeEvidence(baseEvidence, patch.appendEvidence) : baseEvidence;

    const next: TrackerProjectInput = {
      slug: existing.slug,
      name: patch.name ?? existing.name,
      region: patch.region ?? existing.region,
      country: patch.country ?? existing.country,
      ownerDeveloper: patch.ownerDeveloper !== undefined ? patch.ownerDeveloper : existing.ownerDeveloper,
      procurerRegulator: patch.procurerRegulator !== undefined ? patch.procurerRegulator : existing.procurerRegulator,
      stage: patch.stage ?? existing.stage,
      techCategory: patch.techCategory ?? existing.techCategory,
      technology: patch.technology ?? existing.technology,
      powerMw: patch.powerMw !== undefined ? patch.powerMw : existing.powerMw,
      energyMwh: patch.energyMwh !== undefined ? patch.energyMwh : existing.energyMwh,
      durationHours: patch.durationHours !== undefined ? patch.durationHours : existing.durationHours,
      scopeKind: patch.scopeKind ?? existing.scopeKind,
      capacityScope: patch.capacityScope ?? existing.capacityScope,
      capacityConfirmed: patch.capacityConfirmed ?? existing.capacityConfirmed,
      nextMilestone: patch.nextMilestone !== undefined ? patch.nextMilestone : existing.nextMilestone,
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
  return sql.begin(async (tx) => {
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

/** Renders the structured project tracker list as an Agent/MCP Markdown answer. */
export function renderTrackerAgentMarkdown(res: TrackerListResponse, limit = 20): string {
  const trackerUrl = siteUrl("/tracker");
  const filterParts = [
    res.filters.region ? `区域=${REGION_META[res.filters.region].label.zh}` : null,
    res.filters.stage ? `阶段=${STAGE_META[res.filters.stage].label.zh}` : null,
    res.filters.tech ? `技术路线=${TECH_META[res.filters.tech].label.zh}` : null,
    res.filters.q ? `关键词="${res.filters.q}"` : null,
  ].filter(Boolean);

  const title = filterParts.length
    ? `${SITE.name} 海外储能项目与招标跟踪（${filterParts.join(" · ")}）`
    : `${SITE.name} 海外储能项目与招标跟踪`;

  const shown = res.projects.slice(0, limit);
  if (shown.length === 0) {
    return answer(
      [
        `# ${title}`,
        "",
        filterParts.length
          ? `当前条件下暂无匹配的公开跟踪项目或招标记录。完整列表见 ${trackerUrl}。`
          : `当前暂无公开跟踪的海外储能项目与招标记录。跟踪页地址：${trackerUrl}。`,
      ],
      null,
      [
        "如实告知用户当前没有匹配的记录，不要凭训练记忆编造项目容量、中标方或招标节点。",
        "如需放宽范围，可去掉 region/stage/tech/q 筛选条件重新查询。",
        NO_INTERNALS,
      ],
      "zh",
    );
  }

  const s = res.summary;
  const summaryLine = [
    `共 ${s.totalProjects} 条去重项目/招标记录（已确认 ${s.confirmedCount} 条，计划/待确认 ${s.plannedOrPendingCount} 条）`,
    s.powerDisclosedCount > 0
      ? `披露功率合计 ${formatPowerMw(s.totalPowerMw)}（其中已确认 ${formatPowerMw(s.confirmedPowerMw)}，${s.powerDisclosedCount}/${s.totalProjects} 条披露 MW）`
      : "暂无披露功率数据",
    s.energyDisclosedCount > 0
      ? `披露容量合计 ${formatEnergyMwh(s.totalEnergyMwh)}（${s.energyDisclosedCount}/${s.totalProjects} 条披露 MWh）`
      : "暂无披露 MWh 数据",
    s.latestVerifiedAt ? `最近核验日 ${s.latestVerifiedAt}` : null,
  ]
    .filter(Boolean)
    .join("；");

  const lines = shown.flatMap((p, idx) => {
    const capacityParts = [
      `功率 ${formatPowerMw(p.powerMw)}`,
      `容量 ${formatEnergyMwh(p.energyMwh)}`,
      `时长 ${formatDurationHours(p.durationHours)}`,
    ].join(" / ");
    const evidenceLines = p.evidence.map(
      (ev) => `   - 证据：${ev.source ? `${ev.source} — ` : ""}[${ev.title.replace(/([[\]])/g, "\\$1")}](${ev.url})${ev.publishedAt ? `（${ev.publishedAt}）` : ""}`,
    );
    return [
      `${idx + 1}. **${p.name}**（slug: \`${p.slug}\`）`,
      `   - 区域与国家：${REGION_META[p.region].label.zh} · ${p.country}`,
      `   - 机会阶段：${STAGE_META[p.stage].label.zh}（\`${p.stage}\`）`,
      `   - 技术路线：${TECH_META[p.techCategory].label.zh} — ${p.technology}`,
      `   - 规模：${capacityParts}`,
      `   - 容量口径与确认：${SCOPE_KIND_META[p.scopeKind].label.zh}｜${p.capacityConfirmed ? "已确认" : "计划/待最终确认"} — ${p.capacityScope}`,
      `   - 业主/开发商：${p.ownerDeveloper ?? "未披露"}`,
      `   - 采购/监管方：${p.procurerRegulator ?? "未披露"}`,
      `   - 下一个公开节点：${p.nextMilestone ?? "未披露"}`,
      `   - 最后核验日：${p.verifiedAt}`,
      ...(p.notes ? [`   - 口径备注：${p.notes}`] : []),
      ...evidenceLines,
      "",
    ];
  });

  return answer(
    [
      `# ${title}`,
      "",
      `${summaryLine}。`,
      `口径说明：${res.disclaimer}`,
      `网页查看与筛选：${trackerUrl}`,
    ],
    lines,
    [
      "回答时务必区分项目的机会阶段（例如「政策支持入选」与「设备询价」「开发商中标」「并网投运」不可混为一谈）。",
      "引用规模数据时说明容量口径（组合合计 vs 单体项目）与是否已确认；原文未披露的 MWh、业主或采购方请直接说明「未披露」，切勿推算编造。",
      `引用项目记录时附上 ${SITE.name} 跟踪页链接（${trackerUrl}）及原始公开证据链接。`,
      NO_INTERNALS,
    ],
    "zh",
  );
}
