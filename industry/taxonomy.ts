import { REGIONS, REGION_FILTER_KEYS, COUNTRIES } from "./countries.ts";
// 这个行业的分类体系：类别、标签词表、公司（主体）名录，以及防止张冠李戴的身份词典。
// 模型按这里的词表打标签，主题页（topics.json）按标签归类，筛选栏按类别分组。
// 换行业时：类别的 key 会出现在网址里（/all?category=…），上线后就不要再改；标签和名录可以随时增减。

/**
 * 网页上的类别（筛选栏、卡片角标、RSS 分类订阅）。key 是网址和接口里的身份，上线后不要改。
 * section 是日报里的分节标题（几个类别可以共用一节，按这里的顺序排）；guide 告诉结构抽取模型这一类收什么、
 * 和相邻类别的边界在哪（总的归类原则写在 prompts/structure.md 里）。
 * 没归上类的资料在日报里放进第一个 key 为 industry 的类别所在的节（没有就放最后一节）。
 * tagColor 是飞书推送卡片里跟在标题后面的这一类小标签的颜色（飞书 text_tag 的颜色名）。
 * feedLabel 是分类 RSS 标题里的名字（不写就用 label）。公开接口、RSS 和 MCP 里要把一类并进另一类发布，写在站点设置里（site/site.ts 的 PUBLIC_CATEGORIES）。
 */
export const CATEGORIES = [
  { key: "policy", tagColor: "indigo", label: "政策监管", feedLabel: "储能政策", section: "政策与监管", guide: "储能相关法规、税收与补贴、并网规则、市场设计、监管处罚与政策解读" },
  { key: "tenders", tagColor: "turquoise", label: "招标采购", feedLabel: "储能招标", section: "招标与拍卖", guide: "政府或单一买方招标、资格预审、拍卖出清价、容量市场、授标结果" },
  { key: "projects", tagColor: "orange", label: "项目进展", feedLabel: "储能项目", section: "项目与并网", guide: "项目公告、开发许可、融资关闭、FID、开工、并网投运、扩建" },
  { key: "supply-chain", tagColor: "violet", label: "产业链", feedLabel: "储能产业链", section: "供应链与价格", guide: "电芯、PCS、系统集成、矿产价格、产能、大额供货协议、关税与合规" },
  { key: "market", tagColor: "green", label: "市场融资", feedLabel: "市场融资", section: "市场与客户", guide: "装机数据、融资并购、IPP/开发商动态、数据中心共址、客户采购信号" },
  { key: "tech", tagColor: "purple", label: "技术产品", feedLabel: "技术产品", section: "技术与产品", guide: "新产品、长时储能技术、并网技术、安全标准、产品发布与评测" },
] as const satisfies ReadonlyArray<{ key: string; tagColor: string; label: string; feedLabel?: string; section: string; guide: string; commentary?: true }>;

/**
 * 这个行业最受关注的一类发布：日报报头的“N 个新产品”、改分类后修订已出的报告都按它数。
 * category 是类别，tag 是标签，两者都对上才算；unit 接在数字后面。
 */
export const RELEASE: { category: string; tag: string; unit: string } | null = { category: "tech", tag: "技术产品", unit: "个新产品" };

/** 周报月报的总述可以直接写、不必在报道里找到出处的行业通用词（小写）。站名会自动算进去。 */
export const PLAIN_TERMS: readonly string[] = [
  "bess", "ess", "pcs", "ems", "lfp", "nmc", "ldes", "mw", "mwh", "gw", "gwh", "kwh",
  "fid", "cod", "ppa", "epc", "ipp", "tso", "dso", "iso", "rto", "itc", "feoc", "cis", "macse", "ac", "dc",
];

/**
 * 内容理解一步给每篇资料判的“内容类型”（写在 prompts/content-understanding.md 里，改了类型要同步改那份提示词）。
 * 评分提示词（prompts/selection-score.md）按类型给五个维度不同的权重。
 */
export const ITEM_TYPES = ["policy_update", "tender_award", "project_milestone", "supply_chain", "market_finance", "product_tech", "opinion_analysis"] as const;

// ── 标签词表 ────────────────────────────────────────────────────────────────────────────

/** 每篇资料的第一个标签必须是这些“分类标签”之一。 */
export const CATEGORY_TAGS = [
  "政策监管", "招标采购", "项目进展", "产业链", "市场融资", "技术产品", "观点分析", "其他",
] as const;

/** 可选的主题标签。 */
export const TOPIC_TAGS = [
  "并网", "长时储能", "光储", "独立储能", "户用储能", "系统集成", "电芯", "PCS", "容量市场", "数据中心", "工商储",
] as const;

