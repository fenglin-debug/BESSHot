// Decoupled daily report digest delivery for WeCom content groups.
// Runs asynchronously via worker schedules/queues (never inside the reportsChanged DB transaction),
// gated by WECOM_DAILY_DIGEST_ENABLED (default false), and deduplicated per target + date via
// deliveries (subject_kind = 'daily_report', dedupe_key = 'daily_report:<YYYY-MM-DD>') so
// backfills, corrections and retries can never double-send.
import { REPORT_NAMES, reportDateLabel, type ReportCitation, type ReportDetail } from "@aihot/contracts/reports";
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import { EDITION_TIMES, SITE, withSubject } from "@aihot/site";
import { config } from "../config.ts";
import { dailyUrl, withUtmSource } from "../publication/links.ts";
import { loadReport } from "../publication/reports.ts";
import { deliverContent } from "./deliver.ts";
import { clipWecomMarkdown } from "./wecom.ts";

const DIGEST_LIMIT = 5;
const LEAD_SNIPPET_CHARS = 120;

export interface DailyDigestOutcome {
  status: "pushed" | "skipped";
  reason?: string;
  targets?: Array<{ target: string; status: string }>;
}

/** Deterministic dedupe identity for one daily report issue. */
export const dailyDigestDedupeKey = (date: string): string => `daily_report:${date}`;

/** Percent-encodes characters that would end a WeCom markdown link target early. */
const href = (url: string) => url.replace(/[()<> ]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const itemKey = (c: ReportCitation) => c.itemId ?? (c.sourceUrl || c.title);

/** Picks up to `limit` distinct available citations: lead, highlights, sections, then flashes. */
export function selectDailyDigestItems(report: ReportDetail, limit = DIGEST_LIMIT): ReportCitation[] {
  const sectionItems = report.sections.flatMap((s) => s.items);
  const lead = report.leadItemId ? sectionItems.find((c) => c.itemId === report.leadItemId && c.available) : undefined;
  const ordered: ReportCitation[] = [
    ...(lead ? [lead] : []),
    ...report.highlights,
    ...sectionItems,
    ...report.flashes,
  ];
  const seen = new Set<string>();
  const picked: ReportCitation[] = [];
  for (const item of ordered) {
    if (!item.available || !item.title.trim()) continue;
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

function clipText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = [...clean];
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join("")}…` : clean;
}

function sourceAttribution(item: ReportCitation): string {
  const name = item.sourceName.trim();
  const link = item.sourceUrl.trim() ? `[原文](${href(item.sourceUrl.trim())})` : "";
  if (name && link) return `（${name} · ${link}）`;
  if (name) return `（${name}）`;
  return link ? `（${link}）` : "";
}

/** Formats a daily report into a concise WeCom markdown digest, preserving source attribution and utm_source=wecom_daily. */
export function wecomDailyDigestMarkdown(report: ReportDetail): { markdown: string } | null {
  const items = selectDailyDigestItems(report, DIGEST_LIMIT);
  if (items.length === 0) return null;

  const [lead, ...rest] = items as [ReportCitation, ...ReportCitation[]];
  const totalEvents = typeof report.metrics?.totalEvents === "number" && report.metrics.totalEvents > 0
    ? report.metrics.totalEvents
    : items.length;
  const issueUrl = withUtmSource(dailyUrl(report.key), "wecom_daily");
  const leadParagraph = report.lead?.leadParagraph?.trim() || lead.summary?.trim() || "";

  const parts: string[] = [
    `**${SITE.name} ${withSubject(REPORT_NAMES.daily)}｜${report.key}（第 ${report.issueNumber} 期）**`,
    `<font color="comment">${reportDateLabel("daily", report.key)} · 共 ${totalEvents} 件大事 · 约 ${report.readingMinutes} 分钟读完</font>`,
    `**头条**：${lead.title}${sourceAttribution(lead)}`,
  ];

  if (leadParagraph) {
    parts.push(`> ${clipText(leadParagraph, LEAD_SNIPPET_CHARS)}`);
  }

  if (rest.length > 0) {
    const lines = rest.map((item, idx) => `${idx + 1}. ${item.title}${sourceAttribution(item)}`);
    parts.push(`**今日看点**\n${lines.join("\n")}`);
  }

  parts.push(`[查看 ${SITE.name} 完整日报](${href(issueUrl)})`);

  return { markdown: clipWecomMarkdown(parts.join("\n\n")) };
}

/**
 * Pushes today's daily report digest to enabled WeCom content targets.
 * Refuses to push when WECOM_DAILY_DIGEST_ENABLED is off, for non-today backfill dates, or for quiet days.
 */
export async function pushDailyDigest(date: string, now = new Date()): Promise<DailyDigestOutcome> {
  if (!config.wecomDailyDigestEnabled) return { status: "skipped", reason: "daily digest disabled" };
  if (date !== beijingDate(now)) return { status: "skipped", reason: "not today" };

  const report = await loadReport("daily", date);
  if (!report) return { status: "skipped", reason: "report not found" };

  const wecom = wecomDailyDigestMarkdown(report);
  if (!wecom) return { status: "skipped", reason: "quiet day" };

  const targets = await deliverContent(
    {
      subjectKind: "daily_report",
      subjectId: date,
      dedupeKey: dailyDigestDedupeKey(date),
      contentAt: new Date(report.generatedAt),
      wecom,
      targetKind: "wecom_webhook",
    },
    now,
  );
  return {
    status: targets.some((t) => t.status === "sent") ? "pushed" : "skipped",
    targets,
    reason: targets.length ? undefined : "already delivered or no enabled wecom target",
  };
}

/** Scheduled worker entry: once today's edition time has passed, delivers today's daily digest once. */
export async function pushDueDailyDigest(now = new Date()): Promise<DailyDigestOutcome> {
  if (!config.wecomDailyDigestEnabled) return { status: "skipped", reason: "daily digest disabled" };
  if (beijingTime(now) < EDITION_TIMES.daily) return { status: "skipped", reason: "before edition time" };
  return pushDailyDigest(beijingDate(now), now);
}
