// Shared neutral bottom card tags (up to 3):
// 1) Persisted canonical region (first pill); unresolved records are explicitly marked for review
// 2) Technology route (optional, 0-1: 锂电 / 液流 / 钠电 / 抽蓄 / 压缩空气)
// 3) Evidence-backed event or duration, falling back to the article's own category
import { COUNTRIES, COUNTRY_EN, REGIONS, REGION_EN, isPublicationRegion, normalizeCountry, regionOfCountry, type Country, type Region, type PublicationRegion } from "@aihot/industry/countries";
import type { Locale } from "./i18n.ts";
import { CATEGORY_LABELS, categoryLabel, isCategoryKey, type CategoryKey } from "./taxonomy.ts";

export type CardTagKind = "market" | "tech" | "anchor";

export interface CardTagKey {
  tag: string;
  kind: CardTagKind;
  region?: PublicationRegion;
  /** A category badge uses the same filter as the main category tabs. */
  category?: CategoryKey;
}

export interface CardTag extends CardTagKey {
  label: string;
}

export interface CardTagInput {
  title: string;
  country?: string | null;
  region?: PublicationRegion | null;
  originalTitle?: string | null;
  body?: string | null;
  summary?: string | null;
  category?: CategoryKey | string | null;
  tags?: readonly string[];
  cardTagKeys?: readonly CardTagKey[];
  project?: {
    country?: string | null;
    powerMw?: number | null;
    energyMwh?: number | null;
    stage?: string | null;
  } | null;
}

interface CountryMatchRule {
  tag: string;
  en: string;
  pattern: RegExp;
}

