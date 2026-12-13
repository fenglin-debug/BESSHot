// One report in a feed. Desktop (≥ 700px): a two-column card beside the time rail (left: meta, title,
// summary, collapsed related coverage; right: fixed 168px normalized tag column). Phones: a compact row
// with tags wrapping cleanly below. The card is a link as a whole, so addresses in its text read short.
import { lazy, memo, Suspense, useCallback, useState } from "react";
import { useLocation } from "react-router";
import { shortAddresses } from "@aihot/contracts/addresses";
import { CardTags, CardThumbnail } from "./CardTags";
import { IntentLink } from "../../components/ui/IntentLink";
import type { CoverageReport, GroupInfo, FeedItemSummary, TimelineCard, TimelineFilters } from "@aihot/contracts/site";
import { ITEM_COPY } from "@aihot/site";
import { ENGLISH } from "@aihot/contracts/english";
import { SameEventBadge, SelectedBadge } from "../../components/ui/Badge";
import { MenuItem } from "../../components/ui/Menu";
import { Collapse } from "../../components/ui/Presence";
import { IconChevronDown, IconCopy, IconDownload, IconImage, IconShare } from "../../components/icons";
import { beijingTime } from "@aihot/contracts/time";
import { MediaThumbs, SourceLine, StarButton, readTone } from "./parts";
import { GroupButton, GroupSources } from "./ReadingGroup";
import { QuotedLine } from "../item/QuotedPost";
import { rememberPreview } from "../item/preview";
import { Toast, useToast } from "../item/ItemChrome";
import { inWeChat, ShareMenu } from "../item/ReaderTools";
import { copyText } from "../../lib/clipboard";
import { reportClick } from "../../lib/clicks";
import { siteUrl } from "../../lib/seo";
import { webModules } from "../../site-modules";
import { Link } from "../../lib/link";
import { localizePath, pagePath, useLocale, useT } from "../../lib/i18n";

const PosterSheet = lazy(() => import("../item/PosterSheet"));

export interface FeedItemProps {
  item: FeedItemSummary;
  group?: GroupInfo | null;
  coverage?: TimelineCard["coverage"];
  filters?: TimelineFilters;
  read?: boolean;
  onOpen?: (id: string) => void;
  /** Kept for caller compatibility; cards now render normalized bottom tags. */
  showTags?: boolean;
  /** Tags that belong to a topic page. */
  tagTopics?: Record<string, string>;
  /** Current topic page's slug. */
  currentTopicSlug?: string;
  /** The time the item sits at in its list; phones show it in the source line (desktop: on the rail). */
  at?: string;
  /** Compact headline stream mode (/all default): hides summary until expanded in place. */
  compact?: boolean;
  thumbnailUrl?: string;
}

