import { PROJECT_LEAD_STAGES, type ProjectLead } from "@aihot/contracts/site";
import { z } from "zod";

export const ProjectLeadSchema = z.object({
  name: z.string().trim().min(3).max(160),
  country: z.string().trim().min(1).max(70).nullable().catch(null),
  owner: z.string().trim().min(1).max(140).nullable().catch(null),
  powerMw: z.number().positive().nullable().catch(null),
  energyMwh: z.number().positive().nullable().catch(null),
  stage: z.enum(PROJECT_LEAD_STAGES).nullable().catch(null),
});

export const ProjectExtractionSchema = ProjectLeadSchema.extend({
  quote: z.string().trim().min(1).max(600),
}).nullable().catch(null);

const STORAGE = /储能|蓄能|\b(?:bess|(?:battery|energy|pumped hydro) storage)\b/i;
const OTHER_ASSET = /光伏|风电|发电侧|\b(?:solar|photovoltaic|pv|wind|generation)\b/i;
const OTHER_SCOPE = /共计|总装机|合计|项目组合|招标规模|火灾试验|消防测试|\b(?:portfolio|pipeline|fire test|across (?:\d+ |several )?projects)\b/i;
const PHASE = /第?[一二三四五六七八九十\d]+期|\bphase[ -]+(?:[ivx]+|\d+)\b/gi;
const CAPACITY = /(?<![\d.,])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(GW[hH]?|MW[hH]?|kW[hH]?)(?![a-z])/gi;
const STORAGE_RATING_BEFORE = /(?:储能(?:功率|容量|规模)?|\b(?:bess|(?:battery|energy) storage)(?: (?:capacity|rating))?)\s*(?:of|rated at|为|达|[:：])?\s*$/i;
const STORAGE_RATING_AFTER = /^(?:\s*\/\s*\d+(?:,\d{3})*(?:\.\d+)?\s*(?:GWh|MWh|kWh))?\s*(?:的\s*)?(?:电池储能|储能|\b(?:bess|(?:battery|energy) storage)\b)/i;
const STAGE = {
  announced: /已公布|已宣布|宣布建设|拟建|规划建设|\b(?:announces?|plans? to build|proposes?)\b/i,
  tender: /发布招标|启动招标|公开招标|\b(?:issued? (?:a |the )?tender|opened? (?:a |the )?tender|invites? bids)\b/i,
  awarded: /已授标|宣布中标|正式授标|\b(?:awarded|won the (?:contract|tender)|selected as winner)\b/i,
  financing: /完成融资|获融资|融资关闭|\b(?:financial close|secured? financing|closed financing)\b/i,
  construction: /已开工|正式开工|在建|动工|破土动工|\b(?:under construction|began construction|construction started|broke ground)\b/i,
  operation: /已投运|正式投运|投入商业运行|已并网投运|已投入运营|\b(?:entered commercial operation|began operating|now operational|has been commissioned)\b/i,
} satisfies Record<(typeof PROJECT_LEAD_STAGES)[number], RegExp>;
const QUALIFIED_STAGE = /预计|计划于|有望|待批准|尚未|未能|曾经|去年|\b(?:expected|scheduled|previously|last year|not yet|will)\b/i;

export function groundProjectLead(
  value: z.infer<typeof ProjectExtractionSchema>,
  grounded: (quote: string) => string | null,
): ProjectLead | null {
  if (!value) return null;
  const quote = grounded(value.quote);
  const contains = (text: string, phrase: string) => text.toLowerCase().includes(phrase.toLowerCase());
  if (!quote || !contains(quote, value.name)) return null;
  const clauses = quote.split(/(?<=[。！？；;])\s*|(?<=[.!?])\s+/).filter(clause =>
    contains(clause, value.name) && STORAGE.test(clause) && !OTHER_SCOPE.test(clause) &&
    [...clause.matchAll(PHASE)].every(match => contains(value.name, match[0])));
  // An exact number elsewhere in the article or in a mixed-technology sentence does not identify
  // the output field's asset. Keep the cited project name and leave those fields unknown.
  const quantities = clauses.flatMap(clause => [...clause.matchAll(CAPACITY)].filter(match =>
    !OTHER_ASSET.test(clause) || STORAGE_RATING_BEFORE.test(clause.slice(0, match.index)) ||
    STORAGE_RATING_AFTER.test(clause.slice(match.index + match[0].length))));
  const confirmedCapacity = (amount: number | null, energy: boolean): number | null => {
    if (amount === null) return null;
    const values = new Set<number>();
    for (const match of quantities) {
      const unit = match[2]!.toLowerCase();
      if (unit.endsWith("h") !== energy) continue;
      const scale = unit.startsWith("g") ? 1000 : unit.startsWith("k") ? 0.001 : 1;
      values.add(Number(match[1]!.replaceAll(",", "")) * scale);
    }
    return values.size === 1 && Math.abs([...values][0]! - amount) < 0.000001 ? amount : null;
  };
  const stages = PROJECT_LEAD_STAGES.filter(stage => clauses.some(clause => STAGE[stage].test(clause) &&
    (stage === "announced" || !QUALIFIED_STAGE.test(clause))));
  return {
    name: value.name,
    country: value.country && clauses.some(clause => contains(clause, value.country!)) ? value.country : null,
    owner: value.owner && clauses.some(clause => contains(clause, value.owner!)) ? value.owner : null,
    stage: stages.length === 1 && stages[0] === value.stage ? value.stage : null,
    powerMw: confirmedCapacity(value.powerMw, false),
    energyMwh: confirmedCapacity(value.energyMwh, true),
  };
}
