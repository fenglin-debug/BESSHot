// Pure selection, scoring, parsing, and Markdown formatting logic for turning a BESSHot daily
// report into Huantai Energy Storage (VRFB / vanadium value chain) LinkedIn English drafts.

export type RegionTag =
  | "Europe"
  | "Australia"
  | "Southeast Asia"
  | "North America"
  | "Middle East"
  | "Global"
  | "Other";

export type ContentLine = "line_a_upstream" | "line_b_downstream";

export interface V1ReportItemShape {
  id?: string | null;
  title: string;
  summary?: string | null;
  source?: { id?: string; name?: string } | null;
  links?: { aihot?: string | null; original?: string | null } | null;
  publishedAt?: string | null;
}

export interface V1DailySectionShape {
  label: string;
  items: V1ReportItemShape[];
}

export interface V1DailyReportShape {
  date: string;
  generatedAt?: string;
  links?: { aihot?: string };
  lead?: { title: string; leadParagraph: string } | null;
  sections?: V1DailySectionShape[];
  flashes?: V1ReportItemShape[];
  highlights?: V1ReportItemShape[];
}

export interface V1DailyReportInput {
  schemaVersion?: number;
  report?: V1DailyReportShape;
  date?: string;
  generatedAt?: string;
  links?: { aihot?: string };
  lead?: { title: string; leadParagraph: string } | null;
  sections?: V1DailySectionShape[];
  flashes?: V1ReportItemShape[];
  highlights?: V1ReportItemShape[];
}

export interface DailyCandidate {
  id: string;
  itemId: string | null;
  title: string;
  summary: string;
  section: string;
  sourceName: string;
  originalUrl: string;
  aihotUrl: string | null;
  isHighlight: boolean;
  isFlash: boolean;
  publishedAt: string | null;
}

export interface ScoreDimensions {
  region: number;
  customer: number;
  facts: number;
  angle: number;
  engagement: number;
}

export interface ScoredCandidate {
  candidate: DailyCandidate;
  veto: boolean;
  vetoReason: string;
  dimensions: ScoreDimensions;
  totalScore: number;
  regionTag: RegionTag;
  customerTypes: string[];
  contentLine: ContentLine;
  hookIdea: string;
  huantaiAngleZh: string;
}

export interface LinkedInDraftContent {
  postEn: string;
  firstCommentEn: string;
  whyItWorksZh: string;
  followUpTipZh: string;
}

export interface GeneratedDraft {
  scored: ScoredCandidate;
  draft: LinkedInDraftContent;
}

export interface LinkedInRunResult {
  reportDate: string;
  reportUrl: string;
  generatedAtBeijing: string;
  model: string;
  minScore: number;
  maxDrafts: number;
  candidates: DailyCandidate[];
  scored: ScoredCandidate[];
  selected: ScoredCandidate[];
  drafts: GeneratedDraft[];
  outputPath?: string;
}

const REGION_PRIORITY: Readonly<Record<RegionTag, number>> = {
  Europe: 0,
  Australia: 1,
  "Southeast Asia": 2,
  "North America": 3,
  "Middle East": 4,
  Global: 5,
  Other: 6,
};

const VALID_REGIONS = new Set<RegionTag>([
  "Europe",
  "Australia",
  "Southeast Asia",
  "North America",
  "Middle East",
  "Global",
  "Other",
]);