export const FeedItem = memo(function FeedItem({ item, group, coverage, filters, read = false, onOpen, at, compact = false, thumbnailUrl }: FeedItemProps) {
  const t = useT();
  const locale = useLocale();
  const { pathname } = useLocation();
  const [shareOpen, setShareOpen] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [posterRequested, setPosterRequested] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [toastMounted, setToastMounted] = useState(false);
  const [toast, setToast] = useToast();
  const notify = useCallback((text: string, problem = false) => {
    setToastMounted(true);
    setToast(text, problem);
  }, [setToast]);
  const closePoster = useCallback(() => setPosterOpen(false), []);
  const openPoster = () => {
    reportClick("share:item-poster-open");
    setPosterRequested(true);
    setPosterOpen(true);
  };
  const copyLink = async () => {
    try {
      await copyText(`${item.title}\n${siteUrl()}${localizePath(`/items/${item.id}`, locale)}`);
      reportClick("share:item-copy");
      notify(t("链接已复制", "Link copied"));
    } catch {
      notify(t("复制失败", "Couldn't copy"), true);
    }
  };
  const copyMarkdown = async () => {
    try {
      const res = await fetch(`/items/${item.id}/markdown`);
      if (!res.ok) throw new Error(String(res.status));
      await copyText(await res.text());
      notify(t("Markdown 已复制", "Markdown copied"));
    } catch {
      notify(t("复制失败，请在浏览器中打开后导出", "Couldn't copy. Open this page in a browser to export it."), true);
    }
  };
  const isX = !coverage && item.channel === "x" && !!item.x;
  const ProjectAction = webModules().find((module) => module.projectLead)?.projectLead;
  const comment = item.reason?.trim();
  const open = () => {
    rememberPreview(item);
    onOpen?.(item.id);
  };
  const showSources = !!group && (group.additionalSourceCount > 0 || group.reportCount > 1);
  const hasCoverageReports = !!coverage && coverage.reports.length > 0;
  const otherCoverageSources = coverage ? Math.max(0, coverage.sources.length - 1) : 0;
  const coverageLabel = otherCoverageSources > 0
    ? t(`另外 ${otherCoverageSources} 家也报道了`, `Also covered by ${otherCoverageSources} other ${otherCoverageSources === 1 ? "source" : "sources"}`)
    : t(`另外 ${coverage?.reports.length ?? 0} 篇相关报道`, `${coverage?.reports.length ?? 0} more related reports`);

  const relatedReports = item.relatedReports ?? [];
  const hasRelatedReports = relatedReports.length > 0;
  const distinctRelatedSources = new Set(relatedReports.map((r) => r.source.name).filter((n) => n !== item.source.name)).size;
  const relatedLabel = distinctRelatedSources > 0
    ? t(`另外 ${distinctRelatedSources} 家也报道了`, `Also covered by ${distinctRelatedSources} other ${distinctRelatedSources === 1 ? "source" : "sources"}`)
    : t(`另外 ${relatedReports.length} 篇相关报道`, `${relatedReports.length} more reports`);

  const tagBase = pagePath(pathname) === "/all" ? "/all" : "/";
  const canExpand = compact && (Boolean(item.summary) || hasRelatedReports || hasCoverageReports);

  const coverageRow = (report: CoverageReport) => (
    <li key={report.id} className="flex items-baseline gap-2 py-1.5 text-ui-label">
      <span className="w-[108px] shrink-0 truncate text-ink-4">{report.source.name}</span>
      <span className="min-w-0 flex-1">
        <IntentLink viewTransition to={"/items/" + report.id} onClick={() => onOpen?.(report.id)} className="text-ink-2 transition-colors hover:text-accent">
          {report.title}
        </IntentLink>
        {report.scope && <span className="ml-2 text-ui-caption text-ink-3">{report.scope[locale]}</span>}
        {ProjectAction && report.project && <span className="ml-2"><ProjectAction project={report.project} itemId={report.id} /></span>}
      </span>
    </li>
  );

  return (
    <article
      className={`group/card relative min-w-0 lg:card lg:card-hover lg:px-[18px] ${compact ? "lg:py-[12px]" : "lg:py-[14px]"}${shareOpen ? " z-30" : ""}`}
      data-item-id={item.id}
      onClick={canExpand ? (e) => {
        if ((e.target as HTMLElement).closest("a,button")) return;
        setExpanded((v) => !v);
      } : undefined}
    >
      <div className="flex items-start gap-5">
        {/* Left column: source meta + lightweight actions, title, summary, collapsed related coverage */}
        <div className="w-full min-w-0 flex-1">
          <header className="flex min-h-[22px] items-center gap-1.5 text-ui-caption-lg leading-[18px] text-ink-4 lg:min-h-[20px] lg:gap-2">
            <SourceLine item={item} className="text-ink-4" />
            {at && (
              <time dateTime={at} className="mono shrink-0 text-ui-caption lg:hidden">
                · {beijingTime(at)}
              </time>
            )}
            {item.selected && (
              <span className="hidden lg:inline-flex">
                {item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}
              </span>
            )}
            <span className={`ml-auto flex shrink-0 items-center gap-0.5 pl-2 transition-opacity lg:gap-1 ${shareOpen ? "opacity-100" : "lg:opacity-65 lg:group-hover/card:opacity-100 lg:focus-within:opacity-100"}`}>
              {ProjectAction && item.project && (
                <span className="relative z-10 mr-1"><ProjectAction project={item.project} itemId={item.id} /></span>
              )}
              <span className="-my-[11px] inline-flex lg:-my-1">
                <StarButton item={item} className="size-11 lg:size-[26px] lg:touch:before:absolute lg:touch:before:-inset-[9px] lg:touch:before:content-['']" />
              </span>
              <span className="-my-[11px] -mr-3 inline-flex lg:-my-1 lg:mr-0">
                <ShareMenu
                  label={t("分享", "Share")}
                  placement="down"
                  stopPropagation
                  onOpenChange={setShareOpen}
                  trigger={<IconShare size={15} />}
                  triggerClassName="relative z-10 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-4 transition-colors press hover:bg-bg-sunk hover:text-ink-2 lg:size-[26px]"
                  openClassName="bg-accent-soft text-accent"
                >
                  {(close) => (
                    <>
                      <MenuItem
                        icon={<IconImage size={15} />}
                        onSelect={() => {
                          close();
                          openPoster();
                        }}
                      >
                        {t("生成分享海报", "Share as image")}
                      </MenuItem>
                      <MenuItem
                        icon={<IconCopy size={15} />}
                        onSelect={() => {
                          close();
                          void copyLink();
                        }}
                      >
                        {t("复制链接", "Copy link")}
                      </MenuItem>
                      {inWeChat() ? (
                        <MenuItem
                          icon={<IconDownload size={15} />}
                          onSelect={() => {
                            close();
                            void copyMarkdown();
                          }}
                        >
                          {t("复制 Markdown", "Copy as Markdown")}
                        </MenuItem>
                      ) : (
                        <MenuItem
                          icon={<IconDownload size={15} />}
                          href={`/items/${item.id}/markdown`}
                          download
                          onSelect={close}
                        >
                          {t("导出 Markdown", "Export as Markdown")}
                        </MenuItem>
                      )}
                    </>
                  )}
                </ShareMenu>
              </span>
            </span>
          </header>

          {isX ? (
            item.summary ? <p className={`mt-1.5 whitespace-pre-line text-ui-body leading-[1.7] line-clamp-5 lg:mt-1.5 lg:line-clamp-4 ${readTone(read, "text-ink")}`}>
              <IntentLink viewTransition to={`/items/${item.id}`} onClick={open} className={compact ? "hover:text-accent" : "after:absolute after:inset-0 after:content-['']"}>
                {shortAddresses(item.summary)}
              </IntentLink>
            </p> : <IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={t(`查看 ${item.x!.authorName} 的帖子`, `View ${item.x!.authorName}'s post`)} className="absolute inset-0" />
          ) : (
            <>
              <div className="mt-1 flex items-start gap-1.5 lg:mt-1.5">
                <h3 className={`min-w-0 flex-1 line-clamp-2 text-ui-subheading-sm font-[650] leading-[1.45] lg:line-clamp-none lg:leading-[1.5] ${readTone(read, "text-ink")}`}>
                  <IntentLink viewTransition to={`/items/${item.id}`} onClick={open} className={compact ? "transition-colors hover:text-accent" : "after:absolute after:inset-0 after:content-['']"}>
                    {coverage?.title ?? item.title}
                  </IntentLink>
                </h3>
                {canExpand && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={expanded ? t("收起摘要", "Collapse summary") : t("展开摘要", "Expand summary")}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setExpanded((v) => !v);
                    }}
                    className="relative z-10 mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-control text-ink-4 transition-colors hover:bg-bg-sunk hover:text-ink"
                  >
                    <IconChevronDown size={14} className={`turn ${expanded ? "rotate-180" : ""}`} />
                  </button>
                )}
              </div>
              {compact ? (
                <Collapse open={expanded}>
                  {item.summary && <p className="mt-1.5 line-clamp-3 text-ui-body-sm leading-[1.7] text-ink-3">{shortAddresses(item.summary)}</p>}
                </Collapse>
              ) : (
                item.summary && <p className="mt-1 line-clamp-2 text-ui-body-sm-plus leading-[1.65] text-ink-3 lg:mt-1.5 lg:line-clamp-3 lg:text-ui-body-sm lg:leading-[1.7]">{shortAddresses(item.summary)}</p>
              )}
            </>
          )}

          {isX && item.x!.media.length > 0 && <MediaThumbs media={item.x!.media} className="mt-2" />}
          {isX && item.x!.quoted?.text && <QuotedLine quoted={item.x!.quoted} />}

          {hasRelatedReports && (!compact || expanded) && (
            <div className="relative z-10 mt-2">
              <button
                type="button"
                aria-expanded={relatedOpen}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setRelatedOpen((v) => !v);
                }}
                className="inline-flex items-center gap-0.5 text-ui-caption-lg text-ink-4 transition-colors hover:text-accent"
              >
                {relatedLabel}
                <IconChevronDown size={13} className={`turn ${relatedOpen ? "rotate-180" : ""}`} />
              </button>
              <Collapse open={relatedOpen}>
                <div className="mt-2 rounded-control bg-well px-3 py-2">
                  <ul aria-label={t("同事件其他报道", "Other coverage")} className="divide-y divide-line-soft">
                    {relatedReports.map((r) => (
                      <li key={r.id} className="flex items-baseline gap-2 py-1.5 text-ui-label">
                        <span className="w-[108px] shrink-0 truncate text-ink-4">{r.source.name}</span>
                        <IntentLink viewTransition to={`/items/${r.id}`} onClick={() => onOpen?.(r.id)} className="min-w-0 flex-1 truncate text-ink-2 transition-colors hover:text-accent">
                          {r.title}
                        </IntentLink>
                      </li>
                    ))}
                  </ul>
                </div>
              </Collapse>
            </div>
          )}

          {item.sameEvent && (
            <p className="relative z-10 mt-1.5 line-clamp-1 text-ui-caption-lg text-ink-4">
              {t("同一件事，精选收录的是", "Same story in Top Picks: ")}
              <Link viewTransition to={`/items/${item.sameEvent.id}`} className="text-ink-3 transition-colors hover:text-accent">
                {t(`《${item.sameEvent.title}》`, `“${item.sameEvent.title}”`)}
              </Link>
            </p>
          )}

          {hasCoverageReports && (
            <div className="relative z-10 mt-2">
              <button
                type="button"
                aria-expanded={coverageOpen}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCoverageOpen((v) => !v);
                }}
                className="inline-flex items-center gap-0.5 text-ui-caption-lg text-ink-4 transition-colors hover:text-accent"
              >
                {coverageLabel}
                <IconChevronDown size={13} className={`turn ${coverageOpen ? "rotate-180" : ""}`} />
              </button>
              <Collapse open={coverageOpen}>
                <div className="mt-2 rounded-control bg-well px-3 py-2">
                  <ul aria-label={t("同一事件的分项报道", "Related coverage")} className="divide-y divide-line-soft">
                    {coverage!.reports.map(coverageRow)}
                  </ul>
                </div>
              </Collapse>
            </div>
          )}

          {group && showSources && (
            <div className="mt-2 hidden lg:block">
              <GroupSources group={group} filters={filters} parentId={item.id} />
            </div>
          )}

          {comment && (!compact || expanded) && <p aria-label={t(ITEM_COPY.reasonLabel, ENGLISH?.reasonLabel ?? "Industry note")} className="mt-2 border-l-2 border-accent/35 pl-2 text-ui-label leading-relaxed text-note">{comment}</p>}
          {/* Phones: duplicate reports open in a sheet. */}
          {group && showSources && <GroupButton group={group} filters={filters} parentId={item.id} />}
          <CardTags input={{ ...item, title: item.title, region: item.region ?? null }} base={tagBase} compact={compact && !expanded} />
        </div>

        <CardThumbnail thumbnailUrl={thumbnailUrl} />
      </div>

      {posterRequested && (
        <Suspense fallback={null}>
          <PosterSheet id={item.id} title={item.title} open={posterOpen} onClose={closePoster} />
        </Suspense>
      )}
      {toastMounted && <Toast text={toast} />}
    </article>
  );
});
