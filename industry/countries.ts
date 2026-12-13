// Event/policy jurisdiction, never media or company headquarters. One country maps to one filter.
/** Canonical region values, identical in storage, API, URL selection and Chinese pills. */
export const REGIONS = {
  EUROPE: "欧洲",
  NORTH_AMERICA: "北美",
  LATIN_AMERICA: "拉美",
  MIDDLE_EAST: "中东",
  AFRICA: "非洲",
  APAC: "亚太",
  SOUTH_ASIA: "南亚",
  OCEANIA: "大洋洲",
  GLOBAL: "全球",
} as const;
export type PublicationRegion = (typeof REGIONS)[keyof typeof REGIONS];
export type Region = Exclude<PublicationRegion, typeof REGIONS.GLOBAL>;
export const REGION_FILTER_KEYS = Object.values(REGIONS).filter((r): r is Region => r !== REGIONS.GLOBAL) as [Region, ...Region[]];
export function isPublicationRegion(value: unknown): value is PublicationRegion {
  return Object.values(REGIONS).some(region => region === value);
}
export const REGION_EN: Record<PublicationRegion, string> = {
  [REGIONS.EUROPE]: "Europe", [REGIONS.NORTH_AMERICA]: "North America", [REGIONS.LATIN_AMERICA]: "Latin America",
  [REGIONS.MIDDLE_EAST]: "Middle East", [REGIONS.AFRICA]: "Africa", [REGIONS.APAC]: "APAC",
  [REGIONS.SOUTH_ASIA]: "South Asia", [REGIONS.OCEANIA]: "Oceania", [REGIONS.GLOBAL]: "Global",
};
/** One-time legacy conversion only (migration/import). Never used as a filter predicate. */
const LEGACY_REGIONS: Record<string, Region> = {
  "europe": REGIONS.EUROPE,
  "north-america": REGIONS.NORTH_AMERICA,
  "south-america": REGIONS.LATIN_AMERICA,
  "middle-east": REGIONS.MIDDLE_EAST,
  "africa": REGIONS.AFRICA,
  "apac": REGIONS.APAC,
  "south-asia": REGIONS.SOUTH_ASIA,
  "oceania": REGIONS.OCEANIA,
  "澳洲": REGIONS.OCEANIA, "南美": REGIONS.LATIN_AMERICA, "东南亚": REGIONS.APAC,
};
export function legacyRegion(value: unknown): Region | null {
  if (isPublicationRegion(value)) return value === REGIONS.GLOBAL ? null : value;
  return typeof value === "string" && Object.hasOwn(LEGACY_REGIONS, value) ? LEGACY_REGIONS[value]! : null;
}

