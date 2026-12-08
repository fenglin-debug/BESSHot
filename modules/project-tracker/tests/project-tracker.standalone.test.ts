// Standalone unit tests for modules/project-tracker (no live PostgreSQL required).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { migrationPlan } from "../../../scripts/migration-safety.ts";
import moduleDecl from "../module.ts";
import serverModule from "../server.ts";
import {
  computeFacets,
  dedupeProjects,
  filterProjects,
  formatDurationHours,
  formatEnergyMwh,
  formatPowerMw,
  formatProjectBriefText,
  mergeEvidence,
  mergeProjectRecord,
  summarizeProjects,
  TRACKER_CLICK_TARGET_PATTERN,
  TRACKER_REGIONS,
  TRACKER_STAGES,
  TRACKER_TECH_CATEGORIES,
  trackerClickTarget,
  type TrackerListResponse,
  type TrackerProject,
  type TrackerProjectInput,
} from "../shared.ts";
import { INITIAL_TRACKER_PROJECTS } from "../backend/seed.ts";
import { renderTrackerAgentMarkdown } from "../backend/store.ts";
import { MCP_LIST_PROJECTS_INPUT, trackerProjectCreateSchema } from "../backend/validation.ts";

function toProject(input: TrackerProjectInput, updatedAt = "2026-12-08T00:00:00.000Z"): TrackerProject {
  return { ...input, updatedAt };
}

test("curated initial projects are valid, industry-neutral, and preserve null for undisclosed fields", () => {
  assert.equal(INITIAL_TRACKER_PROJECTS.length, 5);
  const slugs = new Set<string>();
  for (const raw of INITIAL_TRACKER_PROJECTS) {
    const parsed = trackerProjectCreateSchema.parse(raw);
    assert.ok(!slugs.has(parsed.slug), `duplicate seed slug ${parsed.slug}`);
    slugs.add(parsed.slug);
    assert.ok(parsed.evidence.length >= 1, `${parsed.slug} must include public evidence`);
    const combined = JSON.stringify(parsed);
    assert.ok(!/寰泰|huantai/i.test(combined), "public tracker seed must stay strictly industry-neutral");
  }

  const bySlug = new Map(INITIAL_TRACKER_PROJECTS.map((p) => [p.slug, p]));
  const ofgem = bySlug.get("uk-ofgem-ldes-window-1-portfolio")!;
  assert.equal(ofgem.stage, "policy_shortlist");
  assert.equal(ofgem.powerMw, 7650);
  assert.equal(ofgem.energyMwh, null);
  assert.equal(ofgem.ownerDeveloper, null);
  assert.equal(ofgem.capacityConfirmed, false);

  const germany = bySlug.get("de-tso-grid-approval-35-bess")!;
  assert.equal(germany.stage, "grid_approved");
  assert.equal(germany.powerMw, 12400);
  assert.equal(germany.energyMwh, null);

  const brazil = bySlug.get("br-lrcap-round-1-bess")!;
  assert.equal(brazil.stage, "developer_awarded");
  assert.equal(brazil.powerMw, 2172.6);
  assert.equal(brazil.energyMwh, 8690);
  assert.equal(brazil.procurerRegulator, null);

  const cis = bySlug.get("au-cis-tender-9-storage")!;
  assert.equal(cis.stage, "developer_awarded");
  assert.equal(cis.powerMw, 1600);
  assert.equal(cis.energyMwh, 6500);
  assert.equal(cis.ownerDeveloper, null);

  const acen = bySlug.get("au-acen-new-england-rez-bess")!;
  assert.equal(acen.stage, "commissioned");
  assert.equal(acen.powerMw, 200);
  assert.equal(acen.energyMwh, 400);
  assert.equal(acen.durationHours, 2);
});

