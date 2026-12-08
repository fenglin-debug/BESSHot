// Curated, 100% factual initial overseas energy storage projects & tenders (Dec 2026).
// Kept outside release migrations; seeded idempotently on startup when empty or via CLI/admin.
import { closeDb, sql, type Db } from "@aihot/backend/db";
import { mergeEvidence, type TrackerProjectInput } from "../shared.ts";

export const INITIAL_TRACKER_PROJECTS: readonly TrackerProjectInput[] = [
  {
    slug: "au-cis-tender-9-storage",
    name: "澳大利亚 CIS 第 9 轮国家招标（储能部分）",
    region: "australia",
    country: "澳大利亚",
    ownerDeveloper: null,
    procurerRegulator: "澳大利亚联邦政府（CIS）",
    stage: "developer_awarded",
    techCategory: "lithium",
    technology: "电池储能（大储，平均时长 >4h）",
    powerMw: 1600,
    energyMwh: 6500,
    durationHours: 4,
    scopeKind: "portfolio_total",
    capacityScope: "本轮 17 个授标项目合计储能容量（配套 5.4 GW 发电，平均储能时长超过 4 小时）",
    capacityConfirmed: true,
    nextMilestone: null,
    evidence: [
      {
        title: "Australia awards 6.5 GWh of storage in CIS tender",
        source: "ESS News",
        url: "https://www.ess-news.com/2026/12/02/australia-awards-6-5-gwh-of-storage-in-cis-tender/",
        publishedAt: "2026-12-02",
      },
    ],
    verifiedAt: "2026-12-03",
    notes: "澳大利亚产能投资计划（CIS）第 9 轮授标汇总记录，统计口径为 17 个中标项目的储能合计规模；各单体项目的开发商与设备采购节点需按单项目公告分别跟踪。",
  },
  {
    slug: "uk-ofgem-ldes-window-1-portfolio",
    name: "英国 Ofgem 首批长时储能（LDES）Cap-and-Floor 入选组合",
    region: "europe",
    country: "英国",
    ownerDeveloper: null,
    procurerRegulator: "Ofgem",
    stage: "policy_shortlist",
    techCategory: "ldes_portfolio",
    technology: "多技术长时储能组合（含抽水蓄能、压缩空气、锂电、液流/锌混合等共 16 个项目）",
    powerMw: 7650,
    energyMwh: null,
    durationHours: null,
    scopeKind: "portfolio_total",
    capacityScope: "首批 16 个入选项目总功率（公开总表以 7.65 GW 汇总，后续需融资关闭与最终商业协议，各技术路线容量需按单项目分别核实）",
    capacityConfirmed: false,
    nextMilestone: "各入选项目推进融资关闭（FID）与最终 Cap-and-Floor 商业协议",
    evidence: [
      {
        title: "Ofgem gives green light to first wave of long duration electricity storage projects",
        source: "Ofgem",
        url: "https://www.ofgem.gov.uk/press-release/ofgem-gives-green-light-first-wave-long-duration-electricity-storage-projects",
        publishedAt: "2026-12-04",
      },
    ],
    verifiedAt: "2026-12-08",
    notes: "英国首轮长时储能 Cap-and-Floor 机制首批入选组合总功率，涵盖抽水蓄能、压缩空气、锂电及液流/锌混合等多种路线；处于政策支持入选阶段，不等同于已进入设备询价或开工建设。",
  },
  {
    slug: "de-tso-grid-approval-35-bess",
    name: "德国四家主干网 TSO 联合批复大型储能并网（含 Orrön Energy 等 35 个储能项目）",
    region: "europe",
    country: "德国",
    ownerDeveloper: "Orrön Energy（获批 1.8 GW 储能 + 2.1 GW 数据中心）等 35 个储能项目开发商",
    procurerRegulator: "德国四家高压主干电网公司（TSO）",
    stage: "grid_approved",
    techCategory: "undisclosed",
    technology: "大型电池储能（35 个获批并网项目，具体电芯化学体系未逐一披露）",
    powerMw: 12400,
    energyMwh: null,
    durationHours: null,
    scopeKind: "portfolio_total",
    capacityScope: "单日联合批复的 35 个大型储能项目合计并网功率（仅统计储能，不含同日批复的 12 个共 5.6 GW 数据中心）",
    capacityConfirmed: false,
    nextMilestone: "2030 年起陆续并网（前期环评与审批推进）",
    evidence: [
      {
        title: "Orrön Energy awarded German grid connections for 4 GW of battery energy storage, data centers",
        source: "ESS News",
        url: "https://www.ess-news.com/2026/12/02/orron-energy-awarded-german-grid-connections-for-4-gw-of-battery-energy-storage-data-centers/",
        publishedAt: "2026-12-02",
      },
    ],
    verifiedAt: "2026-12-03",
    notes: "德国四家高压主干电网公司同日共发出 54 份接网许可，此处仅统计其中 35 个大型储能项目的 12.4 GW 批复功率；各项目仍需完成环评、审批与融资等后续流程。",
  },
  {
    slug: "br-lrcap-round-1-bess",
    name: "巴西首轮储能容量储备拍卖（LRCAP）",
    region: "latam",
    country: "巴西",
    ownerDeveloper: "Bessin (540 MW)、Engie (300 MW)、EDF (275.9 MW) 等共 69 个中标项目",
    procurerRegulator: null,
    stage: "developer_awarded",
    techCategory: "lithium",
    technology: "电池储能（4 小时容量储备大储）",
    powerMw: 2172.6,
    energyMwh: 8690,
    durationHours: 4,
    scopeKind: "portfolio_total",
    capacityScope: "首轮 69 个中标项目合计容量（15 年容量合约，均价较上限低 53.58%）",
    capacityConfirmed: true,
    nextMilestone: null,
    evidence: [
      {
        title: "Brazil's first battery capacity auction awards 2.17 GW at 53.58% discount",
        source: "ESS News",
        url: "https://www.ess-news.com/2026/12/03/brazils-first-battery-capacity-auction-awards-2-17-gw-at-53-58-discount/",
        publishedAt: "2026-12-03",
      },
    ],
    verifiedAt: "2026-12-04",
    notes: "共 24 家投标方参与、69 个项目中标，年均出清价较政府最高限价低 53.58%；巴伊亚州与米纳斯吉拉斯州合计占中标容量的 52.7%。",
  },
  {
    slug: "au-acen-new-england-rez-bess",
    name: "澳大利亚 ACEN 新英格兰 REZ 储能项目",
    region: "australia",
    country: "澳大利亚",
    ownerDeveloper: "ACEN",
    procurerRegulator: null,
    stage: "commissioned",
    techCategory: "lithium",
    technology: "电池储能（2 小时电网侧大储）",
    powerMw: 200,
    energyMwh: 400,
    durationHours: 2,
    scopeKind: "project_total",
    capacityScope: "单体项目已建成并网投运容量（通过澳洲 R2 并网测试并进入全容量运行）",
    capacityConfirmed: true,
    nextMilestone: null,
    evidence: [
      {
        title: "ACEN's 400 MWh New England REZ battery enters full operation",
        source: "pv magazine Australia",
        url: "https://www.pv-magazine-australia.com/2026/12/04/acens-400-mwh-new-england-rez-battery-enters-full-operation/",
        publishedAt: "2026-12-04",
      },
    ],
    verifiedAt: "2026-12-04",
    notes: "项目已通过澳大利亚 R2 并网测试并投入全容量运行，属于已完成交付投运的参考案例。",
  },
];

