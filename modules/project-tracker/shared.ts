// Shared pure contracts, vocabularies, deduplication and aggregation rules for project-tracker.
// Imported by both backend/api and web routes; never imports server-only packages.
import { L, type Phrase } from "@aihot/contracts/i18n";

export const TRACKER_REGIONS = [
  "europe",
  "usa",
  "australia",
  "middle-east",
  "latam",
  "apac",
  "global",
] as const;
export type TrackerRegion = (typeof TRACKER_REGIONS)[number];

export const TRACKER_STAGES = [
  "policy_shortlist",
  "tender_open",
  "developer_awarded",
  "grid_approved",
  "rfq_open",
  "supplier_selected",
  "fid",
  "under_construction",
  "commissioned",
] as const;
export type TrackerStage = (typeof TRACKER_STAGES)[number];

export const TRACKER_TECH_CATEGORIES = [
  "lithium",
  "ldes_portfolio",
  "flow",
  "pumped_hydro",
  "hybrid",
  "other",
  "undisclosed",
] as const;
export type TrackerTechCategory = (typeof TRACKER_TECH_CATEGORIES)[number];

export const CAPACITY_SCOPE_KINDS = [
  "project_total",
  "portfolio_total",
  "tech_split",
] as const;
export type CapacityScopeKind = (typeof CAPACITY_SCOPE_KINDS)[number];

export type StageBadgeTone = "neutral" | "accent" | "amber" | "hot" | "ok";

export const REGION_META: Record<TrackerRegion, { label: Phrase }> = {
  europe: { label: L("欧洲", "Europe") },
  usa: { label: L("美国", "United States") },
  australia: { label: L("澳大利亚", "Australia") },
  "middle-east": { label: L("中东", "Middle East") },
  latam: { label: L("拉美", "Latin America") },
  apac: { label: L("亚太", "Asia-Pacific") },
  global: { label: L("全球 / 跨区域", "Global") },
};

export const STAGE_META: Record<TrackerStage, { label: Phrase; short: Phrase; tone: StageBadgeTone; description: Phrase }> = {
  policy_shortlist: {
    label: L("政策支持入选", "Policy Shortlist"),
    short: L("政策入选", "Shortlisted"),
    tone: "neutral",
    description: L("入围政府或监管支持名单，尚未进入设备采购或开工阶段", "Shortlisted under a policy/regulatory support scheme; pre-procurement"),
  },
  tender_open: {
    label: L("招标/拍卖开放", "Tender Open"),
    short: L("招标开放", "Tender Open"),
    tone: "hot",
    description: L("官方招标或容量拍卖正在征集投标", "Official tender or capacity auction open for bids"),
  },
  developer_awarded: {
    label: L("开发商中标/授标", "Developer Awarded"),
    short: L("开发商授标", "Awarded"),
    tone: "amber",
    description: L("项目开发商已获授标或容量合约，后续进入设计与供应链采购", "Developer awarded contract or capacity allocation"),
  },
  grid_approved: {
    label: L("并网许可/批复", "Grid Approved"),
    short: L("并网批复", "Grid Approved"),
    tone: "accent",
    description: L("已取得电网接入批复或并网容量许可，仍需环评、融资等后续推进", "Grid connection approved; permitting and financing follow"),
  },
  rfq_open: {
    label: L("设备询价", "Equipment RFQ"),
    short: L("设备询价", "RFQ Open"),
    tone: "hot",
    description: L("已公开启动储能系统、PCS 或关键设备询价/招采", "Public RFQ or procurement process open for storage equipment"),
  },
  supplier_selected: {
    label: L("供应商定标", "Supplier Selected"),
    short: L("供应商定标", "Supplier Selected"),
    tone: "amber",
    description: L("已选定储能集成商或核心设备供应商", "Storage integrator or equipment supplier selected"),
  },
  fid: {
    label: L("融资关闭 / FID", "Financial Close (FID)"),
    short: L("融资关闭", "FID"),
    tone: "accent",
    description: L("已完成最终投资决策或融资关闭", "Final investment decision or financial close reached"),
  },
  under_construction: {
    label: L("开工建设", "Under Construction"),
    short: L("开工建设", "Construction"),
    tone: "accent",
    description: L("项目已进入现场施工与设备安装阶段", "Project under active site construction"),
  },
  commissioned: {
    label: L("并网投运", "Commissioned"),
    short: L("并网投运", "Commissioned"),
    tone: "ok",
    description: L("已完成并网测试并投入商业运行", "Grid-tested and in commercial operation"),
  },
};