const COUNTRY_MARKET_RULES: readonly CountryMatchRule[] = [
  { tag: "澳大利亚", en: "Australia", pattern: /澳大利亚|澳洲|新南威尔士|新州|昆士兰|维多利亚州|南澳|西澳|\bAustralia\b|\bAustralian\b|\bNSW\b|\bAEMO\b|\bLTESA\b|\bFERM\b/i },
  { tag: "新西兰", en: "New Zealand", pattern: /新西兰|\bNew Zealand\b/i },
  { tag: "德国", en: "Germany", pattern: /德国|\bGermany\b|\bGerman\b/i },
  { tag: "英国", en: "UK", pattern: /英国|大不列颠|英格兰|苏格兰|(?<!新南)威尔士|北爱尔兰|\bUK\b|\bU\.K\.|\bUnited Kingdom\b|\bBritain\b|\bScotland\b|\bEngland\b|(?<!South )\bWales\b|\bNESO\b|\bOfgem\b/i },
  { tag: "意大利", en: "Italy", pattern: /意大利|\bItaly\b|\bItalian\b|\bTerna\b|\bMACSE\b/i },
  { tag: "西班牙", en: "Spain", pattern: /西班牙|\bSpain\b|\bSpanish\b/i },
  { tag: "法国", en: "France", pattern: /法国|\bFrance\b|\bFrench\b/i },
  { tag: "波兰", en: "Poland", pattern: /波兰|\bPoland\b|\bPolish\b/i },
  { tag: "荷兰", en: "Netherlands", pattern: /荷兰|\bNetherlands\b|\bDutch\b/i },
  { tag: "爱尔兰", en: "Ireland", pattern: /爱尔兰|\bIreland\b|\bIrish\b/i },
  { tag: "希腊", en: "Greece", pattern: /希腊|\bGreece\b|\bGreek\b/i },
  { tag: "比利时", en: "Belgium", pattern: /比利时|\bBelgium\b|\bBelgian\b/i },
  { tag: "瑞典", en: "Sweden", pattern: /瑞典|\bSweden\b|\bSwedish\b/i },
  { tag: "芬兰", en: "Finland", pattern: /芬兰|\bFinland\b|\bFinnish\b/i },
  { tag: "葡萄牙", en: "Portugal", pattern: /葡萄牙|\bPortugal\b|\bPortuguese\b/i },
  { tag: "巴西", en: "Brazil", pattern: /巴西|\bBrazil\b|\bBrazilian\b|\bLRCAP\b/i },
  { tag: "智利", en: "Chile", pattern: /智利|\bChile\b|\bChilean\b/i },
  { tag: "墨西哥", en: "Mexico", pattern: /墨西哥|\bMexico\b|\bMexican\b/i },
  { tag: "尼加拉瓜", en: "Nicaragua", pattern: /尼加拉瓜|\bNicaragua\b/i },
  { tag: "美国", en: "US", pattern: /美国|加州|德州|德克萨斯|纽约州|亚利桑那|内华达|\bU\.S\.|\bUSA\b|\bUnited States\b|\bTexas\b|\bCalifornia\b|\bERCOT\b|\bCAISO\b|\bPJM\b|\bNYSERDA\b/i },
  { tag: "加拿大", en: "Canada", pattern: /加拿大|安大略|阿尔伯塔|\bCanada\b|\bCanadian\b|\bOntario\b|\bAlberta\b/i },
  { tag: "阿联酋", en: "UAE", pattern: /阿联酋|阿布扎比|迪拜|\bUAE\b|\bU\.A\.E\.|\bUnited Arab Emirates\b|\bAbu Dhabi\b|\bDubai\b|\bEWEC\b|\bDEWA\b/i },
  { tag: "沙特", en: "Saudi Arabia", pattern: /沙特|\bSaudi\b|\bSPPC\b/i },
  { tag: "阿曼", en: "Oman", pattern: /阿曼|\bOman\b/i },
  { tag: "日本", en: "Japan", pattern: /日本|\bJapan\b|\bJapanese\b/i },
  { tag: "韩国", en: "South Korea", pattern: /韩国|\bSouth Korea\b|\bKorea\b|\bKorean\b|\bKEPCO\b|韩国电力/i },
  { tag: "印度", en: "India", pattern: /印度(?!尼西亚)|马哈拉施特拉邦|\bIndia\b|\bIndian\b|\bMaharashtra\b|\bSECI\b/i },
  { tag: "新加坡", en: "Singapore", pattern: /新加坡|\bSingapore\b/i },
  { tag: "菲律宾", en: "Philippines", pattern: /菲律宾|\bPhilippines\b|\bPhilippine\b/i },
  { tag: "越南", en: "Vietnam", pattern: /越南|\bVietnam\b|\bVietnamese\b/i },
  { tag: "印尼", en: "Indonesia", pattern: /印尼|印度尼西亚|\bIndonesia\b|\bIndonesian\b/i },
  { tag: "泰国", en: "Thailand", pattern: /泰国|\bThailand\b|\bThai\b/i },
  { tag: "马来西亚", en: "Malaysia", pattern: /马来西亚|\bMalaysia\b|\bMalaysian\b/i },
  { tag: "南非", en: "South Africa", pattern: /南非|\bSouth Africa\b/i },
  { tag: "埃及", en: "Egypt", pattern: /埃及|\bEgypt\b/i },
  { tag: "摩洛哥", en: "Morocco", pattern: /摩洛哥|\bMorocco\b/i },
  { tag: "中国", en: "China", pattern: /中国|香港|澳门|台湾|湖州|浙江|江苏|广东|山东|新疆|内蒙古|青海|宁夏|\bChina\b|\bPRC\b/i },
];

export interface TagMatchRule {
  tag: string;
  en: string;
  /** Positive evidence from the persisted titles. */
  heading?: RegExp;
  /** Evidence that may also appear in the published summary. */
  content?: RegExp;
  /** Exclude known competing meanings in the headline, even if a legacy tag is present. */
  excludeHeading?: RegExp;
  dbTags?: readonly string[];
  categories?: readonly CategoryKey[];
}

