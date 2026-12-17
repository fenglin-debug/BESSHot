import { regionFilterLabel } from "@aihot/contracts/taxonomy";
import type { HotStripEntry } from "@aihot/contracts/site";
import { IconArrowRight } from "../../components/icons";
import { hotInNav } from "../../components/shell/nav";
import { Link } from "../../lib/link";
import { useLocale, useT } from "../../lib/i18n";

// As on the original list: the top three in the ranking colours at the heaviest weight.
const RANK_COLOR = ["text-ui-body font-black text-rank-1", "text-ui-body font-black text-rank-2", "text-ui-body font-black text-rank-3"];

function hrefOf(e: HotStripEntry): string {
  return e.storyPublicId ? `/story/${e.storyPublicId}` : e.itemId ? `/items/${e.itemId}` : "/hot";
}

export function HotTopics({ entries }: { entries: HotStripEntry[] }) {
  const t = useT();
  const locale = useLocale();
  if (entries.length === 0) return null;
  return (
    <section
      aria-labelledby="hot-topics"
      className="card relative mb-4 overflow-hidden bg-[radial-gradient(120%_90%_at_100%_0%,var(--hot-soft),transparent_55%)] px-3.5 pb-1 pt-2.5 lg:mb-6 lg:px-5 lg:pb-2 lg:pt-3.5"
    >
      <div className="flex items-center justify-between lg:mb-1">
        <h2 id="hot-topics" className="flex items-center gap-2 text-ui-body-sm font-semibold text-ink">
          <span className="live-dot text-hot" aria-hidden="true" />
          {t("当前热点", "Trending now")}
        </h2>
        {hotInNav && (
          <Link to="/hot" className="group -my-2.5 -mr-1.5 inline-flex h-11 items-center gap-1 px-1.5 text-ui-caption-lg text-ink-3 transition-colors hover:text-accent lg:my-0 lg:mr-0 lg:h-auto lg:px-0 touch:h-11">
            {t("完整榜单", "Full list")} <IconArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
      <ol>
        {entries.slice(0, 5).map((e, i) => (
          <li key={e.storyPublicId ?? e.itemId ?? e.rank} className={i >= 3 ? "max-sm:hidden" : undefined}>
            <Link viewTransition
              to={hrefOf(e)}
              className="group -mx-2 grid min-h-11 sm:min-h-0 touch:min-h-11 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-tile px-2 py-1.5 transition-colors hover:bg-bg-sunk/70 active:bg-bg-sunk sm:gap-x-4 sm:py-2 dark:hover:bg-bg-muted/40"
            >
              <span className={`num text-center leading-none ${RANK_COLOR[i] ?? "text-ui-body-sm font-bold text-rank-rest"}`}>{e.rank}</span>
              <span className="truncate text-ui-body-sm-plus font-semibold leading-[1.5] text-ink transition-colors group-hover:text-accent lg:text-ui-body-sm">{e.title}</span>
              {e.regions?.[0] && (
                <span className="justify-self-end whitespace-nowrap rounded-mark bg-well px-1.5 text-ui-caption-sm font-medium text-ink-3">{regionFilterLabel(e.regions[0], locale)}</span>
              )}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
