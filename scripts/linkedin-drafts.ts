// Fetches a BESSHot daily report (/api/v1/dailies/latest or :date, or a local JSON file),
// scores candidates for Huantai Energy Storage (VRFB / vanadium value chain) LinkedIn IP & lead-gen,
// and writes 1-2 copy-ready English drafts + full scorecard to outputs/linkedin/<YYYY-MM-DD>.md.
//
// Usage:
//   node --env-file-if-exists=.env scripts/linkedin-drafts.ts [options]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import {
  extractCandidates,
  extractJsonObject,
  parseDraftResponse,
  parseScoreResponse,
  renderMarkdownOutput,
  renderTemplate,
  renderWeComMarkdown,
  selectTopCandidates,
  unwrapDailyReport,
  type GeneratedDraft,
  type LinkedInRunResult,
  type V1DailyReportInput,
} from "./linkedin-drafts-core.ts";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_BASE_URL = "https://besshot.fenglinai.com";
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "outputs", "linkedin");
const SCORE_PROMPT_PATH = path.join(SCRIPT_DIR, "prompts", "linkedin-score.md");
const WRITE_PROMPT_PATH = path.join(SCRIPT_DIR, "prompts", "linkedin-write.md");

export interface RunLinkedInDraftsOptions {
  base?: string;
  date?: string;
  input?: string;
  outDir?: string;
  minScore?: number;
  maxDrafts?: number;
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
  writePromptPath?: string;
  now?: Date;
  log?: (line: string) => void;
}

