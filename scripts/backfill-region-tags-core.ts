// Deterministic project/policy region classifier, tag merger, and audit formatter for historical
// region-tag backfills. Strictly classifies by project location or policy/regulatory jurisdiction
// rather than media outlet country or supplier/developer headquarters.
import { CATEGORY_TAGS, REGION_TAGS } from "@aihot/industry/taxonomy";

export type RegionTag = (typeof REGION_TAGS)[number];

export const REGION_TAG_SET = new Set<string>(REGION_TAGS);
const CATEGORY_TAG_SET = new Set<string>(CATEGORY_TAGS);

/**
 * T1 statutory regulators, TSOs, and single-jurisdiction procurement agencies whose own releases
 * apply to one jurisdiction when the text itself names no explicit geography. Media outlets and
 * global vendors (e.g. Energy-Storage.News, ESS News, pv magazine, PV Tech, Fluence, InfoLink)
 * are intentionally excluded so source country never contaminates classification.
 */
export const OFFICIAL_JURISDICTION_SOURCES: Readonly<Record<string, RegionTag>> = {
  "rss-ofgem": "英国",
  "rss-neso": "英国",
  "rss-eu-dg-energy": "欧洲",
  "rss-ese": "欧洲",
  "web-terna": "欧洲",
  "rss-doe": "美国",
  "rss-ferc": "美国",
  "rss-federal-register": "美国",
  "rss-eia": "美国",
  "rss-acp": "美国",
  "web-nyserda": "美国",
  "rss-arena": "澳大利亚",
  "web-aemo": "澳大利亚",
  "web-asl": "澳大利亚",
  "web-ewec": "中东",
  "web-sppc": "中东",
};

export interface RegionInput {
  articleId?: string;
  sourceId?: string | null;
  url?: string | null;
  title?: string | null;
  originalTitle?: string | null;
  summary?: string | null;
  excerpt?: string | null;
  bodyText?: string | null;
}

export interface RegionClassification {
  regions: RegionTag[];
  basis: "title_summary" | "body" | "official_source" | "unknown";
  crossBorder: boolean;
  matchedSignals: Partial<Record<RegionTag, string[]>>;
}

interface SignalRule {
  label: string;
  pattern: RegExp;
}