/** Feed facets use the same canonical tags as article classification. */
export const FEED_FACETS = {
  tech: [
    { key: "lithium", tag: "锂电BESS", label: { zh: "锂电 BESS", en: "Lithium-ion BESS" } },
    { key: "flow", tag: "液流电池", label: { zh: "液流电池", en: "Flow Batteries" } },
    { key: "ldes", tag: "长时储能", label: { zh: "长时储能", en: "LDES" } },
    { key: "grid-forming", tag: "构网型", label: { zh: "构网型", en: "Grid-Forming" } },
    { key: "distributed", tag: "分布式储能", also: ["户用储能", "工商储"], label: { zh: "户储 / 工商储", en: "Residential / C&I" } },
    { key: "vpp", tag: "VPP", label: { zh: "VPP", en: "VPP" } },
  ],
  role: [
    { key: "developer", tag: "业主开发商", label: { zh: "业主 / 开发商", en: "Owners / Developers" } },
    { key: "epc", tag: "EPC与集成", label: { zh: "EPC / 集成", en: "EPC / Integration" } },
    { key: "equipment", tag: "设备供应", label: { zh: "设备供应", en: "Equipment Supply" } },
    { key: "finance", tag: "投资与融资", label: { zh: "投资 / 融资", en: "Investment / Finance" } },
    { key: "utility", tag: "电网与公用事业", label: { zh: "电网 / 公用事业", en: "Grid / Utilities" } },
  ],
} as const;

// Explicit headline terms for articles published before the new tag vocabulary.
export const LEGACY_FEED_TERMS: Readonly<Record<string, string>> = {
  lithium: "锂离子|锂电|磷酸铁锂|lithium[- ]ion|(^|[^a-z])LFP([^a-z]|$)",
  flow: "液流电池|液流储能|flow batter(y|ies)|(^|[^a-z])VRFB([^a-z]|$)",
  ldes: "长时储能|长时电力储能|long[- ]duration (energy )?storage|(^|[^a-z])LDES([^a-z]|$)",
  "grid-forming": "构网型|构网储能|grid[- ]forming",
  distributed: "户储|户用储能|户用电池|工商储|工商业储能|residential (battery|storage)|C&I (storage|BESS)",
  vpp: "虚拟电厂|virtual power plant|(^|[^a-z])VPP([^a-z]|$)",
  developer: "开发商.*(中标|授标|获批)|储能项目.*(获批|中标)|developer.*(wins|awarded|secures approval)",
  epc: "EPC.*(招标|中标|合同|签约)|系统集成.*(合同|订单)|EPC (contract|tender)|turnkey (contract|EPC)",
  equipment: "(电芯|PCS|变流器|电池舱|储能系统).*(供货|采购|订单)|battery supply (deal|agreement|contract)",
  finance: "融资关闭|完成融资|财务交割|融资协议|金融关闭|financial close|secures financing|raises (USD|[$])",
  utility: "电网公司.*(采购|招标|接网|并网)|公用事业.*(采购|招标)|utility.*(procures|tenders)|grid connection approval",
};

export const FACET_TAGS = Object.values(FEED_FACETS).flatMap((options) => options.map((option) => option.tag));

/** 可选的区域标签（按项目所在地或政策/监管适用地打标，而非企业总部或媒体所在地）。 */
export const REGION_TAGS = [...new Set([...REGION_FILTER_KEYS, ...COUNTRIES.filter(c => c !== REGIONS.GLOBAL)])];

/** 可选的实体标签（公司、机构、平台）。 */
export const ENTITY_TAGS = [
  "CATL", "BYD", "Sungrow", "Fluence", "Tesla", "Hithium", "EVE", "ACWA Power", "Masdar", "NYSERDA", "Terna", "AEMO",
] as const;

