// Pure selection, routing, scoring, parsing, and Markdown formatting logic for turning
// BESSHot daily/weekly reports and 48h hot topics into 「风林手记」 WeChat Official Account drafts.

import {
  extractJsonObject,
  renderTemplate,
  unwrapDailyReport,
  type V1DailyReportInput,
  type V1DailyReportShape,
  type V1ReportItemShape,
} from "./linkedin-drafts-core.ts";

export {
  extractJsonObject,
  renderTemplate,
  unwrapDailyReport,
  type V1DailyReportInput,
  type V1DailyReportShape,
  type V1ReportItemShape,
};

export type WechatArticleType =
  | "T1_policy"
  | "T2_tender"
  | "T3_project"
  | "T4_supply_chain"
  | "T5_weekly_recap"
  | "T6_topic_deep_dive";

export const WECHAT_ARTICLE_TYPE_LABELS: Readonly<Record<WechatArticleType, string>> = {
  T1_policy: "规则拆解 · 政策与并网变盘",
  T2_tender: "标书复盘 · 招标与拍卖算账",
  T3_project: "大单透视 · 项目落地与新场景",
  T4_supply_chain: "供应链风向 · 大厂博弈与路线",
  T5_weekly_recap: "一周风向标 · 周度复盘",
  T6_topic_deep_dive: "专题沉淀 · 赛道深潜",
};

export type WechatRequestedMode = "auto" | "daily" | "weekly" | "topic";
export type WechatResolvedMode = "daily" | "weekly" | "topic";

export type WechatRegionTag =
  | "Europe"
  | "Australia"
  | "North America"
  | "Middle East"
  | "Southeast Asia"
  | "Global"
  | "Other";

export interface V1HotTopicItem {
  rank: number;
  id: string;
  title: string;
  source?: { name?: string } | null;
  links?: { aihot?: string | null; original?: string | null; story?: string | null } | null;
  sourceCount?: number;
  signalCount?: number;
  sourceNames?: string[];
  latestAt?: string;
}

export interface V1HotTopicsInput {
  schemaVersion?: number;
  count?: number;
  items?: V1HotTopicItem[];
}

export interface V1ItemShape {
  id: string;
  title: string;
  summary?: string | null;
  reason?: string | null;
  category?: string | null;
  score?: number | null;
  selected?: boolean;
  source?: { name?: string } | null;
  links?: { aihot?: string | null; original?: string | null } | null;
  publishedAt?: string | null;
  discoveredAt?: string | null;
}

export interface V1ItemsInput {
  schemaVersion?: number;
  items?: V1ItemShape[];
}

export interface V1WeeklySectionShape {
  label: string;
  summary?: string | null;
  items: V1ReportItemShape[];
}

export interface V1WeeklyReportShape {
  week: string;
  generatedAt?: string;
  windowStart?: string;
  windowEnd?: string;
  links?: { aihot?: string };
  headline?: string | null;
  overview?: string | null;
  sections?: V1WeeklySectionShape[];
}

export interface V1WeeklyReportInput {
  schemaVersion?: number;
  report?: V1WeeklyReportShape;
  week?: string;
  generatedAt?: string;
  windowStart?: string;
  windowEnd?: string;
  links?: { aihot?: string };
  headline?: string | null;
  overview?: string | null;
  sections?: V1WeeklySectionShape[];
}

export interface WechatCandidate {
  id: string;
  itemId: string | null;
  title: string;
  summary: string;
  reason: string | null;
  section: string;
  sourceName: string;
  originalUrl: string;
  aihotUrl: string | null;
  isHighlight: boolean;
  isFlash: boolean;
  publishedAt: string | null;
  hotRank: number | null;
  hotSourceCount: number;
  hotSourceNames: string[];
  storyUrl: string | null;
}

export interface WechatScoreDimensions {
  marketValue: number;
  decisionRelevance: number;
  factDensity: number;
  insightDepth: number;
  wechatVirality: number;
}

export interface WechatScoredCandidate {
  candidate: WechatCandidate;
  veto: boolean;
  vetoReason: string;
  dimensions: WechatScoreDimensions;
  totalScore: number;
  articleType: WechatArticleType;
  regionTag: WechatRegionTag;
  hookIdea: string;
  ipAngleZh: string;
  ldesAngle: string | null;
}

