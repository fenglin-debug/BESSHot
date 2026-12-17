// Single-column centered report paper: compact header with past-issue drawer + subscribe modal,
// zero-free meta strip, 2-3 line 今日速览, single-column lead + sections with same-event aggregation
// and unified right-side 168px tag column, plus standalone copy-brief button above dual QR cards.
import { IntentLink } from "../../components/ui/IntentLink";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { REPORT_NAMES, reportDateLabel, reportDateLabelEn, type ReportCitation, type ReportDetail, type ReportNavigationEntry } from "@aihot/contracts/reports";
import { CardTags, CardThumbnail } from "../feed/CardTags";
import { clusterSameDayEvents } from "@aihot/contracts/dedup";
import { formatPowerCapacity } from "@aihot/contracts/units";
import { beijingDate } from "@aihot/contracts/time";
import { EDITION_TIMES, REPORTS, SEO_TITLES, SITE, subjectAfter, withSubject } from "@aihot/site";
import { ENGLISH } from "@aihot/contracts/english";
import { linkMentions, type MentionRun } from "@aihot/contracts/mentions";
import { sectionLabelIn } from "@aihot/contracts/taxonomy";
import { MentionText } from "../../components/ui/MentionText";
import { buttonClass } from "../../components/ui/Controls";
import { IconArrowLeft, IconArrowRight, IconCheck, IconCopy } from "../../components/icons";
import { Kicker } from "../../components/ui/Kicker";
import type { OutlineEntry } from "../../components/ui/OutlineSheet";
import { ArchiveDrawerButton } from "./ReportNav";
import { formatReportBrief } from "./brief";
import { hasContactEntry, SubscriptionBar, SubscribeDialog } from "../contact/ContactSheet";
import { copyText } from "../../lib/clipboard";
import { reportClick } from "../../lib/clicks";
import { formatCount } from "../../lib/format.ts";
import { siteUrl } from "../../lib/seo";
import { archiveGroups, dateLine, headline, kindName, metricItems, neighbourLabel, reportPath } from "./format";
import { Link } from "../../lib/link";
import { L, translator, useLocale, useT, type Locale } from "../../lib/i18n";

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (c: ReportCitation) => c.itemId ?? (c.sourceUrl || c.title);
const anchorOf = (c: ReportCitation) => `r-${encodeURIComponent(keyOf(c))}`;
const LINK = "inline-flex min-h-7 items-center gap-0.5 font-medium transition-colors hover:text-accent";
const before = (phrase: string, noun: string) => phrase.slice(0, -noun.length);
const WITHDRAWN_NOTE = L("该内容已下架或调整展示方式。", "This item has been taken down or is now shown differently.");

function ReportTags({ c, title, summary }: { c?: ReportCitation | null; title: string; summary?: string | null }) {
  return <CardTags input={{ title, summary, region: c?.region ?? null, tags: c?.tags, cardTagKeys: c?.cardTagKeys }} base="/all" report />;
}

