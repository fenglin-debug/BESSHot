// Fastify HTTP endpoints for project-tracker: public read APIs and admin CRUD APIs.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { actorOf } from "@aihot/backend/admin/auth";
import { config } from "@aihot/backend/config";
import { applyPublicHeaders, looseQuery, QueryError, sendJsonWithEtag, sendProblem } from "@aihot/api/http/respond";
import { adminHandler, adminPageHandler } from "@aihot/api/routes/admin-auth";
import {
  SLUG_PATTERN,
  TRACKER_REGIONS,
  TRACKER_STAGES,
  TRACKER_TECH_CATEGORIES,
  isTrackerRegion,
  isTrackerStage,
  isTrackerTechCategory,
  type AdminTrackerResponse,
  type TrackerFilter,
} from "../shared.ts";
import { ensureSeededProjects, seedInitialProjects } from "../backend/seed.ts";
import { createOrMergeProject, getProjectBySlug, listProjects, removeProject, updateProject } from "../backend/store.ts";
import { trackerProjectCreateSchema, trackerProjectPatchSchema } from "../backend/validation.ts";

function parsePublicFilter(req: FastifyRequest): TrackerFilter {
  const q = looseQuery(req);
  const filter: TrackerFilter = {};

  if (q.region && q.region !== "all") {
    if (!isTrackerRegion(q.region)) {
      throw new QueryError(`region must be one of: ${TRACKER_REGIONS.join(", ")}.`);
    }
    filter.region = q.region;
  }
  if (q.stage && q.stage !== "all") {
    if (!isTrackerStage(q.stage)) {
      throw new QueryError(`stage must be one of: ${TRACKER_STAGES.join(", ")}.`);
    }
    filter.stage = q.stage;
  }
  if (q.tech && q.tech !== "all") {
    if (!isTrackerTechCategory(q.tech)) {
      throw new QueryError(`tech must be one of: ${TRACKER_TECH_CATEGORIES.join(", ")}.`);
    }
    filter.tech = q.tech;
  }
  if (q.confirmed !== undefined && q.confirmed !== "" && q.confirmed !== "all") {
    if (q.confirmed !== "true" && q.confirmed !== "false") {
      throw new QueryError("confirmed must be true or false.");
    }
    filter.confirmed = q.confirmed === "true";
  }
  if (q.q) {
    const trimmed = q.q.trim();
    if ([...trimmed].length > 120) {
      throw new QueryError("q must be at most 120 characters.");
    }
    if (trimmed) filter.q = trimmed;
  }

  return filter;
}

export function registerTrackerRoutes(app: FastifyInstance): void {
  // Idempotent startup seeding for non-test databases when tracker_projects has no rows yet.
  app.addHook("onReady", async () => {
    if (/(?:_test|_ci)(?:$|[/?])/.test(config.databaseUrl)) return;
    try {
      await ensureSeededProjects();
    } catch (error) {
      app.log.warn({ err: error }, "project-tracker startup seed skipped");
    }
  });

  // Public read-only project & tender list with region/stage/tech/q filters and deduplicated summary.
  app.get("/api/tracker/projects", async (req, reply) => {
    applyPublicHeaders(reply);
    try {
      const filter = parsePublicFilter(req);
      const data = await listProjects(filter);
      return sendJsonWithEtag(req, reply, data, {
        etagPrefix: "tracker-list",
        cacheControl: "public, max-age=60, s-maxage=120, must-revalidate",
      });
    } catch (error) {
      if (error instanceof QueryError) {
        return sendProblem(req, reply, { status: 400, code: "invalid_request", detail: error.message });
      }
      throw error;
    }
  });

  // Public read-only single project lookup by stable slug.
  app.get("/api/tracker/projects/:slug", async (req, reply) => {
    applyPublicHeaders(reply);
    const slug = (req.params as { slug: string }).slug;
    if (!SLUG_PATTERN.test(slug)) {
      return sendProblem(req, reply, { status: 400, code: "invalid_request", detail: "Invalid project slug." });
    }
    const project = await getProjectBySlug(slug);
    if (!project) {
      return sendProblem(req, reply, {
        status: 404,
        code: "not_found",
        detail: "No such tracked project.",
        cacheControl: "public, max-age=60",
      });
    }
    return sendJsonWithEtag(
      req,
      reply,
      { schemaVersion: 1, project },
      { etagPrefix: "tracker-item", cacheControl: "public, max-age=60, s-maxage=120, must-revalidate" },
    );
  });

  // Admin read-only list for /admin/tracker page loader (uses adminPageHandler).
  app.get("/api/admin/tracker/projects", adminPageHandler(async (): Promise<AdminTrackerResponse> => {
    const res = await listProjects();
    return { projects: res.projects, summary: res.summary, total: res.projects.length };
  }));

  // Admin write APIs (engine admin session + CSRF token required).
  app.post("/api/admin/tracker/projects", adminHandler(async (req, reply, admin) => {
    const parsed = trackerProjectCreateSchema.parse(req.body ?? {});
    const res = await createOrMergeProject(parsed, { actor: actorOf(admin), requestId: req.id });
    return reply.code(res.created ? 201 : 200).send(res);
  }));

  app.patch("/api/admin/tracker/projects/:slug", adminHandler(async (req, reply, admin) => {
    const slug = (req.params as { slug: string }).slug;
    if (!SLUG_PATTERN.test(slug)) {
      return sendProblem(req, reply, { status: 400, code: "invalid_request", detail: "Invalid project slug." });
    }
    const parsed = trackerProjectPatchSchema.parse(req.body ?? {});
    const updated = await updateProject(slug, parsed, { actor: actorOf(admin), requestId: req.id });
    if (!updated) {
      return sendProblem(req, reply, { status: 404, code: "not_found", detail: "No such tracked project." });
    }
    return { project: updated };
  }));

  app.delete("/api/admin/tracker/projects/:slug", adminHandler(async (req, reply, admin) => {
    const slug = (req.params as { slug: string }).slug;
    if (!SLUG_PATTERN.test(slug)) {
      return sendProblem(req, reply, { status: 400, code: "invalid_request", detail: "Invalid project slug." });
    }
    const body = (req.body ?? {}) as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) || null : null;
    const deleted = await removeProject(slug, { actor: actorOf(admin), reason, requestId: req.id });
    if (!deleted) {
      return sendProblem(req, reply, { status: 404, code: "not_found", detail: "No such tracked project." });
    }
    return reply.code(204).send();
  }));

  app.post("/api/admin/tracker/seed", adminHandler(async () => {
    return seedInitialProjects();
  }));
}
