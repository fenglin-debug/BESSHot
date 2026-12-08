// Public /tracker page: industry-neutral overseas energy storage project & tender tracker.
import { useEffect, useState } from "react";
import { useLoaderData, useSearchParams, type HeadersArgs } from "react-router";
import { SITE } from "@aihot/site";
import { cachedPage, loadOr404, pageHeaders } from "@aihot/web/lib/api.server";
import { copyText } from "@aihot/web/lib/clipboard";
import { reportClick } from "@aihot/web/lib/clicks";
import { L, localeOf, translator, useT, type Translate } from "@aihot/web/lib/i18n";
import { Link, useNavigate } from "@aihot/web/lib/link";
import { pageReuse } from "@aihot/web/lib/page-reuse";
import { breadcrumbLd, datasetLd, listPath, pageMeta, siteUrl, titled } from "@aihot/web/lib/seo";
import { PhoneBar } from "@aihot/web/components/shell/PhoneBar";
import type { Screen } from "@aihot/web/components/shell/screens";
import { Badge } from "@aihot/web/components/ui/Badge";
import { buttonClass } from "@aihot/web/components/ui/Controls";
import { FilterSearch } from "@aihot/web/components/ui/FilterSearch";
import { Kicker } from "@aihot/web/components/ui/Kicker";
import { EmptyState } from "@aihot/web/components/ui/Page";
import { IconCheck, IconChevronDown, IconCopy, IconExternal, IconInfo } from "@aihot/web/components/icons";
import {
  REGION_META,
  SCOPE_KIND_META,
  STAGE_META,
  TECH_META,
  TRACKER_DISCLAIMER,
  TRACKER_REGIONS,
  TRACKER_STAGES,
  TRACKER_TECH_CATEGORIES,
  formatDurationHours,
  formatEnergyMwh,
  formatPowerMw,
  formatProjectBriefText,
  isTrackerRegion,
  isTrackerStage,
  isTrackerTechCategory,
  trackerClickTarget,
  type TrackerListResponse,
  type TrackerProject,
  type TrackerRegion,
  type TrackerStage,
  type TrackerTechCategory,
} from "../shared.ts";

export const handle: Screen = { tab: "tracker", name: L("项目", "Projects") };

export function headers(args: HeadersArgs) {
  return pageHeaders(args);
}

export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

function readTrackerParams(searchParams: URLSearchParams) {
  const rawRegion = searchParams.get("region") ?? "";
  const rawStage = searchParams.get("stage") ?? "";
  const rawTech = searchParams.get("tech") ?? "";
  const rawConfirmed = searchParams.get("confirmed") ?? "";
  const rawQ = searchParams.get("q")?.trim().slice(0, 120) ?? "";
  return {
    region: isTrackerRegion(rawRegion) ? rawRegion : null,
    stage: isTrackerStage(rawStage) ? rawStage : null,
    tech: isTrackerTechCategory(rawTech) ? rawTech : null,
    confirmed: rawConfirmed === "true" || rawConfirmed === "false" ? rawConfirmed : null,
    q: rawQ || null,
  };
}

export async function loader({ request }: { request: Request }) {
  const params = readTrackerParams(new URL(request.url).searchParams);
  const apiPath = listPath("/api/tracker/projects", params);
  const responseHeaders = new Headers();
  const payload = await loadOr404<TrackerListResponse>(apiPath, { signal: request.signal, responseHeaders });
  return cachedPage(120, payload, responseHeaders);
}