function normalizeKey(item: V1ReportItemShape): string {
  const original = item.links?.original?.trim();
  if (original) return `url:${original.toLowerCase()}`;
  return `title:${item.title.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** Unwrap either `{ schemaVersion: 1, report }` or a bare `V1DailyReportShape`. */
export function unwrapDailyReport(payload: V1DailyReportInput): V1DailyReportShape {
  const report = payload.report ?? (payload as V1DailyReportShape);
  if (!report || typeof report.date !== "string" || !report.date.trim()) {
    throw new Error("Invalid daily report payload: missing report.date");
  }
  return report;
}

/**
 * Extract and deduplicate candidates across `highlights`, `sections`, and `flashes`.
 * When an item appears in both `highlights` and `sections`, keep `isHighlight = true`
 * while preserving the richest summary and section label.
 */
export function extractCandidates(payload: V1DailyReportInput): DailyCandidate[] {
  const report = unwrapDailyReport(payload);
  const byKey = new Map<string, Omit<DailyCandidate, "id">>();
  const orderedKeys: string[] = [];

  const upsert = (
    item: V1ReportItemShape,
    opts: { section: string; isHighlight: boolean; isFlash: boolean },
  ) => {
    const title = (item.title ?? "").trim();
    if (!title) return;
    const key = normalizeKey(item);
    const summary = (item.summary ?? "").trim();
    const sourceName = (item.source?.name ?? "").trim() || "Unknown";
    const originalUrl = (item.links?.original ?? "").trim();
    const aihotUrl = item.links?.aihot?.trim() || null;
    const itemId = item.id?.trim() || null;
    const publishedAt = item.publishedAt?.trim() || null;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        itemId,
        title,
        summary,
        section: opts.section,
        sourceName,
        originalUrl,
        aihotUrl,
        isHighlight: opts.isHighlight,
        isFlash: opts.isFlash,
        publishedAt,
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

/** Replace `{{key}}` placeholders without treating `$` in values specially. */
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (full, key: string) => (key in vars ? vars[key]! : full));
}

/** Escape unescaped control characters inside JSON string literals. */
export function escapeControlCharsInStrings(json: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const ch of json) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      else if (ch < " ") {
        out +=
          ch === "\n"
            ? "\\n"
            : ch === "\r"
              ? "\\r"
              : ch === "\t"
                ? "\\t"
                : `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
        continue;
      }
    } else if (ch === '"') {
      inString = true;
    }
    out += ch;
  }
  return out;
}

/** Parse a JSON object from an LLM response, tolerating optional Markdown code fences. */
export function extractJsonObject(raw: string): unknown {
  let text = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence) text = fence[1]!;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Model output did not contain a JSON object");
  }
  const body = text.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch {
    return JSON.parse(escapeControlCharsInStrings(body));
  }
}

function clampHalfPoint(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(0, Math.min(2, num));
  return Math.round(clamped * 2) / 2;
}

function normalizeRegionTag(raw: unknown): RegionTag {
  if (typeof raw !== "string") return "Other";
  const trimmed = raw.trim();
  if (VALID_REGIONS.has(trimmed as RegionTag)) return trimmed as RegionTag;
  const lower = trimmed.toLowerCase();
  if (lower.includes("europe") || lower.includes("uk") || lower.includes("eu") || lower.includes("欧洲")) return "Europe";
  if (lower.includes("australia") || lower.includes("aemo") || lower.includes("澳洲")) return "Australia";
  if (lower.includes("southeast asia") || lower.includes("asean") || lower.includes("东南亚")) return "Southeast Asia";
  if (lower.includes("north america") || lower.includes("usa") || lower.includes("us") || lower.includes("canada") || lower.includes("北美")) return "North America";
  if (lower.includes("middle east") || lower.includes("saudi") || lower.includes("uae") || lower.includes("中东")) return "Middle East";
  if (lower.includes("global") || lower.includes("全球")) return "Global";
  return "Other";
}

function normalizeContentLine(raw: unknown): ContentLine {
  return raw === "line_a_upstream" ? "line_a_upstream" : "line_b_downstream";
}

/**
 * Parse Stage 1 scoring JSON and deterministically compute `totalScore` in code.
 * Any missing candidate is recorded with a zeroed fallback entry so the summary table stays complete.
 */