test("anti-double-counting: 3 media reports on one slug merge evidence into one record without tripling capacity", () => {
  const base = INITIAL_TRACKER_PROJECTS.find((p) => p.slug === "au-cis-tender-9-storage")!;
  const media2: TrackerProjectInput = {
    ...base,
    evidence: [
      {
        title: "CIS Tender 9 confirms 1.6 GW / 6.5 GWh storage winners",
        source: "RenewEconomy",
        url: "https://reneweconomy.com.au/cis-tender-9-storage-winners/?utm_source=newsletter",
        publishedAt: "2026-12-02",
      },
    ],
    verifiedAt: "2026-12-04",
  };
  const media3: TrackerProjectInput = {
    ...base,
    evidence: [
      {
        title: "Federal government awards 17 hybrid and battery projects in CIS round 9",
        source: "pv magazine Australia",
        url: "https://www.pv-magazine-australia.com/2026/12/03/cis-round-9-storage/",
        publishedAt: "2026-12-03",
      },
      // Duplicate of media2 URL with different trailing slash and UTM params
      {
        title: "Duplicate link",
        source: "RenewEconomy",
        url: "https://reneweconomy.com.au/cis-tender-9-storage-winners",
      },
    ],
    verifiedAt: "2026-12-05",
  };

  const mergedOnce = mergeProjectRecord(base, media2);
  const mergedTwice = mergeProjectRecord(mergedOnce, media3);
  assert.equal(mergedTwice.slug, base.slug);
  assert.equal(mergedTwice.powerMw, 1600, "powerMw must never be summed across media reports");
  assert.equal(mergedTwice.energyMwh, 6500, "energyMwh must never be summed across media reports");
  assert.equal(mergedTwice.evidence.length, 3, "distinct media sources are preserved while duplicate URLs collapse");
  assert.equal(mergedTwice.verifiedAt, "2026-12-05");

  // Even if duplicate slugs somehow enter a list, dedupeProjects and summarizeProjects refuse to double-count.
  const duplicateList = [
    toProject(base, "2026-12-03T01:00:00.000Z"),
    toProject(media2, "2026-12-04T01:00:00.000Z"),
    toProject(media3, "2026-12-05T01:00:00.000Z"),
  ];
  const deduped = dedupeProjects(duplicateList);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]!.evidence.length, 3);

  const summary = summarizeProjects(duplicateList);
  assert.equal(summary.totalProjects, 1);
  assert.equal(summary.totalPowerMw, 1600);
  assert.equal(summary.totalEnergyMwh, 6500);
  assert.equal(summary.confirmedPowerMw, 1600);
});

test("summarizeProjects separates confirmed vs pending capacity and tracks partial MWh disclosure honestly", () => {
  const projects = INITIAL_TRACKER_PROJECTS.map((p) => toProject(p));
  const summary = summarizeProjects(projects);

  assert.equal(summary.totalProjects, 5);
  assert.equal(summary.confirmedCount, 3); // CIS 9, Brazil LRCAP, ACEN
  assert.equal(summary.plannedOrPendingCount, 2); // Ofgem LDES, Germany 4 TSOs
  assert.equal(summary.powerDisclosedCount, 5);
  assert.equal(summary.energyDisclosedCount, 3); // Ofgem & Germany have null MWh
  assert.equal(summary.totalPowerMw, 24022.6); // 1600 + 7650 + 12400 + 2172.6 + 200
  assert.equal(summary.confirmedPowerMw, 3972.6); // 1600 + 2172.6 + 200
  assert.equal(summary.totalEnergyMwh, 15590); // 6500 + 8690 + 400
  assert.equal(summary.confirmedEnergyMwh, 15590);
  assert.equal(summary.countriesCount, 4); // 澳大利亚, 英国, 德国, 巴西
  assert.equal(summary.latestVerifiedAt, "2026-12-08");
});