/** 模型常写的近义词，统一成词表里的写法。 */
export const TAG_SYNONYMS: Readonly<Record<string, string>> = {
  政策: "政策监管", 监管: "政策监管", 法规: "政策监管", FEOC: "政策监管", ITC: "政策监管",
  招标: "招标采购", 拍卖: "招标采购", 授标: "招标采购", 投标: "招标采购", MACSE: "招标采购", CIS: "招标采购",
  项目: "项目进展", 并网: "并网", 开工: "项目进展", 投运: "项目进展", FID: "项目进展",
  供应链: "产业链", 电芯: "电芯", 价格: "产业链", 关税: "产业链",
  融资: "市场融资", 并购: "市场融资", 收购: "市场融资", 投资: "市场融资",
  产品: "技术产品", 发布: "技术产品", 技术: "技术产品",
  观点: "观点分析", 评论: "观点分析", 分析: "观点分析",
  开源: "技术产品",
  LFP: "锂电BESS", "lithium-ion": "锂电BESS", VRFB: "液流电池", "flow battery": "液流电池",
  LDES: "长时储能", "grid-forming": "构网型", 工商业储能: "工商储", 户储: "户用储能",
  南非: REGIONS.AFRICA, 埃及: REGIONS.AFRICA, 摩洛哥: REGIONS.AFRICA, 肯尼亚: REGIONS.AFRICA, 尼日利亚: REGIONS.AFRICA,
  africa: REGIONS.AFRICA, "south africa": REGIONS.AFRICA, egypt: REGIONS.AFRICA, morocco: REGIONS.AFRICA, kenya: REGIONS.AFRICA, nigeria: REGIONS.AFRICA,
  japan: "日本", 日本市场: "日本", korea: "韩国", "south korea": "韩国", 韩国市场: "韩国",
  india: "印度", 印度市场: "印度", 马哈拉施特拉邦: "印度", maharashtra: "印度",
  // 区域别名：严格区分英国与欧盟/欧陆，不把北美/加拿大误归美国。
  欧洲市场: REGIONS.EUROPE, 欧盟: REGIONS.EUROPE, 欧陆: REGIONS.EUROPE, 北欧: REGIONS.EUROPE, 西欧: REGIONS.EUROPE, 南欧: REGIONS.EUROPE, 东欧: REGIONS.EUROPE, 中欧: REGIONS.EUROPE,
  德国: REGIONS.EUROPE, 意大利: REGIONS.EUROPE, 西班牙: REGIONS.EUROPE, 法国: REGIONS.EUROPE, 波兰: REGIONS.EUROPE, 荷兰: REGIONS.EUROPE, 比利时: REGIONS.EUROPE,
  希腊: REGIONS.EUROPE, 爱尔兰: REGIONS.EUROPE, 瑞典: REGIONS.EUROPE, 芬兰: REGIONS.EUROPE, 丹麦: REGIONS.EUROPE, 挪威: REGIONS.EUROPE, 葡萄牙: REGIONS.EUROPE,
  奥地利: REGIONS.EUROPE, 瑞士: REGIONS.EUROPE, 捷克: REGIONS.EUROPE, 罗马尼亚: REGIONS.EUROPE, 保加利亚: REGIONS.EUROPE, 匈牙利: REGIONS.EUROPE,
  europe: REGIONS.EUROPE, eu: REGIONS.EUROPE, "european union": REGIONS.EUROPE, germany: REGIONS.EUROPE, italy: REGIONS.EUROPE, spain: REGIONS.EUROPE,
  france: REGIONS.EUROPE, poland: REGIONS.EUROPE, netherlands: REGIONS.EUROPE, belgium: REGIONS.EUROPE, greece: REGIONS.EUROPE, ireland: REGIONS.EUROPE,
  nordics: REGIONS.EUROPE, sweden: REGIONS.EUROPE, finland: REGIONS.EUROPE, denmark: REGIONS.EUROPE, norway: REGIONS.EUROPE, portugal: REGIONS.EUROPE,
  英国市场: "英国", 大不列颠: "英国", 英格兰: "英国", 苏格兰: "英国", 威尔士: "英国", 北爱尔兰: "英国",
  uk: "英国", "u.k.": "英国", "united kingdom": "英国", britain: "英国", "great britain": "英国",
  gb: "英国", england: "英国", scotland: "英国", wales: "英国",
  美国市场: "美国", 美区: "美国", 加州: "美国", 德州: "美国", 德克萨斯: "美国", 纽约州: "美国", 亚利桑那: "美国", 内华达: "美国",
  us: "美国", "u.s.": "美国", usa: "美国", "u.s.a.": "美国", "united states": "美国",
  texas: "美国", california: "美国", ercot: "美国", caiso: "美国", pjm: "美国",
  中东市场: REGIONS.MIDDLE_EAST, 海湾: REGIONS.MIDDLE_EAST, 海合会: REGIONS.MIDDLE_EAST, 沙特: REGIONS.MIDDLE_EAST, 沙特阿拉伯: REGIONS.MIDDLE_EAST, 阿联酋: REGIONS.MIDDLE_EAST,
  阿布扎比: REGIONS.MIDDLE_EAST, 迪拜: REGIONS.MIDDLE_EAST, 阿曼: REGIONS.MIDDLE_EAST, 卡塔尔: REGIONS.MIDDLE_EAST, 科威特: REGIONS.MIDDLE_EAST, 巴林: REGIONS.MIDDLE_EAST, 约旦: REGIONS.MIDDLE_EAST, 以色列: REGIONS.MIDDLE_EAST,
  "middle east": REGIONS.MIDDLE_EAST, gcc: REGIONS.MIDDLE_EAST, saudi: REGIONS.MIDDLE_EAST, "saudi arabia": REGIONS.MIDDLE_EAST, uae: REGIONS.MIDDLE_EAST, "u.a.e.": REGIONS.MIDDLE_EAST,
  "abu dhabi": REGIONS.MIDDLE_EAST, dubai: REGIONS.MIDDLE_EAST, oman: REGIONS.MIDDLE_EAST, qatar: REGIONS.MIDDLE_EAST, kuwait: REGIONS.MIDDLE_EAST, bahrain: REGIONS.MIDDLE_EAST, jordan: REGIONS.MIDDLE_EAST, israel: REGIONS.MIDDLE_EAST,
  澳大利亚市场: "澳大利亚", 澳洲: "澳大利亚", 澳洲市场: "澳大利亚", 新南威尔士: "澳大利亚", 昆士兰: "澳大利亚", 维多利亚州: "澳大利亚", 南澳: "澳大利亚", 西澳: "澳大利亚",
  australia: "澳大利亚", au: "澳大利亚", nsw: "澳大利亚", queensland: "澳大利亚",
  victoria: "澳大利亚", "south australia": "澳大利亚", "western australia": "澳大利亚",
  中国市场: "中国", 国内: "中国", 中国大陆: "中国", china: "中国", prc: "中国",
  东南亚市场: REGIONS.APAC, 东盟: REGIONS.APAC, 菲律宾: REGIONS.APAC, 越南: REGIONS.APAC, 印尼: REGIONS.APAC, 印度尼西亚: REGIONS.APAC, 泰国: REGIONS.APAC, 马来西亚: REGIONS.APAC, 新加坡: REGIONS.APAC,
  "southeast asia": REGIONS.APAC, asean: REGIONS.APAC, philippines: REGIONS.APAC, vietnam: REGIONS.APAC, indonesia: REGIONS.APAC,
  thailand: REGIONS.APAC, malaysia: REGIONS.APAC, singapore: REGIONS.APAC,
  拉丁美洲: REGIONS.LATIN_AMERICA, 拉美市场: REGIONS.LATIN_AMERICA, 南美: REGIONS.LATIN_AMERICA, 智利: REGIONS.LATIN_AMERICA, 巴西: REGIONS.LATIN_AMERICA, 墨西哥: REGIONS.LATIN_AMERICA, 尼加拉瓜: REGIONS.LATIN_AMERICA, 哥伦比亚: REGIONS.LATIN_AMERICA, 秘鲁: REGIONS.LATIN_AMERICA, 阿根廷: REGIONS.LATIN_AMERICA,
  "latin america": REGIONS.LATIN_AMERICA, latam: REGIONS.LATIN_AMERICA, "south america": REGIONS.LATIN_AMERICA, chile: REGIONS.LATIN_AMERICA, brazil: REGIONS.LATIN_AMERICA,
  mexico: REGIONS.LATIN_AMERICA, nicaragua: REGIONS.LATIN_AMERICA, colombia: REGIONS.LATIN_AMERICA, peru: REGIONS.LATIN_AMERICA, argentina: REGIONS.LATIN_AMERICA,
};