export const TECH_META: Record<TrackerTechCategory, { label: Phrase }> = {
  lithium: { label: L("电池大储 / 锂电", "Battery / Lithium BESS") },
  ldes_portfolio: { label: L("多技术长时储能组合", "Multi-Tech LDES Portfolio") },
  flow: { label: L("液流电池", "Flow Battery") },
  pumped_hydro: { label: L("抽水蓄能", "Pumped Hydro") },
  hybrid: { label: L("混合储能技术", "Hybrid Storage") },
  other: { label: L("其他储能技术", "Other Storage") },
  undisclosed: { label: L("未披露具体路线", "Undisclosed") },
};

export const SCOPE_KIND_META: Record<CapacityScopeKind, { label: Phrase }> = {
  project_total: { label: L("单体项目总容量", "Project Total") },
  portfolio_total: { label: L("批次 / 组合合计", "Portfolio / Tender Total") },
  tech_split: { label: L("分技术路线容量", "Tech-Specific Split") },
};

export const TRACKER_DISCLAIMER = L(
  "按唯一项目/标段去重统计：同一项目被多家媒体报道仅合并证据、不重复累加容量；汇总数值区分已确认与计划/待确认口径，未披露的 MWh、时长、业主或采购方一律留空，不作推算。",
  "Deduplicated by unique project/tender slug: multiple media reports merge into one record without double-counting capacity. Totals separate confirmed vs. planned/pending figures; undisclosed fields stay blank.",
);

export interface TrackerEvidence {
  title: string;
  source: string;
  url: string;
  publishedAt?: string | null;
}

export interface TrackerProject {
  slug: string;
  name: string;
  region: TrackerRegion;
  country: string;
  ownerDeveloper: string | null;
  procurerRegulator: string | null;
  stage: TrackerStage;
  techCategory: TrackerTechCategory;
  technology: string;
  powerMw: number | null;
  energyMwh: number | null;
  durationHours: number | null;
  scopeKind: CapacityScopeKind;
  capacityScope: string;
  capacityConfirmed: boolean;
  nextMilestone: string | null;
  evidence: TrackerEvidence[];
  verifiedAt: string;
  notes: string | null;
  updatedAt: string;
}

export interface TrackerProjectInput {
  slug: string;
  name: string;
  region: TrackerRegion;
  country: string;
  ownerDeveloper: string | null;
  procurerRegulator: string | null;
  stage: TrackerStage;
  techCategory: TrackerTechCategory;
  technology: string;
  powerMw: number | null;
  energyMwh: number | null;
  durationHours: number | null;
  scopeKind: CapacityScopeKind;
  capacityScope: string;
  capacityConfirmed: boolean;
  nextMilestone: string | null;
  evidence: TrackerEvidence[];
  verifiedAt: string;
  notes: string | null;
}

export interface TrackerFilter {
  region?: TrackerRegion | null;
  stage?: TrackerStage | null;
  tech?: TrackerTechCategory | null;
  confirmed?: boolean | null;
  q?: string | null;
}

export interface TrackerSummary {
  totalProjects: number;
  confirmedCount: number;
  plannedOrPendingCount: number;
  totalPowerMw: number;
  confirmedPowerMw: number;
  powerDisclosedCount: number;
  totalEnergyMwh: number;
  confirmedEnergyMwh: number;
  energyDisclosedCount: number;
  countriesCount: number;
  latestVerifiedAt: string | null;
}

export interface TrackerFacets {
  total: number;
  byRegion: Record<TrackerRegion, number>;
  byStage: Record<TrackerStage, number>;
  byTechCategory: Record<TrackerTechCategory, number>;
}