// Strip company HQ/nationality modifiers, import-origin phrases, and media outlet names from the
// working copy before matching, so supplier HQ or media country is never mistaken for project/policy location.
const STRIP_PATTERNS: readonly RegExp[] = [
  // Media outlet names that embed a country name (e.g. "pv magazine Australia", "pv magazine USA")
  /\bpv\s+magazine\s+(?:USA|Australia|Europe|Germany|France|Spain|Italy|India|Mexico|Brazil|China|Global)\b/gi,
  /\b(?:Energy-Storage\.News|ESS\s+News|PV\s+Tech|RenewEconomy|Utility\s+Dive|Canary\s+Media|Energy\s+Magazine|InfoLink|New\s+York\s+Times)\b/gi,
  // English HQ / ownership / listing modifiers
  /\b(?:headquartered|based|domiciled|registered|listed)\s+in\s+(?:the\s+)?(?:U\.?S\.?A?\.?|United\s+States|China|Beijing|Shanghai|Shenzhen|Ningde|Hefei|Xiamen|Huizhou|U\.?K\.?|United\s+Kingdom|London|Germany|Munich|Berlin|France|Paris|Italy|Rome|Milan|Spain|Madrid|Netherlands|Amsterdam|Sweden|Stockholm|Norway|Oslo|Australia|Sydney|Melbourne|Brisbane|Perth|U\.?A\.?E\.?|Dubai|Abu\s+Dhabi|Saudi\s+Arabia|Riyadh|Singapore|Tokyo|Seoul)\b/gi,
  /\b(?:New\s+York|London|Frankfurt|Hong\s+Kong|Nasdaq|NYSE|Shanghai|Shenzhen)-listed\b/gi,
  /\b(?:US|U\.S\.|American|China|Chinese|UK|U\.K\.|British|Germany|German|France|French|Italy|Italian|Spain|Spanish|Netherlands|Dutch|Sweden|Swedish|Norway|Norwegian|Denmark|Danish|Finland|Finnish|Swiss|Europe|European|Australia|Australian|Saudi(?:\s+Arabia)?|Emirati|UAE|U\.A\.E\.|Abu\s+Dhabi|Dubai|Singapore|Singaporean|Israel|Israeli|Canada|Canadian|Japan|Japanese|Korea|Korean|India|Indian)-(?:based|headquartered|owned|backed|domiciled)\b/gi,
  /\b(?:US|U\.S\.|American|Chinese|UK|U\.K\.|British|German|French|Italian|Spanish|Dutch|Swedish|Norwegian|Danish|Finnish|Swiss|European|Australian|Saudi|Emirati|Singaporean|Israeli|Canadian|Japanese|Korean|Indian)\s+(?:company|companies|firm|firms|developer|developers|utility|utilities|manufacturer|manufacturers|supplier|suppliers|maker|makers|integrator|integrators|OEMs?|IPPs?|investor|investors|fund|funds|group|giant|startup|start-up|provider|providers|battery(?:\s+(?:maker|manufacturer|supplier|company|firm|giant|cells?|imports?|products?)s?)?|cell(?:\s+(?:maker|manufacturer|supplier|imports?)s?)?|LFP(?:\s+(?:cells?|batteries|imports?))?|energy(?:\s+(?:company|firm|giant|developer|storage\s+(?:developer|integrator|supplier|manufacturer|provider|firm|company))s?)?|storage(?:\s+(?:developer|integrator|supplier|manufacturer|provider|firm|company|maker)s?)?|solar(?:\s+(?:developer|manufacturer|company|firm)s?)?|power(?:\s+(?:company|developer|producer)s?)?)\b/gi,
  // Import-origin phrases (tariffs on imports from China/Asia are the importing jurisdiction's policy, not origin's)
  /\b(?:imported|imports|sourced|shipped|manufactured|made)\s+(?:from|in)\s+(?:China|Southeast\s+Asia|Vietnam|Malaysia|Thailand|Indonesia)\b/gi,
  /\b(?:China|Chinese)-made\b/gi,
  // Chinese HQ / supplier-origin / import-tariff-target phrases
  /(?:总部位于|注册于|来自|源自)(?:美国|中国|英国|德国|法国|意大利|西班牙|荷兰|瑞典|挪威|欧洲|澳大利亚|澳洲|沙特|阿联酋|阿布扎比|迪拜|新加坡|日本|韩国)的?(?:储能|电池|电芯|光伏|新能源|能源|电力|科技)?(?:企业|公司|厂商|开发商|集成商|制造商|供应商|巨头|集团|投资方|机构)?/g,
  /(?:美国|中国|英国|德国|法国|意大利|西班牙|荷兰|瑞典|挪威|欧洲|澳大利亚|澳洲|沙特|阿联酋|阿布扎比|迪拜|新加坡|日本|韩国|中资)(?:本土)?(?:头部|大型|知名)?(?:储能|电池|电芯|光伏|新能源|能源|电力)?(?:厂商|企业|公司|开发商|集成商|制造商|供应商|电池厂|电芯厂|巨头|集团|系统集成商)/g,
  /(?:自中国进口|中国产|中国制造|中国电芯|中国电池产品)/g,
  /对(?:中国|东南亚|越南|泰国|马来西亚|柬埔寨)(?:产|出口的)?(?:储能|电池|电芯|光伏|锂电)?(?:产品|组件|电芯|电池)?(?:加征|征收|实施)?(?:反倾销|反补贴|关税)/g,
];

function sanitizeForRegionMatch(text: string): string {
  let out = text;
  for (const pattern of STRIP_PATTERNS) out = out.replace(pattern, " ");
  return out.replace(/\s+/g, " ").trim();
}