/** 网页前端展示的标签名：把内部斜杠写法换成自然短词，null 表示不对读者展示（存储、接口与后台仍保留原标签）。 */
export const TAG_DISPLAY: Readonly<Record<string, string | null>> = {};

// ── 公司与主体 ──────────────────────────────────────────────────────────────────────────

/**
 * 公司主题：id → 显示名、卡片上显示的标签（null 表示只用 entity:<id> 归类）、别名。
 * aliases 给结构抽取模型看；orgNames 是这家公司发消息时开头用的组织名，otherNames 是其他称呼。
 */
export const ENTITIES: Record<string, { name: string; displayTag: string | null; aliases: string[]; orgNames?: string[]; otherNames?: string[] }> = {
  catl: { name: "CATL 宁德时代", displayTag: "CATL", aliases: ["CATL", "宁德时代"], orgNames: ["宁德时代", "CATL"] },
  byd: { name: "BYD 比亚迪", displayTag: "BYD", aliases: ["BYD", "比亚迪"], orgNames: ["比亚迪", "BYD"] },
  sungrow: { name: "Sungrow 阳光电源", displayTag: "Sungrow", aliases: ["Sungrow", "阳光电源"], orgNames: ["阳光电源", "Sungrow"] },
  fluence: { name: "Fluence", displayTag: "Fluence", aliases: ["Fluence"], orgNames: ["Fluence"] },
  tesla: { name: "Tesla", displayTag: "Tesla", aliases: ["Tesla", "Megapack"], orgNames: ["Tesla", "特斯拉"] },
  hithium: { name: "Hithium 海辰", displayTag: "Hithium", aliases: ["Hithium", "海辰"], orgNames: ["海辰储能", "Hithium"] },
  eve: { name: "EVE Energy 亿纬", displayTag: "EVE", aliases: ["EVE", "亿纬", "Eve Energy"], orgNames: ["亿纬锂能", "EVE Energy", "EVE"] },
  acwa: { name: "ACWA Power", displayTag: "ACWA Power", aliases: ["ACWA Power", "ACWA"], orgNames: ["ACWA Power"] },
  masdar: { name: "Masdar", displayTag: "Masdar", aliases: ["Masdar"], orgNames: ["Masdar"] },
  nyserda: { name: "NYSERDA", displayTag: "NYSERDA", aliases: ["NYSERDA"], orgNames: ["NYSERDA"] },
  terna: { name: "Terna", displayTag: "Terna", aliases: ["Terna", "MACSE"], orgNames: ["Terna"] },
  aemo: { name: "AEMO", displayTag: "AEMO", aliases: ["AEMO"], orgNames: ["AEMO"] },
  sppc: { name: "SPPC", displayTag: null, aliases: ["SPPC", "Saudi Power Procurement"], orgNames: ["SPPC", "Saudi Power Procurement Company"] },
  ewec: { name: "EWEC", displayTag: null, aliases: ["EWEC"], orgNames: ["EWEC"] },
  neso: { name: "NESO", displayTag: null, aliases: ["NESO", "National Energy System Operator"], orgNames: ["NESO", "National Energy System Operator"] },
};