test("filtering distinguishes opportunity stages, regions, tech categories, confirmation state, and keywords", () => {
  const projects = INITIAL_TRACKER_PROJECTS.map((p) => toProject(p));

  // Stage differentiation: policy_shortlist vs developer_awarded vs grid_approved vs commissioned vs rfq_open
  assert.deepEqual(
    filterProjects(projects, { stage: "policy_shortlist" }).map((p) => p.slug),
    ["uk-ofgem-ldes-window-1-portfolio"],
  );
  assert.deepEqual(
    filterProjects(projects, { stage: "developer_awarded" }).map((p) => p.slug).sort(),
    ["au-cis-tender-9-storage", "br-lrcap-round-1-bess"],
  );
  assert.deepEqual(
    filterProjects(projects, { stage: "grid_approved" }).map((p) => p.slug),
    ["de-tso-grid-approval-35-bess"],
  );
  assert.deepEqual(
    filterProjects(projects, { stage: "commissioned" }).map((p) => p.slug),
    ["au-acen-new-england-rez-bess"],
  );
  assert.deepEqual(filterProjects(projects, { stage: "rfq_open" }), []);

  // Region filter
  assert.deepEqual(
    filterProjects(projects, { region: "europe" }).map((p) => p.slug).sort(),
    ["de-tso-grid-approval-35-bess", "uk-ofgem-ldes-window-1-portfolio"],
  );
  assert.deepEqual(
    filterProjects(projects, { region: "australia" }).map((p) => p.slug).sort(),
    ["au-acen-new-england-rez-bess", "au-cis-tender-9-storage"],
  );

  // Tech & confirmation & keyword search
  assert.deepEqual(
    filterProjects(projects, { tech: "ldes_portfolio" }).map((p) => p.slug),
    ["uk-ofgem-ldes-window-1-portfolio"],
  );
  assert.equal(filterProjects(projects, { confirmed: true }).length, 3);
  assert.equal(filterProjects(projects, { confirmed: false }).length, 2);
  assert.deepEqual(
    filterProjects(projects, { q: "Orrön" }).map((p) => p.slug),
    ["de-tso-grid-approval-35-bess"],
  );
  assert.deepEqual(
    filterProjects(projects, { q: "Engie" }).map((p) => p.slug),
    ["br-lrcap-round-1-bess"],
  );
});

test("empty/null formatting and validation schemas reject unsafe or fabricated inputs", async () => {
  assert.equal(formatPowerMw(null), "—");
  assert.equal(formatPowerMw(200), "200 MW");
  assert.equal(formatPowerMw(7650), "7.65 GW");
  assert.equal(formatEnergyMwh(null), "—");
  assert.equal(formatEnergyMwh(400), "400 MWh");
  assert.equal(formatEnergyMwh(8690), "8.69 GWh");
  assert.equal(formatDurationHours(null), "—");
  assert.equal(formatDurationHours(4), "4 h");

  // Whitespace nullable strings normalize cleanly to null
  const normalized = trackerProjectCreateSchema.parse({
    ...INITIAL_TRACKER_PROJECTS[0]!,
    slug: "  Test_Project_01 ",
    ownerDeveloper: "   ",
    procurerRegulator: "",
    nextMilestone: "  ",
    notes: "",
    powerMw: "",
    energyMwh: null,
    durationHours: null,
  });
  assert.equal(normalized.slug, "test-project-01");
  assert.equal(normalized.ownerDeveloper, null);
  assert.equal(normalized.procurerRegulator, null);
  assert.equal(normalized.nextMilestone, null);
  assert.equal(normalized.notes, null);
  assert.equal(normalized.powerMw, null);

  // Rejects missing evidence, unsafe URLs, invalid dates, negative capacity
  assert.throws(() => trackerProjectCreateSchema.parse({ ...INITIAL_TRACKER_PROJECTS[0]!, evidence: [] }));
  assert.throws(() =>
    trackerProjectCreateSchema.parse({
      ...INITIAL_TRACKER_PROJECTS[0]!,
      evidence: [{ title: "bad", source: "x", url: "javascript:alert(1)" }],
    }),
  );
  assert.throws(() => trackerProjectCreateSchema.parse({ ...INITIAL_TRACKER_PROJECTS[0]!, verifiedAt: "2026-02-30" }));
  assert.throws(() => trackerProjectCreateSchema.parse({ ...INITIAL_TRACKER_PROJECTS[0]!, powerMw: -50 }));

  // MCP input accepts `{}` so scripts/mcp-check.ts succeeds even on an empty DB
  const parsedEmpty = await MCP_LIST_PROJECTS_INPUT.safeParseAsync({});
  assert.equal(parsedEmpty.success, true);
  assert.equal(parsedEmpty.data?.limit, 20);
});