const REGION_RULES: Readonly<Record<RegionTag, readonly SignalRule[]>> = {
  英国: [
    { label: "Ofgem/NESO/DESNZ", pattern: /\b(?:Ofgem|NESO|National\s+Energy\s+System\s+Operator|National\s+Grid\s+ESO|DESNZ)\b/i },
    { label: "GB market", pattern: /\bGB\s+(?:Capacity\s+Market|grid|power|electricity|transmission|BESS|storage|energy|market)\b/ },
    { label: "UK/United Kingdom", pattern: /\b(?:United\s+Kingdom|Great\s+Britain|England|Scotland|Wales|Northern\s+Ireland|North\s+Wales|Cornwall|Yorkshire|Kent|Essex|Norfolk)\b/i },
    { label: "UK acronym", pattern: /\bU\.?K\.?\b/ },
    { label: "UK zh", pattern: /英国|大不列颠|英格兰|苏格兰|威尔士|北爱尔兰/ },
  ],
  欧洲: [
    { label: "EU/TSO agencies", pattern: /\b(?:Terna|MACSE|European\s+Commission|EU\s+DG\s+Energy|DG\s+Energy|ACER|ENTSO-E|REPowerEU|Net-Zero\s+Industry\s+Act|NZIA|EU\s+Battery\s+Regulation|Bundesnetzagentur|BNetzA|Red\s+El[eé]ctrica|TenneT|50Hertz|Amprion|TransnetBW|EirGrid|Fingrid|Svenska\s+kraftn[aä]t|Elia|ADMIE|IPTO|NECP)\b/i },
    { label: "EU acronym", pattern: /\b(?:EU|European\s+Union)\b/ },
    { label: "Europe countries en", pattern: /\b(?:Europe|Germany|Bavaria|Brandenburg|Saxony|Italy|Sicily|Sardinia|Spain|Andalusia|Catalonia|France|Poland|Netherlands|Belgium|Greece|Ireland|Sweden|Finland|Denmark|Norway|Portugal|Austria|Switzerland|Czechia|Czech\s+Republic|Romania|Bulgaria|Hungary|Lithuania|Estonia|Latvia|Croatia|Slovakia|Slovenia|Nordics?|Baltics?|Iberia)\b/i },
    { label: "Europe zh", pattern: /欧洲|欧盟|欧委会|欧陆|德国|意大利|西班牙|法国|波兰|荷兰|比利时|希腊|爱尔兰|瑞典|芬兰|丹麦|挪威|葡萄牙|奥地利|瑞士|捷克|罗马尼亚|保加利亚|匈牙利|立陶宛|爱沙尼亚|拉脱维亚|北欧|波罗的海/ },
  ],
  美国: [
    { label: "US agencies/ISOs", pattern: /\b(?:FERC|NYSERDA|CPUC|ERCOT|CAISO|PJM|MISO|NYISO|ISO-NE|Southwest\s+Power\s+Pool|WECC|NERC|Federal\s+Register|USITC|USTR|Inflation\s+Reduction\s+Act|Index\s+Storage\s+Credit|Section\s+48E|Section\s+45X|48E|45X|FEOC)\b/i },
    { label: "US DOE/EIA/LPO", pattern: /\b(?:U\.?S\.?\s+(?:Department\s+of\s+Energy|DOE|Treasury|EIA|Energy\s+Information\s+Administration)|Department\s+of\s+Energy(?:'s)?\s+(?:Loan\s+Programs\s+Office|LPO|Office\s+of\s+Electricity|Grid\s+Deployment\s+Office)|EIA(?:'s)?\s+(?:Today\s+in\s+Energy|data|report))\b/i },
    { label: "US ITC/IRA", pattern: /\b(?:Investment\s+Tax\s+Credit|(?:standalone|storage|battery|US|U\.S\.|federal|IRA)\s+ITC|ITC\s+(?:rules?|guidance|tax\s+credit|eligibility)|IRA\s+(?:tax|credit|storage|FEOC|incentives?))\b/ },
    { label: "US acronym", pattern: /\b(?:U\.S\.A?\.?|USA|US)\b/ },
    { label: "US states/geo en", pattern: /\b(?:United\s+States|California|Texas|New\s+York\s+(?:State|ISO|grid|storage|procurement|energy)|in\s+New\s+York|Arizona|Nevada|Colorado|New\s+Mexico|Virginia|Massachusetts|Maine|Michigan|Illinois|Ohio|Indiana|Florida|Utah|Oregon|Washington\s+State|Hawaii|Puerto\s+Rico|Pennsylvania|New\s+Jersey|Maryland|North\s+Carolina|South\s+Carolina|Minnesota|Wisconsin|Iowa|Kansas|Oklahoma|Louisiana|Alabama|Tennessee|Montana|Wyoming|Idaho|Connecticut|Georgia\s+Power|Georgia\s+PSC)\b/i },
    { label: "US zh", pattern: /美国|美区|美国能源部|联邦能源监管委员会|纽约州能源研究与发展局|通胀削减法案|加州|加利福尼亚|德州|德克萨斯|纽约州|亚利桑那|内华达|科罗拉多|新墨西哥|弗吉尼亚|马萨诸塞|夏威夷|波多黎各|密歇根|伊利诺伊|宾夕法尼亚|新泽西|北卡罗来纳|南卡罗来纳/ },
  ],
  中东: [
    { label: "ME agencies/schemes", pattern: /\b(?:SPPC|Saudi\s+Power\s+Procurement|EWEC|Emirates\s+Water\s+and\s+Electricity|DEWA|Dubai\s+Electricity|SEWA|Nama\s+Power\s+and\s+Water|OPWP|Kahramaa|Saudi\s+Electricity|QEWC|NEOM|Red\s+Sea\s+Global)\b/i },
    { label: "ME geo en", pattern: /\b(?:Middle\s+East|GCC|Saudi\s+Arabia|Riyadh|Jeddah|U\.?A\.?E\.?|United\s+Arab\s+Emirates|Abu\s+Dhabi|Dubai|Sharjah|Oman|Qatar|Kuwait|Bahrain|Jordan|Israel|Iraq)\b/i },
    { label: "ME zh", pattern: /中东|海合会|海湾地区|沙特阿拉伯|沙特电力采购|沙特|阿联酋水电|阿联酋|阿布扎比|迪拜水电|迪拜|阿曼|卡塔尔|科威特|巴林|约旦|以色列/ },
  ],
  澳大利亚: [
    { label: "AU agencies/schemes", pattern: /\b(?:AEMO|Capacity\s+Investment\s+Scheme|CIS\s+(?:Tender|auction|round|contract|scheme)|LTESA|EnergyCo|FERM|Clean\s+Energy\s+Finance\s+Corporation|CEFC|Clean\s+Energy\s+Council|National\s+Electricity\s+Market|Australia(?:'s)?\s+NEM|Wholesale\s+Electricity\s+Market|SWIS)\b/i },
    { label: "ARENA acronym", pattern: /\bARENA\b/ },
    { label: "AU geo en", pattern: /\b(?:Australia|New\s+South\s+Wales|NSW|Queensland|QLD|South\s+Australia|Western\s+Australia|Tasmania|Northern\s+Territory|Canberra|Melbourne|Sydney|Brisbane|Perth|Adelaide|Pilbara|Gippsland|Hunter\s+Valley|Collie|Eraring|Waratah|Victoria(?:'s)?\s+(?:state|grid|energy|storage|battery|BESS|renewable|auction|tender|government)|Victorian\s+(?:grid|energy|storage|battery|BESS|government|renewable))\b/i },
    { label: "AU zh", pattern: /澳大利亚|澳洲|容量投资计划|新南威尔士|新州|昆士兰|昆州|维多利亚州|维州|南澳|西澳|塔斯马尼亚/ },
  ],
  中国: [
    { label: "CN agencies/grids", pattern: /国家能源局|国家发改委|发改委|工信部|商务部|国家电网|南方电网|中电联/ },
    { label: "CN agencies en", pattern: /\b(?:National\s+Energy\s+Administration|NDRC|State\s+Grid\s+Corporation\s+of\s+China|China\s+Southern\s+Power\s+Grid|MOFCOM)\b/i },
    { label: "CN domestic market/policy zh", pattern: /中国(?:新型)?储能|中国市场|国内(?:独立)?储能|国内招标|国内市场|中国电网|中国出口管制|中国电池出口|中国锂电出口|新型储能行动方案|配储政策/ },
    { label: "CN domestic market/policy en", pattern: /\b(?:in\s+China|across\s+China|China(?:'s)?\s+(?:grid|BESS|energy\s+storage|battery\s+storage|storage\s+(?:market|capacity|installations?|deployments?|policy|tender|auction)|export\s+controls?|ministry|provinces?|power\s+market)|China\s+(?:installs?|adds?|approves?|tightens?|issues?|launches?))\b/i },
    { label: "CN provinces", pattern: /(?:青海|新疆|内蒙古|宁夏|甘肃|广东|江苏|浙江|山东|河北|河南|四川|云南|安徽|湖北|湖南|山西|陕西|广西|贵州|福建|黑龙江|吉林|辽宁)(?:省|自治区)?(?:独立储能|储能|电网|电站|项目|招标|配储|新能源)|\b(?:Qinghai|Xinjiang|Inner\s+Mongolia|Ningxia|Gansu|Guangdong|Jiangsu|Zhejiang|Shandong|Sichuan)\b/i },
  ],
  东南亚: [
    { label: "SEA agencies", pattern: /\b(?:ASEAN|Meralco|PLN|EGAT|Tenaga\s+Nasional|Energy\s+Market\s+Authority|Philippines\s+DOE|Philippine\s+Department\s+of\s+Energy)\b/i },
    { label: "SEA geo en", pattern: /\b(?:Southeast\s+Asia|South-East\s+Asia|Philippines|Philippine|Vietnam|Indonesia|Thailand|Malaysia|Singapore|Cambodia|Laos|Myanmar|Brunei|Luzon|Mindanao|Java|Sumatra)\b/i },
    { label: "SEA zh", pattern: /东南亚|东盟|菲律宾|越南|印度尼西亚|印尼|泰国|马来西亚|新加坡|柬埔寨|老挝/ },
  ],
  拉美: [
    { label: "LATAM agencies", pattern: /\b(?:Coordinador\s+El[eé]ctrico\s+Nacional|ANEEL|Operador\s+Nacional\s+do\s+Sistema|CENACE|CFE|CAMMESA)\b/i },
    { label: "LATAM geo en", pattern: /\b(?:Latin\s+America|South\s+America|LATAM|Chile|Atacama|Antofagasta|Brazil|Mexico|Colombia|Peru|Argentina|Uruguay|Ecuador|Dominican\s+Republic|Panama|Costa\s+Rica)\b/i },
    { label: "LATAM zh", pattern: /拉丁美洲|拉美|南美|智利|阿塔卡马|巴西|墨西哥|哥伦比亚|秘鲁|阿根廷|乌拉圭|厄瓜多尔|多米尼加/ },
  ],
};

// Jurisdictions outside the current REGION_TAGS whitelist: if explicitly named in title/summary
// with no whitelist region matched, we must leave the item untagged rather than falling back to
// an official source's default jurisdiction.
const OUTSIDE_WHITELIST_JURISDICTION =
  /\b(?:Canada|Ontario|Alberta|Quebec|British\s+Columbia|IESO|AESO|India|SECI|NTPC|MNRE|Japan|METI|South\s+Korea|KEPCO|South\s+Africa|Eskom|Morocco|Egypt|Kenya|Nigeria|Uzbekistan|Kazakhstan|Azerbaijan|New\s+Zealand|Transpower|Turkey|T[uü]rkiye|Taiwan)\b|加拿大|安大略|阿尔伯塔|印度|日本|韩国|南非|摩洛哥|埃及|乌兹别克斯坦|哈萨克斯坦|新西兰|土耳其|台湾/i;

function scanRegionText(raw: string | null | undefined): Map<RegionTag, string[]> {
  const hits = new Map<RegionTag, string[]>();
  if (!raw?.trim()) return hits;
  const cleaned = sanitizeForRegionMatch(raw);
  if (!cleaned) return hits;
  for (const region of REGION_TAGS) {
    const matched: string[] = [];
    for (const rule of REGION_RULES[region]) {
      if (rule.pattern.test(cleaned)) matched.push(rule.label);
    }
    if (matched.length > 0) hits.set(region, matched);
  }
  return hits;
}

const BODY_HEAD_CHARS = 1200;

/**
 * Classifies an article's project/policy region(s) deterministically:
 * 1. Primary evidence: title, originalTitle, and summary (weight 3/3/2). All regions with
 *    title/summary evidence (>= 2) are kept, supporting both single-region and cross-border news
 *    while ignoring passing comparisons in body paragraphs.
 * 2. Secondary evidence: opening ~1200 chars of bodyText/excerpt when title/summary name no region.
 *    Requires at least 2 distinct signal matches to avoid incidental mentions.
 * 3. Tertiary fallback: statutory T1 regulator/TSO source IDs only when text names neither a
 *    whitelist region nor an outside-whitelist jurisdiction.
 * 4. Otherwise returns `[]` (`basis: "unknown"`) so unknown/global items stay untagged.
 */
export function classifyArticleRegions(input: RegionInput): RegionClassification {
  const titleHits = scanRegionText(input.title);
  const origHits = scanRegionText(input.originalTitle);
  const summaryHits = scanRegionText(input.summary);

  const titleSummaryScores = new Map<RegionTag, number>();
  const matchedSignals: Partial<Record<RegionTag, string[]>> = {};

  const record = (region: RegionTag, labels: string[], weight: number, bucket: Map<RegionTag, number>, prefix: string) => {
    if (labels.length === 0) return;
    bucket.set(region, (bucket.get(region) ?? 0) + weight * labels.length);
    const existing = matchedSignals[region] ?? [];
    for (const label of labels) {
      const tagged = `${prefix}:${label}`;
      if (!existing.includes(tagged)) existing.push(tagged);
    }
    matchedSignals[region] = existing;
  };

  for (const region of REGION_TAGS) {
    record(region, titleHits.get(region) ?? [], 3, titleSummaryScores, "title");
    record(region, origHits.get(region) ?? [], 3, titleSummaryScores, "orig");
    record(region, summaryHits.get(region) ?? [], 2, titleSummaryScores, "summary");
  }

  const fromTitleSummary = REGION_TAGS.filter((r) => (titleSummaryScores.get(r) ?? 0) >= 2);
  if (fromTitleSummary.length > 0) {
    const keptSignals: Partial<Record<RegionTag, string[]>> = {};
    for (const r of fromTitleSummary) keptSignals[r] = matchedSignals[r];
    return {
      regions: fromTitleSummary,
      basis: "title_summary",
      crossBorder: fromTitleSummary.length > 1,
      matchedSignals: keptSignals,
    };
  }

  // If title/summary explicitly targets an outside-whitelist country (e.g. Canada, India, Uzbekistan),
  // leave untagged rather than picking up incidental references in the body or falling back to source.
  const headText = sanitizeForRegionMatch([input.title, input.originalTitle, input.summary].filter(Boolean).join(" "));
  if (headText && OUTSIDE_WHITELIST_JURISDICTION.test(headText)) {
    return { regions: [], basis: "unknown", crossBorder: false, matchedSignals: {} };
  }

  const bodyHead = (input.bodyText ?? input.excerpt ?? "").slice(0, BODY_HEAD_CHARS);
  const bodyHits = scanRegionText(bodyHead);
  const bodyScores = new Map<RegionTag, number>();
  const bodySignals: Partial<Record<RegionTag, string[]>> = {};
  for (const region of REGION_TAGS) {
    const labels = bodyHits.get(region) ?? [];
    if (labels.length > 0) {
      bodyScores.set(region, labels.length);
      bodySignals[region] = labels.map((l) => `body:${l}`);
    }
  }
  const topBody = Math.max(0, ...bodyScores.values());
  if (topBody >= 2) {
    const fromBody = REGION_TAGS.filter((r) => {
      const score = bodyScores.get(r) ?? 0;
      return score >= 2 && score * 2 >= topBody;
    });
    const keptSignals: Partial<Record<RegionTag, string[]>> = {};
    for (const r of fromBody) keptSignals[r] = bodySignals[r];
    return {
      regions: fromBody,
      basis: "body",
      crossBorder: fromBody.length > 1,
      matchedSignals: keptSignals,
    };
  }

  const fallback = input.sourceId ? OFFICIAL_JURISDICTION_SOURCES[input.sourceId] : undefined;
  if (fallback) {
    return {
      regions: [fallback],
      basis: "official_source",
      crossBorder: false,
      matchedSignals: { [fallback]: [`source:${input.sourceId}`] },
    };
  }

  return { regions: [], basis: "unknown", crossBorder: false, matchedSignals: {} };
}

/**
 * Merges detected region tags into an existing tag list idempotently without discarding existing
 * category, topic, or entity tags. When `replaceExisting` is false (default), items that already
 * have a region tag are left untouched so newly LLM-tagged articles are not overwritten.
 */
export function mergeRegionTags(
  existingTags: readonly string[],
  detectedRegions: readonly RegionTag[],
  opts: { replaceExisting?: boolean } = {},
): { tags: string[]; changed: boolean; skippedExisting: boolean } {
  const existing = [...new Set(existingTags.map((t) => t.trim()).filter(Boolean))];
  const existingRegions = existing.filter((t) => REGION_TAG_SET.has(t));
  if (existingRegions.length > 0 && !opts.replaceExisting) {
    return { tags: existing, changed: false, skippedExisting: true };
  }
  const nonRegions = existing.filter((t) => !REGION_TAG_SET.has(t));
  const categoryIndex = nonRegions.findIndex((t) => CATEGORY_TAG_SET.has(t));
  const orderedNonRegions = categoryIndex > 0
    ? [nonRegions[categoryIndex]!, ...nonRegions.filter((_, i) => i !== categoryIndex)]
    : nonRegions;
  const nextRegions = REGION_TAGS.filter((r) => detectedRegions.includes(r));
  const next = [...orderedNonRegions, ...nextRegions];
  const changed = next.length !== existing.length || next.some((t, i) => t !== existing[i]);
  return { tags: next, changed, skippedExisting: false };
}

export interface AuditRecord {
  articleId: string;
  sourceId: string;
  title: string;
  selected: boolean;
  beforeTags: string[];
  afterTags: string[];
  classification: RegionClassification;
  action: "update" | "unchanged" | "skipped_manual_override" | "skipped_existing_region" | "skipped_no_analysis";
}

export interface AuditSample {
  articleId: string;
  sourceId: string;
  title: string;
  beforeTags: string[];
  afterTags: string[];
  regions: RegionTag[];
  basis: RegionClassification["basis"];
  signals: Partial<Record<RegionTag, string[]>>;
}

export interface RegionBackfillAudit {
  scanned: number;
  updated: number;
  unchanged: number;
  skippedManualOverride: number;
  skippedExistingRegion: number;
  skippedNoAnalysis: number;
  singleRegionCount: number;
  crossBorderCount: number;
  unknownCount: number;
  byBasis: Record<RegionClassification["basis"], number>;
  countsByRegion: Record<RegionTag, number>;
  topicPreview: {
    europe: number;
    usa: number;
    "middle-east": number;
    australia: number;
    interconnection: number;
    usaAndInterconnection: number;
    europeAndInterconnection: number;
  };
  samples: {
    byRegion: Record<RegionTag, AuditSample[]>;
    crossBorder: AuditSample[];
    unknown: AuditSample[];
    officialSourceFallback: AuditSample[];
  };
}

function toSample(r: AuditRecord): AuditSample {
  return {
    articleId: r.articleId,
    sourceId: r.sourceId,
    title: r.title,
    beforeTags: r.beforeTags,
    afterTags: r.afterTags,
    regions: r.classification.regions,
    basis: r.classification.basis,
    signals: r.classification.matchedSignals,
  };
}

export function buildBackfillAudit(records: readonly AuditRecord[], sampleLimit = 5): RegionBackfillAudit {
  const countsByRegion = Object.fromEntries(REGION_TAGS.map((r) => [r, 0])) as Record<RegionTag, number>;
  const byRegionSamples = Object.fromEntries(REGION_TAGS.map((r) => [r, [] as AuditSample[]])) as Record<RegionTag, AuditSample[]>;
  const byBasis: Record<RegionClassification["basis"], number> = {
    title_summary: 0,
    body: 0,
    official_source: 0,
    unknown: 0,
  };
  const crossBorderSamples: AuditSample[] = [];
  const unknownSamples: AuditSample[] = [];
  const officialFallbackSamples: AuditSample[] = [];

  let updated = 0;
  let unchanged = 0;
  let skippedManualOverride = 0;
  let skippedExistingRegion = 0;
  let skippedNoAnalysis = 0;
  let singleRegionCount = 0;
  let crossBorderCount = 0;
  let unknownCount = 0;
  const topicPreview = {
    europe: 0,
    usa: 0,
    "middle-east": 0,
    australia: 0,
    interconnection: 0,
    usaAndInterconnection: 0,
    europeAndInterconnection: 0,
  };

  for (const r of records) {
    if (r.action === "update") updated += 1;
    else if (r.action === "unchanged") unchanged += 1;
    else if (r.action === "skipped_manual_override") skippedManualOverride += 1;
    else if (r.action === "skipped_existing_region") skippedExistingRegion += 1;
    else if (r.action === "skipped_no_analysis") skippedNoAnalysis += 1;

    byBasis[r.classification.basis] += 1;
    const regions = r.classification.regions;
    if (regions.length === 0) {
      unknownCount += 1;
      if (unknownSamples.length < sampleLimit) unknownSamples.push(toSample(r));
    } else if (regions.length === 1) {
      singleRegionCount += 1;
    } else {
      crossBorderCount += 1;
      if (crossBorderSamples.length < sampleLimit) crossBorderSamples.push(toSample(r));
    }

    if (r.classification.basis === "official_source" && officialFallbackSamples.length < sampleLimit) {
      officialFallbackSamples.push(toSample(r));
    }

    for (const region of regions) {
      countsByRegion[region] += 1;
      if (byRegionSamples[region].length < sampleLimit) byRegionSamples[region].push(toSample(r));
    }

    const effectiveTags = new Set(r.afterTags);
    const inEurope = effectiveTags.has("欧洲") || effectiveTags.has("英国");
    const inUsa = effectiveTags.has("美国");
    const inMe = effectiveTags.has("中东");
    const inAu = effectiveTags.has("澳大利亚");
    const inGrid = effectiveTags.has("并网");
    if (inEurope) topicPreview.europe += 1;
    if (inUsa) topicPreview.usa += 1;
    if (inMe) topicPreview["middle-east"] += 1;
    if (inAu) topicPreview.australia += 1;
    if (inGrid) topicPreview.interconnection += 1;
    if (inUsa && inGrid) topicPreview.usaAndInterconnection += 1;
    if (inEurope && inGrid) topicPreview.europeAndInterconnection += 1;
  }

  return {
    scanned: records.length,
    updated,
    unchanged,
    skippedManualOverride,
    skippedExistingRegion,
    skippedNoAnalysis,
    singleRegionCount,
    crossBorderCount,
    unknownCount,
    byBasis,
    countsByRegion,
    topicPreview,
    samples: {
      byRegion: byRegionSamples,
      crossBorder: crossBorderSamples,
      unknown: unknownSamples,
      officialSourceFallback: officialFallbackSamples,
    },
  };
}

export function formatBackfillAudit(audit: RegionBackfillAudit, opts: { apply: boolean; republished?: number }): string {
  const lines: string[] = [];
  lines.push(`=== Region Tag Backfill Audit (${opts.apply ? "APPLY" : "DRY-RUN"}) ===`);
  lines.push(
    `Scanned: ${audit.scanned} | ${opts.apply ? "Updated" : "Would update"}: ${audit.updated} | Unchanged: ${audit.unchanged}`
    + ` | Skipped (manual override: ${audit.skippedManualOverride}, existing region: ${audit.skippedExistingRegion}, no analysis: ${audit.skippedNoAnalysis})`,
  );
  if (opts.apply && opts.republished !== undefined) {
    lines.push(`Republished projections changed: ${opts.republished}`);
  }
  lines.push(
    `Classification split: single-region=${audit.singleRegionCount}, cross-border=${audit.crossBorderCount}, unknown=${audit.unknownCount}`,
  );
  lines.push(
    `Evidence basis: title/summary=${audit.byBasis.title_summary}, body=${audit.byBasis.body}, official-source-fallback=${audit.byBasis.official_source}, unknown=${audit.byBasis.unknown}`,
  );
  lines.push("");
  lines.push("Counts per region:");
  for (const region of REGION_TAGS) {
    lines.push(`  - ${region}: ${audit.countsByRegion[region]}`);
  }
  lines.push("");
  lines.push("Regional topic & interconnection preview (after effective tags):");
  lines.push(`  - /topics/europe (欧洲|英国): ${audit.topicPreview.europe} (of which 并网: ${audit.topicPreview.europeAndInterconnection})`);
  lines.push(`  - /topics/usa (美国): ${audit.topicPreview.usa} (of which 并网: ${audit.topicPreview.usaAndInterconnection})`);
  lines.push(`  - /topics/middle-east (中东): ${audit.topicPreview["middle-east"]}`);
  lines.push(`  - /topics/australia (澳大利亚): ${audit.topicPreview.australia}`);
  lines.push(`  - /topics/interconnection (并网): ${audit.topicPreview.interconnection}`);

  const printSamples = (heading: string, samples: AuditSample[]) => {
    lines.push("");
    lines.push(`${heading} (${samples.length} shown):`);
    if (samples.length === 0) {
      lines.push("  (none)");
      return;
    }
    for (const s of samples) {
      const sig = Object.entries(s.signals).map(([r, list]) => `${r}[${(list ?? []).join(", ")}]`).join("; ");
      lines.push(`  - [${s.articleId}] (${s.sourceId}) ${s.title}`);
      lines.push(`    regions=${s.regions.join(",") || "(none)"} basis=${s.basis}${sig ? ` signals=${sig}` : ""}`);
    }
  };

  for (const region of REGION_TAGS) {
    if (audit.samples.byRegion[region].length > 0) {
      printSamples(`Sample — ${region}`, audit.samples.byRegion[region]);
    }
  }
  printSamples("Sample — Cross-border (multi-region)", audit.samples.crossBorder);
  printSamples("Sample — Official-source fallback", audit.samples.officialSourceFallback);
  printSamples("Sample — Unknown / untagged", audit.samples.unknown);
  return lines.join("\n");
}
