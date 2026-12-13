// Fetches BESSHot public APIs (/api/v1/dailies/latest or :date, /api/v1/hot-topics,
// /api/v1/items?mode=selected&window=7d, /api/v1/weeklies/latest), resolves the editorial mode
// by weekday/fallback rules, scores candidates for the 「风林手记」 WeChat Official Account IP,
// and writes a ready-to-edit Chinese Markdown draft to outputs/wechat/<YYYY-MM-DD>.md.
//
// Usage:
//   node --env-file-if-exists=.env scripts/wechat-drafts.ts [options]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import {
  extractJsonObject,
  extractRecentContextCandidates,
  extractWechatDailyCandidates,
  parseWechatDraftResponse,
  parseWechatScoreResponse,
  pickWechatPrimaryAndBriefs,
  renderTemplate,
  renderWechatMarkdownOutput,
  renderWechatWeComMarkdown,
  resolveWechatMode,
  unwrapDailyReport,
  unwrapWeeklyReport,
  type V1DailyReportInput,
  type V1HotTopicsInput,
  type V1ItemsInput,
  type V1WeeklyReportInput,
  type V1WeeklyReportShape,
  type WechatCandidate,
  type WechatDraftContent,
  type WechatRequestedMode,
  type WechatResolvedMode,
  type WechatRunResult,
  type WechatScoredCandidate,
  type WechatWeeklyMeta,
} from "./wechat-drafts-core.ts";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_BASE_URL = "https://besshot.fenglinai.com";
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "outputs", "wechat");
const SCORE_PROMPT_PATH = path.join(SCRIPT_DIR, "prompts", "wechat-score.md");
const WRITE_SINGLE_PROMPT_PATH = path.join(SCRIPT_DIR, "prompts", "wechat-write-single.md");
const WRITE_ROUNDUP_PROMPT_PATH = path.join(SCRIPT_DIR, "prompts", "wechat-write-roundup.md");

export interface RunWechatDraftsOptions {
  base?: string;
  date?: string;
  mode?: WechatRequestedMode;
  input?: string;
  outDir?: string;
  minScore?: number;
  maxBriefs?: number;
  fallbackToTopic?: boolean;
  model?: string;
  llmBaseUrl?: string;
  apiKey?: string;
  extraJson?: Record<string, unknown>;
  jsonMode?: boolean;
  dryRun?: boolean;
  dumpJson?: boolean;
  force?: boolean;
  notifyWecom?: boolean;
  wecomWebhookUrl?: string;
  scorePromptPath?: string;
  writeSinglePromptPath?: string;
  writeRoundupPromptPath?: string;
  now?: Date;
  log?: (line: string) => void;
}

export interface RunWechatDraftsOutcome {
  status: "dry-run" | "dumped-json" | "skipped-existing" | "written";
  outputPath: string;
  reportDate: string;
  resolvedMode: WechatResolvedMode;
  fallbackUsed: boolean;
  candidateCount: number;
  draftGenerated: boolean;
  result?: WechatRunResult;
}

function parseExtraJson(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw || !raw.trim()) return undefined;
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("LLM_EXTRA_JSON must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function normalizePositiveNumber(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`--${name} must be a non-negative number`);
  }
  return parsed;
}

function normalizePositiveInt(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) {
    throw new Error(`--${name} must be a non-negative integer`);
  }
  return Number(value);
}

function normalizeRequestedMode(value: string | undefined): WechatRequestedMode {
  if (!value) return "auto";
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "auto" || trimmed === "daily" || trimmed === "weekly" || trimmed === "topic") {
    return trimmed;
  }
  throw new Error(`--mode 必须为 auto、daily、weekly 或 topic 之一（收到：${value}）`);
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const snippet = await res.text().catch(() => "");
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}${snippet ? ` (${snippet.slice(0, 200)})` : ""}`);
  }
  return res.json();
}

async function fetchOptionalJson<T>(
  url: string,
  label: string,
  log: (line: string) => void,
): Promise<T | null> {
  try {
    return (await fetchJson(url)) as T;
  } catch (err) {
    log(`[warn] 可选数据 ${label} 拉取失败，已降级继续：${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

async function callOpenAiCompatibleJson(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  temperature: number;
  maxTokens: number;
  jsonMode: boolean;
  extraJson?: Record<string, unknown>;
}): Promise<unknown> {
  const endpoint = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const payload: Record<string, unknown> = {
    model: opts.model,
    messages: [
      { role: "user", content: opts.prompt },
    ],
    temperature: opts.temperature,
    max_tokens: opts.maxTokens,
    ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}),
    ...(opts.extraJson ?? {}),
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120_000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`LLM request failed (${res.status}): ${text.slice(0, 400)}`);
  }

  let parsed: {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new Error(`LLM endpoint returned non-JSON response: ${text.slice(0, 300)}`);
  }

  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("LLM response did not contain choices[0].message.content");
  }
  return extractJsonObject(content);
}