const TECH_ROUTE_RULES: readonly TagMatchRule[] = [
  { tag: "液流", en: "Flow", dbTags: ["液流", "液流电池"], content: /液流电池|液流储能|全钒液流|铁铬液流|锌溴液流|flow batter(?:y|ies)|\bVRFB\b|vanadium redox/i },
  { tag: "钠电", en: "Na-ion", dbTags: ["钠电", "钠离子"], content: /钠电|钠离子|sodium[- ]ion|\bNa-ion\b/i },
  { tag: "抽蓄", en: "Pumped Hydro", dbTags: ["抽蓄", "抽水蓄能"], content: /抽水蓄能|抽蓄|pumped[- ]hydro|\bPHES\b/i },
  { tag: "压缩空气", en: "CAES", dbTags: ["压缩空气"], content: /压缩空气储能|\bCAES\b|compressed air energy storage/i },
  { tag: "锂电", en: "Li-ion", dbTags: ["锂电", "锂电BESS"], content: /(?<!非)锂电|(?<!非)锂离子|磷酸铁锂|三元锂|\b(?:LFP|LMFP|NMC)\b|lithium[- ]ion/i, excludeHeading: /非锂(?:电|离子|\s*BESS)|non[- ]lithium/i },
];

// A number near a test, installation or warranty does not measure continuous discharge.
// The lower endpoint must meet the threshold, and decimal/range tails cannot become standalone hours.
const HOURS = String.raw`(?<![\d.,–—~～至-])(?:[89]|[1-9]\d+)(?:\.\d+)?\s*(?:小时|hours?\b|hrs?\b|h\b)`;
const DISCHARGE = String.raw`(?:持续放电|放电时长|放电时间|连续供电|储能时长|discharg(?:e|es|ing)|storage duration)`;
const DURATION_ANCHOR_RULE: TagMatchRule = {
  tag: "8h+ 长时",
  en: "8h+ LDES",
  content: new RegExp(
    String.raw`(?:${DISCHARGE}\s*(?:为|达|长达|至少|of|for|:|：)?\s*${HOURS}|${HOURS}\s*(?:的\s*)?(?:持续放电|连续供电|放电时长|(?:液流|锂离子|钠离子|电池|长时)?储能(?:系统|项目|电池)?|液流电池|(?:battery|energy) storage|discharge))`,
    "i",
  ),
  excludeHeading: /(?:消防|火灾|老化|耐久|质保|现场部署|fire|aging|warranty|installation)\s*(?:测试|试验|tests?)|(?:hours?|小时).{0,12}(?:火灾|消防|测试|fire test)|(?:至多|不到|不足|up to|less than)\s*(?:8|八)\s*(?:小时|h(?:ours?)?\b)/i,
};

