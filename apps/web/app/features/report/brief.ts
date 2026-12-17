// Work-group text briefing for a report issue: concise, source-attributed, and tagged with utm_source=copy_brief.
import { REPORT_NAMES, REPORT_NAMES_EN, reportDateLabel, reportDateLabelEn, type ReportCitation, type ReportDetail } from "@aihot/contracts/reports";
import { SITE, withSubject } from "@aihot/site";
import { translator, type Locale } from "../../lib/i18n.ts";

const BRIEF_LIMIT = 5;

function itemKey(c: ReportCitation): string {
  return c.itemId ?? (c.sourceUrl || c.title);
}

/** Picks up to `limit` distinct available items in canonical daily order: lead, core highlights, sections, flashes, then supplementary picks. */
export function selectBriefItems(report: ReportDetail, limit = BRIEF_LIMIT): ReportCitation[] {
  const allSectionItems = report.sections.flatMap((s) => s.items);
  const sectionKeys = new Set(allSectionItems.map(itemKey));
  const coreHighlights = report.highlights.filter((c) => sectionKeys.has(itemKey(c)));
  const supplementaryPicks = report.highlights.filter((c) => !sectionKeys.has(itemKey(c)));
  const lead = report.leadItemId ? allSectionItems.find((c) => c.itemId === report.leadItemId && c.available) : undefined;
  const ordered: ReportCitation[] = [
    ...(lead ? [lead] : []),
    ...coreHighlights,
    ...allSectionItems,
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

/** Public issue URL with `utm_source=copy_brief`, leaving canonical page paths untouched. */
export function reportBriefUrl(report: Pick<ReportDetail, "kind" | "key">, baseUrl: string, locale: Locale = "zh"): string {
  const prefix = locale === "en" ? "/en" : "";
  const url = new URL(`${prefix}/${report.kind}/${report.key}`, `${baseUrl.replace(/\/+$/, "")}/`);
  url.searchParams.set("utm_source", "copy_brief");
  return url.toString();
}

/** Concise plain-text briefing for pasting into WeCom or WeChat work groups, preserving every source's attribution. */
export function formatReportBrief(report: ReportDetail, baseUrl: string, locale: Locale = "zh"): string {
  const t = translator(locale);
  const items = selectBriefItems(report, BRIEF_LIMIT);
  const name = t(withSubject(REPORT_NAMES[report.kind]), withSubject(REPORT_NAMES_EN[report.kind]));
  const dateLabel = report.kind === "daily" ? report.key : t(reportDateLabel(report.kind, report.key), reportDateLabelEn(report.kind, report.key));
  const header = t(`【${SITE.name} ${name}｜${dateLabel}】`, `[${SITE.name} ${name} | ${dateLabel}]`);
  const url = reportBriefUrl(report, baseUrl, locale);
  if (items.length === 0) {
    const empty = report.lead?.title || t("本期暂无新增要闻。", "No new stories in this issue.");
    return [header, empty, t(`详情：${url}`, `Read more: ${url}`)].join("\n\n");
  }
  const lines = items.map((item, idx) => {
    const source = item.sourceName.trim();
    return source
      ? t(`${idx + 1}. ${item.title}（${source}）`, `${idx + 1}. ${item.title} (${source})`)
      : `${idx + 1}. ${item.title}`;
  });
  return [
    header,
    lines.join("\n"),
    t(`完整版与原文链接：${url}`, `Full issue & original sources: ${url}`),
  ].join("\n\n");
}
