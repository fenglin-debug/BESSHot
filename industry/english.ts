import { COUNTRY_EN, REGION_EN } from "./countries.ts";
// 英文版用的行业词：类别、标签、主题和公司的英文名。键是 taxonomy.ts、topics.json 里的中文写法或 key；
// 换行业时和它们一起改。网页英文页和英文的公开接口都读这里，没写到的词照原样显示；tests/industry-english.standalone.test.ts 检查都写到了。
import type { CATEGORIES } from "./taxonomy.ts";

type CategoryKey = (typeof CATEGORIES)[number]["key"];

/** 类别：筛选标签、分类 RSS 标题、日报栏目。 */
export const CATEGORY_EN: Record<CategoryKey, { label: string; feedLabel: string; section: string }> = {
  policy: { label: "Policy", feedLabel: "Storage Policy", section: "Policy & Regulation" },
  tenders: { label: "Tenders", feedLabel: "Storage Tenders", section: "Tenders & Auctions" },
  projects: { label: "Projects", feedLabel: "Storage Projects", section: "Projects & Grid" },
  "supply-chain": { label: "Supply Chain", feedLabel: "Supply Chain", section: "Supply Chain & Pricing" },
  market: { label: "Market", feedLabel: "Market & Finance", section: "Market & Customers" },
  tech: { label: "Tech & Products", feedLabel: "Tech & Products", section: "Tech & Products" },
};

/** 标签（含 TAG_DISPLAY 里给读者看的短词）。 */
export const TAG_EN: Record<string, string> = {
  政策监管: "Policy & Regulation",
  招标采购: "Tenders & Procurement",
  项目进展: "Project Updates",
  产业链: "Supply Chain",
  市场融资: "Market & Finance",
  技术产品: "Tech & Products",
  观点分析: "Opinion & Analysis",
  其他: "Other",
  并网: "Grid Connection",
  长时储能: "LDES",
  锂电BESS: "Lithium-ion BESS", 液流电池: "Flow Batteries", 构网型: "Grid-Forming", VPP: "VPP",
  分布式储能: "Distributed Storage", 工商储: "C&I Storage",
  业主开发商: "Owners / Developers", EPC与集成: "EPC / Integration", 设备供应: "Equipment Supply",
  投资与融资: "Investment / Finance", 电网与公用事业: "Grid / Utilities",
  光储: "Solar+Storage",
  独立储能: "Standalone Storage",
  户用储能: "Residential Storage",
  系统集成: "System Integration",
  电芯: "Battery Cells",
  PCS: "PCS",
  容量市场: "Capacity Market",
  数据中心: "Data Centers",
  东南亚: "Southeast Asia",
  ...COUNTRY_EN,
  ...REGION_EN,
};

/** 主题（topics.json 的 slug）：名字和一句话介绍。 */
export const TOPIC_EN: Record<string, { name: string; definition: string }> = {
  catl: { name: "CATL", definition: "CATL battery cells, energy storage systems, and overseas supply agreements." },
  byd: { name: "BYD", definition: "BYD energy storage systems and project deliveries in the Middle East and Australia." },
  sungrow: { name: "Sungrow", definition: "Sungrow PCS and storage systems, overseas factories, and utility-scale orders." },
  fluence: { name: "Fluence", definition: "Fluence system integration, cell supply frameworks, and US manufacturing." },
  tesla: { name: "Tesla Megapack", definition: "Tesla Megapack supply and utility-scale projects in Australia and Europe." },
  hithium: { name: "Hithium", definition: "Hithium storage cells and international system deployments." },
  eve: { name: "EVE Energy", definition: "EVE Energy storage cells and integrator framework agreements." },
  acwa: { name: "ACWA Power", definition: "ACWA Power project development and awards in Saudi standalone storage tenders." },
  masdar: { name: "Masdar", definition: "Masdar's role in Gulf solar-plus-storage and standalone storage projects." },
  nyserda: { name: "NYSERDA", definition: "New York bulk energy storage procurement and Index Storage Credit." },
  terna: { name: "Terna / MACSE", definition: "Rules, clearing results, and upcoming rounds of Italy's MACSE storage auction." },
  aemo: { name: "AEMO", definition: "Planning, grid connection, and reliability reports from Australia's market operator." },
  europe: { name: "Europe", definition: "EU rules, member-state auctions, UK capacity market, and grid reform." },
  usa: { name: "United States", definition: "ITC/FEOC rules, ISO interconnection queues, state procurement, and data center co-location." },
  "middle-east": { name: "Middle East", definition: "Saudi SPPC, UAE EWEC/DEWA, and Oman single-buyer storage tenders." },
  australia: { name: "Australia", definition: "CIS, state LTESA/FERM tenders, AEMO connections, and project delivery." },
  ldes: { name: "LDES", definition: "8+ hour storage technologies, cap-and-floor schemes, and capacity products." },
  interconnection: { name: "Grid Connection", definition: "Interconnection queues, connection reform, grid constraints, and COD timelines." },
  policy: { name: "Policy & Regulation", definition: "Legislation, tax compliance, market rules, and regulatory actions." },
  tenders: { name: "Tenders & Auctions", definition: "Tender documents, prequalification shortlists, clearing prices, and awards." },
  projects: { name: "Projects", definition: "Permitting, financial close, construction starts, and grid commissioning." },
  "supply-chain": { name: "Supply Chain", definition: "Cell prices, capacity, supply contracts, tariffs, and compliant equipment." },
  tech: { name: "Tech & Products", definition: "New products, system architectures, safety standards, and long-duration tech." },
  market: { name: "Market & Finance", definition: "Deployment data, project finance, M&A, offtake, and co-location demand." },
};

/** 主题分组（topics.json 的 groups）。 */
export const TOPIC_GROUP_EN: Record<string, { name: string; blurb: string }> = {
  company: { name: "Companies & Agencies", blurb: "Follow manufacturers, developers, and procuring agencies" },
  field: { name: "Markets & Focus", blurb: "Track regional markets, LDES, and grid interconnection" },
  genre: { name: "Content Types", blurb: "Browse by policy, tenders, projects, and supply chain" },
};

/** 日报报头“N 个新产品”。 */
export const RELEASE_UNIT_EN = { one: "new product", many: "new products" };