export interface WechatTitleOption {
  style: string;
  title: string;
}

export interface WechatDraftContent {
  articleType: WechatArticleType;
  titles: WechatTitleOption[];
  wechatDigest: string;
  coverHeadline: string;
  coverVisualTip: string;
  bodyMarkdown: string;
  humanNotePrompts: string[];
  factCheckList: string[];
  discussionQuestion: string;
  tags: string[];
}

export interface WechatWeeklyMeta {
  week: string;
  headline: string | null;
  overview: string | null;
  url: string | null;
}

export interface WechatRunResult {
  reportDate: string;
  reportUrl: string;
  generatedAtBeijing: string;
  model: string;
  requestedMode: WechatRequestedMode;
  resolvedMode: WechatResolvedMode;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  minScore: number;
  weeklyMeta: WechatWeeklyMeta | null;
  dailyCandidates: WechatCandidate[];
  recentContext: WechatCandidate[];
  scored: WechatScoredCandidate[];
  primary: WechatScoredCandidate | null;
  briefs: WechatScoredCandidate[];
  draft: WechatDraftContent | null;
  outputPath?: string;
}

const VALID_ARTICLE_TYPES = new Set<WechatArticleType>([
  "T1_policy",
  "T2_tender",
  "T3_project",
  "T4_supply_chain",
  "T5_weekly_recap",
  "T6_topic_deep_dive",
]);

const VALID_REGIONS = new Set<WechatRegionTag>([
  "Europe",
  "Australia",
  "North America",
  "Middle East",
  "Southeast Asia",
  "Global",
  "Other",
]);

const CATEGORY_TO_SECTION: Readonly<Record<string, string>> = {
  policy: "政策与监管",
  tenders: "招标与拍卖",
  projects: "项目与并网",
  "supply-chain": "供应链与价格",
  market: "市场与客户",
  tech: "技术与产品",
};

function normalizeOriginalKey(url: string | null | undefined): string | null {
  const trimmed = (url ?? "").trim().replace(/\/+$/, "").toLowerCase();
  return trimmed ? `url:${trimmed}` : null;
}

function normalizeAihotKey(url: string | null | undefined): string | null {
  const trimmed = (url ?? "").trim().replace(/\/+$/, "").toLowerCase();
  return trimmed ? `aihot:${trimmed}` : null;
}

