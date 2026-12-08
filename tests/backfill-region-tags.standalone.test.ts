// Standalone regression tests for the deterministic historical region-tag backfill classifier,
// tag merger, and audit report formatter.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBackfillAudit,
  classifyArticleRegions,
  formatBackfillAudit,
  mergeRegionTags,
  type AuditRecord,
} from "../scripts/backfill-region-tags-core.ts";

test("classifies single-region items by project location or policy jurisdiction across all core BESS markets", () => {
  const cases: Array<{ name: string; input: Parameters<typeof classifyArticleRegions>[0]; expected: string[] }> = [
    {
      name: "UK Ofgem LDES portfolio",
      input: {
        sourceId: "rss-ofgem",
        title: "英国 Ofgem 批准首批 16 个长时储能项目，总规模约 7.65 GW",
        originalTitle: "Ofgem gives green light to first wave of long duration electricity storage projects",
        summary: "Ofgem 公布首批 LDES cap-and-floor 入选项目名单。",
      },
      expected: ["英国"],
    },
    {
      name: "UK grid connection fees stay UK (not US)",
      input: {
        sourceId: "rss-esn",
        title: "英国并网费改革征求意见，NESO 调整输电网排队机制",
        originalTitle: "UK grid connection charges reform proposed by Ofgem and NESO",
        summary: "针对大不列颠输电网并网队列的收费与准入规则修订。",
      },
      expected: ["英国"],
    },
    {
      name: "US FERC interconnection rule",
      input: {
        sourceId: "rss-ferc",
        title: "FERC 更新美国大型储能并网队列规则",
        originalTitle: "FERC updates Order 2023 interconnection queue rules for utility-scale BESS",
        summary: "影响 ERCOT、PJM 与 CAISO 区域电池储能项目并网周期。",
      },
      expected: ["美国"],
    },
    {
      name: "Italy Terna MACSE auction",
      input: {
        sourceId: "rss-ess",
        title: "Terna 完成意大利首轮 MACSE 储能拍卖，出清规模 10 GWh",
        originalTitle: "Terna clears 10 GWh in Italy's first MACSE storage auction",
      },
      expected: ["欧洲"],
    },
    {
      name: "German grid connection reform stays Europe (not US)",
      input: {
        sourceId: "rss-ess",
        title: "德国监管机构 Bundesnetzagentur 批准电池储能并网改革方案",
        originalTitle: "Bundesnetzagentur approves German transmission grid connection reform for battery storage",
      },
      expected: ["欧洲"],
    },
    {
      name: "Middle East EWEC tender",
      input: {
        sourceId: "web-ewec",
        title: "EWEC 授予阿布扎比 1 GW 光储与独立储能项目",
        originalTitle: "EWEC awards 1 GW solar-plus-BESS project in Abu Dhabi",
      },
      expected: ["中东"],
    },
    {
      name: "Australia CIS tender",
      input: {
        sourceId: "rss-ess",
        title: "澳大利亚 CIS 第四轮招标启动，聚焦 4 GWh 可调度储能容量",
        originalTitle: "Australia's CIS Tender 4 opens for 4 GWh of dispatchable storage",
      },
      expected: ["澳大利亚"],
    },
    {
      name: "China domestic policy and projects",
      input: {
        sourceId: "web-infolink",
        title: "国家能源局印发新型储能并网调度新规，青海多座独立储能电站投运",
        originalTitle: "NEA issues China energy storage dispatch rules as Qinghai standalone BESS enters operation",
      },
      expected: ["中国"],
    },
    {
      name: "Southeast Asia Philippines tender (DOE must not trigger US)",
      input: {
        sourceId: "rss-pv-storage",
        title: "菲律宾能源部启动吕宋岛 1 GWh 光储绿色能源拍卖",
        originalTitle: "Philippines DOE launches Green Energy Auction for 1 GWh solar-plus-BESS in Luzon",
      },
      expected: ["东南亚"],
    },
    {
      name: "Latin America Chile project",
      input: {
        sourceId: "rss-esn",
        title: "智利阿塔卡马 4.1 GWh 储能项目完成融资关闭",
        originalTitle: "Grenergy reaches financial close on Oasis de Atacama 4.1 GWh BESS in Chile",
      },
      expected: ["拉美"],
    },
  ];

  for (const c of cases) {
    const res = classifyArticleRegions(c.input);
    assert.deepEqual(res.regions, c.expected, c.name);
    assert.equal(res.crossBorder, false, c.name);
  }
});