/** Idempotently inserts any missing curated seed projects without modifying existing rows. */
export async function seedInitialProjects(db: Db = sql): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;
  for (const item of INITIAL_TRACKER_PROJECTS) {
    const evidence = mergeEvidence([], item.evidence);
    const rows = await db<{ slug: string }[]>`
      INSERT INTO tracker_projects (
        slug, name, region, country, owner_developer, procurer_regulator,
        stage, tech_category, technology, power_mw, energy_mwh, duration_hours,
        scope_kind, capacity_scope, capacity_confirmed, next_milestone,
        evidence, verified_at, notes
      ) VALUES (
        ${item.slug}, ${item.name}, ${item.region}, ${item.country}, ${item.ownerDeveloper}, ${item.procurerRegulator},
        ${item.stage}, ${item.techCategory}, ${item.technology}, ${item.powerMw}, ${item.energyMwh}, ${item.durationHours},
        ${item.scopeKind}, ${item.capacityScope}, ${item.capacityConfirmed}, ${item.nextMilestone},
        ${db.json(evidence as never)}, ${item.verifiedAt}::date, ${item.notes}
      )
      ON CONFLICT (slug) DO NOTHING
      RETURNING slug
    `;
    if (rows.length > 0) inserted++;
    else skipped++;
  }
  return { inserted, skipped };
}

/**
 * Seeds curated initial projects only when `tracker_projects` is completely empty,
 * so operator edits or intentional deletions are never overwritten across restarts.
 */
export async function ensureSeededProjects(db: Db = sql): Promise<{ seeded: boolean; inserted: number }> {
  const [state] = await db<{ has_rows: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM tracker_projects) AS has_rows
  `;
  if (state?.has_rows) return { seeded: false, inserted: 0 };
  const res = await seedInitialProjects(db);
  return { seeded: res.inserted > 0, inserted: res.inserted };
}

if (import.meta.main) {
  try {
    const res = await seedInitialProjects();
    console.log(`project-tracker seed complete: ${res.inserted} inserted, ${res.skipped} skipped`);
  } finally {
    await closeDb();
  }
}