const EVENT_ANCHOR_RULES: readonly TagMatchRule[] = [
  {
    tag: "报告", en: "Report", dbTags: ["报告"],
    heading: /白皮书|年度(?:报告|展望)|业绩报告|状态报告|价格(?:统计|调查)|均价|市场调研|(?:发布|公布|新出|首份|最新).{0,25}(?:报告|调查)|报告(?:显示|指出|称)|white paper|price (?:report|survey)|annual report|average price|(?:issues?|releases?|publishes?)\b.{0,35}\breport\b/i,
  },
  {
    tag: "供货", en: "Supply agreement",
    heading: /(?:供货|供给|供应|采购)(?:框架|长期)?(?:协议|合同|订单)|(?:签署|签订|获).{0,18}(?:供货|电芯供应|设备供应)|supply (?:framework|agreement|contract|deal)|(?:secures?|signs?)\b.{0,25}\bsupply\b/i,
  },
  {
    tag: "投运", en: "In operation", dbTags: ["投运"],
    heading: /(?:正式|已|成功|开始).{0,6}(?:投运|商业运行|商业运营)|投运(?:[，,：:、]|$)|(?:宣布|完成).{0,14}投运|(?:has been|was|is(?: now)?) commissioned|(?:starts?|enters?|begins?) commercial operation|goes operational/i,
    excludeHeading: /(?:预计|计划|拟|将|有望|目标|最早).{0,20}(?:投运|商业运行|商业运营)|(?:expected|planned|scheduled)\b.{0,50}(?:operation|commissioning)|\bto (?:be commissioned|begin operation)\b/i,
  },
  {
    tag: "并网", en: "Grid connection achieved",
    heading: /(?:成功|完成|正式|首次|已|实现)(?:向电网)?并网(?!测试|申请|验收|审批|协议)|并网(?:发电|运行|成功)|(?:has been|was|is(?: now)?) (?:first )?(?:energized|connected to the grid)|(?:connects?|connected) to the grid/i,
    excludeHeading: /(?:拟|预计|计划|有望|目标|等待|将|未).{0,20}并网|(?:signed?|signs?|approval|approved|application|planned|expected|awaiting)\b.{0,35}\b(?:interconnection|grid connection)|\bto be (?:connected|energized)\b/i,
  },
  {
    tag: "开工", en: "Construction start",
    heading: /(?:正式|已|成功|宣布|确认|项目)开工|破土动工|(?:开工|动工)(?:[，,：:、]|$)|\b(?:breaks? ground|groundbreaking|begins? construction|starts? construction)\b/i,
    excludeHeading: /(?:拟|预计|计划|拟将|有望|等待|将|未).{0,20}开工|(?:planned|expected|scheduled)\b.{0,25}\b(?:start construction|groundbreaking)|\bto (?:start|begin) construction\b/i,
  },
  {
    tag: "获批", en: "Approval",
    heading: /获批|获(?:得)?(?:开发|规划|建设|环评|环境|许可|政府|监管|并网|接网)?批准|批准.{0,28}(?:储能|项目|建设)|核准|(?:secures?|grants?|gains?|receives?)\b.{0,35}\b(?:approval|permit|consent)|approves?\b.{0,35}\b(?:storage|project)|\bplanning consent\b/i,
    excludeHeading: /(?:等待|寻求|申请|拟申请|尚未).{0,16}(?:审批|获批|批准)|(?:seeks?|awaits?|applies? for)\b.{0,35}\b(?:approval|permit|consent)/i,
  },
  {
    tag: "接网安排", en: "Grid access",
    heading: /并网(?:申请|审批|队列|排队|升级|协议|需求|积压|挑战|接入|容量)|接网(?:申请|升级|协议|需求|积压|队列|机制)|电网接入|\bgrid (?:connection|access|queue)\b|\binterconnection\b/i,
  },
  {
    tag: "融资", en: "Financing",
    dbTags: ["融资", "投资与融资"],
    heading: /完成.{0,10}融资|获得.{0,12}融资|(?:融资|筹资)(?:关闭|交割|协议|轮次)|财务交割|金融关闭|贷款|增资|融资.{0,14}(?:万美元|亿元|亿欧元|m(?:illion)?\b)|并购|收购|financial close|secures? financing|raises? (?:USD|[€$£]|[0-9])|\b(?:financing deal|equity investment|acquisition)\b/i,
  },
  {
    tag: "招标", en: "Tender", dbTags: ["招标", "招标采购"], categories: ["tenders"],
    heading: /招标|中标|授标|拍卖|出清|资格预审|\b(?:tender|auction|awarded|procurement)\b/i,
  },
  {
    tag: "政策", en: "Policy", dbTags: ["政策", "政策监管"], categories: ["policy"],
    heading: /法规|政策|监管|补贴|税收|关税|(?:并网|接网|市场)新规|法案|条例|\b(?:policy|regulation|tariff|tax credit|ITC|FEOC)\b|cap-and-floor/i,
  },
  {
    tag: "行业观察", en: "Industry analysis", dbTags: ["观点分析"],
    heading: /行业(?:动态|观察|热议)|市场(?:分析|观察|展望)|(?:独家)?访谈|峰会|研讨会|(?:为什么|为何).{0,14}(?:电池|储能)|\b(?:webinar|interview|market outlook|industry roundup)\b/i,
  },
];