test("does not misclassify based on media outlet country or company headquarters", () => {
  // European media reporting Australia CIS -> Australia only (not Europe)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-ess",
      title: "ESS News: 澳大利亚容量投资计划（CIS）新增 4 GWh 招标",
      originalTitle: "Australia's Capacity Investment Scheme opens 4 GWh storage tender",
    }).regions,
    ["澳大利亚"],
  );

  // Australian media reporting US tariffs on Chinese battery imports -> USA only (not Australia, not China)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-pv-au",
      title: "pv magazine Australia 报道：美国宣布对中国产电池电芯加征关税",
      originalTitle: "US imposes new tariffs on Chinese battery imports, reports pv magazine Australia",
    }).regions,
    ["美国"],
  );

  // Chinese supplier (CATL/BYD) supplying Australia / Saudi projects -> project location only (not China)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-esn",
      title: "中国厂商宁德时代签署昆士兰 2 GWh 储能供货合同",
      originalTitle: "Chinese manufacturer CATL signs 2 GWh battery supply contract for Queensland BESS project",
    }).regions,
    ["澳大利亚"],
  );
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-esn",
      title: "中国电池制造商比亚迪向沙特 SPPC 项目交付 1.6 GWh 储能系统",
      originalTitle: "China-based battery maker BYD delivers 1.6 GWh BESS to Saudi Arabia SPPC project",
    }).regions,
    ["中东"],
  );

  // US-based Fluence winning German project -> Europe only (not USA)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-fluence",
      title: "总部位于美国的 Fluence 中标德国巴伐利亚 400 MWh 储能项目",
      originalTitle: "US-based Fluence wins 400 MWh grid-scale BESS contract in Bavaria, Germany",
    }).regions,
    ["欧洲"],
  );

  // China-based CATL supplying Italy MACSE -> Europe only (not China)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-ess",
      title: "China-based CATL 签署意大利 MACSE 项目电池供货协议",
      originalTitle: "China-based CATL signs supply deal for Italy MACSE storage project",
    }).regions,
    ["欧洲"],
  );

  // French developer Neoen in Western Australia -> Australia only (not Europe)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-renew-storage",
      title: "法国开发商 Neoen 在西澳投运 300 MW Collie 独立储能电站",
      originalTitle: "French developer Neoen commissions 300 MW Collie Battery in Western Australia",
    }).regions,
    ["澳大利亚"],
  );

  // Abu Dhabi-based Masdar acquiring UK developer -> UK only (not Middle East)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-esn",
      title: "阿布扎比开发商 Masdar 收购英国储能开发商，将在英格兰建设 1 GWh 电池项目",
      originalTitle: "Abu Dhabi-based Masdar acquires UK BESS developer to build 1 GWh in England",
    }).regions,
    ["英国"],
  );

  // Saudi developer ACWA Power building in Uzbekistan (outside whitelist) -> untagged (not Middle East)
  assert.deepEqual(
    classifyArticleRegions({
      sourceId: "rss-ess",
      title: "沙特开发商 ACWA Power 在乌兹别克斯坦开工建设 500 MWh 储能电站",
      originalTitle: "Saudi developer ACWA Power breaks ground on 500 MWh BESS in Uzbekistan",
    }).regions,
    [],
  );
});

test("supports cross-border multi-region items while ignoring passing body comparisons", () => {
  const ukDe = classifyArticleRegions({
    sourceId: "rss-esn",
    title: "英国与德国签署北海跨境输电与储能合作协议",
    originalTitle: "UK and Germany sign cross-border North Sea interconnector and BESS agreement",
  });
  assert.deepEqual(ukDe.regions, ["欧洲", "英国"]);
  assert.equal(ukDe.crossBorder, true);

  const usAu = classifyArticleRegions({
    sourceId: "rss-esn",
    title: "开发商获 5 亿美元融资，用于德州与昆士兰 1.5 GWh 储能项目组合",
    originalTitle: "Developer secures $500M financing for 1.5 GWh BESS pipeline across Texas and Queensland",
  });
  assert.deepEqual(usAu.regions, ["美国", "澳大利亚"]);
  assert.equal(usAu.crossBorder, true);

  const usCn = classifyArticleRegions({
    sourceId: "rss-pv-storage",
    title: "美国 ITC 细则与中国出口管制政策同步调整影响储能供应链",
    originalTitle: "US ITC rules and China's export controls reshape utility-scale BESS supply chain",
  });
  assert.deepEqual(usCn.regions, ["美国", "中国"]);
  assert.equal(usCn.crossBorder, true);

  // Passing body comparison to US ITC / Italy MACSE must NOT pollute a UK Ofgem headline
  const ukOnly = classifyArticleRegions({
    sourceId: "rss-ofgem",
    title: "Ofgem 公布英国长时储能 cap-and-floor 最终决定",
    originalTitle: "Ofgem publishes UK LDES cap-and-floor final decision",
    bodyText: "Analysts compared the UK cap-and-floor scheme with the US ITC and Italy's MACSE auction.",
  });
  assert.deepEqual(ukOnly.regions, ["英国"]);
  assert.equal(ukOnly.crossBorder, false);
});