export interface TrackerListResponse {
  schemaVersion: 1;
  projects: TrackerProject[];
  summary: TrackerSummary;
  facets: TrackerFacets;
  filters: {
    region: TrackerRegion | null;
    stage: TrackerStage | null;
    tech: TrackerTechCategory | null;
    confirmed: boolean | null;
    q: string | null;
  };
  disclaimer: string;
}

export interface AdminTrackerResponse {
  projects: TrackerProject[];
  summary: TrackerSummary;
  total: number;
}

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,95}$/;

export function isTrackerRegion(value: string): value is TrackerRegion {
  return (TRACKER_REGIONS as readonly string[]).includes(value);
}

export function isTrackerStage(value: string): value is TrackerStage {
  return (TRACKER_STAGES as readonly string[]).includes(value);
}

export function isTrackerTechCategory(value: string): value is TrackerTechCategory {
  return (TRACKER_TECH_CATEGORIES as readonly string[]).includes(value);
}

export function isCapacityScopeKind(value: string): value is CapacityScopeKind {
  return (CAPACITY_SCOPE_KINDS as readonly string[]).includes(value);
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isRealIsoDate(raw: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Normalizes an evidence URL for deduplication without mutating the stored display URL. */
export function normalizeEvidenceUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("utm_") || key.toLowerCase() === "fbclid" || key.toLowerCase() === "gclid") {
        url.searchParams.delete(key);
      }
    }
    url.hostname = url.hostname.toLowerCase();
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const query = url.searchParams.toString();
    return `${url.protocol}//${url.host}${pathname}${query ? `?${query}` : ""}`;
  } catch {
    return raw.trim();
  }
}

/**
 * Merges evidence lists for the same project/tender slug without duplicating URLs.
 * When multiple media outlets report one project, every distinct public source is preserved
 * on the single record while never duplicating the project or its capacity.
 */
export function mergeEvidence(
  existing: readonly TrackerEvidence[],
  incoming: readonly TrackerEvidence[],
): TrackerEvidence[] {
  const byKey = new Map<string, TrackerEvidence>();
  const add = (item: TrackerEvidence) => {
    const url = item.url.trim();
    if (!url) return;
    const key = normalizeEvidenceUrl(url);
    const prev = byKey.get(key);
    const normalized: TrackerEvidence = {
      title: item.title.trim(),
      source: item.source.trim(),
      url,
      ...(item.publishedAt ? { publishedAt: item.publishedAt.trim() } : {}),
    };
    if (!prev) {
      byKey.set(key, normalized);
    } else {
      byKey.set(key, {
        title: normalized.title || prev.title,
        source: normalized.source || prev.source,
        url: prev.url,
        publishedAt: normalized.publishedAt ?? prev.publishedAt ?? null,
      });
    }
  };
  for (const item of existing) add(item);
  for (const item of incoming) add(item);
  return [...byKey.values()];
}

/**
 * Merges an incoming update onto an existing project record sharing the same slug.
 * Never sums capacity; updates authoritative fields and appends distinct evidence URLs.
 */
export function mergeProjectRecord(
  existing: TrackerProjectInput,
  incoming: TrackerProjectInput,
): TrackerProjectInput {
  if (incoming.verifiedAt < existing.verifiedAt) {
    const known = new Set(existing.evidence.map(e => normalizeEvidenceUrl(e.url)));
    return { ...existing, evidence: mergeEvidence(existing.evidence, incoming.evidence.filter(e => !known.has(normalizeEvidenceUrl(e.url)))) };
  }
  const sameScope = incoming.stage === existing.stage && incoming.scopeKind === existing.scopeKind && incoming.capacityScope === existing.capacityScope;
  const hasCapacity = incoming.powerMw !== null || incoming.energyMwh !== null || incoming.durationHours !== null;
  const capacity = !sameScope || hasCapacity ? incoming : existing;
  return {
    slug: existing.slug,
    name: incoming.name,
    region: incoming.region,
    country: incoming.country,
    ownerDeveloper: incoming.ownerDeveloper ?? existing.ownerDeveloper,
    procurerRegulator: incoming.procurerRegulator ?? existing.procurerRegulator,
    stage: incoming.stage,
    techCategory: incoming.techCategory,
    technology: incoming.technology,
    powerMw: capacity.powerMw,
    energyMwh: capacity.energyMwh,
    durationHours: capacity.durationHours,
    scopeKind: incoming.scopeKind,
    capacityScope: incoming.capacityScope,
    capacityConfirmed: capacity.capacityConfirmed,
    nextMilestone: incoming.nextMilestone ?? (sameScope ? existing.nextMilestone : null),
    evidence: mergeEvidence(existing.evidence, incoming.evidence),
    verifiedAt: incoming.verifiedAt,
    notes: incoming.notes ?? existing.notes,
  };
}