export const UNCLASSIFIED_CARD_TAG = "未分类";
const [REPORT_ANCHOR_RULE, ...OTHER_EVENT_ANCHOR_RULES] = EVENT_ANCHOR_RULES;
const ANCHOR_RULES = [REPORT_ANCHOR_RULE!, DURATION_ANCHOR_RULE, ...OTHER_EVENT_ANCHOR_RULES];
const CARD_RULES = [...TECH_ROUTE_RULES, ...ANCHOR_RULES];
const CARD_TAG_EN: Record<string, string> = Object.fromEntries([
  ...COUNTRY_MARKET_RULES.map((r) => [r.tag, r.en]),
  ...Object.entries(REGION_EN),
  ...CARD_RULES.map((r) => [r.tag, r.en]),
  [UNCLASSIFIED_CARD_TAG, "Unclassified"],
  ["region-unverified", "Region unverified"],
]);

export function cardTagLabel(tag: string, locale: Locale): string {
  if (locale === "zh") return tag === "region-unverified" ? "地区待核实" : tag;
  const country = normalizeCountry(tag);
  return (country && COUNTRY_EN[country]) || CARD_TAG_EN[tag] || tag;
}

/** Keep JS's ASCII word boundaries when matching these same patterns in PostgreSQL. */
export function cardTagSqlPattern(pattern: RegExp): string {
  return pattern.source.replaceAll(String.raw`\b`, "(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))");
}

/** Strip publisher names and vendor nationality: neither proves project location. */
const MEDIA_OUTLET_NOISE = /\bpv\s+magazine\s+(?:Australia|USA|Europe|UK|India|Germany|France|Spain|Italy|Global)\b|\bRenewEconomy\b|\bEnergy-Storage\.news\b/gi;
const VENDOR_NATIONALITY = /(?:中国|美国|英国|德国|印度|日本|韩国|澳大利亚)(?:企业|厂商|公司|供应商|制造商|开发商)|\b(?:Chinese|American|British|German|Indian|Japanese|Korean|Australian)\s+(?:supplier|manufacturer|developer|company|vendor)s?\b/gi;
const JURISDICTION_SIGNALS: readonly { country?: Country; region: Region; pattern: RegExp }[] = [
  { country: "澳大利亚", region: REGIONS.OCEANIA, pattern: /新南威尔士|新州|\bNSW\b|New South Wales|\bGoonumbla\b|\bEdify Energy\b|\bFRV Australia\b|容量投资计划|capacity investment scheme|\bCIS\b.{0,25}(?:招标|tender|auction|round)|(?:招标|tender|auction|round).{0,25}\bCIS\b/i },
  { country: "阿联酋", region: REGIONS.MIDDLE_EAST, pattern: /迪拜|阿布扎比|\bDEWA\b|\bDubai\b|\bAbu Dhabi\b/i },
  { country: "德国", region: REGIONS.EUROPE, pattern: /\b(?:50Hertz|Amprion|TransnetBW)\b/i },
  { region: REGIONS.EUROPE, pattern: /\b(?:TenneT|Giga Storage|MARI)\b|\bReturn\b(?=.{0,45}(?:储能|BESS|battery|storage|grid))|欧洲|欧陆|\bEurope(?:an)?\b/i },
  { country: "英国", region: REGIONS.EUROPE, pattern: /\b(?:Ofgem|NESO)\b/i },
  { country: "波兰", region: REGIONS.EUROPE, pattern: /\bPSE\b.{0,40}(?:MARI|grid|储能|并网|电网|battery|storage)|(?:MARI|grid|储能|并网|电网).{0,40}\bPSE\b/i },
  { country: "意大利", region: REGIONS.EUROPE, pattern: /\bMACSE\b/i },
  { country: "巴西", region: REGIONS.LATIN_AMERICA, pattern: /\bLRCAP\b/i },
  { country: "美国", region: REGIONS.NORTH_AMERICA, pattern: /\bBAAJA\b|美国国会/i },
  { country: "印度", region: REGIONS.SOUTH_ASIA, pattern: /马哈拉施特拉|\bMaharashtra\b|\bMSEDCL\b|\bMERC\b/i },
  { country: "中国", region: REGIONS.APAC, pattern: /国家发改委|国家发展改革委|国家能源局|中国国家能源局|\bNDRC\b/i },
  { region: REGIONS.NORTH_AMERICA, pattern: /北美|\bNorth America\b/i },
  { region: REGIONS.LATIN_AMERICA, pattern: /拉美|拉丁美洲|南美|\bLatin America\b/i },
  { region: REGIONS.MIDDLE_EAST, pattern: /中东|\bMiddle East\b/i },
  { region: REGIONS.AFRICA, pattern: /非洲|\bAfrica\b/i },
  { region: REGIONS.SOUTH_ASIA, pattern: /南亚|\bSouth Asia\b/i },
  { region: REGIONS.OCEANIA, pattern: /大洋洲|\bOceania\b/i },
  { region: REGIONS.APAC, pattern: /亚太|东南亚|东亚|\bAPAC\b|\bSoutheast Asia\b/i },
];
export interface Geography { country: Country | null; region: PublicationRegion | null }
const UNKNOWN_GEOGRAPHY: Geography = { country: null, region: null };
function globalReport(title: string, lead: string): boolean {
  const report = /调查|调研|统计|均价|平均价格|报告|白皮书|年度展望|survey|statistics|average price|report|outlook/i;
  const global = /全球|worldwide|\bglobal\b|across (?:the world|continents)/i;
  const scoped = /(?:BNEF|BloombergNEF).{0,100}(?:电池包均价|battery pack price|battery pack survey)/i;
  // An international publisher is not global scope; require report/market evidence, not just a multinational company.
  const titleLocations = geographicEvidence(title);
  if (uniqueEvidence(titleLocations)) return false;
  const worldwideScope = /全球(?:电池|储能|市场|价格|统计|行业|调研)|世界(?:电池|储能|市场)|global (?:battery|storage|market|survey|industry|price)|worldwide (?:battery|storage|market|survey)|across (?:the world|continents)/i;
  return (report.test(title) && global.test(title) && worldwideScope.test(title)) ||
    (scoped.test(title) && titleLocations.length === 0) ||
    (report.test(title) && worldwideScope.test(lead.slice(0, 400)));
}