export function meta({ data, location }: { data?: TrackerListResponse; location: { pathname: string; search: string } }) {
  const locale = localeOf(location.pathname);
  const t = translator(locale);
  const title = t("海外储能项目与招标跟踪", "Overseas Energy Storage Project & Tender Tracker");
  const params = readTrackerParams(new URLSearchParams(location.search));
  const hasFilters = Boolean(params.region || params.stage || params.tech || params.confirmed || params.q);
  if (!data) return [{ title: titled(title) }];

  const description = t(
    `面向全储能行业，按唯一项目/标段去重追踪 ${data.facets.total} 项海外储能项目与国家招标，明确区分政策入选、开发商授标、并网批复、设备询价与投运阶段，每条附公开证据出处。`,
    `Industry-neutral tracker of ${data.facets.total} deduplicated overseas energy storage projects and tenders with explicit stages, capacity scope notes, and public evidence links.`,
  );

  return pageMeta({
    locale,
    title,
    description,
    path: "/tracker",
    markdown: "/api/v1/agent/projects",
    noindex: hasFilters,
    jsonLd: [
      datasetLd({
        locale,
        path: "/tracker",
        name: t(`${SITE.name} 海外储能项目与招标跟踪`, `${SITE.name} Overseas Energy Storage Project & Tender Tracker`),
        description,
        dateModified: data.summary.latestVerifiedAt,
        variableMeasured: [
          "region",
          "country",
          "stage",
          "technology",
          "power_mw",
          "energy_mwh",
          "duration_hours",
          "capacity_confirmed",
        ],
      }),
      breadcrumbLd(
        [
          { name: SITE.name, path: "/" },
          { name: L("项目跟踪", "Project Tracker"), path: "/tracker" },
        ],
        locale,
      ),
    ],
  });
}

function trackerUrlWith(
  current: URLSearchParams,
  changes: Partial<Record<"region" | "stage" | "tech" | "confirmed" | "q", string | null>>,
): string {
  const next = new URLSearchParams();
  const parsed = readTrackerParams(current);
  const merged = {
    region: parsed.region,
    stage: parsed.stage,
    tech: parsed.tech,
    confirmed: parsed.confirmed,
    q: parsed.q,
    ...changes,
  };
  for (const [k, v] of Object.entries(merged)) {
    if (v) next.set(k, v);
  }
  const qs = next.toString();
  return qs ? `/tracker?${qs}` : "/tracker";
}