function normalizeTitleKey(title: string | null | undefined): string | null {
  const trimmed = (title ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return trimmed ? `title:${trimmed}` : null;
}

function itemDedupeKeys(opts: {
  originalUrl?: string | null;
  aihotUrl?: string | null;
  id?: string | null;
  title?: string | null;
}): string[] {
  const keys: string[] = [];
  const orig = normalizeOriginalKey(opts.originalUrl);
  if (orig) keys.push(orig);
  const aihot = normalizeAihotKey(opts.aihotUrl);
  if (aihot) keys.push(aihot);
  const id = (opts.id ?? "").trim();
  if (id) keys.push(`id:${id}`);
  const title = normalizeTitleKey(opts.title);
  if (title) keys.push(title);
  return keys;
}

function primaryDedupeKey(opts: {
  originalUrl?: string | null;
  aihotUrl?: string | null;
  title: string;
}): string {
  return (
    normalizeOriginalKey(opts.originalUrl) ??
    normalizeAihotKey(opts.aihotUrl) ??
    normalizeTitleKey(opts.title)!
  );
}

/**
 * Derive day of week (0=Sunday .. 6=Saturday) strictly from a YYYY-MM-DD date string,
 * independent of the host machine's local timezone.
 */
export function getBeijingWeekday(reportDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(reportDate.trim());
  if (!match) {
    throw new Error(`Invalid reportDate (expected YYYY-MM-DD): ${reportDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${reportDate}`);
  }
  return dt.getUTCDay();
}

/** Resolve editorial writing mode from date schedule and optional user override. */
export function resolveWechatMode(opts: {
  reportDate: string;
  requestedMode: WechatRequestedMode;
  hasWeekly: boolean;
}): { mode: WechatResolvedMode; reason: string } {
  if (opts.requestedMode !== "auto") {
    const labelMap: Record<WechatResolvedMode, string> = {
      daily: "手动指定单点深拆模式（daily）",
      weekly: "手动指定一周风向标模式（weekly）",
      topic: "手动指定专题沉淀模式（topic）",
    };
    return { mode: opts.requestedMode, reason: labelMap[opts.requestedMode] };
  }

  const weekday = getBeijingWeekday(opts.reportDate);
  if (weekday === 1 && opts.hasWeekly) {
    return { mode: "weekly", reason: "周一自动路由至「T5 一周风向标」周报复盘" };
  }
  if (weekday === 1 && !opts.hasWeekly) {
    return { mode: "daily", reason: "周一暂未获取到周报数据，自动执行「T1–T4 日报单点深拆」" };
  }
  if (weekday === 6) {
    return { mode: "topic", reason: "周六自动路由至「T6 专题沉淀」近 7 天聚合深潜" };
  }
  return { mode: "daily", reason: "常规日自动路由至「T1–T4 单点深拆 + 文末 30 秒速览」" };
}

/** Extract and deduplicate daily candidates while cross-referencing 48h hot topics. */
export function extractWechatDailyCandidates(
  dailyPayload: V1DailyReportInput,
  hotTopicsPayload?: V1HotTopicsInput | null,
): WechatCandidate[] {
  const report = unwrapDailyReport(dailyPayload);

  const hotByKey = new Map<string, V1HotTopicItem>();
  for (const hot of hotTopicsPayload?.items ?? []) {
    const keys = itemDedupeKeys({
      originalUrl: hot.links?.original,
      aihotUrl: hot.links?.aihot,
      id: hot.id,
      title: hot.title,
    });
    for (const k of keys) {
      if (!hotByKey.has(k)) hotByKey.set(k, hot);
    }
  }

  const byKey = new Map<string, Omit<WechatCandidate, "id">>();
  const orderedKeys: string[] = [];

  const upsert = (
    item: V1ReportItemShape,
    opts: { section: string; isHighlight: boolean; isFlash: boolean },
  ) => {
    const title = (item.title ?? "").trim();
    if (!title) return;
    const originalUrl = (item.links?.original ?? "").trim();
    const aihotUrl = item.links?.aihot?.trim() || null;
    const itemId = item.id?.trim() || null;
    const key = primaryDedupeKey({ originalUrl, aihotUrl, title });
    const summary = (item.summary ?? "").trim();
    const sourceName = (item.source?.name ?? "").trim() || "Unknown";
    const publishedAt = item.publishedAt?.trim() || null;

    let hotMatch: V1HotTopicItem | undefined;
    for (const k of itemDedupeKeys({ originalUrl, aihotUrl, id: itemId, title })) {
      hotMatch = hotByKey.get(k);
      if (hotMatch) break;
    }

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        itemId,
        title,
        summary,
        reason: null,
        section: opts.section,
        sourceName,
        originalUrl,
        aihotUrl,
        isHighlight: opts.isHighlight,
        isFlash: opts.isFlash,
        publishedAt,
        hotRank: typeof hotMatch?.rank === "number" ? hotMatch.rank : null,
        hotSourceCount: typeof hotMatch?.sourceCount === "number" ? hotMatch.sourceCount : 0,
        hotSourceNames: Array.isArray(hotMatch?.sourceNames)
          ? hotMatch.sourceNames.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          : [],
        storyUrl: hotMatch?.links?.story?.trim() || null,
      });
      orderedKeys.push(key);
      return;
    }

    if (opts.isHighlight) existing.isHighlight = true;
    if (!opts.isFlash) existing.isFlash = false;
    if (opts.section && (!existing.section || existing.section === "今日精选" || existing.section === "快讯")) {
      existing.section = opts.section;
    }
    if (summary.length > existing.summary.length) existing.summary = summary;
    if (!existing.itemId && itemId) existing.itemId = itemId;
    if (!existing.originalUrl && originalUrl) existing.originalUrl = originalUrl;
    if (!existing.aihotUrl && aihotUrl) existing.aihotUrl = aihotUrl;
    if (!existing.publishedAt && publishedAt) existing.publishedAt = publishedAt;
    if (existing.sourceName === "Unknown" && sourceName !== "Unknown") existing.sourceName = sourceName;
    if (existing.hotRank === null && typeof hotMatch?.rank === "number") {
      existing.hotRank = hotMatch.rank;
      existing.hotSourceCount = typeof hotMatch.sourceCount === "number" ? hotMatch.sourceCount : 0;
      existing.hotSourceNames = Array.isArray(hotMatch.sourceNames)
        ? hotMatch.sourceNames.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [];
      existing.storyUrl = hotMatch.links?.story?.trim() || null;
    }
  };

  for (const item of report.highlights ?? []) {
    upsert(item, { section: "今日精选", isHighlight: true, isFlash: false });
  }
  for (const sec of report.sections ?? []) {
    const label = (sec.label ?? "").trim() || "行业动态";
    for (const item of sec.items ?? []) {
      upsert(item, { section: label, isHighlight: false, isFlash: false });
    }
  }
  for (const item of report.flashes ?? []) {
    upsert(item, { section: "快讯", isHighlight: false, isFlash: true });
  }

  return orderedKeys.map((key, index) => ({
    id: `c${index + 1}`,
    ...byKey.get(key)!,
  }));
}