test("leaves global, unknown, outside-whitelist, and ambiguous acronym items untagged rather than guessing", () => {
  const untaggedCases: Array<{ name: string; input: Parameters<typeof classifyArticleRegions>[0] }> = [
    {
      name: "Global outlook",
      input: {
        sourceId: "web-infolink",
        title: "2026 年全球储能装机规模预计达到 150 GWh",
        originalTitle: "Global energy storage installations projected to reach 150 GWh in 2026",
      },
    },
    {
      name: "Vendor product launch without target market (vendor is not a jurisdiction regulator)",
      input: {
        sourceId: "rss-fluence",
        title: "Fluence 发布新一代 Gridstack Pro 模块化储能系统平台",
        originalTitle: "Fluence unveils next-generation Gridstack Pro modular BESS platform",
      },
    },
    {
      name: "Canada (must not be mapped to US)",
      input: {
        sourceId: "rss-esn",
        title: "加拿大安大略省 IESO 授标 1.6 GW 电池储能项目",
        originalTitle: "Ontario IESO awards 1.6 GW of battery storage in Canada's LT1 procurement",
      },
    },
    {
      name: "India (must not be guessed into SEA or Australia)",
      input: {
        sourceId: "rss-pv-storage",
        title: "印度 SECI 启动拉贾斯坦邦 2 GWh 独立储能招标",
        originalTitle: "India SECI opens 2 GWh standalone battery storage tender in Rajasthan",
      },
    },
    {
      name: "South Africa (outside whitelist)",
      input: {
        sourceId: "rss-ess",
        title: "南非 Eskom 授标 500 MW 电池储能项目",
        originalTitle: "South Africa Eskom awards 500 MW battery storage projects",
      },
    },
    {
      name: "Round-trip efficiency (RTE) must not match France",
      input: {
        sourceId: "rss-pv-tech",
        title: "新款长时储能系统实现 88% 往返效率（RTE）",
        originalTitle: "New utility-scale BESS reaches 88% round-trip efficiency (RTE) in field test",
      },
    },
  ];

  for (const c of untaggedCases) {
    const res = classifyArticleRegions(c.input);
    assert.deepEqual(res.regions, [], c.name);
    assert.equal(res.basis, "unknown", c.name);
  }

  // California CPUC NEM 3.0 must classify as US (not Australia!)
  const nem3 = classifyArticleRegions({
    sourceId: "rss-pv-usa",
    title: "加州 CPUC NEM 3.0 政策推动户用光储配比提升",
    originalTitle: "California CPUC NEM 3.0 drives residential solar-plus-storage attachment rates",
  });
  assert.deepEqual(nem3.regions, ["美国"]);
});

test("uses statutory T1 regulator source fallback only when text has no explicit region or outside jurisdiction", () => {
  const ofgemFallback = classifyArticleRegions({
    sourceId: "rss-ofgem",
    title: "关于输电网接入排队的最新审查公告",
    originalTitle: "Updated transmission connection queue review announcement",
    summary: "监管机构公布新一轮并网排队清理原则。",
  });
  assert.deepEqual(ofgemFallback.regions, ["英国"]);
  assert.equal(ofgemFallback.basis, "official_source");

  // Even for a T1 regulator source, if title explicitly discusses an outside-whitelist country, do not force fallback
  const bilateralOutside = classifyArticleRegions({
    sourceId: "rss-doe",
    title: "与印度和日本能源部门签署清洁储能技术合作谅解备忘录",
    originalTitle: "Joint clean storage research MOU with India and Japan energy ministries",
  });
  assert.deepEqual(bilateralOutside.regions, []);
  assert.equal(bilateralOutside.basis, "unknown");
});