function geographicEvidence(text: string): Geography[] {
  const cleaned = text.replace(MEDIA_OUTLET_NOISE, " ").replace(VENDOR_NATIONALITY, " ");
  const found: Geography[] = [];
  for (const signal of JURISDICTION_SIGNALS) if (signal.pattern.test(cleaned)) found.push({ country: signal.country ?? null, region: signal.region });
  for (const rule of COUNTRY_MARKET_RULES) {
    if (!rule.pattern.test(cleaned)) continue;
    const country = normalizeCountry(rule.tag);
    const region = regionOfCountry(country);
    if (country && region) found.push({ country, region });
  }
  for (const country of COUNTRIES) {
    if (country === "全球" || country === "中国" || country === "印度") continue;
    const english = COUNTRY_EN[country];
    if (!cleaned.includes(country) && !new RegExp(`\\b${english}\\b`, "i").test(cleaned)) continue;
    const canonical = normalizeCountry(country);
    const region = regionOfCountry(canonical);
    if (canonical && region) found.push({ country: canonical, region });
  }
  return found;
}
function uniqueEvidence(hits: Geography[]): Geography | null {
  const regions = [...new Set(hits.map(h => h.region))];
  if (regions.length !== 1) return null;
  const countries = [...new Set(hits.flatMap(h => h.country ? [h.country] : []))];
  return { region: regions[0]!, country: countries.length === 1 ? countries[0]! : null };
}