function Masthead({ report, index, quiet, availableCoreCount, flashesCount, supplementaryCount }: { report: ReportDetail; index: ReportNavigationEntry[]; quiet: boolean; availableCoreCount: number; flashesCount: number; supplementaryCount: number }) {
  const locale = useLocale();
  const t = useT();
  const [subOpen, setSubOpen] = useState(false);
  const groups = archiveGroups(report.kind, index, locale);
  const reportTitleLabel = t(withSubject(REPORT_NAMES[report.kind]), `${SITE.subject} ${kindName(report.kind, locale)}`);
  const baseMetrics = report.kind === "daily" && availableCoreCount === 0
    ? []
    : metricItems(report.metrics, locale).filter((m) => !/来源|source/i.test(m.unit));
  const metrics = [
    ...baseMetrics,
    ...(report.kind === "daily" && availableCoreCount === 0 && flashesCount > 0
      ? [{ value: flashesCount, unit: t("条快讯", flashesCount === 1 ? "brief" : "briefs") }]
      : []),
    ...(supplementaryCount > 0
      ? [{
        value: supplementaryCount,
        unit: t(
          baseMetrics.length > 0 || flashesCount > 0 ? "条补充动态" : "条值得关注的动态",
          supplementaryCount === 1 ? "notable update" : "notable updates",
        ),
      }]
      : []),
  ];

  return (
    <header className="pt-3 lg:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 id="report-start" className="scroll-mt-[calc(var(--bar-h)+1.5rem)] text-ui-heading-lg font-semibold leading-[1.35] text-ink">
            <span className="sr-only">
              {t(SEO_TITLES.latestReport(report.kind, dateLine(report.kind, report.key)), (ENGLISH?.seoTitles ?? SEO_TITLES).latestReport(report.kind, dateLine(report.kind, report.key, locale)))}
            </span>
            <span aria-hidden="true">
              <span>{reportTitleLabel}</span>
              <span className="mx-2 text-ink-4">·</span>
              <span className="num text-ui-body-lg font-medium text-ink-2">{t(`第 ${report.issueNumber} 期`, `Issue ${report.issueNumber}`)}</span>
              <span className="mx-2 text-ink-4">·</span>
              <span className="num text-ui-body-sm font-normal text-ink-3">{dateLine(report.kind, report.key, locale).replace(" · ", " ")}</span>
            </span>
          </h1>
          <nav aria-label={t("报告周期", "Report period")} className="flex flex-nowrap items-center gap-1">
            {(["daily", "weekly", "monthly"] as const).map((kind) => <Link key={kind} to={`/${kind}`} aria-current={kind === report.kind ? "page" : undefined} className={`inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-[13px] ${kind === report.kind ? "border-accent/40 bg-accent-soft text-accent" : "border-line text-ink-3 hover:text-accent"}`}>{kindName(kind, locale)}</Link>)}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ArchiveDrawerButton kind={report.kind} groups={groups} current={report.key} />
          {hasContactEntry && locale === "zh" && (
            <button
              type="button"
              onClick={() => { reportClick("cta:report-join-open"); setSubOpen(true); }}
              className="inline-flex h-8 shrink-0 items-center rounded-full border border-accent/40 bg-accent-soft px-3 text-ui-caption-lg font-medium text-accent transition-colors hover:border-accent hover:bg-accent-softer touch:h-11"
            >
              {t(`订阅 ${EDITION_TIMES.daily} 日报`, `Subscribe ${EDITION_TIMES.daily} Daily`)}
            </button>
          )}
        </div>
      </div>

      {!quiet && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft py-2.5 text-ui-caption-lg text-ink-3">
          {metrics.map((m, i) => (
            <span key={m.unit} className="inline-flex items-baseline gap-1 whitespace-nowrap">
              {i > 0 && <span className="mr-2 text-ink-4" aria-hidden="true">·</span>}
              <span className="num font-semibold text-ink">{formatCount(m.value, locale)}</span>
              <span>{m.unit}</span>
            </span>
          ))}
          {metrics.length > 0 && <span className="text-ink-4" aria-hidden="true">·</span>}
          <span className="whitespace-nowrap text-ink-4">
            {t(<>约 <span className="num">{report.readingMinutes}</span> 分钟读完</>, <><span className="num">{report.readingMinutes}</span> min read</>)}
          </span>
        </div>
      )}

      <SubscribeDialog open={subOpen} onClose={() => setSubOpen(false)} />
    </header>
  );
}

function Original({ c, className = "" }: { c: ReportCitation; className?: string }) {
  const t = useT();
  return (
    <a
      href={c.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => reportClick("outbound:report-original")}
      aria-label={t(`阅读${c.sourceName}原文：${c.title}（新标签页）`, `Read the original from ${c.sourceName}: ${c.title} (new tab)`)}
      className={`${LINK} text-ui-caption-lg text-accent underline ${className}`}
    >
      {t("原文", "Original")}
    </a>
  );
}