export interface RunLinkedInDraftsOutcome {
  status: "dry-run" | "dumped-json" | "skipped-existing" | "written";
  outputPath: string;
  reportDate: string;
  candidateCount: number;
  selectedCount: number;
  result?: LinkedInRunResult;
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

export async function runLinkedInDrafts(options: RunLinkedInDraftsOptions = {}): Promise<RunLinkedInDraftsOutcome> {
  const log = options.log ?? ((line: string) => console.log(line));
  const base = (options.base ?? process.env.LINKEDIN_BESSHOT_BASE_URL ?? process.env.SITE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const outDir = path.resolve(options.outDir ?? DEFAULT_OUT_DIR);
  const minScore = options.minScore ?? 7;
  const maxDrafts = options.maxDrafts ?? 2;
  const dryRun = options.dryRun ?? false;
  const dumpJson = options.dumpJson ?? false;
  const force = options.force ?? false;
  const now = options.now ?? new Date();

  let reportSourceLabel: string;
  let rawPayload: V1DailyReportInput;
  if (options.input) {
    const inputPath = path.resolve(options.input);
    reportSourceLabel = inputPath;
    rawPayload = JSON.parse(readFileSync(inputPath, "utf8")) as V1DailyReportInput;
  } else {
    const apiPath = options.date ? `/api/v1/dailies/${encodeURIComponent(options.date)}` : "/api/v1/dailies/latest";
    const apiUrl = `${base}${apiPath}`;
    reportSourceLabel = apiUrl;
    rawPayload = (await fetchJson(apiUrl)) as V1DailyReportInput;
  }

  const report = unwrapDailyReport(rawPayload);
  const reportDate = report.date;
  const reportUrl = report.links?.aihot?.trim() || reportSourceLabel;
  const candidates = extractCandidates(rawPayload);
  const outputPath = path.join(outDir, `${reportDate}.md`);

  if (dumpJson) {
    log(
      JSON.stringify(
        {
          reportDate,
          reportUrl,
          outputPath,
          alreadyExists: existsSync(outputPath),
          candidateCount: candidates.length,
          candidates,
        },
        null,
        2,
      ),
    );
    return {
      status: "dumped-json",
      outputPath,
      reportDate,
      candidateCount: candidates.length,
      selectedCount: 0,
    };
  }

  if (dryRun) {
    log(`[dry-run] 日报日期: ${reportDate}，来源: ${reportSourceLabel}`);
    log(`[dry-run] 提取到 ${candidates.length} 条去重候选，目标输出文件: ${outputPath}`);
    for (const c of candidates) {
      log(`  - ${c.id} [${c.section}${c.isHighlight ? " · 精选" : ""}] ${c.title} (${c.sourceName})`);
    }
    return {
      status: "dry-run",
      outputPath,
      reportDate,
      candidateCount: candidates.length,
      selectedCount: 0,
    };
  }

  if (!force && existsSync(outputPath)) {
    log(`已存在 ${outputPath}，跳过重复生成（如需覆盖请加 --force）。`);
    return {
      status: "skipped-existing",
      outputPath,
      reportDate,
      candidateCount: candidates.length,
      selectedCount: 0,
    };
  }

  const llmBaseUrl = (options.llmBaseUrl ?? process.env.LLM_BASE_URL ?? "").trim();
  const apiKey = (options.apiKey ?? process.env.LLM_API_KEY ?? "").trim();
  const model = (options.model ?? process.env.LINKEDIN_LLM_MODEL ?? process.env.LLM_MODEL ?? "").trim();
  if (!llmBaseUrl || !apiKey || !model) {
    throw new Error("缺少模型配置：请确保 LLM_BASE_URL、LLM_API_KEY 和 LLM_MODEL（或 LINKEDIN_LLM_MODEL / --model）已设置。");
  }

  const extraJson = options.extraJson ?? parseExtraJson(process.env.LLM_EXTRA_JSON);
  const jsonMode = options.jsonMode ?? process.env.LLM_JSON_MODE !== "false";

  const scoreTemplate = readFileSync(options.scorePromptPath ?? SCORE_PROMPT_PATH, "utf8");
  const writeTemplate = readFileSync(options.writePromptPath ?? WRITE_PROMPT_PATH, "utf8");

  const candidatesForPrompt = candidates.map((c) => ({
    id: c.id,
    section: c.section,
    isHighlight: c.isHighlight,
    isFlash: c.isFlash,
    sourceName: c.sourceName,
    title: c.title,
    summary: c.summary,
    originalUrl: c.originalUrl,
    aihotUrl: c.aihotUrl,
  }));

  const scorePrompt = renderTemplate(scoreTemplate, {
    reportDate,
    candidatesJson: JSON.stringify(candidatesForPrompt, null, 2),
  });

  const scored = candidates.length === 0
    ? []
    : parseScoreResponse(
        await callOpenAiCompatibleJson({
          baseUrl: llmBaseUrl,
          apiKey,
          model,
          prompt: scorePrompt,
          temperature: 0.2,
          maxTokens: 4000,
          jsonMode,
          extraJson,
        }),
        candidates,
      );

  const selected = selectTopCandidates(scored, { minScore, maxDrafts });
  const drafts: GeneratedDraft[] = [];

  for (const item of selected) {
    const candidatePayload = {
      id: item.candidate.id,
      section: item.candidate.section,
      isHighlight: item.candidate.isHighlight,
      sourceName: item.candidate.sourceName,
      title: item.candidate.title,
      summary: item.candidate.summary,
      originalUrl: item.candidate.originalUrl,
      aihotUrl: item.candidate.aihotUrl,
      publishedAt: item.candidate.publishedAt,
    };
    const scoringPayload = {
      totalScore: item.totalScore,
      dimensions: item.dimensions,
      regionTag: item.regionTag,
      customerTypes: item.customerTypes,
      contentLine: item.contentLine,
      hookIdea: item.hookIdea,
      huantaiAngleZh: item.huantaiAngleZh,
    };

    const writePrompt = renderTemplate(writeTemplate, {
      reportDate,
      candidateJson: JSON.stringify(candidatePayload, null, 2),
      scoringJson: JSON.stringify(scoringPayload, null, 2),
    });

    const draftJson = await callOpenAiCompatibleJson({
      baseUrl: llmBaseUrl,
      apiKey,
      model,
      prompt: writePrompt,
      temperature: 0.5,
      maxTokens: 1800,
      jsonMode,
      extraJson,
    });
    drafts.push({
      scored: item,
      draft: parseDraftResponse(draftJson),
    });
  }

  const generatedAtBeijing = `${beijingDate(now)} ${beijingTime(now)}`;
  const result: LinkedInRunResult = {
    reportDate,
    reportUrl,
    generatedAtBeijing,
    model,
    minScore,
    maxDrafts,
    candidates,
    scored,
    selected,
    drafts,
    outputPath,
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(outputPath, renderMarkdownOutput(result), "utf8");
  log(`已生成 ${outputPath}（评估 ${candidates.length} 条，入选 ${drafts.length} 篇）。`);

  const wecomEnabled = options.notifyWecom ?? process.env.LINKEDIN_WECOM_ENABLED === "true";
  const wecomWebhook = (options.wecomWebhookUrl ?? process.env.LINKEDIN_WECOM_WEBHOOK_URL ?? "").trim();
  if (wecomEnabled && wecomWebhook) {
    await sendWeComMarkdown(wecomWebhook, renderWeComMarkdown(result));
    log("已发送企业微信日报选题通知。");
  }

  return {
    status: "written",
    outputPath,
    reportDate,
    candidateCount: candidates.length,
    selectedCount: drafts.length,
    result,
  };
}

function printHelp(): void {
  console.log(`BESSHot 日报 → 寰泰储能 LinkedIn 英文草稿生成器

用法:
  node --env-file-if-exists=.env scripts/linkedin-drafts.ts [选项]

选项:
  --base <url>         BESSHot 站点地址 (默认: LINKEDIN_BESSHOT_BASE_URL / SITE_URL / ${DEFAULT_BASE_URL})
  --date <YYYY-MM-DD>  指定获取某一天日报 (默认拉取最新一期 /api/v1/dailies/latest)
  --input <file>       从本地日报 JSON 文件读取 (离线调试/重跑)
  --out-dir <dir>      输出目录 (默认: outputs/linkedin)
  --min-score <num>    入选最低总分，满分 10 分 (默认: 7)
  --max-drafts <num>   每天最多生成草稿数 (默认: 2)
  --model <name>       覆盖模型名 (默认读取 LINKEDIN_LLM_MODEL 或 LLM_MODEL)
  --base-url <url>     覆盖 OpenAI 兼容接口地址 (默认读取 LLM_BASE_URL)
  --api-key <key>      覆盖 API Key (默认读取 LLM_API_KEY)
  --dry-run            仅拉取并展示候选列表与输出路径，不调用模型、不写文件
  --dump-json          仅拉取并输出去重后的候选列表 JSON（供自动化 Agent 使用），不调用模型、不写文件
  --force              覆盖当天已存在的 Markdown 输出文件
  --notify-wecom       推送摘要到企业微信 (需配置 LINKEDIN_WECOM_WEBHOOK_URL)
  --help               显示此帮助信息`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      date: { type: "string" },
      input: { type: "string" },
      "out-dir": { type: "string" },
      "min-score": { type: "string" },
      "max-drafts": { type: "string" },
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

  await runLinkedInDrafts({
    base: values.base,
    date: values.date,
    input: values.input,
    outDir: values["out-dir"],
    minScore: normalizePositiveNumber(values["min-score"], "min-score", 7),
    maxDrafts: normalizePositiveInt(values["max-drafts"], "max-drafts", 2),
    model: values.model,
    llmBaseUrl: values["base-url"],
    apiKey: values["api-key"],
    dryRun: values["dry-run"],
    dumpJson: values["dump-json"],
    force: values.force,
    notifyWecom: values["notify-wecom"] ? true : undefined,
  });
}

const isEntrypoint = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
