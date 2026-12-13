// Exact programme identifiers for batch announcements that can be reported as independent awards.
export const TENDER_COVERAGE: ReadonlyArray<{
  key: string;
  programme: string;
  batch: string;
  context: string;
  excludedHeadline?: string;
  relatedCompositeHeadline?: string;
  overviewHeadline?: RegExp;
  crossRound?: { matches: RegExp; label: { zh: string; en: string } };
}> = [
  {
    key: "nsw-ldes-9",
    programme: "新南威尔士|新州|New South Wales|(^|[^a-z])NSW([^a-z]|$)",
    batch: "第[[:space:]]*(?:[八8][[:space:]]*[、和及/][[:space:]]*)?[九9][[:space:]]*轮|[Tt]enders?[ -]*(rounds?[ -]*)?(?:8[[:space:]]*([/&]|and)[[:space:]]*([Tt]ender[ -]*)?)?9([^0-9]|$)|[Rr]ounds?[ -]*(?:8[[:space:]]*([/&]|and)[[:space:]]*)?9([^0-9]|$)",
    context: "长时储能|长时电力储能|long[- ]duration|(^|[^a-z])LDES([^a-z]|$)",
    excludedHeadline: "容量投资计划|Capacity Investment Scheme|(^|[^a-z])CIS([^a-z]|$)",
    relatedCompositeHeadline: "Edify|12[.]3[[:space:]]*GWh|12,?302[[:space:]]*MWh",
    overviewHeadline: /12\.3\s*GWh|12,?302\s*MWh/i,
    crossRound: {
      matches: /第\s*[八8]\s*[、和及轮]|\b(?:tenders?|rounds?)\s*8\b/i,
      label: { zh: "涉及第 8、9 轮", en: "Covers rounds 8 and 9" },
    },
  },
  {
    key: "de-grid-12400",
    programme: "德国|Germany|German|50Hertz|Amprion|TransnetBW",
    batch: "12[.]4[[:space:]]*GW|12,?400[[:space:]]*MW",
    context: "并网|接网|电网接入|grid connection|interconnection",
    overviewHeadline: /12[.]4\s*GW|12,?400\s*MW/i,
  },
  {
    key: "brazil-storage-auction",
    programme: "巴西|Brazil",
    batch: "容量(储备)?(拍卖|招标)|储能(拍卖|招标)|capacity( reserve)? auction|storage auction|leilão|(^|[^a-z])LRCAP([^a-z]|$)",
    overviewHeadline: /第\s*[二2]\s*轮|second (round|auction)|824(?:\.24)?\s*MW/i,
    context: "储能|电池|storage|batter(y|ies)|armazenamento",
  },
];

/** Explicit cross-day coverage identities. Do not fold independent project milestones merely because numbers match. */
export function crossDayCoverageKey(input: { title: string; summary?: string | null; originalTitle?: string | null; body?: string | null; day: string }): string | null {
  const text = [input.title, input.originalTitle, input.summary, input.body?.slice(0, 2500)].filter(Boolean).join(" ");
  const heading = [input.title, input.originalTitle].filter(Boolean).join(" ");
  const milestone = /开工|投运|正式运营|融资关闭|签署EPC|financial close|commissioned|groundbreaking|begins construction/i;
  if (milestone.test(heading)) return null;
  const nsw = /新南威尔士|新州|New South Wales|\bNSW\b/i;
  const round9 = /第\s*(?:[八8]\s*[、和及/]\s*)?[九9]\s*轮|\b(?:tenders?|rounds?)\s*(?:[8]\s*(?:and|[&/])\s*(?:tender\s*)?)?9\b/i;
  const ldes = /长时|long[- ]duration|\bLDES\b|LTESA/i;
  const cis = /容量投资计划|capacity investment scheme|\bCIS\b/i;
  if (nsw.test(text) && round9.test(text) && ldes.test(text) && !cis.test(heading) && (nsw.test(heading) || /Goonumbla|Edify|FRV/i.test(heading))) return "nsw-ldes-9";
  const german = /德国|Germany|German|50Hertz|Amprion|TransnetBW/i;
  const capacity = /(?:12[.]4\s*GW|12,?400\s*MW)(?!h|[0-9])/i;
  const connection = /并网|接网|电网接入|grid connection|interconnection/i;
  // This is a matched report/snapshot, not a permanent identity for similar totals in future periods.
  if (german.test(text) && capacity.test(text) && connection.test(text) && (capacity.test(heading) || german.test(heading) && connection.test(heading)) && !/新开工|新投运|新增获批|新签|newly commissioned/i.test(heading))
    return "de-grid-12400:" + input.day.slice(0, 7);
  return null;
}
export const coverageBatchKey = (event: string | null): string | null => event?.split(":")[0] ?? null;