export function parseScoreResponse(raw: unknown, candidates: readonly DailyCandidate[]): ScoredCandidate[] {
  const obj = raw as { scores?: unknown };
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.scores)) {
    throw new Error("Score response must be a JSON object with a 'scores' array");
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
        dimensions: { region: 0, customer: 0, facts: 0, angle: 0, engagement: 0 },
        totalScore: 0,
        regionTag: "Other",
        customerTypes: [],
        contentLine: "line_b_downstream",
        hookIdea: "",
        huantaiAngleZh: "未参与评分",
      };
    }

    const veto = entry.veto === true;
    const vetoReason = typeof entry.vetoReason === "string" ? entry.vetoReason.trim() : "";
    const dimensions: ScoreDimensions = {
      region: clampHalfPoint(entry.region),
      customer: clampHalfPoint(entry.customer),
      facts: clampHalfPoint(entry.facts),
      angle: clampHalfPoint(entry.angle),
      engagement: clampHalfPoint(entry.engagement),
    };
    const rawSum = dimensions.region + dimensions.customer + dimensions.facts + dimensions.angle + dimensions.engagement;
    const totalScore = veto ? 0 : Math.round(rawSum * 2) / 2;
    const customerTypes = Array.isArray(entry.customerTypes)
      ? entry.customerTypes.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : [];

    return {
      candidate,
      veto,
      vetoReason,
      dimensions,
      totalScore,
      regionTag: normalizeRegionTag(entry.regionTag),
      customerTypes,
      contentLine: normalizeContentLine(entry.contentLine),
      hookIdea: typeof entry.hookIdea === "string" ? entry.hookIdea.trim() : "",
      huantaiAngleZh: typeof entry.huantaiAngleZh === "string" ? entry.huantaiAngleZh.trim() : "",
    };
  });
}

/** Rank scored candidates and pick up to `maxDrafts` meeting `minScore`. */
export function selectTopCandidates(
  scored: readonly ScoredCandidate[],
  opts: { minScore: number; maxDrafts: number },
): ScoredCandidate[] {
  const indexMap = new Map(scored.map((s, idx) => [s.candidate.id, idx]));
  return scored
    .filter((item) => !item.veto && item.totalScore >= opts.minScore)
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      const ra = REGION_PRIORITY[a.regionTag];
      const rb = REGION_PRIORITY[b.regionTag];
      if (ra !== rb) return ra - rb;
      if (a.candidate.isHighlight !== b.candidate.isHighlight) return a.candidate.isHighlight ? -1 : 1;
      return (indexMap.get(a.candidate.id) ?? 0) - (indexMap.get(b.candidate.id) ?? 0);
    })
    .slice(0, Math.max(0, opts.maxDrafts));
}

