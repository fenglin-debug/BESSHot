import { extractCardTags, type CardTagInput } from "@aihot/contracts/card-tags";
import { normalizeCountry, normalizeRegionFilter, isRegionFilterKey, REGIONS } from "@aihot/contracts/taxonomy";
import { useSearchParams } from "react-router";
import { feedListPath } from "../../lib/seo";
import { Link } from "../../lib/link";
import { useLocale, useT } from "../../lib/i18n";

const pill = "inline-flex h-6 items-center whitespace-nowrap rounded-full border border-line-soft bg-well px-2.5 text-ui-caption leading-none text-ink-3 transition-colors dark:border-white/[0.12] dark:bg-white/[0.06] hover:text-ink hover:border-line-strong";

export function CardTags({ input, base = "/", compact = false, report = false }: { input: CardTagInput; base?: string; compact?: boolean; report?: boolean }) {
  const locale = useLocale();
  const t = useT();
  const [params] = useSearchParams();
  const context = !report && (base === "/all" || base === "/") ? params : new URLSearchParams();
  return <div aria-label={t("标签", "Tags")} className={`relative z-10 flex flex-wrap items-center justify-start gap-[6px] ${compact ? "mt-1.5" : report ? "mt-2" : "mt-2.5"}`}>
    {extractCardTags(input, locale).map((ct) => {
      const region = ct.kind === "market" && isRegionFilterKey(ct.region) ? ct.region : null;
      if (ct.kind === "market" && (!region || ct.region === REGIONS.GLOBAL)) return <span key={ct.tag} data-region={ct.region ?? ""} className={pill}>{ct.label}</span>;
      const active = ct.kind === "market" ? context.get("region") === region
        : ct.category ? context.get("category") === ct.category : context.get("tag") === ct.tag;
      const patch = ct.kind === "market"
        ? { region, tag: (normalizeCountry(context.get("tag")) || normalizeRegionFilter(context.get("tag"))) ? null : context.get("tag") }
        : ct.category ? { category: active ? null : ct.category } : { tag: active ? null : ct.tag };
      const to = feedListPath(base === "/all" ? "/all" : "/", context, patch);
      return <Link key={ct.tag} to={to} rel="nofollow" onClick={(e) => e.stopPropagation()}
        data-region={ct.kind === "market" ? region ?? "" : undefined} className={pill} aria-current={active ? "true" : undefined}>
        {ct.label}
      </Link>;
    })}
  </div>;
}
export function CardThumbnail({ thumbnailUrl }: { thumbnailUrl?: string }) {
  if (!thumbnailUrl?.trim()) return null;
  return <div className="w-[160px] shrink-0 aspect-[16/10] overflow-hidden rounded-[6px]"><img src={thumbnailUrl} alt="" className="size-full object-cover" loading="lazy" /></div>;
}