/**
 * Deduplicates a list of projects by slug so downstream totals and views can never double-count.
 * Keeps the most recently verified/updated version and merges distinct evidence links.
 */
export function dedupeProjects(projects: readonly TrackerProject[]): TrackerProject[] {
  const bySlug = new Map<string, TrackerProject>();
  for (const item of projects) {
    const key = normalizeSlug(item.slug) || item.slug;
    const prev = bySlug.get(key);
    if (!prev) {
      bySlug.set(key, { ...item, evidence: mergeEvidence([], item.evidence) });
      continue;
    }
    const prevRank = `${prev.verifiedAt}|${prev.updatedAt}`;
    const nextRank = `${item.verifiedAt}|${item.updatedAt}`;
    const newer = nextRank >= prevRank ? item : prev;
    const older = nextRank >= prevRank ? prev : item;
    bySlug.set(key, {
      ...newer,
      evidence: mergeEvidence(older.evidence, newer.evidence),
    });
  }
  return [...bySlug.values()];
}

function roundCapacity(value: number): number {
  return Math.round(value * 100) / 100;
}

export function emptyCounts<T extends string>(keys: readonly T[]): Record<T, number> {
  const out = {} as Record<T, number>;
  for (const key of keys) out[key] = 0;
  return out;
}

/** Computes aggregate capacity and coverage metrics strictly over deduplicated slugs. */
export function summarizeProjects(projects: readonly TrackerProject[]): TrackerSummary {
  const unique = dedupeProjects(projects);
  let confirmedCount = 0;
  let plannedOrPendingCount = 0;
  let totalPowerMw = 0;
  let confirmedPowerMw = 0;
  let powerDisclosedCount = 0;
  let totalEnergyMwh = 0;
  let confirmedEnergyMwh = 0;
  let energyDisclosedCount = 0;
  let latestVerifiedAt: string | null = null;
  const countries = new Set<string>();

  for (const project of unique) {
    if (project.country.trim()) countries.add(project.country.trim());
    if (project.capacityConfirmed) confirmedCount++;
    else plannedOrPendingCount++;
    if (project.powerMw !== null && Number.isFinite(project.powerMw)) {
      totalPowerMw += project.powerMw;
      powerDisclosedCount++;
      if (project.capacityConfirmed) confirmedPowerMw += project.powerMw;
    }
    if (project.energyMwh !== null && Number.isFinite(project.energyMwh)) {
      totalEnergyMwh += project.energyMwh;
      energyDisclosedCount++;
      if (project.capacityConfirmed) confirmedEnergyMwh += project.energyMwh;
    }
    if (!latestVerifiedAt || project.verifiedAt > latestVerifiedAt) {
      latestVerifiedAt = project.verifiedAt;
    }
  }

  return {
    totalProjects: unique.length,
    confirmedCount,
    plannedOrPendingCount,
    totalPowerMw: roundCapacity(totalPowerMw),
    confirmedPowerMw: roundCapacity(confirmedPowerMw),
    powerDisclosedCount,
    totalEnergyMwh: roundCapacity(totalEnergyMwh),
    confirmedEnergyMwh: roundCapacity(confirmedEnergyMwh),
    energyDisclosedCount,
    countriesCount: countries.size,
    latestVerifiedAt,
  };
}