/** Validate Stage 2 LinkedIn draft JSON output. */
export function parseDraftResponse(raw: unknown): LinkedInDraftContent {
  if (!raw || typeof raw !== "object") {
    throw new Error("Draft response must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  const reqString = (field: string): string => {
    const val = obj[field];
    if (typeof val !== "string" || !val.trim()) {
      throw new Error(`Draft response missing non-empty string field '${field}'`);
    }
    return val.trim();
  };
  return {
    postEn: reqString("postEn"),
    firstCommentEn: reqString("firstCommentEn"),
    whyItWorksZh: reqString("whyItWorksZh"),
    followUpTipZh: reqString("followUpTipZh"),
  };
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function contentLineLabel(line: ContentLine): string {
  return line === "line_a_upstream" ? "A 线 · 上游钒/电解液" : "B 线 · 下游项目/场景";
}

function formatDimensions(d: ScoreDimensions): string {
  return `区域 ${d.region} / 客户 ${d.customer} / 事实 ${d.facts} / 切入 ${d.angle} / 互动 ${d.engagement}`;
}

/** Render the daily Markdown file containing copy-ready LinkedIn drafts and the full scorecard. */
export function renderMarkdownOutput(result: LinkedInRunResult): string {
  const lines: string[] = [
    `# BESSHot 日报 → 寰泰储能 LinkedIn 英文草稿（${result.reportDate}）`,
    "",
    `- **生成时间（北京时间）**：${result.generatedAtBeijing}`,
    `- **日报来源**：${result.reportUrl}`,
    `- **候选总数**：${result.candidates.length} 条｜**入选门槛**：≥ ${result.minScore} 分｜**成稿数**：${result.drafts.length} 篇（上限 ${result.maxDrafts} 篇）`,
    `- **使用模型**：\`${result.model}\``,
    "",
  ];

  if (result.drafts.length === 0) {
    const runnersUp = [...result.scored]
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, 3);
    lines.push(
      `> [!NOTE]`,
      `> 今日日报共筛选 ${result.candidates.length} 条候选，**无条目达到 ≥ ${result.minScore} 分门槛**，未强行生成低质量水文。`,
      "",
    );
    if (runnersUp.length > 0) {
      lines.push("## 接近门槛的候选（仅供人工复核）", "");
      for (const item of runnersUp) {
        lines.push(
          `- **${item.totalScore.toFixed(1)} 分**（${item.regionTag}｜${item.candidate.sourceName}）${item.candidate.title}` +
            (item.veto ? ` — 一票否决：${item.vetoReason || "不匹配"}` : ` — ${item.huantaiAngleZh}`),
        );
      }
      lines.push("");
    }
  } else {
    result.drafts.forEach((entry, index) => {
      const { scored, draft } = entry;
      const { candidate } = scored;
      lines.push(
        `---`,
        "",
        `## 推荐发布 #${index + 1}（总分 ${scored.totalScore.toFixed(1)} / 10｜${scored.regionTag}｜${contentLineLabel(scored.contentLine)}）`,
        "",
        `- **原始标题**：${candidate.title}`,
        `- **信源 / 栏目**：${candidate.sourceName}（${candidate.section}${candidate.isHighlight ? " · 日报精选" : ""}）`,
        `- **目标客户**：${scored.customerTypes.length > 0 ? scored.customerTypes.join("、") : "未标注"}`,
        `- **五维打分**：${formatDimensions(scored.dimensions)}`,
        `- **原文链接**：${candidate.originalUrl || candidate.aihotUrl || "无"}`,
        ...(candidate.aihotUrl ? [`- **BESSHot 卡片**：${candidate.aihotUrl}`] : []),
        "",
        `### English Post (Ready to Copy)`,
        "",
        "```text",
        draft.postEn,
        "```",
        "",
        `### First Comment (Source Link)`,
        "",
        "```text",
        draft.firstCommentEn,
        "```",
        "",
        `### 选型与获客说明（中文复盘）`,
        "",
        `- **为什么适合发**：${draft.whyItWorksZh}`,
        `- **互动 / 私信破冰建议**：${draft.followUpTipZh}`,
        "",
      );
    });
  }

  lines.push(
    `---`,
    "",
    `## 今日全部候选打分总表（共 ${result.scored.length} 条）`,
    "",
    `| # | 总分 | 区域 | 路线 | 目标客户 | 原始标题 | 切入点 / 否决原因 |`,
    `|---|---:|---|---|---|---|---|`,
  );

  const sortedTable = [...result.scored].sort((a, b) => b.totalScore - a.totalScore);
  for (const s of sortedTable) {
    const scoreText = s.veto ? `0.0 (否决)` : s.totalScore.toFixed(1);
    const lineShort = s.contentLine === "line_a_upstream" ? "A线" : "B线";
    const customers = s.customerTypes.join(", ") || "-";
    const note = s.veto ? `⛔ ${s.vetoReason || "不符合标准"}` : s.huantaiAngleZh || "-";
    const titleLink = s.candidate.originalUrl
      ? `[${escapeTableCell(s.candidate.title)}](${s.candidate.originalUrl})`
      : escapeTableCell(s.candidate.title);
    lines.push(
      `| ${s.candidate.id} | ${scoreText} | ${s.regionTag} | ${lineShort} | ${escapeTableCell(customers)} | ${titleLink} | ${escapeTableCell(note)} |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

/** Render a concise WeCom markdown message summarizing today's LinkedIn drafts. */
export function renderWeComMarkdown(result: LinkedInRunResult): string {
  const lines: string[] = [
    `### 📢 寰泰储能 LinkedIn 今日选题（${result.reportDate}）`,
    `> 共评估日报候选 **${result.candidates.length}** 条，入选 **${result.drafts.length}** 篇（≥ ${result.minScore} 分）`,
    "",
  ];
  if (result.drafts.length === 0) {
    lines.push(`今日暂无达到 ${result.minScore} 分门槛的选题，已跳过强行成稿。`);
  } else {
    result.drafts.forEach((entry, idx) => {
      const { scored } = entry;
      lines.push(
        `**#${idx + 1} [${scored.totalScore.toFixed(1)}分 · ${scored.regionTag}]** ${scored.candidate.title}`,
        `- 客户：${scored.customerTypes.join("、") || "-"}（${contentLineLabel(scored.contentLine)}）`,
        `- 切入：${scored.huantaiAngleZh}`,
        "",
      );
    });
  }
  if (result.outputPath) {
    lines.push(`完整英文稿与评论链接已保存：\`${result.outputPath}\``);
  }
  return lines.join("\n").slice(0, 3500);
}
