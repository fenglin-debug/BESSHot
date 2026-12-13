// Unified formatting for power and energy capacity figures in titles and summaries:
// thousands separators on >=4-digit integers, single space between number and unit,
// and spaced slash between paired power/energy ratings (e.g. "1,288 MW / 12,302 MWh", "7.1 GW").

const URL_SEGMENT = /https?:\/\/\S+/g;
const POWER_UNIT = /(?<![A-Za-z0-9.,])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(TWh|TW|GWh|GWac|GWdc|GW|MWh|MWac|MWdc|MW|kWh|kW|KWh|KW)(?![A-Za-z0-9])/g;
const PAIRED_SLASH = /(TWh|TW|GWh|GWac|GWdc|GW|MWh|MWac|MWdc|MW|kWh|kW)\s*\/\s*(?=\d)/g;

function normalizeUnit(unit: string): string {
  if (unit === "KW") return "kW";
  if (unit === "KWh") return "kWh";
  return unit;
}

function formatNumber(raw: string): string {
  const clean = raw.replace(/,/g, "");
  const [intPart, decPart] = clean.split(".");
  if (!intPart) return raw;
  const formattedInt = intPart.length >= 4 ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : intPart;
  return decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}

function formatSegment(segment: string): string {
  const withUnits = segment.replace(POWER_UNIT, (_, num: string, unit: string) => `${formatNumber(num)} ${normalizeUnit(unit)}`);
  return withUnits.replace(PAIRED_SLASH, "$1 / ");
}

/** Normalize power/capacity figures in prose while leaving URLs untouched. */
export function formatPowerCapacity(text: string): string {
  if (!text) return text;
  let result = "";
  let lastIndex = 0;
  for (const match of text.matchAll(URL_SEGMENT)) {
    const start = match.index ?? 0;
    result += formatSegment(text.slice(lastIndex, start));
    result += match[0];
    lastIndex = start + match[0].length;
  }
  result += formatSegment(text.slice(lastIndex));
  return result;
}