/** Extract recent 7d selected items not already present in today's daily candidates. */
export function extractRecentContextCandidates(
  itemsPayload: V1ItemsInput | null | undefined,
  excludeCandidates: readonly WechatCandidate[] = [],
  maxItems = 20,
): WechatCandidate[] {
  const excludedKeys = new Set<string>();
  for (const c of excludeCandidates) {
    for (const k of itemDedupeKeys(c)) excludedKeys.add(k);
  }

  const results: WechatCandidate[] = [];
  for (const item of itemsPayload?.items ?? []) {
    const title = (item.title ?? "").trim();
    if (!title) continue;
    const originalUrl = (item.links?.original ?? "").trim();
    const aihotUrl = item.links?.aihot?.trim() || null;
    const keys = itemDedupeKeys({ originalUrl, aihotUrl, id: item.id, title });
    if (keys.some((k) => excludedKeys.has(k))) continue;
    for (const k of keys) excludedKeys.add(k);

    const rawCat = (item.category ?? "").trim().toLowerCase();
    const section = CATEGORY_TO_SECTION[rawCat] ?? (rawCat || "近 7 天精选");

    results.push({
      id: `r${results.length + 1}`,
      itemId: item.id?.trim() || null,
      title,
      summary: (item.summary ?? "").trim(),
      reason: item.reason?.trim() || null,
      section,
      sourceName: (item.source?.name ?? "").trim() || "Unknown",
      originalUrl,
      aihotUrl,
      isHighlight: Boolean(item.selected),
      isFlash: false,
      publishedAt: item.publishedAt?.trim() || item.discoveredAt?.trim() || null,
      hotRank: null,
      hotSourceCount: 0,
      hotSourceNames: [],
      storyUrl: null,
    });

    if (results.length >= maxItems) break;
  }

  return results;
}

/** Safely unwrap `/api/v1/weeklies/latest` payload, returning null if absent or invalid. */
export function unwrapWeeklyReport(
  payload: V1WeeklyReportInput | null | undefined,
): V1WeeklyReportShape | null {
  if (!payload || typeof payload !== "object") return null;
  const report = payload.report ?? (payload as V1WeeklyReportShape);
  if (!report || typeof report.week !== "string" || !report.week.trim()) {
    return null;
  }
  return report;
}

function clampHalfPoint(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(0, Math.min(2, num));
  return Math.round(clamped * 2) / 2;
}

function inferArticleTypeFromSection(section: string): WechatArticleType {
  if (section.includes("政策") || section.includes("监管")) return "T1_policy";
  if (section.includes("招标") || section.includes("拍卖")) return "T2_tender";
  if (section.includes("供应链") || section.includes("产业链") || section.includes("技术") || section.includes("产品")) {
    return "T4_supply_chain";
  }
  return "T3_project";
}