test("Agent/MCP Markdown rendering handles both empty database and populated records cleanly", () => {
  const emptyRes: TrackerListResponse = {
    schemaVersion: 1,
    projects: [],
    summary: summarizeProjects([]),
    facets: computeFacets([]),
    filters: { region: null, stage: null, tech: null, confirmed: null, q: null },
    disclaimer: "test",
  };
  const emptyMd = renderTrackerAgentMarkdown(emptyRes);
  assert.ok(emptyMd.includes("海外储能项目与招标跟踪"));
  assert.ok(emptyMd.includes("暂无公开跟踪"));
  assert.ok(emptyMd.includes("不要凭训练记忆编造"));

  const populated = INITIAL_TRACKER_PROJECTS.map((p) => toProject(p));
  const fullRes: TrackerListResponse = {
    schemaVersion: 1,
    projects: populated,
    summary: summarizeProjects(populated),
    facets: computeFacets(populated),
    filters: { region: null, stage: null, tech: null, confirmed: null, q: null },
    disclaimer: "按唯一项目去重",
  };
  const fullMd = renderTrackerAgentMarkdown(fullRes);
  assert.ok(fullMd.includes("不可信外部资料开始"));
  assert.ok(fullMd.includes("政策支持入选"));
  assert.ok(fullMd.includes("开发商中标/授标"));
  assert.ok(fullMd.includes("并网许可/批复"));
  assert.ok(fullMd.includes("并网投运"));
  assert.ok(fullMd.includes("未披露"));
  assert.ok(fullMd.includes("https://www.ofgem.gov.uk/"));

  const brief = formatProjectBriefText(populated[0]!, "https://besshot.fenglinai.com/tracker");
  assert.ok(brief.includes(populated[0]!.name));
  assert.ok(brief.includes(populated[0]!.evidence[0]!.url));
});

test("mergeEvidence deduplicates equivalent URLs while preserving distinct sources", () => {
  const merged = mergeEvidence(
    [{ title: "First", source: "ESS News", url: "https://www.ess-news.com/2026/12/02/example/" }],
    [
      { title: "Same with utm", source: "ESS News", url: "https://WWW.ESS-NEWS.COM/2026/12/02/example?utm_source=x" },
      { title: "Second", source: "Ofgem", url: "https://www.ofgem.gov.uk/press-release/example" },
    ],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0]!.url, "https://www.ess-news.com/2026/12/02/example/");
  assert.equal(merged[1]!.source, "Ofgem");
});