export const COUNTRY_TO_REGION = {
  "中国": REGIONS.APAC, "中国香港": REGIONS.APAC, "中国台湾": REGIONS.APAC, "中国澳门": REGIONS.APAC, "日本": REGIONS.APAC, "韩国": REGIONS.APAC, "新加坡": REGIONS.APAC, "马来西亚": REGIONS.APAC, "印度尼西亚": REGIONS.APAC, "泰国": REGIONS.APAC, "越南": REGIONS.APAC, "菲律宾": REGIONS.APAC, "柬埔寨": REGIONS.APAC,
  "印度": REGIONS.SOUTH_ASIA, "巴基斯坦": REGIONS.SOUTH_ASIA, "孟加拉国": REGIONS.SOUTH_ASIA, "斯里兰卡": REGIONS.SOUTH_ASIA, "尼泊尔": REGIONS.SOUTH_ASIA,
  "澳大利亚": REGIONS.OCEANIA, "新西兰": REGIONS.OCEANIA,
  "德国": REGIONS.EUROPE, "英国": REGIONS.EUROPE, "意大利": REGIONS.EUROPE, "波兰": REGIONS.EUROPE, "法国": REGIONS.EUROPE, "西班牙": REGIONS.EUROPE, "葡萄牙": REGIONS.EUROPE, "荷兰": REGIONS.EUROPE, "比利时": REGIONS.EUROPE, "爱尔兰": REGIONS.EUROPE, "丹麦": REGIONS.EUROPE, "挪威": REGIONS.EUROPE, "瑞典": REGIONS.EUROPE, "芬兰": REGIONS.EUROPE, "瑞士": REGIONS.EUROPE, "奥地利": REGIONS.EUROPE, "希腊": REGIONS.EUROPE, "捷克": REGIONS.EUROPE, "罗马尼亚": REGIONS.EUROPE, "匈牙利": REGIONS.EUROPE, "欧盟": REGIONS.EUROPE,
  "美国": REGIONS.NORTH_AMERICA, "加拿大": REGIONS.NORTH_AMERICA,
  "巴西": REGIONS.LATIN_AMERICA, "智利": REGIONS.LATIN_AMERICA, "墨西哥": REGIONS.LATIN_AMERICA, "尼加拉瓜": REGIONS.LATIN_AMERICA, "阿根廷": REGIONS.LATIN_AMERICA, "哥伦比亚": REGIONS.LATIN_AMERICA, "秘鲁": REGIONS.LATIN_AMERICA, "乌拉圭": REGIONS.LATIN_AMERICA, "巴拿马": REGIONS.LATIN_AMERICA,
  "阿联酋": REGIONS.MIDDLE_EAST, "沙特": REGIONS.MIDDLE_EAST, "沙特阿拉伯": REGIONS.MIDDLE_EAST, "阿曼": REGIONS.MIDDLE_EAST, "卡塔尔": REGIONS.MIDDLE_EAST, "科威特": REGIONS.MIDDLE_EAST, "巴林": REGIONS.MIDDLE_EAST, "约旦": REGIONS.MIDDLE_EAST, "以色列": REGIONS.MIDDLE_EAST, "土耳其": REGIONS.MIDDLE_EAST,
  "南非": REGIONS.AFRICA, "埃及": REGIONS.AFRICA, "摩洛哥": REGIONS.AFRICA, "突尼斯": REGIONS.AFRICA, "阿尔及利亚": REGIONS.AFRICA, "肯尼亚": REGIONS.AFRICA, "尼日利亚": REGIONS.AFRICA, "加纳": REGIONS.AFRICA, "纳米比亚": REGIONS.AFRICA,
  "全球": null,
} as const;
export type Country = keyof typeof COUNTRY_TO_REGION;
export const COUNTRIES = Object.keys(COUNTRY_TO_REGION) as Country[];
export const COUNTRY_EN: Record<Country, string> = {
  "中国": "China",
  "中国香港": "Hong Kong",
  "中国台湾": "Taiwan",
  "中国澳门": "Macau",
  "日本": "Japan",
  "韩国": "South Korea",
  "新加坡": "Singapore",
  "马来西亚": "Malaysia",
  "印度尼西亚": "Indonesia",
  "泰国": "Thailand",
  "越南": "Vietnam",
  "菲律宾": "Philippines",
  "柬埔寨": "Cambodia",
  "印度": "India",
  "巴基斯坦": "Pakistan",
  "孟加拉国": "Bangladesh",
  "斯里兰卡": "Sri Lanka",
  "尼泊尔": "Nepal",
  "澳大利亚": "Australia",
  "新西兰": "New Zealand",
  "德国": "Germany",
  "英国": "United Kingdom",
  "意大利": "Italy",
  "波兰": "Poland",
  "法国": "France",
  "西班牙": "Spain",
  "葡萄牙": "Portugal",
  "荷兰": "Netherlands",
  "比利时": "Belgium",
  "爱尔兰": "Ireland",
  "丹麦": "Denmark",
  "挪威": "Norway",
  "瑞典": "Sweden",
  "芬兰": "Finland",
  "瑞士": "Switzerland",
  "奥地利": "Austria",
  "希腊": "Greece",
  "捷克": "Czech Republic",
  "罗马尼亚": "Romania",
  "匈牙利": "Hungary",
  "欧盟": "European Union",
  "美国": "United States",
  "加拿大": "Canada",
  "巴西": "Brazil",
  "智利": "Chile",
  "墨西哥": "Mexico",
  "尼加拉瓜": "Nicaragua",
  "阿根廷": "Argentina",
  "哥伦比亚": "Colombia",
  "秘鲁": "Peru",
  "乌拉圭": "Uruguay",
  "巴拿马": "Panama",
  "阿联酋": "United Arab Emirates",
  "沙特": "Saudi Arabia",
  "沙特阿拉伯": "Saudi Arabia",
  "阿曼": "Oman",
  "卡塔尔": "Qatar",
  "科威特": "Kuwait",
  "巴林": "Bahrain",
  "约旦": "Jordan",
  "以色列": "Israel",
  "土耳其": "Turkey",
  "南非": "South Africa",
  "埃及": "Egypt",
  "摩洛哥": "Morocco",
  "突尼斯": "Tunisia",
  "阿尔及利亚": "Algeria",
  "肯尼亚": "Kenya",
  "尼日利亚": "Nigeria",
  "加纳": "Ghana",
  "纳米比亚": "Namibia",
  "全球": "Global",
};
const ALIASES: Record<string, Country> = { 澳洲: "澳大利亚", 印尼: "印度尼西亚", 香港: "中国香港", 台湾: "中国台湾", 澳门: "中国澳门", 沙特阿拉伯: "沙特", "Saudi Arabia": "沙特" };
export function normalizeCountry(value: unknown): Country | null {
  if (typeof value !== "string") return null;
  const name = ALIASES[value.trim()] ?? COUNTRIES.find(c => COUNTRY_EN[c].toLowerCase() === value.trim().toLowerCase()) ?? value.trim();
  return Object.hasOwn(COUNTRY_TO_REGION, name) ? name as Country : null;
}
export function regionOfCountry(country: unknown): Region | null {
  const normalized = normalizeCountry(country);
  return normalized ? COUNTRY_TO_REGION[normalized] : null;
}