function normalizeArticleType(raw: unknown, fallbackSection: string): WechatArticleType {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (VALID_ARTICLE_TYPES.has(trimmed as WechatArticleType)) {
      return trimmed as WechatArticleType;
    }
    if (trimmed.startsWith("T1")) return "T1_policy";
    if (trimmed.startsWith("T2")) return "T2_tender";
    if (trimmed.startsWith("T3")) return "T3_project";
    if (trimmed.startsWith("T4")) return "T4_supply_chain";
    if (trimmed.startsWith("T5")) return "T5_weekly_recap";
    if (trimmed.startsWith("T6")) return "T6_topic_deep_dive";
  }
  return inferArticleTypeFromSection(fallbackSection);
}

function normalizeRegionTag(raw: unknown): WechatRegionTag {
  if (typeof raw !== "string") return "Other";
  const trimmed = raw.trim();
  if (VALID_REGIONS.has(trimmed as WechatRegionTag)) return trimmed as WechatRegionTag;
  const lower = trimmed.toLowerCase();
  if (lower.includes("europe") || lower.includes("uk") || lower.includes("eu") || lower.includes("欧洲")) return "Europe";
  if (lower.includes("australia") || lower.includes("aemo") || lower.includes("澳洲")) return "Australia";
  if (lower.includes("north america") || lower.includes("usa") || lower.includes("us") || lower.includes("canada") || lower.includes("北美")) return "North America";
  if (lower.includes("middle east") || lower.includes("saudi") || lower.includes("uae") || lower.includes("中东")) return "Middle East";
  if (lower.includes("southeast asia") || lower.includes("asean") || lower.includes("东南亚")) return "Southeast Asia";
  if (lower.includes("global") || lower.includes("全球")) return "Global";
  return "Other";
}

function normalizeOptionalString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "无" || trimmed.toLowerCase() === "none" || trimmed.toLowerCase() === "null") {
    return null;
  }
  return trimmed;
}

/**
 * Parse Stage 1 WeChat IP scoring JSON and deterministically compute `totalScore` in code.
 */
export function parseWechatScoreResponse(
  raw: unknown,
  candidates: readonly WechatCandidate[],
): WechatScoredCandidate[] {
  const obj = raw as { scores?: unknown };
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.scores)) {
    throw new Error("WeChat score response must be a JSON object with a 'scores' array");
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of obj.scores) {
    if (entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string") {
      byId.set((entry as { id: string }).id.trim(), entry as Record<string, unknown>);
    }
  }

  return candidates.map((candidate) => {
    const entry = byId.get(candidate.id);
    if (!entry) {
      return {
        candidate,
        veto: true,
        vetoReason: "模型未返回该条目的评分结果",
        dimensions: {
          marketValue: 0,
          decisionRelevance: 0,
          factDensity: 0,
          insightDepth: 0,
          wechatVirality: 0,
        },
        totalScore: 0,
        articleType: inferArticleTypeFromSection(candidate.section),
        regionTag: "Other",
        hookIdea: "",
        ipAngleZh: "未参与评分",
        ldesAngle: null,
      };
    }

    const veto = entry.veto === true;
    const vetoReason = typeof entry.vetoReason === "string" ? entry.vetoReason.trim() : "";
    const dimensions: WechatScoreDimensions = {
      marketValue: clampHalfPoint(entry.marketValue),
      decisionRelevance: clampHalfPoint(entry.decisionRelevance),
      factDensity: clampHalfPoint(entry.factDensity),
      insightDepth: clampHalfPoint(entry.insightDepth),
      wechatVirality: clampHalfPoint(entry.wechatVirality),
    };
    const rawSum =
      dimensions.marketValue +
      dimensions.decisionRelevance +
      dimensions.factDensity +
      dimensions.insightDepth +
      dimensions.wechatVirality;
    const totalScore = veto ? 0 : Math.round(rawSum * 2) / 2;

    return {
      candidate,
      veto,
      vetoReason,
      dimensions,
      totalScore,
      articleType: normalizeArticleType(entry.articleType, candidate.section),
      regionTag: normalizeRegionTag(entry.regionTag),
      hookIdea: typeof entry.hookIdea === "string" ? entry.hookIdea.trim() : "",
      ipAngleZh: typeof entry.ipAngleZh === "string" ? entry.ipAngleZh.trim() : "",
      ldesAngle: normalizeOptionalString(entry.ldesAngle),
    };
  });
}