function FilterPill({
  to,
  active,
  count,
  onClick,
  children,
}: {
  to: string;
  active: boolean;
  count?: number;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      preventScrollReset
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-ui-caption-lg font-medium press lg:h-7 touch:h-11 ${
        active
          ? "border-accent/40 bg-accent-soft text-accent"
          : "border-line bg-surface text-ink-3 hover:border-line-strong hover:text-ink"
      }`}
    >
      <span>{children}</span>
      {count !== undefined && (
        <span className={`num text-ui-caption-sm ${active ? "text-accent/80" : "text-ink-4"}`}>{count}</span>
      )}
    </Link>
  );
}

function CopyBriefButton({ project, t }: { project: TrackerProject; t: Translate }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        const text = formatProjectBriefText(project, `${siteUrl()}/tracker`);
        try {
          await copyText(text);
          reportClick(trackerClickTarget("copy", project.slug));
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        } catch {
          // clipboard unavailable
        }
      }}
      className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-ui-caption text-ink-3 press hover:border-line-strong hover:text-ink touch:h-11"
      title={t("复制这条核验记录（含证据链接）", "Copy this verified project record with evidence links")}
    >
      {copied ? <IconCheck size={13} className="text-ok" /> : <IconCopy size={13} />}
      <span>{copied ? t("已复制", "Copied") : t("复制简报", "Copy")}</span>
    </button>
  );
}

function EvidenceLinks({ project, t }: { project: TrackerProject; t: Translate }) {
  if (!project.evidence.length) {
    return <span className="text-ui-caption text-ink-4">{t("暂无公开链接", "No public link")}</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {project.evidence.map((ev) => (
        <a
          key={ev.url}
          href={ev.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => reportClick(trackerClickTarget("evidence", project.slug))}
          title={`${ev.source ? `${ev.source}: ` : ""}${ev.title}`}
          className="inline-flex min-h-7 items-center gap-1 rounded-full border border-line-soft bg-bg-sunk px-2.5 py-0.5 text-ui-caption text-ink-2 transition-colors hover:border-accent/40 hover:text-accent touch:min-h-11"
        >
          <span className="max-w-[180px] truncate">{ev.source || t("公开出处", "Source")}</span>
          {ev.publishedAt && <span className="num text-ui-caption-sm text-ink-4">{ev.publishedAt}</span>}
          <IconExternal size={11} className="shrink-0 opacity-75" />
        </a>
      ))}
    </div>
  );
}

function ConfirmationBadge({ confirmed, t }: { confirmed: boolean; t: Translate }) {
  return (
    <Badge tone={confirmed ? "ok" : "neutral"}>
      {confirmed ? t("已确认容量", "Confirmed") : t("计划 / 待确认", "Planned / Pending")}
    </Badge>
  );
}

function ProjectMobileCard({
  project,
  expanded,
  onToggle,
  t,
}: {
  project: TrackerProject;
  expanded: boolean;
  onToggle: () => void;
  t: Translate;
}) {
  const stage = STAGE_META[project.stage];
  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={stage.tone} dot>
            {t(stage.label)}
          </Badge>
          <ConfirmationBadge confirmed={project.capacityConfirmed} t={t} />
        </div>
        <span className="num text-ui-caption-md text-ink-4">
          {t(`核验 ${project.verifiedAt}`, `Verified ${project.verifiedAt}`)}
        </span>
      </div>

      <h2 className="mt-2.5 text-ui-body-lg font-semibold leading-snug text-ink">{project.name}</h2>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-ui-caption-lg text-ink-3">
        <span>{t(REGION_META[project.region].label)}</span>
        <span aria-hidden="true">·</span>
        <span className="font-medium text-ink-2">{project.country}</span>
        <span aria-hidden="true">·</span>
        <span>{t(SCOPE_KIND_META[project.scopeKind].label)}</span>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 rounded-control well p-2.5">
        <div>
          <dt className="text-ui-caption-sm text-ink-4">{t("功率", "Power")}</dt>
          <dd className="num mt-0.5 text-ui-body-sm font-semibold text-ink">{formatPowerMw(project.powerMw)}</dd>
        </div>
        <div>
          <dt className="text-ui-caption-sm text-ink-4">{t("能量", "Energy")}</dt>
          <dd className="num mt-0.5 text-ui-body-sm font-semibold text-ink">{formatEnergyMwh(project.energyMwh)}</dd>
        </div>
        <div>
          <dt className="text-ui-caption-sm text-ink-4">{t("时长", "Duration")}</dt>
          <dd className="num mt-0.5 text-ui-body-sm font-semibold text-ink">{formatDurationHours(project.durationHours)}</dd>
        </div>
      </dl>

      <p className="mt-2.5 text-ui-caption-lg leading-relaxed text-ink-3">
        <span className="font-medium text-ink-2">{t("容量口径：", "Scope: ")}</span>
        {project.capacityScope}
      </p>

      <dl className="mt-3 space-y-1.5 border-t border-line-soft pt-3 text-ui-caption-lg">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-ink-4">{t("技术路线", "Tech")}</dt>
          <dd className="min-w-0 flex-1 text-ink-2">{project.technology}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-ink-4">{t("业主/开发商", "Developer")}</dt>
          <dd className="min-w-0 flex-1 text-ink-2">{project.ownerDeveloper ?? <span className="text-ink-4">{t("未披露", "Undisclosed")}</span>}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-ink-4">{t("采购/监管方", "Procurer")}</dt>
          <dd className="min-w-0 flex-1 text-ink-2">{project.procurerRegulator ?? <span className="text-ink-4">{t("未披露", "Undisclosed")}</span>}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-ink-4">{t("下一节点", "Milestone")}</dt>
          <dd className="min-w-0 flex-1 text-ink-2">{project.nextMilestone ?? <span className="text-ink-4">{t("未披露", "Undisclosed")}</span>}</dd>
        </div>
      </dl>

      <div className="mt-3 border-t border-line-soft pt-3">
        <div className="mb-1.5 text-ui-caption-sm font-medium text-ink-4">{t("公开证据出处", "Public Evidence")}</div>
        <EvidenceLinks project={project} t={t} />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2.5">
        <CopyBriefButton project={project} t={t} />
        {project.notes && (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="inline-flex h-8 items-center gap-1 text-ui-caption-lg font-medium text-accent hover:text-accent-ink touch:h-11"
          >
            <span>{expanded ? t("收起备注", "Hide notes") : t("查看口径备注", "Notes")}</span>
            <IconChevronDown size={14} className={`turn ${expanded ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>

      {expanded && project.notes && (
        <div className="mt-2.5 rounded-control well px-3 py-2.5 text-ui-caption-lg leading-relaxed text-ink-2">
          {project.notes}
        </div>
      )}
    </article>
  );
}

export default function ProjectTrackerPage() {
  const data = useLoaderData<typeof loader>();
  const t = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [queryInput, setQueryInput] = useState(data.filters.q ?? "");
  const [expandedSlug, setExpandedSlug] = useState<string | null>(null);

  useEffect(() => {
    setQueryInput(data.filters.q ?? "");
  }, [data.filters.q]);

  const activeRegion = data.filters.region;
  const activeStage = data.filters.stage;
  const activeTech = data.filters.tech;
  const activeConfirmed = data.filters.confirmed === null ? null : String(data.filters.confirmed);
  const hasFilters = Boolean(activeRegion || activeStage || activeTech || activeConfirmed || data.filters.q);

  const visibleRegions = TRACKER_REGIONS.filter((r) => data.facets.byRegion[r] > 0 || activeRegion === r);
  const visibleStages = TRACKER_STAGES.filter((s) => data.facets.byStage[s] > 0 || activeStage === s);
  const visibleTechs = TRACKER_TECH_CATEGORIES.filter((k) => data.facets.byTechCategory[k] > 0 || activeTech === k);

  const submitSearch = (value: string) => {
    const trimmed = value.trim();
    reportClick("tracker:search");
    navigate(trackerUrlWith(searchParams, { q: trimmed || null }), { preventScrollReset: true });
  };

  return (
    <div className="pb-12">
      <PhoneBar title={t("项目跟踪", "Project Tracker")} />

      <header className="pt-3 lg:pt-1">
        <Kicker>{t("结构化项目情报", "STRUCTURED INTELLIGENCE")}</Kicker>
        <h1 data-page-title="" className="mt-2 text-ui-heading-lg font-semibold leading-[1.3] text-ink">
          {t("海外储能项目与招标跟踪", "Overseas Energy Storage Project & Tender Tracker")}
        </h1>
        <p className="mt-1.5 max-w-3xl text-ui-label-lg leading-relaxed text-ink-3">
          {t(
            "面向全储能行业（锂电大储、抽水蓄能、压缩空气、液流电池及多技术长时储能），按唯一项目/标段去重追踪海外重大招标、并网批复与落地进展；清楚区分机会阶段与容量口径，每条数据均可回溯公开出处。",
            "Industry-neutral structured tracker covering utility-scale BESS, pumped hydro, CAES, flow batteries, and multi-tech LDES worldwide. Deduplicated by project slug with explicit opportunity stages and public evidence.",
          )}
        </p>
      </header>

      {/* Methodology & anti-double-counting notice */}
      <div className="mt-4 flex items-start gap-2.5 rounded-panel well px-4 py-3 text-ui-caption-lg leading-relaxed text-ink-3">
        <IconInfo size={16} className="mt-0.5 shrink-0 text-accent" />
        <p>{t(TRACKER_DISCLAIMER)}</p>
      </div>

      {/* Summary metrics (strictly deduplicated) */}
      <section aria-label={t("汇总指标", "Summary metrics")} className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card px-4 py-3.5">
          <div className="text-ui-caption text-ink-4">{t("去重项目 / 招标记录", "Unique Tracked Records")}</div>
          <div className="num mt-1 text-ui-heading-lg-sm font-semibold text-ink">{data.summary.totalProjects}</div>
          <div className="mt-0.5 text-ui-caption-md text-ink-4">
            {t(
              `已确认 ${data.summary.confirmedCount} · 待确认 ${data.summary.plannedOrPendingCount}`,
              `Confirmed ${data.summary.confirmedCount} · Pending ${data.summary.plannedOrPendingCount}`,
            )}
          </div>
        </div>

        <div className="card px-4 py-3.5">
          <div className="text-ui-caption text-ink-4">{t("汇总功率规模（MW / GW）", "Tracked Power (MW / GW)")}</div>
          <div className="num mt-1 text-ui-heading-lg-sm font-semibold text-ink">
            {data.summary.powerDisclosedCount > 0 ? formatPowerMw(data.summary.totalPowerMw) : "—"}
          </div>
          <div className="mt-0.5 text-ui-caption-md text-ink-4">
            {t(
              `其中已确认 ${formatPowerMw(data.summary.confirmedPowerMw)}（${data.summary.powerDisclosedCount}/${data.summary.totalProjects} 条披露）`,
              `Confirmed ${formatPowerMw(data.summary.confirmedPowerMw)} (${data.summary.powerDisclosedCount}/${data.summary.totalProjects} disclosed)`,
            )}
          </div>
        </div>

        <div className="card px-4 py-3.5">
          <div className="text-ui-caption text-ink-4">{t("汇总能量规模（MWh / GWh）", "Tracked Energy (MWh / GWh)")}</div>
          <div className="num mt-1 text-ui-heading-lg-sm font-semibold text-ink">
            {data.summary.energyDisclosedCount > 0 ? formatEnergyMwh(data.summary.totalEnergyMwh) : "—"}
          </div>
          <div className="mt-0.5 text-ui-caption-md text-ink-4">
            {t(
              `${data.summary.energyDisclosedCount}/${data.summary.totalProjects} 条披露 MWh，未披露项不推算`,
              `${data.summary.energyDisclosedCount}/${data.summary.totalProjects} disclosed; blanks never estimated`,
            )}
          </div>
        </div>

        <div className="card px-4 py-3.5">
          <div className="text-ui-caption text-ink-4">{t("覆盖国家 / 最近核验", "Countries / Last Verified")}</div>
          <div className="num mt-1 text-ui-heading-lg-sm font-semibold text-ink">
            {data.summary.latestVerifiedAt ?? "—"}
          </div>
          <div className="mt-0.5 text-ui-caption-md text-ink-4">
            {t(`涉及 ${data.summary.countriesCount} 个国家或市场`, `${data.summary.countriesCount} countries / markets`)}
          </div>
        </div>
      </section>

      {/* Filter panel */}
      <section aria-label={t("筛选条件", "Filters")} className="card mt-4 space-y-3 p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitSearch(queryInput);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <FilterSearch
            value={queryInput}
            onChange={(next) => {
              setQueryInput(next);
              if (next === "" && data.filters.q) submitSearch("");
            }}
            placeholder={t("搜项目名、国家、开发商、监管机构或技术路线…", "Search project, country, developer, regulator, or tech…")}
            aria-label={t("搜索储能项目或招标", "Search energy storage projects or tenders")}
            maxLength={120}
            className="min-w-[220px] flex-1"
          />
          <button type="submit" className={buttonClass("primary", "sm")}>
            {t("筛选", "Filter")}
          </button>
          {hasFilters && (
            <Link
              to="/tracker"
              preventScrollReset
              onClick={() => reportClick("tracker:filter-reset")}
              className={buttonClass("secondary", "sm")}
            >
              {t("清除全部", "Reset")}
            </Link>
          )}
        </form>

        <div className="space-y-2.5 text-ui-caption">
          {/* Region */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-16 shrink-0 font-medium text-ink-4">{t("区域", "Region")}</span>
            <FilterPill
              to={trackerUrlWith(searchParams, { region: null })}
              active={!activeRegion}
              count={data.facets.total}
              onClick={() => reportClick("tracker:filter-region-all")}
            >
              {t("全部区域", "All Regions")}
            </FilterPill>
            {visibleRegions.map((region: TrackerRegion) => (
              <FilterPill
                key={region}
                to={trackerUrlWith(searchParams, { region })}
                active={activeRegion === region}
                count={data.facets.byRegion[region]}
                onClick={() => reportClick(trackerClickTarget("filter-region", region))}
              >
                {t(REGION_META[region].label)}
              </FilterPill>
            ))}
          </div>

          {/* Stage */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-16 shrink-0 font-medium text-ink-4">{t("机会阶段", "Stage")}</span>
            <FilterPill
              to={trackerUrlWith(searchParams, { stage: null })}
              active={!activeStage}
              onClick={() => reportClick("tracker:filter-stage-all")}
            >
              {t("全部阶段", "All Stages")}
            </FilterPill>
            {visibleStages.map((stage: TrackerStage) => (
              <FilterPill
                key={stage}
                to={trackerUrlWith(searchParams, { stage })}
                active={activeStage === stage}
                count={data.facets.byStage[stage]}
                onClick={() => reportClick(trackerClickTarget("filter-stage", stage))}
              >
                {t(STAGE_META[stage].label)}
              </FilterPill>
            ))}
          </div>

          {/* Technology */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-16 shrink-0 font-medium text-ink-4">{t("技术路线", "Tech")}</span>
            <FilterPill
              to={trackerUrlWith(searchParams, { tech: null })}
              active={!activeTech}
              onClick={() => reportClick("tracker:filter-tech-all")}
            >
              {t("全部路线", "All Tech")}
            </FilterPill>
            {visibleTechs.map((tech: TrackerTechCategory) => (
              <FilterPill
                key={tech}
                to={trackerUrlWith(searchParams, { tech })}
                active={activeTech === tech}
                count={data.facets.byTechCategory[tech]}
                onClick={() => reportClick(trackerClickTarget("filter-tech", tech))}
              >
                {t(TECH_META[tech].label)}
              </FilterPill>
            ))}
          </div>

          {/* Capacity confirmation */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-16 shrink-0 font-medium text-ink-4">{t("容量状态", "Status")}</span>
            <FilterPill
              to={trackerUrlWith(searchParams, { confirmed: null })}
              active={!activeConfirmed}
              onClick={() => reportClick("tracker:filter-status-all")}
            >
              {t("全部状态", "All")}
            </FilterPill>
            <FilterPill
              to={trackerUrlWith(searchParams, { confirmed: "true" })}
              active={activeConfirmed === "true"}
              onClick={() => reportClick("tracker:filter-status-confirmed")}
            >
              {t("仅看已确认", "Confirmed Only")}
            </FilterPill>
            <FilterPill
              to={trackerUrlWith(searchParams, { confirmed: "false" })}
              active={activeConfirmed === "false"}
              onClick={() => reportClick("tracker:filter-status-pending")}
            >
              {t("计划 / 待确认", "Planned / Pending")}
            </FilterPill>
          </div>
        </div>
      </section>

      {/* Results */}
      {data.projects.length === 0 ? (
        <div className="card mt-4">
          <EmptyState
            title={hasFilters ? t("没有符合当前条件的项目记录", "No projects match these filters") : t("暂无公开跟踪项目", "No tracked projects yet")}
            action={
              hasFilters ? (
                <Link
                  to="/tracker"
                  preventScrollReset
                  onClick={() => reportClick("tracker:filter-reset")}
                  className={buttonClass("secondary", "sm")}
                >
                  {t("查看全部记录", "Show all records")}
                </Link>
              ) : undefined
            }
          >
            {hasFilters
              ? t("可以切换区域、机会阶段或清空搜索词后重试。", "Try clearing or adjusting the region, stage, technology, or search filters.")
              : t("首批核验记录入库后将在此展示。", "Verified project and tender records will appear here once published.")}
          </EmptyState>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="card mt-4 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-left text-ui-label">
                <thead>
                  <tr className="border-b border-line bg-bg-sunk/60 text-ui-caption font-medium text-ink-3">
                    <th className="px-4 py-3">{t("项目 / 标段与容量口径", "Project / Tender & Scope")}</th>
                    <th className="whitespace-nowrap px-3 py-3">{t("机会阶段", "Stage")}</th>
                    <th className="px-3 py-3">{t("技术路线", "Technology")}</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right">{t("规模（MW / MWh / 时长）", "Scale (MW / MWh / h)")}</th>
                    <th className="px-3 py-3">{t("业主 / 采购与监管方", "Developer / Procurer")}</th>
                    <th className="px-4 py-3">{t("下一节点、核验日与证据", "Next Milestone & Evidence")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {data.projects.map((project) => {
                    const stage = STAGE_META[project.stage];
                    const isOpen = expandedSlug === project.slug;
                    return (
                      <tr key={project.slug} className="align-top transition-colors hover:bg-bg-sunk/40">
                        <td className="max-w-[320px] px-4 py-3.5">
                          <div className="font-semibold leading-snug text-ink">{project.name}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-ui-caption-md text-ink-3">
                            <span className="font-medium text-ink-2">{project.country}</span>
                            <span className="text-ink-4">·</span>
                            <span>{t(REGION_META[project.region].label)}</span>
                            <span className="text-ink-4">·</span>
                            <span>{t(SCOPE_KIND_META[project.scopeKind].label)}</span>
                            <ConfirmationBadge confirmed={project.capacityConfirmed} t={t} />
                          </div>
                          <p className="mt-1.5 text-ui-caption leading-relaxed text-ink-3">{project.capacityScope}</p>
                          {project.notes && (
                            <div className="mt-2">
                              <button
                                type="button"
                                aria-expanded={isOpen}
                                onClick={() => {
                                  const next = isOpen ? null : project.slug;
                                  setExpandedSlug(next);
                                  if (next) reportClick(trackerClickTarget("expand", project.slug));
                                }}
                                className="inline-flex items-center gap-1 text-ui-caption font-medium text-accent hover:text-accent-ink"
                              >
                                <span>{isOpen ? t("收起备注", "Hide notes") : t("展开口径备注", "Show notes")}</span>
                                <IconChevronDown size={13} className={`turn ${isOpen ? "rotate-180" : ""}`} />
                              </button>
                              {isOpen && (
                                <p className="mt-1.5 rounded-control well px-2.5 py-2 text-ui-caption leading-relaxed text-ink-2">
                                  {project.notes}
                                </p>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-3 py-3.5">
                          <Badge tone={stage.tone} dot title={t(stage.description)}>
                            {t(stage.label)}
                          </Badge>
                        </td>

                        <td className="max-w-[200px] px-3 py-3.5">
                          <div className="text-ui-caption font-medium text-ink-2">{t(TECH_META[project.techCategory].label)}</div>
                          <div className="mt-0.5 text-ui-caption leading-relaxed text-ink-3">{project.technology}</div>
                        </td>

                        <td className="num whitespace-nowrap px-3 py-3.5 text-right">
                          <div className="font-semibold text-ink">{formatPowerMw(project.powerMw)}</div>
                          <div className="mt-0.5 text-ui-caption text-ink-3">
                            {formatEnergyMwh(project.energyMwh)}
                            <span className="mx-1 text-ink-4">/</span>
                            {formatDurationHours(project.durationHours)}
                          </div>
                        </td>

                        <td className="max-w-[220px] px-3 py-3.5 text-ui-caption">
                          <div>
                            <span className="text-ink-4">{t("业主/开发：", "Dev: ")}</span>
                            <span className={project.ownerDeveloper ? "text-ink-2" : "text-ink-4"}>
                              {project.ownerDeveloper ?? t("未披露", "Undisclosed")}
                            </span>
                          </div>
                          <div className="mt-1">
                            <span className="text-ink-4">{t("采购/监管：", "Reg: ")}</span>
                            <span className={project.procurerRegulator ? "text-ink-2" : "text-ink-4"}>
                              {project.procurerRegulator ?? t("未披露", "Undisclosed")}
                            </span>
                          </div>
                        </td>

                        <td className="max-w-[260px] px-4 py-3.5 text-ui-caption">
                          <div className="text-ink-2">
                            {project.nextMilestone ?? <span className="text-ink-4">{t("下一节点未披露", "Next milestone undisclosed")}</span>}
                          </div>
                          <div className="num mt-1 text-ui-caption-md text-ink-4">
                            {t(`最后核验：${project.verifiedAt}`, `Verified: ${project.verifiedAt}`)}
                          </div>
                          <div className="mt-2">
                            <EvidenceLinks project={project} t={t} />
                          </div>
                          <div className="mt-2">
                            <CopyBriefButton project={project} t={t} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile card list */}
          <div className="mt-4 space-y-3 lg:hidden">
            {data.projects.map((project) => (
              <ProjectMobileCard
                key={project.slug}
                project={project}
                expanded={expandedSlug === project.slug}
                onToggle={() => {
                  const next = expandedSlug === project.slug ? null : project.slug;
                  setExpandedSlug(next);
                  if (next) reportClick(trackerClickTarget("expand", project.slug));
                }}
                t={t}
              />
            ))}
          </div>
        </>
      )}

      {/* Agent / API discovery footer */}
      <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 rounded-panel border border-line-soft bg-surface px-4 py-3 text-ui-caption text-ink-3">
        <span>
          {t(
            "本表数据同步开放给公开 JSON 接口、Agent Markdown 与 MCP 工具，欢迎在核验原始出处后引用。",
            "Available via public JSON API, Agent Markdown, and MCP tools. Always verify material facts against the linked primary sources.",
          )}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <a href="/api/tracker/projects" className="font-medium text-accent hover:text-accent-ink">
            JSON API
          </a>
          <a href="/api/v1/agent/projects" className="font-medium text-accent hover:text-accent-ink">
            Agent Markdown
          </a>
          <Link to="/agent" className="font-medium text-accent hover:text-accent-ink">
            {t("MCP 接入说明", "MCP Guide")}
          </Link>
        </div>
      </footer>
    </div>
  );
}