async function sendWeComMarkdown(webhookUrl: string, markdown: string): Promise<void> {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      msgtype: "markdown",
      markdown: { content: markdown },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WeCom webhook failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
}

function toPromptCandidate(c: WechatCandidate) {
  return {
    id: c.id,
    section: c.section,
    isHighlight: c.isHighlight,
    isFlash: c.isFlash,
    hotRank: c.hotRank,
    hotSourceCount: c.hotSourceCount,
    hotSourceNames: c.hotSourceNames,
    sourceName: c.sourceName,
    title: c.title,
    summary: c.summary,
    reason: c.reason,
    originalUrl: c.originalUrl,
    aihotUrl: c.aihotUrl,
    publishedAt: c.publishedAt,
  };
}

export async function runWechatDrafts(
  options: RunWechatDraftsOptions = {},
): Promise<RunWechatDraftsOutcome> {
  const log = options.log ?? ((line: string) => console.log(line));
  const base = (
    options.base ??
    process.env.WECHAT_BESSHOT_BASE_URL ??
    process.env.SITE_URL ??
    DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
  const outDir = path.resolve(options.outDir ?? DEFAULT_OUT_DIR);
  const requestedMode = options.mode ?? "auto";
  const minScore = options.minScore ?? 6.5;
  const maxBriefs = options.maxBriefs ?? 3;
  const fallbackToTopic = options.fallbackToTopic ?? true;
  const dryRun = options.dryRun ?? false;
  const dumpJson = options.dumpJson ?? false;
  const force = options.force ?? false;
  const now = options.now ?? new Date();

  let reportSourceLabel: string;
  let dailyPayload: V1DailyReportInput;
  let hotTopicsPayload: V1HotTopicsInput | null = null;
  let itemsPayload: V1ItemsInput | null = null;
  let weeklyPayload: V1WeeklyReportInput | null = null;

  if (options.input) {
    const inputPath = path.resolve(options.input);
    reportSourceLabel = inputPath;
    dailyPayload = JSON.parse(readFileSync(inputPath, "utf8")) as V1DailyReportInput;
  } else {
    const apiPath = options.date
      ? `/api/v1/dailies/${encodeURIComponent(options.date)}`
      : "/api/v1/dailies/latest";
    const apiUrl = `${base}${apiPath}`;
    reportSourceLabel = apiUrl;
    dailyPayload = (await fetchJson(apiUrl)) as V1DailyReportInput;

    const [hotRes, itemsRes, weeklyRes] = await Promise.all([
      fetchOptionalJson<V1HotTopicsInput>(`${base}/api/v1/hot-topics`, "hot-topics", log),
      fetchOptionalJson<V1ItemsInput>(`${base}/api/v1/items?mode=selected&window=7d&limit=50`, "items-7d", log),
      fetchOptionalJson<V1WeeklyReportInput>(`${base}/api/v1/weeklies/latest`, "weeklies-latest", log),
    ]);
    hotTopicsPayload = hotRes;
    itemsPayload = itemsRes;
    weeklyPayload = weeklyRes;
  }

  const dailyReport = unwrapDailyReport(dailyPayload);
  const reportDate = dailyReport.date;
  const reportUrl = dailyReport.links?.aihot?.trim() || reportSourceLabel;
  const dailyCandidates = extractWechatDailyCandidates(dailyPayload, hotTopicsPayload);
  const recentContext = extractRecentContextCandidates(itemsPayload, dailyCandidates, 20);
  const weeklyReport: V1WeeklyReportShape | null = unwrapWeeklyReport(weeklyPayload);
  const weeklyMeta: WechatWeeklyMeta | null = weeklyReport
    ? {
        week: weeklyReport.week,
        headline: weeklyReport.headline ?? null,
        overview: weeklyReport.overview ?? null,
        url: weeklyReport.links?.aihot?.trim() || null,
      }
    : null;

  const routing = resolveWechatMode({
    reportDate,
    requestedMode,
    hasWeekly: weeklyReport !== null,
  });

  let resolvedMode: WechatResolvedMode = routing.mode;
  let fallbackUsed = false;
  let fallbackReason: string | null = null;
  const outputPath = path.join(outDir, `${reportDate}.md`);

  if (dumpJson) {
    log(
      JSON.stringify(
        {
          reportDate,
          reportUrl,
          requestedMode,
          resolvedMode,
          routingReason: routing.reason,
          outputPath,
          alreadyExists: existsSync(outputPath),
          dailyCandidateCount: dailyCandidates.length,
          recentContextCount: recentContext.length,
          weeklyMeta,
          dailyCandidates,
          recentContext,
          weeklyReport,
        },
        null,
        2,
      ),
    );
    return {
      status: "dumped-json",
      outputPath,
      reportDate,
      resolvedMode,
      fallbackUsed: false,
      candidateCount: dailyCandidates.length,
      draftGenerated: false,
    };
  }

  if (dryRun) {
    log(`[dry-run] 日报日期: ${reportDate}，来源: ${reportSourceLabel}`);
    log(`[dry-run] 路由模式: ${resolvedMode}（${routing.reason}）`);
    log(`[dry-run] 日报候选 ${dailyCandidates.length} 条，近 7 天储备 ${recentContext.length} 条，目标输出: ${outputPath}`);
    for (const c of dailyCandidates) {
      const hotText = c.hotRank !== null ? ` [48h热度 #${c.hotRank} · ${c.hotSourceCount}源]` : "";
      log(`  - ${c.id} [${c.section}${c.isHighlight ? " · 精选" : ""}]${hotText} ${c.title} (${c.sourceName})`);
    }
    return {
      status: "dry-run",
      outputPath,
      reportDate,
      resolvedMode,
      fallbackUsed: false,
      candidateCount: dailyCandidates.length,
      draftGenerated: false,
    };
  }

  if (!force && existsSync(outputPath)) {
    log(`已存在 ${outputPath}，跳过重复生成（如需覆盖请加 --force）。`);
    return {
      status: "skipped-existing",
      outputPath,
      reportDate,
      resolvedMode,
      fallbackUsed: false,
      candidateCount: dailyCandidates.length,
      draftGenerated: false,
    };
  }

  const llmBaseUrl = (options.llmBaseUrl ?? process.env.LLM_BASE_URL ?? "").trim();
  const apiKey = (options.apiKey ?? process.env.LLM_API_KEY ?? "").trim();
  const model = (
    options.model ??
    process.env.WECHAT_LLM_MODEL ??
    process.env.LLM_MODEL ??
    ""
  ).trim();
  if (!llmBaseUrl || !apiKey || !model) {
    throw new Error(
      "缺少模型配置：请确保 LLM_BASE_URL、LLM_API_KEY 和 LLM_MODEL（或 WECHAT_LLM_MODEL / --model）已设置。",
    );
  }

  const extraJson = options.extraJson ?? parseExtraJson(process.env.LLM_EXTRA_JSON);
  const jsonMode = options.jsonMode ?? process.env.LLM_JSON_MODE !== "false";

  const scoreTemplate = readFileSync(options.scorePromptPath ?? SCORE_PROMPT_PATH, "utf8");
  const writeSingleTemplate = readFileSync(
    options.writeSinglePromptPath ?? WRITE_SINGLE_PROMPT_PATH,
    "utf8",
  );
  const writeRoundupTemplate = readFileSync(
    options.writeRoundupPromptPath ?? WRITE_ROUNDUP_PROMPT_PATH,
    "utf8",
  );

  let scored: WechatScoredCandidate[] = [];
  let primary: WechatScoredCandidate | null = null;
  let briefs: WechatScoredCandidate[] = [];
  let draft: WechatDraftContent | null = null;

  if (resolvedMode === "daily") {
    if (dailyCandidates.length > 0) {
      const scorePrompt = renderTemplate(scoreTemplate, {
        reportDate,
        candidatesJson: JSON.stringify(dailyCandidates.map(toPromptCandidate), null, 2),
      });
      const scoreRaw = await callOpenAiCompatibleJson({
        baseUrl: llmBaseUrl,
        apiKey,
        model,
        prompt: scorePrompt,
        temperature: 0.2,
        maxTokens: 4000,
        jsonMode,
        extraJson,
      });
      scored = parseWechatScoreResponse(scoreRaw, dailyCandidates);
      const picked = pickWechatPrimaryAndBriefs(scored, { minScore, maxBriefs });
      primary = picked.primary;
      briefs = picked.briefs;
    }

    if (primary) {
      const writePrompt = renderTemplate(writeSingleTemplate, {
        reportDate,
        primaryCandidateJson: JSON.stringify(toPromptCandidate(primary.candidate), null, 2),
        scoringJson: JSON.stringify(
          {
            totalScore: primary.totalScore,
            dimensions: primary.dimensions,
            articleType: primary.articleType,
            regionTag: primary.regionTag,
            hookIdea: primary.hookIdea,
            ipAngleZh: primary.ipAngleZh,
            ldesAngle: primary.ldesAngle,
          },
          null,
          2,
        ),
        recentContextJson: JSON.stringify(recentContext.slice(0, 8).map(toPromptCandidate), null, 2),
      });
      const draftRaw = await callOpenAiCompatibleJson({
        baseUrl: llmBaseUrl,
        apiKey,
        model,
        prompt: writePrompt,
        temperature: 0.55,
        maxTokens: 3600,
        jsonMode,
        extraJson,
      });
      draft = parseWechatDraftResponse(draftRaw, primary.articleType);
    } else if (fallbackToTopic && dailyCandidates.length + recentContext.length >= 2) {
      resolvedMode = "topic";
      fallbackUsed = true;
      fallbackReason = `当日日报暂无达到 ≥ ${minScore} 分门槛的单点选题，已自动切换至「T6 专题沉淀」从近 7 天精选库聚合写作。`;
    }
  }

  if (!draft && (resolvedMode === "weekly" || resolvedMode === "topic")) {
    const isWeekly = resolvedMode === "weekly";
    if (isWeekly && !weeklyReport) {
      fallbackUsed = true;
      fallbackReason = "未拉取到周报接口数据，已改用近 7 天精选池汇编本周盘点。";
    }
    const modeInstruction = isWeekly
      ? "当前为周一「T5 一周风向标 · 周度复盘」。优先基于 weeklyJson 的各节内容提炼本周主线，并用 materialsJson 补充最近事件细节与来源。"
      : "当前为「T6 专题沉淀 · 赛道深潜」。请从 materialsJson 中挑选 3–5 条属于同一区域、同一买方需求或同一政策机制主线的素材，写成一篇结构紧凑的深度专题复盘。";

    const materials = [...dailyCandidates, ...recentContext].slice(0, 15).map(toPromptCandidate);
    const roundupPrompt = renderTemplate(writeRoundupTemplate, {
      reportDate,
      mode: resolvedMode,
      modeInstruction,
      weeklyJson: JSON.stringify(weeklyReport, null, 2),
      materialsJson: JSON.stringify(materials, null, 2),
    });
    const draftRaw = await callOpenAiCompatibleJson({
      baseUrl: llmBaseUrl,
      apiKey,
      model,
      prompt: roundupPrompt,
      temperature: 0.55,
      maxTokens: 3600,
      jsonMode,
      extraJson,
    });
    draft = parseWechatDraftResponse(
      draftRaw,
      isWeekly ? "T5_weekly_recap" : "T6_topic_deep_dive",
    );
  }

  const generatedAtBeijing = `${beijingDate(now)} ${beijingTime(now)}`;
  const result: WechatRunResult = {
    reportDate,
    reportUrl,
    generatedAtBeijing,
    model,
    requestedMode,
    resolvedMode,
    fallbackUsed,
    fallbackReason,
    minScore,
    weeklyMeta,
    dailyCandidates,
    recentContext,
    scored,
    primary,
    briefs,
    draft,
    outputPath,
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(outputPath, renderWechatMarkdownOutput(result), "utf8");
  log(
    `已生成 ${outputPath}（模式：${resolvedMode}${fallbackUsed ? " · 兜底" : ""}，评估 ${dailyCandidates.length} 条，${draft ? "已成稿" : "未成稿"}）。`,
  );

  const wecomEnabled = options.notifyWecom ?? process.env.WECHAT_WECOM_ENABLED === "true";
  const wecomWebhook = (
    options.wecomWebhookUrl ??
    process.env.WECHAT_WECOM_WEBHOOK_URL ??
    ""
  ).trim();
  if (wecomEnabled && wecomWebhook) {
    await sendWeComMarkdown(wecomWebhook, renderWechatWeComMarkdown(result));
    log("已发送企业微信公众号选题通知。");
  }

  return {
    status: "written",
    outputPath,
    reportDate,
    resolvedMode,
    fallbackUsed,
    candidateCount: dailyCandidates.length,
    draftGenerated: draft !== null,
    result,
  };
}

function printHelp(): void {
  console.log(`BESSHot → 「风林手记」微信公众号日更选题与草稿生成器

用法:
  node --env-file-if-exists=.env scripts/wechat-drafts.ts [选项]

选项:
  --base <url>         BESSHot 站点地址 (默认: WECHAT_BESSHOT_BASE_URL / SITE_URL / ${DEFAULT_BASE_URL})
  --date <YYYY-MM-DD>  指定获取某一天日报 (默认拉取最新一期 /api/v1/dailies/latest)
  --mode <mode>        内容模式: auto | daily | weekly | topic (默认: auto)
  --input <file>       从本地日报 JSON 文件读取 (离线调试，跳过远端辅助接口)
  --out-dir <dir>      输出目录 (默认: outputs/wechat)
  --min-score <num>    单点深拆入选最低分，满分 10 分 (默认: 6.5)
  --max-briefs <num>   文末「30 秒速览」最多附带条数 (默认: 3)
  --no-fallback-topic  静默日无达标选题时，不自动降级为近 7 天专题沉淀
  --model <name>       覆盖模型名 (默认读取 WECHAT_LLM_MODEL 或 LLM_MODEL)
  --base-url <url>     覆盖 OpenAI 兼容接口地址 (默认读取 LLM_BASE_URL)
  --api-key <key>      覆盖 API Key (默认读取 LLM_API_KEY)
  --dry-run            仅拉取并展示路由模式与候选清单，不调用模型、不写文件
  --dump-json          仅拉取并输出融合后的素材 JSON（供 Agent 直接写作），不调用模型、不写文件
  --force              覆盖当天已存在的 Markdown 输出文件
  --notify-wecom       推送选题摘要到企业微信 (需配置 WECHAT_WECOM_WEBHOOK_URL)
  --help               显示此帮助信息`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      date: { type: "string" },
      mode: { type: "string" },
      input: { type: "string" },
      "out-dir": { type: "string" },
      "min-score": { type: "string" },
      "max-briefs": { type: "string" },
      "no-fallback-topic": { type: "boolean", default: false },
      model: { type: "string" },
      "base-url": { type: "string" },
      "api-key": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "dump-json": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      "notify-wecom": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    printHelp();
    return;
  }

  await runWechatDrafts({
    base: values.base,
    date: values.date,
    mode: normalizeRequestedMode(values.mode),
    input: values.input,
    outDir: values["out-dir"],
    minScore: normalizePositiveNumber(values["min-score"], "min-score", 6.5),
    maxBriefs: normalizePositiveInt(values["max-briefs"], "max-briefs", 3),
    fallbackToTopic: !values["no-fallback-topic"],
    model: values.model,
    llmBaseUrl: values["base-url"],
    apiKey: values["api-key"],
    dryRun: values["dry-run"],
    dumpJson: values["dump-json"],
    force: values.force,
    notifyWecom: values["notify-wecom"] ? true : undefined,
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