/**
 * Rank scored candidates and select the primary deep-dive topic (>= minScore)
 * plus up to `maxBriefs` secondary items for the end-of-article 30-second recap.
 */
export function pickWechatPrimaryAndBriefs(
  scored: readonly WechatScoredCandidate[],
  opts: { minScore: number; maxBriefs?: number },
): { primary: WechatScoredCandidate | null; briefs: WechatScoredCandidate[] } {
  const maxBriefs = Math.max(0, opts.maxBriefs ?? 3);
  const indexMap = new Map(scored.map((s, idx) => [s.candidate.id, idx]));

  const ranked = scored
    .filter((item) => !item.veto)
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      const ha = a.candidate.hotRank ?? Number.POSITIVE_INFINITY;
      const hb = b.candidate.hotRank ?? Number.POSITIVE_INFINITY;
      if (ha !== hb) return ha - hb;
      if (a.candidate.isHighlight !== b.candidate.isHighlight) {
        return a.candidate.isHighlight ? -1 : 1;
      }
      return (indexMap.get(a.candidate.id) ?? 0) - (indexMap.get(b.candidate.id) ?? 0);
    });

  const primary = ranked.find((item) => item.totalScore >= opts.minScore) ?? null;
  const remaining = primary ? ranked.filter((item) => item.candidate.id !== primary.candidate.id) : ranked;
  const briefs = remaining.slice(0, maxBriefs);

  return { primary, briefs };
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
}