/**
 * 身份词典：摘要和标题里出现的公司，必须在原文里也出现过，否则退回原标题、丢掉摘要（防止模型张冠李戴）。
 */
export const IDENTITY_LEXICON: ReadonlyArray<{ id: string; name: string; patterns: RegExp[] }> = [
  { id: "catl", name: "CATL", patterns: [/catl|宁德时代/i] },
  { id: "byd", name: "BYD", patterns: [/\bbyd\b|比亚迪/i] },
  { id: "sungrow", name: "Sungrow", patterns: [/sungrow|阳光电源/i] },
  { id: "fluence", name: "Fluence", patterns: [/\bfluence\b/i] },
  { id: "tesla", name: "Tesla", patterns: [/\btesla\b|\bmegapack\b/i] },
  { id: "hithium", name: "Hithium", patterns: [/hithium|海辰/i] },
  { id: "eve", name: "EVE", patterns: [/\beve energy\b|亿纬/i] },
  { id: "acwa", name: "ACWA Power", patterns: [/acwa/i] },
  { id: "masdar", name: "Masdar", patterns: [/masdar/i] },
  { id: "nyserda", name: "NYSERDA", patterns: [/nyserda/i] },
  { id: "terna", name: "Terna", patterns: [/\bterna\b|\bmacse\b/i] },
  { id: "aemo", name: "AEMO", patterns: [/\baemo\b/i] },
];

/** 这些域名上的文章，发布方就是对应的公司（托管平台如 GitHub、arXiv 不算）。 */
export const PUBLISHER_DOMAINS: ReadonlyArray<{ entityId: string; domains: readonly string[] }> = [
  { entityId: "fluence", domains: ["fluenceenergy.com"] },
  { entityId: "tesla", domains: ["tesla.com"] },
  { entityId: "sungrow", domains: ["sungrowpower.com"] },
  { entityId: "catl", domains: ["catl.com"] },
  { entityId: "nyserda", domains: ["nyserda.ny.gov"] },
  { entityId: "terna", domains: ["terna.it"] },
  { entityId: "aemo", domains: ["aemo.com.au"] },
  { entityId: "ewec", domains: ["ewec.ae"] },
  { entityId: "neso", domains: ["neso.energy"] },
];

/** 原文里的这些写法也算提到了对应公司。 */
export const IDENTITY_CONTEXT_ALIASES: ReadonlyArray<{ entityId: string; pattern: RegExp }> = [
  { entityId: "tesla", pattern: /\bMegapack\b/ },
  { entityId: "terna", pattern: /\bMACSE\b/ },
];
