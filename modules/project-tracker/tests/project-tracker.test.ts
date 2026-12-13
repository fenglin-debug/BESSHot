import "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb } from "@aihot/backend/db";
import { createOrMergeProject, getProjectBySlug, updateProject } from "../backend/store.ts";
import { trackerProjectCreateSchema } from "../backend/validation.ts";

after(closeDb);

const operator = { actor: "tracker-test" };
const evidence = (source: string) => ({ source, title: `Storage update from ${source}`, url: `https://example.test/${source}` });
function project(slug: string) {
  return trackerProjectCreateSchema.parse({
    slug, name: "Beacon Storage", region: "europe", country: "UK", stage: "developer_awarded", techCategory: "lithium",
    technology: "Li-ion", powerMw: 30, energyMwh: 120, scopeKind: "project_total", capacityScope: "Tender award",
    capacityConfirmed: true, nextMilestone: "Construction", evidence: [evidence("first")], verifiedAt: "2026-11-01",
  });
}

test("coincident first reports and later edits retain each source's evidence", async () => {
  const initial = project("coincident-first-reports");
  const results = await Promise.all([
    createOrMergeProject({ ...initial, mergeIfExists: true }, operator),
    createOrMergeProject({ ...initial, mergeIfExists: true, evidence: [evidence("second")] }, operator),
  ]);
  assert.equal(results.filter(r => r.created).length, 1);
  await Promise.all(["third", "fourth"].map(source => updateProject(initial.slug, { appendEvidence: [evidence(source)] }, operator)));
  assert.deepEqual((await getProjectBySlug(initial.slug))!.evidence.map(e => e.source).sort(), ["first", "fourth", "second", "third"]);
});

test("a project stage and capacity-scope change only carries amounts explicitly supplied for that scope", async () => {
  const initial = project("changed-stage-capacity");
  await createOrMergeProject(initial, operator);
  const revised = await updateProject(initial.slug, { stage: "commissioned", capacityScope: "Commissioned phase", powerMw: 25 }, operator);
  assert.equal(revised?.powerMw, 25);
  assert.equal(revised?.energyMwh, null);
  assert.equal(revised?.durationHours, null);
  assert.equal(revised?.capacityConfirmed, false);
  assert.equal(revised?.nextMilestone, null);
  assert.equal(revised?.evidence.length, 1);
});
