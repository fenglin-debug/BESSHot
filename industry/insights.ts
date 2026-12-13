/** A short industry annotation, not a second summary; only produce a judgment when evidence permits it. */
export function professionalComment(input: { title: string; summary?: string | null; reason?: string | null }): string | null {
  const text = `${input.title} ${input.summary ?? ""}`;
  const prior = input.reason?.trim().replace(/^批注[：:]\s*/, "") ?? "";
  // Preserve an already actionable, single-sentence judgment. Reject old fact lists and generic endorsements.
  const vague = /值得关注|可供参考|可供比较|读者(?:可|能)|帮助读者|引发关注|具有重要意义|持续关注|有待观察/;
  if (prior && !/[|｜\n]/.test(prior) && !vague.test(prior) &&
      /(?:应|不能|不宜|需要|意味着|约束|门槛|报价|排期|基准|锚点|风险|替代|商业边界)/.test(prior) &&
      prior.replace(/[。！？]$/, "").split(/[。！？]/).length === 1) return prior.replace(/[。！？]$/, "") + "。";
  if (/12[.]4\s*GW|12,?400\s*MW/i.test(text) && /德国|Germany|50Hertz|Amprion|TransnetBW/i.test(text) && /并网|接网|grid connection|interconnection/i.test(text))
    return "并网申请或排队容量不等于确定订单，设备报价和交付排期应以已落实的接入权及商业化节点为准。";
  if (/DEWA|迪拜/i.test(text) && /光储|solar|光伏/i.test(text) && /电价|出清价|tariff|price/i.test(text))
    return "光储联合项目的电价是特定发电与合同口径下的报价锚点，不能直接套用为独立储能的度电成本或投标上限。";
  if (/BNEF|BloombergNEF/i.test(text) && /电池包|battery pack/i.test(text) && /均价|价格|price|survey/i.test(text))
    return "全球电池包均价只能作为采购成本趋势的锚点，海外整站报价仍需单独计入当地交付、PCS、合规和售后成本。";
  if (/(?:[89]|1[0-9]|2[0-9])\s*(?:小时|h\b|hours?)|8h\+/i.test(text) && /招标|授标|中标|auction|tender|award/i.test(text))
    return "明确的长时放电门槛将限制可投技术路线，报价应覆盖实际时长对应的能量配置与全寿命成本，而非简单外推四小时系统。";
  if (/并网|接网|grid connection|interconnection/i.test(text) && /排队|队列|申请|许可|批复|排期|queue|permit|approval/i.test(text))
    return "接入权和并网时间决定项目何时能形成可交付订单，供货排期不宜仅按公布的申请容量制定。";
  if (/招标|中标|授标|拍卖|auction|tender|award/i.test(text) && /出清价|电价|容量价格|tariff|clearing price|capacity price/i.test(text))
    return "出清价格可用于建立报价边界，但须先核对结算单位、合同期限与可用容量义务，不能将不同合同口径直接横比。";
  return null;
}