/** Derive the public region only from article evidence; old “全球” defaults are never trusted. */
export function classifyGeography(input: CardTagInput): Geography {
  const title = [input.title, input.originalTitle].filter(Boolean).join(" ");
  const lead = [input.summary, input.body?.slice(0, 1800)].filter(Boolean).join(" ");
  if (globalReport(title, lead)) return { country: "全球", region: REGIONS.GLOBAL };
  const project = normalizeCountry(input.project?.country);
  if (project && project !== "全球") return { country: project, region: regionOfCountry(project) };
  const declared = normalizeCountry(input.country);
  const model = declared && declared !== "全球" ? { country: declared, region: regionOfCountry(declared) } : null;
  const titleHits = geographicEvidence(title);
  const head = uniqueEvidence(titleHits);
  if (head) {
    if (head.country) return head;
    if (model?.region === head.region) return model;
    const detail = uniqueEvidence(geographicEvidence(lead).filter(h => h.region === head.region));
    return detail?.country ? detail : head;
  }
  // In a multi-region headline prefer a specifically extracted project/policy jurisdiction only
  // if the source supports it. Otherwise a conflicting location must not be guessed.
  const summaryHits = geographicEvidence(input.summary ?? "");
  const leadHits = geographicEvidence(input.body?.slice(0, 2500) ?? "");
  if (!titleHits.length) {
    const fromSummary = uniqueEvidence(summaryHits);
    if (fromSummary) return fromSummary;
  }
  const allHits = [...titleHits, ...summaryHits, ...leadHits];
  if (model && allHits.some(h => h.region === model.region)) return model;
  if (titleHits.length) return uniqueEvidence(allHits) ?? UNKNOWN_GEOGRAPHY;
  return uniqueEvidence([...summaryHits, ...leadHits]) ?? (!allHits.length ? model : null) ?? UNKNOWN_GEOGRAPHY;
}

/** Legacy utility retained for offline fixtures; unknown remains null instead of becoming global. */
export function historicalCountry(input: CardTagInput): Country | null {
  return classifyGeography(input).country;
}

function matchesRule(rule: TagMatchRule, input: CardTagInput, heading: string, content: string): boolean {
  return !rule.excludeHeading?.test(heading) && (
    rule.heading?.test(heading) ||
    rule.content?.test(content) ||
    rule.dbTags?.some(tag => input.tags?.includes(tag)) ||
    (isCategoryKey(input.category) && rule.categories?.includes(input.category))
  ) === true;
}

/** Select the tag keys from the same persisted fields used to filter the publication. */
export function pickCardTagKeys(input: CardTagInput): CardTagKey[] {
  const heading = [input.title, input.originalTitle].filter(Boolean).join(" ");
  const content = [heading, input.summary].filter(Boolean).join(" ");
  const tech = TECH_ROUTE_RULES.find(rule => matchesRule(rule, input, heading, heading))
    ?? TECH_ROUTE_RULES.find(rule => matchesRule(rule, input, heading, content));
  const anchor = ANCHOR_RULES.find(rule => matchesRule(rule, input, heading, content));
  const region = isPublicationRegion(input.region) ? input.region : null;
  const keys: CardTagKey[] = [region ? { kind: "market", tag: region, region } : { kind: "market", tag: "region-unverified" }];
  if (tech) keys.push({ kind: "tech", tag: tech.tag });
  if (anchor) keys.push({ kind: "anchor", tag: anchor.tag });
  else if (isCategoryKey(input.category)) keys.push({ kind: "anchor", tag: CATEGORY_LABELS[input.category], category: input.category });
  else if (input.category === null) keys.push({ kind: "anchor", tag: UNCLASSIFIED_CARD_TAG });
  return keys;
}

export function extractCardTags(input: CardTagInput, locale: Locale = "zh"): CardTag[] {
  return (input.cardTagKeys ?? pickCardTagKeys(input)).map(key => ({
    ...key,
    label: key.category ? categoryLabel(key.category, locale) : cardTagLabel(key.tag, locale),
  }));
}

/** A click and a search conjunction both use the evidence rule that generated the label. */
export function findCardTagRule(tag: string): TagMatchRule | undefined {
  return CARD_RULES.find(rule => rule.tag === tag);
}