test("module migrations stay in assigned 0210-0219 range and pass online migration safety", () => {
  const dir = path.resolve(import.meta.dirname, "../migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  assert.ok(files.length >= 3, "expected table + index migrations");

  for (const file of files) {
    assert.match(file, /^021[0-9]_[a-z0-9_]+\.sql$/, `${file} must be in assigned range 0210_..0219_`);
    const sqlText = readFileSync(path.join(dir, file), "utf8");
    const plan = migrationPlan(sqlText);
    if (file.startsWith("0210_")) {
      assert.equal(plan.kind, "transaction", `${file} should be a single CREATE TABLE transaction`);
    } else {
      assert.equal(plan.kind, "index", `${file} should be a CONCURRENTLY index migration`);
    }
  }
});

test("module and server declarations satisfy framework contracts", () => {
  assert.equal(moduleDecl.name, "project-tracker");
  assert.ok(Array.isArray(moduleDecl.apiPaths) && moduleDecl.apiPaths.every((re) => re instanceof RegExp));
  const pages = (moduleDecl.pages ?? []).flatMap((p) => ("layout" in p ? p.pages : [p]));
  assert.ok(pages.some((p) => p.path === "tracker" && !p.admin));
  assert.ok(pages.some((p) => p.path === "tracker" && p.admin === true && Boolean(p.nav)));

  assert.equal(serverModule.name, "project-tracker");
  assert.equal(typeof serverModule.http, "function");
  assert.equal(typeof serverModule.sitemap?.entries, "function");
  assert.equal(typeof serverModule.llms, "function");
  const abilities = serverModule.agent?.abilities ?? [];
  assert.equal(abilities.length, 1);
  assert.equal(abilities[0]!.path, "/projects");
  assert.equal(abilities[0]!.mcp.tool, "list_projects");
});

test("tracker click targets conform to the shared analytics allowlist pattern", () => {
  const samples = [
    trackerClickTarget("search"),
    trackerClickTarget("filter-reset"),
    trackerClickTarget("filter-region", "all"),
    ...TRACKER_REGIONS.map((r) => trackerClickTarget("filter-region", r)),
    ...TRACKER_STAGES.map((s) => trackerClickTarget("filter-stage", s)),
    ...TRACKER_TECH_CATEGORIES.map((k) => trackerClickTarget("filter-tech", k)),
    trackerClickTarget("filter-status", "confirmed"),
    trackerClickTarget("filter-status", "pending"),
    ...INITIAL_TRACKER_PROJECTS.flatMap((p) => [
      trackerClickTarget("evidence", p.slug),
      trackerClickTarget("copy", p.slug),
      trackerClickTarget("expand", p.slug),
    ]),
    trackerClickTarget("evidence", "very-long-slug-that-exceeds-forty-eight-characters-in-total-length-for-testing"),
  ];
  for (const target of samples) {
    assert.match(target, TRACKER_CLICK_TARGET_PATTERN, `invalid click target: ${target}`);
  }
});

test("HTTP routes reject invalid public queries/slugs with 400 and unauthenticated admin writes with 401", async () => {
  const app = Fastify();
  serverModule.http!(app);
  await app.ready();
  try {
    const badRegion = await app.inject({ method: "GET", url: "/api/tracker/projects?region=mars" });
    assert.equal(badRegion.statusCode, 400);
    assert.equal(badRegion.json().code, "invalid_request");

    const badStage = await app.inject({ method: "GET", url: "/api/tracker/projects?stage=rumor" });
    assert.equal(badStage.statusCode, 400);
    assert.equal(badStage.json().code, "invalid_request");

    const badSlug = await app.inject({ method: "GET", url: "/api/tracker/projects/INVALID_SLUG!" });
    assert.equal(badSlug.statusCode, 400);
    assert.equal(badSlug.json().code, "invalid_request");

    const unauthPost = await app.inject({
      method: "POST",
      url: "/api/admin/tracker/projects",
      payload: INITIAL_TRACKER_PROJECTS[0],
    });
    assert.equal(unauthPost.statusCode, 401);
    assert.equal(unauthPost.json().code, "unauthorized");

    const unauthPatch = await app.inject({
      method: "PATCH",
      url: "/api/admin/tracker/projects/au-cis-tender-9-storage",
      payload: { stage: "commissioned" },
    });
    assert.equal(unauthPatch.statusCode, 401);

    const unauthDelete = await app.inject({
      method: "DELETE",
      url: "/api/admin/tracker/projects/au-cis-tender-9-storage",
    });
    assert.equal(unauthDelete.statusCode, 401);

    const unauthSeed = await app.inject({ method: "POST", url: "/api/admin/tracker/seed" });
    assert.equal(unauthSeed.statusCode, 401);
  } finally {
    await app.close();
  }
});
