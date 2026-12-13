import { crossDayCoverageKey, TENDER_COVERAGE, coverageBatchKey } from "@aihot/industry/coverage";
// Same-day multi-source event deduplication shared by /all and /daily.
// Merges articles on the same Beijing day that share a fact, a tender batch, or high entity + numeric overlap.

export interface DedupCandidate {
  id: string;
  day: string | null;
  title: string;
  summary?: string | null;
  originalTitle?: string | null;
  coverageKey?: string | null;
  sourceName: string;
  factId?: number | null;
  score?: number | null;
  selected?: boolean;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "over", "under", "will", "has", "have",
  "are", "was", "were", "new", "its", "per", "via", "more", "than", "after", "before", "about", "first",
  "energy", "storage", "battery", "batteries", "bess", "power", "grid", "solar", "wind", "project", "projects",
  "system", "systems", "plant", "plants", "utility", "scale", "commercial", "industrial", "clean", "renewable",
  "australia", "australian", "europe", "european", "china", "chinese", "usa", "united", "states", "global",
  "market", "tender", "tenders", "auction", "round", "deal", "contract", "agreement", "company", "group",
  "news", "magazine", "media", "report", "reports", "announces", "announced", "launches", "launched",
  "launches", "secures", "secured", "wins", "awarded", "signs", "signed", "plans", "planned", "builds",
  "mwh", "gwh", "kwh", "mwac", "mwdc", "gwac", "gwdc",
]);

const DISTINCTIVE_ZH_PATTERNS = [
  "湖州", "熔盐", "储热", "尼加拉瓜", "新南威尔士", "新州", "昆士兰", "南澳", "西澳",
  "维多利亚", "马哈拉施特拉", "阿布扎比", "迪拜", "沙特", "巴西", "智利", "德国", "英国",
  "意大利", "西班牙", "法国", "韩国", "日本", "印度", "南非", "宁德时代", "比亚迪", "阳光电源",
  "海辰", "亿纬", "远景", "中车", "阿特斯", "晶科", "天合", "固德威", "华为", "特斯拉",
];

/** Extract normalized capacity numbers in MW or MWh (e.g. 1.2 GWh -> "mwh:1200", 8 MW -> "mw:8"). */
function extractCapacitySignatures(text: string): Set<string> {
  const out = new Set<string>();
  const re = /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(GWh|MWh|GW|MW)\b/gi;
  for (const m of text.matchAll(re)) {
    const val = Number.parseFloat(m[1]!.replace(/,/g, ""));
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = m[2]!.toLowerCase();
    if (unit === "gwh") out.add(`mwh:${Math.round(val * 1000)}`);
    else if (unit === "mwh") out.add(`mwh:${Math.round(val)}`);
    else if (unit === "gw") out.add(`mw:${Math.round(val * 1000)}`);
    else if (unit === "mw") out.add(`mw:${Math.round(val)}`);
  }
  return out;
}

/** Extract distinctive proper-noun / entity tokens from title (and brief lead). */
function extractEntities(title: string): Set<string> {
  const out = new Set<string>();
  const ascii = title.match(/\b[A-Za-z][A-Za-z0-9-]{2,}\b/g) ?? [];
  for (const raw of ascii) {
    const low = raw.toLowerCase();
    if (!STOP_WORDS.has(low)) out.add(low);
  }
  for (const zh of DISTINCTIVE_ZH_PATTERNS) {
    if (title.includes(zh)) out.add(zh);
  }
  return out;
}

function shareCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n += 1;
  return n;
}

interface PreparedCandidate {
  item: DedupCandidate;
  entities: Set<string>;
  caps: Set<string>;
  eventKey: string | null;
}

function competingIdentity(a: PreparedCandidate, b: PreparedCandidate): boolean {
  if (a.item.factId && a.item.factId === b.item.factId) return false;
  if (a.eventKey && a.eventKey === b.eventKey) return false;
  return Boolean(a.item.factId && b.item.factId || a.eventKey && b.eventKey);
}

function sameEvent(a: PreparedCandidate, b: PreparedCandidate): boolean {
  if (a.item.factId && b.item.factId && a.item.factId === b.item.factId) return true;
  if (a.eventKey && b.eventKey && a.eventKey === b.eventKey) return true;
  if (!a.item.day || a.item.day !== b.item.day || competingIdentity(a, b)) return false;
  const round8Only = (e: typeof a) => /(?:第\s*[八8]\s*轮|\b(?:tenders?|rounds?)\s*8\b)/i.test(e.item.title) && e.eventKey !== "nsw-ldes-9";
  if (a.eventKey === "nsw-ldes-9" && round8Only(b) || b.eventKey === "nsw-ldes-9" && round8Only(a)) return false;
  const sharedEntities = shareCount(a.entities, b.entities);
  const sharedCaps = shareCount(a.caps, b.caps);
  if (sharedEntities >= 2) return true;
  if (sharedEntities >= 1 && sharedCaps >= 1) return true;
  return false;
}

export interface DedupCluster<T> {
  primary: T;
  related: T[];
}

/**
 * Group same-day duplicate reports into clusters. Keeps list order by primary item's first appearance,
 * promoting selected / higher-scored item as primary within each cluster.
 */
export function clusterSameDayEvents<T>(items: readonly T[], toCandidate: (item: T) => DedupCandidate): DedupCluster<T>[] {
  const prepared = items.map((raw) => {
    const item = toCandidate(raw);
    const combined = `${item.title} ${item.summary ?? ""}`;
    return {
      raw,
      item,
      entities: extractEntities(item.title),
      caps: extractCapacitySignatures(combined),
      eventKey: item.coverageKey ?? (item.day ? crossDayCoverageKey({ ...item, day: item.day }) : null),
    };
  });

  const clusters: Array<typeof prepared> = [];
  for (const entry of prepared) {
    const match = clusters.find((cluster) =>
      cluster.every(existing => !competingIdentity(existing, entry)) && cluster.some(existing => sameEvent(existing, entry)));
    if (match) match.push(entry);
    else clusters.push([entry]);
  }

  return clusters.map((group) => {
    if (group.length === 1) return { primary: group[0]!.raw, related: [] };
    // Prefer selected item, then higher score, then earlier in the list.
    const sorted = [...group].sort((a, b) => {
      const overview = (e: typeof a) => Number(Boolean(TENDER_COVERAGE.find(r => r.key === coverageBatchKey(e.eventKey))?.overviewHeadline?.test(e.item.title)));
      const hasScaleTariff = (e: typeof a) => Number(/\d\s*(?:MW|GW|MWh|GWh)/i.test(e.item.title+" "+(e.item.summary ?? "")) && /电价|出清价|tariff|clearing price/i.test(e.item.title+" "+(e.item.summary ?? "")));
      return overview(b) - overview(a) || hasScaleTariff(b) - hasScaleTariff(a) || Number(Boolean(b.item.selected)) - Number(Boolean(a.item.selected))
      || (b.item.score ?? -1) - (a.item.score ?? -1);
    });
    return {
      primary: sorted[0]!.raw,
      related: sorted.slice(1).map((x) => x.raw),
    };
  });
}