/** Validate Stage 2 WeChat article draft JSON output. */
export function parseWechatDraftResponse(
  raw: unknown,
  fallbackType: WechatArticleType,
): WechatDraftContent {
  if (!raw || typeof raw !== "object") {
    throw new Error("WeChat draft response must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  const reqString = (field: string): string => {
    const val = obj[field];
    if (typeof val !== "string" || !val.trim()) {
      throw new Error(`WeChat draft response missing non-empty string field '${field}'`);
    }
    return val.trim();
  };

  const titles: WechatTitleOption[] = [];
  if (Array.isArray(obj.titles)) {
    for (const entry of obj.titles) {
      if (typeof entry === "string" && entry.trim()) {
        titles.push({ style: "推荐标题", title: entry.trim() });
      } else if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const titleText = typeof rec.title === "string" ? rec.title.trim() : "";
        if (titleText) {
          const style = typeof rec.style === "string" && rec.style.trim() ? rec.style.trim() : "备选风格";
          titles.push({ style, title: titleText });
        }
      }
    }
  }
  if (titles.length === 0) {
    throw new Error("WeChat draft response must include at least one non-empty entry in 'titles'");
  }

  return {
    articleType: normalizeArticleType(obj.articleType, "") || fallbackType,
    titles,
    wechatDigest: reqString("wechatDigest"),
    coverHeadline: typeof obj.coverHeadline === "string" && obj.coverHeadline.trim()
      ? obj.coverHeadline.trim()
      : titles[0]!.title,
    coverVisualTip: typeof obj.coverVisualTip === "string" ? obj.coverVisualTip.trim() : "",
    bodyMarkdown: reqString("bodyMarkdown"),
    humanNotePrompts: normalizeStringArray(obj.humanNotePrompts),
    factCheckList: normalizeStringArray(obj.factCheckList),
    discussionQuestion: typeof obj.discussionQuestion === "string" ? obj.discussionQuestion.trim() : "",
    tags: normalizeStringArray(obj.tags),
  };
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function formatDimensions(d: WechatScoreDimensions): string {
  return `市场 ${d.marketValue} / 决策 ${d.decisionRelevance} / 事实 ${d.factDensity} / 纵深 ${d.insightDepth} / 传播 ${d.wechatVirality}`;
}

function buildBriefsSection(briefs: readonly WechatScoredCandidate[]): string[] {
  if (briefs.length === 0) return [];
  const lines = [
    "---",
    "",
    "### 今日海外储能 30 秒速览",
    "",
  ];
  briefs.forEach((b, idx) => {
    const link = b.candidate.originalUrl || b.candidate.aihotUrl || "";
    const angleNote = b.ipAngleZh ? `—— ${b.ipAngleZh}` : "";
    const sourceText = link ? `（[${b.candidate.sourceName}](${link})）` : `（${b.candidate.sourceName}）`;
    lines.push(`${idx + 1}. **${b.candidate.title}** ${sourceText}${angleNote}`);
  });
  lines.push("");
  return lines;
}

function buildFooterCta(result: WechatRunResult, draft: WechatDraftContent): string[] {
  const primaryLink = result.primary?.candidate.originalUrl || result.primary?.candidate.aihotUrl || "";
  const lines: string[] = ["---", ""];
  if (draft.discussionQuestion) {
    lines.push(`**今日互动**：${draft.discussionQuestion}`, "");
  }
  lines.push(
    "> **信源与扩展阅读**：本文事实均整理自公开海外能源与行业公告（可通过我搭建的免费海外储能信息站 **BESSHot** `https://besshot.fenglinai.com/` 每日 08:00 追踪原始日报与原文链接" +
      (primaryLink ? `；本文核心事件原文：${primaryLink}` : "") +
      "）。",
    "> 如果你也在一线做储能出海、海外 BD 或市场研判，欢迎点个**在看 / 转发**给团队同行；想进**「储能精选群」**每天早起 3 分钟扫海外大单，可在公众号菜单或后台私信联系。",
    "",
  );
  return lines;
}

/** Render the publication-ready WeChat Markdown draft and full scoring report. */
export function renderWechatMarkdownOutput(result: WechatRunResult): string {
  const modeLabelMap: Record<WechatResolvedMode, string> = {
    daily: "单点深拆（Daily）",
    weekly: "一周风向标（Weekly）",
    topic: "专题沉淀（Topic）",
  };
  const activeType = result.draft?.articleType ?? result.primary?.articleType ?? (result.resolvedMode === "weekly" ? "T5_weekly_recap" : "T6_topic_deep_dive");
  const typeLabel = WECHAT_ARTICLE_TYPE_LABELS[activeType];

  const lines: string[] = [
    `# 「风林手记」公众号日更草稿（${result.reportDate}）`,
    "",
    `- **生成时间（北京时间）**：${result.generatedAtBeijing}`,
    `- **栏目与模式**：${typeLabel}｜${modeLabelMap[result.resolvedMode]}${result.fallbackUsed ? "（触发静默日自动兜底）" : ""}`,
    `- **素材来源**：${result.reportUrl}${result.weeklyMeta ? ` ＋ 周报 ${result.weeklyMeta.week}` : ""}`,
    `- **候选规模**：今日日报 ${result.dailyCandidates.length} 条｜近 7 天背景池 ${result.recentContext.length} 条｜入选门槛 ≥ ${result.minScore} 分`,
    `- **使用模型**：\`${result.model}\``,
    "",
  ];

  if (result.fallbackReason) {
    lines.push(`> [!NOTE]`, `> ${result.fallbackReason}`, "");
  }

  if (!result.draft) {
    const runnersUp = [...result.scored]
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, 3);
    lines.push(
      `> [!WARNING]`,
      `> 今日日报共评估 ${result.dailyCandidates.length} 条候选，**无条目达到 ≥ ${result.minScore} 分门槛**，且未启用或未满足专题兜底条件，因此未强行生成低质量水文。`,
      "",
    );
    if (runnersUp.length > 0) {
      lines.push("## 接近门槛的候选（仅供人工复核）", "");
      for (const item of runnersUp) {
        lines.push(
          `- **${item.totalScore.toFixed(1)} 分**（${item.regionTag}｜${item.candidate.sourceName}）${item.candidate.title}` +
            (item.veto ? ` — ⛔ 否决：${item.vetoReason || "不匹配"}` : ` — ${item.ipAngleZh}`),
        );
      }
      lines.push("");
    }
  } else {
    const { draft } = result;
    lines.push("---", "", "## 一、标题候选（3 选 1）与发布元信息", "");
    draft.titles.forEach((t, idx) => {
      lines.push(`${idx + 1}. **【${t.style}】** ${t.title}`);
    });
    lines.push(
      "",
      `- **微信摘要（50 字内）**：${draft.wechatDigest}`,
      `- **封面大字文案**：${draft.coverHeadline}`,
      ...(draft.coverVisualTip ? [`- **封面配图建议**：${draft.coverVisualTip}`] : []),
      ...(draft.tags.length > 0 ? [`- **建议话题标签**：${draft.tags.map((t) => `#${t.replace(/^#/, "")}`).join(" ")}`] : []),
      "",
    );

    if (result.primary) {
      lines.push(
        `- **主写核心事件**：${result.primary.candidate.title}（总分 **${result.primary.totalScore.toFixed(1)} / 10**｜${formatDimensions(result.primary.dimensions)}）`,
        ...(result.primary.ldesAngle ? [`- **自然切入观察（非硬广）**：${result.primary.ldesAngle}`] : []),
        "",
      );
    }

    lines.push("---", "", "## 二、正文初稿（复制到排版工具后即可发布）", "", draft.bodyMarkdown, "");
    if (result.resolvedMode === "daily") {
      lines.push(...buildBriefsSection(result.briefs));
    }
    lines.push(...buildFooterCta(result, draft));

    lines.push("---", "", "## 三、15 分钟人工审改清单", "");
    if (draft.humanNotePrompts.length > 0) {
      lines.push("### 个人观点位注入建议（挑 1 条填进正文留白处）", "");
      draft.humanNotePrompts.forEach((p, idx) => {
        lines.push(`${idx + 1}. ${p}`);
      });
      lines.push("");
    }
    if (draft.factCheckList.length > 0) {
      lines.push("### 待核验硬事实清单", "");
      draft.factCheckList.forEach((f) => {
        lines.push(`- [ ] ${f}`);
      });
      lines.push("");
    }
  }

  if (result.scored.length > 0) {
    lines.push(
      "---",
      "",
      `## 四、今日日报候选打分总表（共 ${result.scored.length} 条）`,
      "",
      `| # | 总分 | 栏目 | 区域 | 48h 热度 | 原始标题 | 切入点 / 否决原因 |`,
      `|---|---:|---|---|---:|---|---|`,
    );

    const sortedTable = [...result.scored].sort((a, b) => b.totalScore - a.totalScore);
    for (const s of sortedTable) {
      const scoreText = s.veto ? "0.0 (否决)" : s.totalScore.toFixed(1);
      const typeShort = s.articleType.split("_")[0];
      const hotText = s.candidate.hotRank !== null ? `#${s.candidate.hotRank} (${s.candidate.hotSourceCount}源)` : "-";
      const note = s.veto ? `⛔ ${s.vetoReason || "不符合标准"}` : s.ipAngleZh || "-";
      const titleLink = s.candidate.originalUrl
        ? `[${escapeTableCell(s.candidate.title)}](${s.candidate.originalUrl})`
        : escapeTableCell(s.candidate.title);
      lines.push(
        `| ${s.candidate.id} | ${scoreText} | ${typeShort} | ${s.regionTag} | ${hotText} | ${titleLink} | ${escapeTableCell(note)} |`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

/** Render a concise Enterprise WeChat notification summarizing today's WeChat IP draft. */
export function renderWechatWeComMarkdown(result: WechatRunResult): string {
  const lines: string[] = [
    `### ✍️ 「风林手记」公众号今日选题（${result.reportDate}）`,
    `> 模式：**${result.resolvedMode}**｜日报候选 **${result.dailyCandidates.length}** 条｜近7天储备 **${result.recentContext.length}** 条`,
    "",
  ];
  if (!result.draft) {
    lines.push(`今日暂无达到 ${result.minScore} 分门槛的单点选题，未生成水文。`);
  } else {
    const firstTitle = result.draft.titles[0]?.title ?? "已生成今日草稿";
    lines.push(
      `- **推荐栏目**：${WECHAT_ARTICLE_TYPE_LABELS[result.draft.articleType]}`,
      `- **首选标题**：${firstTitle}`,
      ...(result.primary
        ? [`- **主拆事件**：${result.primary.candidate.title}（${result.primary.totalScore.toFixed(1)} 分）`]
        : []),
      ...(result.fallbackReason ? [`- **兜底说明**：${result.fallbackReason}`] : []),
    );
  }
  if (result.outputPath) {
    lines.push("", `完整草稿与审改清单已保存：\`${result.outputPath}\``);
  }
  return lines.join("\n").slice(0, 3500);
}
