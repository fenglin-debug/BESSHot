// The daily report's current public text, shared by scheduled sends, mirrors and manual recovery.
import { REPORT_NAMES, reportDateLabel, type ReportCitation, type ReportDetail } from "@aihot/contracts/reports";
import { SITE, withSubject } from "@aihot/site";
import { sql } from "../db.ts";
import { dailyUrl, withUtmSource } from "../publication/links.ts";
import { loadReport } from "../publication/reports.ts";
import { clipWecomMarkdown } from "./wecom.ts";

const DIGEST_LIMIT = 5;
const LEAD_SNIPPET_CHARS = 120;

/** Percent-encodes characters that would end a WeCom markdown link target early. */
const href = (url: string) => url.replace(/[()<> ]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const itemKey = (c: ReportCitation) => c.itemId ?? (c.sourceUrl || c.title);

/** Picks up to `limit` distinct available citations in canonical daily order: lead, core highlights, sections, flashes, then supplementary picks. */
function selectDailyDigestItems(report: ReportDetail, limit = DIGEST_LIMIT): ReportCitation[] {
  const sectionItems = report.sections.flatMap((s) => s.items);
  const sectionKeys = new Set(sectionItems.map(itemKey));
  const coreHighlights = report.highlights.filter((c) => sectionKeys.has(itemKey(c)));
  const supplementaryPicks = report.highlights.filter((c) => !sectionKeys.has(itemKey(c)));
  const lead = report.leadItemId ? sectionItems.find((c) => c.itemId === report.leadItemId && c.available) : undefined;
  const ordered: ReportCitation[] = [
    ...(lead ? [lead] : []),
    ...coreHighlights,
    ...sectionItems,
    ...report.flashes,
    ...supplementaryPicks,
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
  const availableSections = report.sections.flatMap((s) => s.items).filter((c) => c.available);
  const availableFlashes = report.flashes.filter((c) => c.available);
  const sectionKeys = new Set(availableSections.map(itemKey));
  const flashKeys = new Set(availableFlashes.map(itemKey));
  const hasSectionCore = availableSections.length > 0;
  const hasFlashCore = !hasSectionCore && availableFlashes.length > 0;
  const supplementaryCount = report.highlights.filter((c) => c.available && !sectionKeys.has(itemKey(c)) && !flashKeys.has(itemKey(c))).length;
  const totalEvents = availableSections.length;
  const issueUrl = withUtmSource(dailyUrl(report.key), "wecom_daily");
  const leadParagraph = (report.leadItemId && report.leadItemId === lead.itemId ? report.lead?.leadParagraph?.trim() : "")
    || (!hasSectionCore ? report.lead?.leadParagraph?.trim() : "")
    || lead.summary?.trim()
    || "";
  const countLine = hasSectionCore
    ? `共 ${totalEvents} 件大事${supplementaryCount > 0 ? ` · ${supplementaryCount} 条补充动态` : ""}`
    : hasFlashCore
      ? `共 ${availableFlashes.length} 条快讯${supplementaryCount > 0 ? ` · ${supplementaryCount} 条补充动态` : ""}`
      : `共 ${items.length} 条值得关注的动态`;
  const leadLabel = hasSectionCore ? "**头条**" : hasFlashCore ? "**快讯**" : "**值得关注**";
  const restLabel = hasSectionCore ? "**今日看点**" : "**更多动态**";

  const parts: string[] = [
    `**${SITE.name} ${withSubject(REPORT_NAMES.daily)}｜${report.key}（第 ${report.issueNumber} 期）**`,
    `<font color="comment">${reportDateLabel("daily", report.key)} · ${countLine} · 约 ${report.readingMinutes} 分钟读完</font>`,
    `${leadLabel}：${lead.title}${sourceAttribution(lead)}`,
  ];

  if (leadParagraph) {
    parts.push(`> ${clipText(leadParagraph, LEAD_SNIPPET_CHARS)}`);
  }

  if (rest.length > 0) {
    const lines = rest.map((item, idx) => `${idx + 1}. ${item.title}${sourceAttribution(item)}`);
    parts.push(`${restLabel}\n${lines.join("\n")}`);
  }

  parts.push(`[查看 ${SITE.name} 完整日报](${href(issueUrl)})`);

  return { markdown: clipWecomMarkdown(parts.join("\n\n")) };
}

/** Reload the issue through the same publication and withdrawal rules as the site. */
export async function dailyDigestContent(date: string) {
  const report = await loadReport("daily", date);
  if (!report) return { status: "skipped" as const, reason: "report not found" };
  const wecom = wecomDailyDigestMarkdown(report);
  if (!wecom) return { status: "skipped" as const, reason: "quiet day" };
  return { status: "ready" as const, wecom };
}

/** An edit must not make the original issue new work for a group enabled later. */
export async function dailyFirstPublication(date: string): Promise<Date | null> {
  const [row] = await sql<{ at: Date }[]>`
    SELECT least(r.generated_at, (SELECT min(v.generated_at) FROM report_revisions v WHERE v.report_id = r.id)) AS at
    FROM reports r WHERE r.kind = 'daily' AND r.key = ${date}`;
  return row?.at ?? null;
}