export function computeFacets(projects: readonly TrackerProject[]): TrackerFacets {
  const unique = dedupeProjects(projects);
  const byRegion = emptyCounts(TRACKER_REGIONS);
  const byStage = emptyCounts(TRACKER_STAGES);
  const byTechCategory = emptyCounts(TRACKER_TECH_CATEGORIES);
  for (const project of unique) {
    if (isTrackerRegion(project.region)) byRegion[project.region]++;
    if (isTrackerStage(project.stage)) byStage[project.stage]++;
    if (isTrackerTechCategory(project.techCategory)) byTechCategory[project.techCategory]++;
  }
  return { total: unique.length, byRegion, byStage, byTechCategory };
}

export function filterProjects(
  projects: readonly TrackerProject[],
  filter: TrackerFilter = {},
): TrackerProject[] {
  const unique = dedupeProjects(projects);
  const query = filter.q?.trim().toLowerCase() ?? "";
  return unique.filter((project) => {
    if (filter.region && project.region !== filter.region) return false;
    if (filter.stage && project.stage !== filter.stage) return false;
    if (filter.tech && project.techCategory !== filter.tech) return false;
    if (filter.confirmed !== undefined && filter.confirmed !== null && project.capacityConfirmed !== filter.confirmed) return false;
    if (query) {
      const haystack = [
        project.slug,
        project.name,
        project.country,
        project.ownerDeveloper ?? "",
        project.procurerRegulator ?? "",
        project.technology,
        project.capacityScope,
        project.nextMilestone ?? "",
        project.notes ?? "",
        ...project.evidence.map((e) => `${e.source} ${e.title}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString("en-US")
    : rounded.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function formatPowerMw(mw: number | null): string {
  if (mw === null || !Number.isFinite(mw)) return "—";
  if (mw >= 1000) return `${formatNumber(mw / 1000)} GW`;
  return `${formatNumber(mw)} MW`;
}

export function formatEnergyMwh(mwh: number | null): string {
  if (mwh === null || !Number.isFinite(mwh)) return "—";
  if (mwh >= 1000) return `${formatNumber(mwh / 1000)} GWh`;
  return `${formatNumber(mwh)} MWh`;
}

export function formatDurationHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  return `${formatNumber(hours)} h`;
}

export const TRACKER_CLICK_TARGET_PATTERN = /^tracker:[a-z0-9][a-z0-9._-]{0,47}$/;

/** Builds a low-cardinality analytics click target matching the growth-analytics allowlist. */
export function trackerClickTarget(action: string, suffix?: string): string {
  const cleanAction = action.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  const cleanSuffix = suffix ? suffix.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") : "";
  const body = cleanSuffix ? `${cleanAction}-${cleanSuffix}` : cleanAction;
  return `tracker:${body.slice(0, 48)}`;
}

export function formatProjectBriefText(project: TrackerProject, pageUrl: string): string {
  const lines = [
    `【${STAGE_META[project.stage].label.zh}】${project.name}`,
    `区域/国家：${REGION_META[project.region].label.zh} · ${project.country}`,
    `规模：功率 ${formatPowerMw(project.powerMw)}｜容量 ${formatEnergyMwh(project.energyMwh)}｜时长 ${formatDurationHours(project.durationHours)}`,
    `口径与确认：${SCOPE_KIND_META[project.scopeKind].label.zh}（${project.capacityConfirmed ? "已确认" : "计划/待确认"}）— ${project.capacityScope}`,
    `技术路线：${project.technology}`,
  ];
  if (project.ownerDeveloper) lines.push(`业主/开发商：${project.ownerDeveloper}`);
  if (project.procurerRegulator) lines.push(`采购/监管方：${project.procurerRegulator}`);
  if (project.nextMilestone) lines.push(`下一公开节点：${project.nextMilestone}`);
  lines.push(`核验日期：${project.verifiedAt}`);
  if (project.evidence.length) {
    lines.push(`证据出处：${project.evidence.map((e) => `${e.source} ${e.url}`).join(" | ")}`);
  }
  lines.push(`跟踪页：${pageUrl}`);
  return lines.join("\n");
}