/** Single-column story row with unified 168px right-side tag column and collapsed duplicate coverage. */
function ReportCoverage({ primary, related = [] }: { primary: ReportCitation; related?: ReportCitation[] }) {
  const t = useT();
  const items = [...new Map([...(primary.related ?? []), ...related].filter(c => c.available && keyOf(c) !== keyOf(primary)).map(c => [keyOf(c), c])).values()];
  if (!items.length) return null;
  const sources = new Set(items.map(c => c.sourceName).filter(n => n !== primary.sourceName)).size;
  return <details className="mt-2 text-ui-caption-lg text-ink-3">
    <summary className="cursor-pointer hover:text-ink">{sources ? t(`另外 ${sources} 家也报道了`, `Also covered by ${sources} sources`) : t(`另外 ${items.length} 篇相关报道`, `${items.length} related reports`)}</summary>
    <ul className="mt-2 space-y-1.5">
      {items.map(c => <li key={keyOf(c)}>{c.itemId ? <Link to={`/items/${c.itemId}`} className="hover:underline">{c.title}</Link> : <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer">{c.title}</a>}</li>)}
    </ul>
  </details>;
}
function StoryRow({ c, slot, related }: { c: ReportCitation; slot: string; related?: ReportCitation[] }) {
  const t = useT();
  const title = formatPowerCapacity(c.title);
  const summary = c.summary ? formatPowerCapacity(c.summary) : null;
  return (
    <article id={anchorOf(c) ?? undefined} className="scroll-mt-[calc(var(--bar-h)+1.5rem)] border-b border-line py-5">
      <div className="flex items-start gap-5">
        <div className="w-full min-w-0 flex-1">
          {c.available ? (
            <>
              <h3 className="mt-2 text-ui-subheading font-bold leading-[1.48] tracking-[-0.01em] text-ink">
                {c.itemId ? (
                  <IntentLink viewTransition to={`/items/${c.itemId}`} className="transition-colors hover:text-accent">
                    {title}
                  </IntentLink>
                ) : (
                  title
                )}
              </h3>
              {summary && <p className="mt-1.5 line-clamp-3 text-ui-body-sm leading-[1.75] text-ink-2"><Prose slot={slot} text={summary} /></p>}
              <div className="mt-2">
                <Original c={c} />
              </div>
              <ReportCoverage primary={c} related={related} />
              <ReportTags c={c} title={title} summary={summary} />
            </>
          ) : (
            <p className="mt-2 text-ui-body-sm leading-relaxed text-ink-4">
              <span className="line-through">{title}</span> · {t(WITHDRAWN_NOTE)}
            </p>
          )}
        </div>
        <CardThumbnail thumbnailUrl={c.thumbnailUrl} />
      </div>
    </article>
  );
}

interface Page {
  id: string;
  label: string;
  summary: string | null;
  clusters: Array<{ primary: ReportCitation; related: ReportCitation[] }>;
}

function reportClusters(report: ReportDetail) {
  const all = [...new Map(report.sections.flatMap(s => s.items).filter(c => c.available).map(c => [keyOf(c), c])).values()];
  return clusterSameDayEvents(all, c => ({
    id: keyOf(c), day: c.publishedAt ? beijingDate(c.publishedAt) : null, title: c.title, summary: c.summary,
    sourceName: c.sourceName, selected: c.firstParty, coverageKey: c.coverageKey, factId: c.factId,
  }));
}
function leadStoryOf(report: ReportDetail): ReportCitation | null {
  if (!report.leadItemId) return null;
  const lead = report.sections.flatMap(s => s.items).find(c => c.itemId === report.leadItemId && c.available);
  if (!lead) return null;
  const group = reportClusters(report).find(c => [c.primary, ...c.related].some(x => keyOf(x) === keyOf(lead)));
  const related = [...(lead.related ?? []), ...(group ? [group.primary, ...group.related].filter(c => keyOf(c) !== keyOf(lead)) : [])];
  return { ...lead, related: [...new Map(related.map(c => [keyOf(c), c])).values()] };
}

function dekOf(report: ReportDetail, leadStory: ReportCitation | null): string | null {
  const raw = report.kind === "daily" || !leadStory ? (report.lead?.leadParagraph ?? leadStory?.summary ?? report.overview) : leadStory.summary;
  return raw ? formatPowerCapacity(raw) : null;
}

const Linked = createContext<ReadonlyMap<string, MentionRun[]>>(new Map());

function Prose({ slot, text }: { slot: string; text: string }) {
  const runs = useContext(Linked).get(slot);
  return runs ? <MentionText runs={runs} /> : text;
}

function pagesOf(report: ReportDetail, leadStory: ReportCitation | null, locale: Locale): Page[] {
  const seen = new Set<string>(leadStory ? [keyOf(leadStory), ...(leadStory.related ?? []).map(keyOf)] : []);
  const clusters = reportClusters(report);
  const byPrimary = new Map(clusters.map(g => [keyOf(g.primary), g]));
  const relatedKeys = new Set(clusters.flatMap(g => g.related.map(keyOf)));
  return report.sections.map((section, i) => ({
    id: section.key ? `s-${section.key}` : `s-${i+1}`,
    label: sectionLabelIn(section.label, locale, section.key), summary: section.summary,
    clusters: section.items.flatMap(c => {
      const key = keyOf(c);
      if (seen.has(key) || relatedKeys.has(key)) return [];
      seen.add(key);
      return [byPrimary.get(key) ?? { primary: c, related: [] }];
    }),
  })).filter(p => p.clusters.length > 0);
}

function supplementaryOf(report: ReportDetail): ReportCitation[] {
  if (report.kind !== "daily") return [];
  const core = new Set([
    ...report.sections.flatMap((s) => s.items.map(keyOf)),
    ...report.flashes.map(keyOf),
  ]);
  return report.highlights.filter((c) => !core.has(keyOf(c)));
}

/** 2-3 line executive summary right below the meta strip naming the day's top 2-3 independent events. */
function QuickSummary({ report, leadStory, pages, flashes, supplementary }: { report: ReportDetail; leadStory: ReportCitation | null; pages: Page[]; flashes: ReportCitation[]; supplementary: ReportCitation[] }) {
  const t = useT();
  const coreEntries = [leadStory, ...pages.flatMap((p) => p.clusters.map((cl) => cl.primary))].filter((c): c is ReportCitation => !!c?.available);
  const coreKeys = new Set(coreEntries.map(keyOf));
  const entries = [...coreEntries, ...flashes, ...supplementary].filter((c): c is ReportCitation => !!c?.available);
  const byKey = new Map(entries.map(c => [keyOf(c), c]));
  const coreHighlights = report.highlights.filter((c) => coreKeys.has(keyOf(c)));
  const suppHighlights = report.highlights.filter((c) => !coreKeys.has(keyOf(c)));
  const priority = [
    leadStory,
    ...coreHighlights.map(c => byKey.get(keyOf(c))),
    ...coreEntries,
    ...flashes,
    ...suppHighlights.map(c => byKey.get(keyOf(c))),
    ...supplementary,
  ].filter((c): c is ReportCitation => !!c?.available);
  const highlights = [...new Map(priority.map(c => [keyOf(c), c])).values()].slice(0, 3);
  if (!highlights.length) return null;
  return <section className="mt-5 rounded-card border border-line bg-well px-4 py-3.5" aria-label={t("今日重点关注", "Key developments")}>
    <h2 className="text-ui-caption font-semibold text-accent">{t("今日重点关注", "Key developments")}</h2>
    <ol className="mt-2 list-decimal space-y-2 pl-5 text-ui-body-sm text-ink-2">
      {highlights.map(c => <li key={keyOf(c)}><a className="block hover:text-accent" href={`#${anchorOf(c) ?? "report-start"}`} onClick={e => {
        const target = document.getElementById(anchorOf(c) ?? "report-start");
        if (target) { e.preventDefault(); target.scrollIntoView({ behavior: "smooth", block: "start" }); }
      }}>{formatPowerCapacity(c.title)}</a></li>)}
    </ol>
  </section>;
}

function LeadSection({ report, leadStory, count, kicker }: { report: ReportDetail; leadStory: ReportCitation | null; count: number; kicker?: string }) {
  const locale = useLocale();
  const t = useT();
  const label = kicker ?? t("头条", "Lead story");
  const title = formatPowerCapacity((kicker ? leadStory?.title : report.lead?.title) ?? leadStory?.title ?? headline(report.kind, report.key, count, locale));
  const dek = kicker ? (leadStory?.summary ? formatPowerCapacity(leadStory.summary) : dekOf(report, leadStory)) : dekOf(report, leadStory);
  return (
    <section id={leadStory ? (anchorOf(leadStory) ?? undefined) : undefined} aria-label={label} className="scroll-mt-[calc(var(--bar-h)+1.5rem)] border-b border-line-strong py-7">
      <Kicker>{label}</Kicker>
      <div className="mt-3 flex items-start gap-5">
        <div className="w-full min-w-0 flex-1">
          <h2 className="text-ui-title-2 font-black leading-[1.32] tracking-[-0.02em] text-ink">
            {leadStory?.itemId ? (
              <IntentLink viewTransition to={`/items/${leadStory.itemId}`} className="transition-colors hover:text-accent">
                {title}
              </IntentLink>
            ) : (
              title
            )}
          </h2>
          {dek && <p className="mt-3 text-ui-body leading-[1.85] text-ink-2"><Prose slot="dek" text={dek} /></p>}
          {leadStory && <div className="mt-2"><Original c={leadStory} /></div>}
          {leadStory && <ReportCoverage primary={leadStory} />}
          <ReportTags c={leadStory} title={title} summary={dek} />
        </div>
      </div>
    </section>
  );
}

function QuietFront({ lead, kind }: { lead: NonNullable<ReportDetail["lead"]>; kind: ReportDetail["kind"] }) {
  const t = useT();
  return (
    <section aria-label={t("头版", "Front page")} className="py-10">
      <h2 className="text-ui-title-4 font-black leading-[1.3] tracking-[-0.02em] text-ink">{lead.title}</h2>
      {lead.leadParagraph && <p className="mt-4 text-ui-body leading-[1.85] text-ink-2">{lead.leadParagraph}</p>}
      {kind === "daily" && (
        <div className="mt-5">
          <Link to="/all" className="inline-flex items-center gap-1 text-ui-body-sm font-medium text-accent transition-colors hover:underline">
            {t(`${subjectAfter("查看全部", "动态")} →`, `Browse all ${SITE.subject} updates →`)}
          </Link>
        </div>
      )}
    </section>
  );
}

export function Rows<T>({ items, children }: { items: T[]; children: (item: T, cell: string) => ReactNode }) {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return (
    <div>
      {rows.map((row, r) => (
        <div key={r} className="grid border-b border-line lg:grid-cols-2">
          {row.map((item, i) => children(item, i === 0 ? "lg:pr-8" : "border-t border-line lg:border-l lg:border-t-0 lg:pl-8"))}
        </div>
      ))}
    </div>
  );
}

export function SectionPage({ id, no, label, children }: { id: string; no?: number; label: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className="scroll-mt-[calc(var(--bar-h)+1.5rem)] pt-9">
      <header className="flex items-baseline gap-3 border-b border-line-strong pb-2.5">
        {no !== undefined && <span className="num text-ui-heading-lg font-black leading-none tracking-[-0.02em] text-accent">{pad(no)}</span>}
        <h2 id={`${id}-t`} className="min-w-0 text-ui-heading font-bold leading-[1.3] text-ink">{label}</h2>
      </header>
      {children}
    </section>
  );
}

function Neighbours({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const locale = useLocale();
  const t = useT();
  const titleOf = (key: string) => index.find((e) => e.key === key)?.title?.trim() || t(REPORTS.quiet.title, "Quiet day");
  const cell = "group flex min-w-0 flex-col py-5";
  const title = "mt-2 line-clamp-2 text-ui-body font-bold leading-[1.5] text-ink transition-colors group-hover:text-accent";
  return (
    <nav aria-label={report.kind === "daily" ? t("前后日报", "Previous and next issues") : t("前后各期", "Previous and next issues")} className="mt-12 grid grid-cols-2 border-y border-line-strong">
      {report.prev ? (
        <Link to={reportPath(report.kind, report.prev)} className={`${cell} pr-5`}>
          <span className="inline-flex items-center gap-1 text-ui-caption text-ink-4">
            <IconArrowLeft size={13} /> {neighbourLabel(report.kind, report.prev, "prev", undefined, locale)}
          </span>
          <span className={title}>{titleOf(report.prev)}</span>
        </Link>
      ) : (
        <span />
      )}
      {report.next ? (
        <Link to={reportPath(report.kind, report.next)} className={`${cell} items-end border-l border-line pl-5 text-right`}>
          <span className="inline-flex items-center gap-1 text-ui-caption text-ink-4">
            {neighbourLabel(report.kind, report.next, "next", undefined, locale)} <IconArrowRight size={13} />
          </span>
          <span className={title}>{titleOf(report.next)}</span>
        </Link>
      ) : (
        <span className="border-l border-line" />
      )}
    </nav>
  );
}

function History({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const t = useT();
  const others = index.filter((e) => e.key !== report.key);
  if (others.length === 0) return null;
  const label = REPORT_NAMES[report.kind];
  return (
    <section id="report-history" className="scroll-mt-[calc(var(--bar-h)+1.5rem)] pt-10">
      <Kicker>{t(<>{before(subjectAfter("往期", label), label)}{label}</>, <>Past issues</>)}</Kicker>
      <ul className="mt-3">
        {others.map((e) => (
          <li key={e.key}>
            <Link to={reportPath(report.kind, e.key)} className="group flex items-baseline gap-4 border-b border-line py-3">
              <span className="num w-[108px] shrink-0 text-ui-caption-lg text-ink-4">{t(reportDateLabel(report.kind, e.key), reportDateLabelEn(report.kind, e.key))}</span>
              <span className="min-w-0 flex-1 truncate text-ui-body-sm text-ink-2 transition-colors group-hover:text-accent">{e.title?.trim() || t(REPORTS.quiet.title, "Quiet day")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function reportOutline(report: ReportDetail, locale: Locale): OutlineEntry[] {
  const t = translator(locale);
  const leadStory = leadStoryOf(report);
  const pages = pagesOf(report, leadStory, locale);
  const supplementary = supplementaryOf(report);
  const availableSupplementary = supplementary.filter((c) => c.available);
  const availableFlashes = report.flashes.filter((f) => f.available);
  const availableCoreCount = pages.reduce((sum, p) => sum + p.clusters.filter((c) => c.primary.available).length, 0) + (leadStory ? 1 : 0);
  const flashLead = report.kind === "daily" && !report.leadItemId && availableCoreCount === 0 && availableFlashes.length > 0 ? availableFlashes[0]! : null;
  const pickOnly = report.kind === "daily" && !report.leadItemId && availableCoreCount === 0 && availableFlashes.length === 0 && availableSupplementary.length > 0;
  const extraSupplementary = pickOnly ? supplementary.filter((c) => keyOf(c) !== keyOf(availableSupplementary[0]!)) : supplementary;
  const remainingFlashes = flashLead ? report.flashes.filter((f) => keyOf(f) !== keyOf(flashLead)) : report.flashes;
  if (pages.length === 0 && remainingFlashes.length === 0 && extraSupplementary.length === 0) return [];
  return [
    { id: "report-start", text: flashLead ? t("快讯", "Brief") : pickOnly ? t("值得关注", "Notable update") : t("头条", "Lead story"), level: 2, mark: "" },
    ...(report.kind === "daily"
      ? [
        ...(pages.length > 0 || remainingFlashes.length > 0 ? [{ id: "daily-other", text: t("今日其他动态", "Other developments"), level: 2, mark: "" }] : []),
        ...(extraSupplementary.length > 0 ? [{ id: "daily-supplementary", text: pickOnly ? t("更多值得关注的动态", "More notable updates") : t("补充动态", "Notable updates"), level: 2, mark: "" }] : []),
      ]
      : pages.map((p, i) => ({ id: p.id, text: p.label, level: 2, mark: pad(i + 1), note: t(`${p.clusters.length} 件`, `${p.clusters.length}`) }))),
    ...(report.kind !== "daily" && report.flashes.length > 0 ? [{ id: "s-flash", text: t("快讯", "Briefs"), level: 2, mark: pad(pages.length + 1), note: t(`${report.flashes.length} 条`, `${report.flashes.length}`) }] : []),
  ];
}

/** Standalone copy-brief button above the direct two-card QR block (WeChat MP left, WeCom right). */
function ReportFooterActions({ report, quiet }: { report: ReportDetail; quiet: boolean }) {
  const locale = useLocale();
  const t = useT();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const showJoin = locale === "zh" && hasContactEntry;

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = setTimeout(() => setCopyState("idle"), 2200);
    return () => clearTimeout(timer);
  }, [copyState]);

  const copyBrief = async () => {
    try {
      await copyText(formatReportBrief(report, siteUrl(), locale));
      reportClick("share:report-copy-brief");
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  if (!showJoin && quiet) return null;

  return (
    <div className="mx-auto mt-6 text-left">
      {!quiet && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-well px-4 py-3">
          <span className="text-ui-label text-ink-2">
            {t("复制今日纯文本简报，方便转发内部群", "Copy today's plain-text briefing to share with your team")}
          </span>
          <button type="button" onClick={() => void copyBrief()} className={buttonClass("secondary", "md")}>
            {copyState === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}
            {copyState === "copied"
              ? t("已复制群简报", "Brief copied")
              : copyState === "failed"
                ? t("复制失败", "Copy failed")
                : t("复制群简报", "Copy group brief")}
          </button>
        </div>
      )}
      {showJoin && <SubscriptionBar />}
    </div>
  );
}

export function ReportPaper({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const locale = useLocale();
  const t = useT();
  const daily = report.kind === "daily";
  const leadStory = leadStoryOf(report);
  const pages = pagesOf(report, leadStory, locale);
  const supplementary = supplementaryOf(report);
  const availableSupplementary = supplementary.filter((c) => c.available);
  const availableFlashes = report.flashes.filter((f) => f.available);
  const availableCoreCount = pages.reduce((sum, p) => sum + p.clusters.filter((c) => c.primary.available).length, 0) + (leadStory ? 1 : 0);
  const flashLead = daily && !report.leadItemId && availableCoreCount === 0 && availableFlashes.length > 0 ? availableFlashes[0]! : null;
  const pickOnly = daily && !report.leadItemId && availableCoreCount === 0 && availableFlashes.length === 0 && availableSupplementary.length > 0;
  const visualLead = flashLead ?? (pickOnly ? availableSupplementary[0]! : null);
  const visualKicker = flashLead ? t("快讯", "Brief") : pickOnly ? t("值得关注", "Notable update") : undefined;
  const extraSupplementary = pickOnly && visualLead ? supplementary.filter((c) => keyOf(c) !== keyOf(visualLead)) : supplementary;
  const remainingFlashes = flashLead ? report.flashes.filter((f) => keyOf(f) !== keyOf(flashLead)) : report.flashes;
  const quiet = availableCoreCount === 0 && availableFlashes.length === 0 && availableSupplementary.length === 0;
  const slots: Array<[string, string | null]> = [
    ["dek", visualLead ? (visualLead.summary ? formatPowerCapacity(visualLead.summary) : dekOf(report, visualLead)) : dekOf(report, leadStory)],
    ...pages.flatMap((p) => [
      [`page:${p.id}`, p.summary] as [string, string | null],
      ...p.clusters.map(({ primary: c }) => [`story:${p.id}:${keyOf(c)}`, c.available ? (c.summary ? formatPowerCapacity(c.summary) : null) : null] as [string, string | null]),
    ]),
    ...remainingFlashes.map((f) => [`flash:${keyOf(f)}`, f.available ? (f.summary ? formatPowerCapacity(f.summary) : null) : null] as [string, string | null]),
    ...extraSupplementary.map((c) => [`supp:${keyOf(c)}`, c.available ? (c.summary ? formatPowerCapacity(c.summary) : null) : null] as [string, string | null]),
  ];
  const runs = linkMentions(slots.map(([, text]) => text), report.mentions);
  const linked = new Map(slots.map(([slot], i) => [slot, runs[i]]));

  return (
    <Linked.Provider value={linked}>
      <article className="[overflow-wrap:anywhere]">
        <Masthead report={report} index={index} quiet={quiet} availableCoreCount={availableCoreCount} flashesCount={availableFlashes.length} supplementaryCount={availableSupplementary.length} />
        {quiet ? (
          <QuietFront lead={report.lead ?? { title: t(REPORTS.quiet.title, "No major updates today"), leadParagraph: "" }} kind={report.kind} />
        ) : (
          <>
            <QuickSummary report={report} leadStory={visualLead ?? leadStory} pages={pages} flashes={remainingFlashes} supplementary={supplementary} />
            {visualLead ? (
              <LeadSection report={report} leadStory={visualLead} count={flashLead ? availableFlashes.length : availableSupplementary.length} kicker={visualKicker} />
            ) : (
              <LeadSection report={report} leadStory={leadStory} count={availableCoreCount} />
            )}
          </>
        )}

        {daily && (pages.length > 0 || remainingFlashes.length > 0) ? <SectionPage id="daily-other" label={t("今日其他动态", "Other developments")}>
          {pages.flatMap(p => p.clusters.map(({primary, related}) => <StoryRow key={keyOf(primary)} c={primary} related={related} slot={`story:${p.id}:${keyOf(primary)}`} />))}
          {remainingFlashes.map(f => <StoryRow key={keyOf(f)} c={f} slot={`flash:${keyOf(f)}`} />)}
        </SectionPage> : !daily ? pages.map((p, i) => (
          <SectionPage key={p.id} id={p.id} no={i + 1} label={p.label}>
            {p.summary && (
              <p className="border-b border-line py-4 text-ui-body-sm leading-[1.8] text-ink-2">
                <span className="mr-2 font-semibold text-accent">{t("本版导读", "In this section")}</span>
                <Prose slot={`page:${p.id}`} text={formatPowerCapacity(p.summary)} />
              </p>
            )}
            <div>
              {p.clusters.map(({ primary }) => (
                <StoryRow key={`${p.id}-${keyOf(primary)}`} c={primary} slot={`story:${p.id}:${keyOf(primary)}`} />
              ))}
            </div>
          </SectionPage>
        )) : null}

        {daily && extraSupplementary.length > 0 && (
          <SectionPage id="daily-supplementary" label={pickOnly ? t("更多值得关注的动态", "More notable updates") : t("补充动态", "Notable updates")}>
            {extraSupplementary.map((c) => <StoryRow key={keyOf(c)} c={c} slot={`supp:${keyOf(c)}`} />)}
          </SectionPage>
        )}

        {!daily && report.flashes.length > 0 && (
          <SectionPage id="s-flash" no={pages.length + 1} label={t("快讯", "Briefs")}>
            <ul className="divide-y divide-line">
              {report.flashes.map((f, i) => (
                <li key={`${keyOf(f)}-${i}`} className="flex gap-2.5 py-3 text-ui-body-sm leading-[1.65]">
                  <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                  <span className="w-full min-w-0 flex-1">
                    {!f.available ? (
                      <span className="text-ink-4">
                        <span className="line-through">{formatPowerCapacity(f.title)}</span>
                        <span className="ml-2 text-ui-caption">{t(WITHDRAWN_NOTE)}</span>
                      </span>
                    ) : f.itemId ? (
                      <Link viewTransition to={`/items/${f.itemId}`} className="text-ink transition-colors hover:text-accent">
                        {formatPowerCapacity(f.title)}
                      </Link>
                    ) : (
                      <span className="text-ink">{formatPowerCapacity(f.title)}</span>
                    )}
                    {f.available && <><div><Original c={f} /></div><ReportTags c={f} title={f.title} summary={f.summary} /></>}
                  </span>
                </li>
              ))}
            </ul>
          </SectionPage>
        )}

        <Neighbours report={report} index={index} />
        {!daily && <History report={report} index={index} />}
        <footer className="py-10 text-center">
          <div className={`text-ui-label font-semibold ${t("tracking-[0.6em]", "uppercase tracking-[0.08em]")} text-ink-4`}>{t("（本期完）", "— End of issue —")}</div>
          <ReportFooterActions report={report} quiet={quiet} />
          <p className="mt-6 text-ui-caption text-ink-4">
            {t(
              <>{`${SITE.name} `}{REPORT_NAMES[report.kind]}根据公开报道自动{daily ? "整理" : "汇总"}，每条都附原文 ·{" "}</>,
              <>{`${SITE.name} ${kindName(report.kind, locale)} is ${daily ? "compiled" : "summarized"} automatically from public reporting, with every item linked to its source · `}</>,
            )}
            <Link to={daily ? "/daily/archive" : "#report-history"} viewTransition={daily} className="font-medium text-ink-3 transition-colors hover:text-accent">
              {daily ? t("日报合订本", "Daily archive") : t(`往期${REPORT_NAMES[report.kind]}`, "Past issues")}
            </Link>
          </p>
        </footer>
      </article>
    </Linked.Provider>
  );
}
