// 这个行业的分类体系：类别、标签词表、公司（主体）名录，以及防止张冠李戴的身份词典。
// 模型按这里的词表打标签，主题页（topics.json）按标签归类，筛选栏按类别分组。
// 换行业时：类别的 key 会出现在网址里（/all?category=…），上线后就不要再改；标签和名录可以随时增减。

/**
 * 网页上的类别（筛选栏、卡片角标、RSS 分类订阅）。key 是网址和接口里的身份，上线后不要改。
 * section 是日报里的分节标题（几个类别可以共用一节，按这里的顺序排）；guide 告诉模型怎么归类。
 * 没归上类的资料在日报里放进第一个 key 为 industry 的类别所在的节（没有就放最后一节）。
 */
export const CATEGORIES = [
  { key: "policy", label: "政策监管", section: "政策与监管", guide: "储能相关法规、税收与补贴、并网规则、市场设计、监管处罚与政策解读" },
  { key: "tenders", label: "招标采购", section: "招标与拍卖", guide: "政府或单一买方招标、资格预审、拍卖出清价、容量市场、授标结果" },
  { key: "projects", label: "项目进展", section: "项目与并网", guide: "项目公告、开发许可、融资关闭、FID、开工、并网投运、扩建" },
  { key: "supply-chain", label: "产业链", section: "供应链与价格", guide: "电芯、PCS、系统集成、矿产价格、产能、大额供货协议、关税与合规" },
  { key: "market", label: "市场融资", section: "市场与客户", guide: "装机数据、融资并购、IPP/开发商动态、数据中心共址、客户采购信号" },
  { key: "tech", label: "技术产品", section: "技术与产品", guide: "新产品、长时储能技术、并网技术、安全标准、产品发布与评测" },
] as const;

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
  "并网", "长时储能", "光储", "独立储能", "户用储能", "系统集成", "电芯", "PCS", "容量市场", "数据中心",
] as const;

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
};

/** 模型漏了分类标签时，按内容类型补一个。 */
export const CATEGORY_BY_ITEM_TYPE: Readonly<Record<string, string>> = {
  policy_update: "政策监管",
  tender_award: "招标采购",
  project_milestone: "项目进展",
  supply_chain: "产业链",
  market_finance: "市场融资",
  product_tech: "技术产品",
  opinion_analysis: "观点分析",
};

// ── 公司与主体 ──────────────────────────────────────────────────────────────────────────

/** 公司主题：id → 显示名、卡片上显示的标签（null 表示只用 entity:<id> 归类）、别名。 */
export const ENTITIES: Record<string, { name: string; displayTag: string | null; aliases: string[] }> = {
  catl: { name: "CATL 宁德时代", displayTag: "CATL", aliases: ["CATL", "宁德时代"] },
  byd: { name: "BYD 比亚迪", displayTag: "BYD", aliases: ["BYD", "比亚迪"] },
  sungrow: { name: "Sungrow 阳光电源", displayTag: "Sungrow", aliases: ["Sungrow", "阳光电源"] },
  fluence: { name: "Fluence", displayTag: "Fluence", aliases: ["Fluence"] },
  tesla: { name: "Tesla", displayTag: "Tesla", aliases: ["Tesla", "Megapack"] },
  hithium: { name: "Hithium 海辰", displayTag: "Hithium", aliases: ["Hithium", "海辰"] },
  eve: { name: "EVE Energy 亿纬", displayTag: "EVE", aliases: ["EVE", "亿纬", "Eve Energy"] },
  acwa: { name: "ACWA Power", displayTag: "ACWA Power", aliases: ["ACWA Power", "ACWA"] },
  masdar: { name: "Masdar", displayTag: "Masdar", aliases: ["Masdar"] },
  nyserda: { name: "NYSERDA", displayTag: "NYSERDA", aliases: ["NYSERDA"] },
  terna: { name: "Terna", displayTag: "Terna", aliases: ["Terna", "MACSE"] },
  aemo: { name: "AEMO", displayTag: "AEMO", aliases: ["AEMO"] },
  sppc: { name: "SPPC", displayTag: null, aliases: ["SPPC", "Saudi Power Procurement"] },
  ewec: { name: "EWEC", displayTag: null, aliases: ["EWEC"] },
  neso: { name: "NESO", displayTag: null, aliases: ["NESO", "National Energy System Operator"] },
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
];

/** 原文里的这些写法也算提到了对应公司。 */
export const IDENTITY_CONTEXT_ALIASES: ReadonlyArray<{ entityId: string; pattern: RegExp }> = [
  { entityId: "tesla", pattern: /\bMegapack\b/ },
  { entityId: "terna", pattern: /\bMACSE\b/ },
];