test("mergeRegionTags is idempotent, preserves technical tags, and respects existing region tags unless replaceExisting is set", () => {
  const first = mergeRegionTags(["政策监管", "并网"], ["美国"]);
  assert.deepEqual(first, { tags: ["政策监管", "并网", "美国"], changed: true, skippedExisting: false });

  // Running again with default options skips existing region cleanly (idempotent)
  const second = mergeRegionTags(first.tags, ["美国"]);
  assert.deepEqual(second, { tags: ["政策监管", "并网", "美国"], changed: false, skippedExisting: true });

  // Running again with replaceExisting and same regions is also idempotent (changed: false)
  const replacedSame = mergeRegionTags(first.tags, ["美国"], { replaceExisting: true });
  assert.deepEqual(replacedSame, { tags: ["政策监管", "并网", "美国"], changed: false, skippedExisting: false });

  // Replacing with updated region corrects without losing technical tags
  const replacedDiff = mergeRegionTags(["政策监管", "并网", "美国"], ["英国"], { replaceExisting: true });
  assert.deepEqual(replacedDiff, { tags: ["政策监管", "并网", "英国"], changed: true, skippedExisting: false });
});

test("buildBackfillAudit and formatBackfillAudit summarize regions, cross-border, unknown, and topic separation", () => {
  const ukGrid = classifyArticleRegions({
    sourceId: "rss-ofgem",
    title: "Ofgem 公布英国并网排队改革方案",
    originalTitle: "Ofgem publishes UK grid connection queue reform",
  });
  const usGrid = classifyArticleRegions({
    sourceId: "rss-ferc",
    title: "FERC 发布美国并网规则更新",
    originalTitle: "FERC updates US interconnection rule",
  });
  const cross = classifyArticleRegions({
    sourceId: "rss-esn",
    title: "英国与德国推进跨境储能互联项目",
    originalTitle: "UK and Germany advance cross-border BESS interconnector",
  });
  const unknown = classifyArticleRegions({
    sourceId: "rss-fluence",
    title: "Fluence 发布新一代储能架构",
    originalTitle: "Fluence announces next-generation storage architecture",
  });

  const records: AuditRecord[] = [
    { articleId: "a1", sourceId: "rss-ofgem", title: "UK grid", selected: true, beforeTags: ["政策监管", "并网"], afterTags: ["政策监管", "并网", "英国"], classification: ukGrid, action: "update" },
    { articleId: "a2", sourceId: "rss-ferc", title: "US grid", selected: true, beforeTags: ["政策监管", "并网"], afterTags: ["政策监管", "并网", "美国"], classification: usGrid, action: "update" },
    { articleId: "a3", sourceId: "rss-esn", title: "UK-DE", selected: false, beforeTags: ["项目进展"], afterTags: ["项目进展", "欧洲", "英国"], classification: cross, action: "update" },
    { articleId: "a4", sourceId: "rss-fluence", title: "Global tech", selected: false, beforeTags: ["技术产品"], afterTags: ["技术产品"], classification: unknown, action: "unchanged" },
  ];

  const audit = buildBackfillAudit(records, 3);
  assert.equal(audit.scanned, 4);
  assert.equal(audit.updated, 3);
  assert.equal(audit.unchanged, 1);
  assert.equal(audit.singleRegionCount, 2);
  assert.equal(audit.crossBorderCount, 1);
  assert.equal(audit.unknownCount, 1);
  assert.equal(audit.countsByRegion["英国"], 2);
  assert.equal(audit.countsByRegion["欧洲"], 1);
  assert.equal(audit.countsByRegion["美国"], 1);
  // UK grid belongs to europe+interconnection (NOT usa), US grid belongs to usa+interconnection
  assert.equal(audit.topicPreview.europe, 2);
  assert.equal(audit.topicPreview.europeAndInterconnection, 1);
  assert.equal(audit.topicPreview.usa, 1);
  assert.equal(audit.topicPreview.usaAndInterconnection, 1);
  assert.equal(audit.topicPreview.interconnection, 2);

  const report = formatBackfillAudit(audit, { apply: false });
  assert.match(report, /DRY-RUN/);
  assert.match(report, /cross-border=1, unknown=1/);
  assert.match(report, /\/topics\/usa \(美国\): 1 \(of which 并网: 1\)/);
  assert.match(report, /\/topics\/europe \(欧洲\|英国\): 2 \(of which 并网: 1\)/);
});
