// Fastify HTTP endpoints for anonymous growth event ingestion and admin-only summary reads.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { browserReportPath, isBotUserAgent } from "@aihot/contracts/pageviews";
import { config } from "@aihot/backend/config";
import { clampedInt, clientIp, sendProblem } from "@aihot/api/http/respond";
import { adminPageHandler } from "@aihot/api/routes/admin-auth";
import type { GrowthAggregator } from "../backend/aggregator.ts";
import {
  ACTION_TARGET_PATTERN,
  CHANNEL_PATTERN,
  CONTENT_GROUPS,
  VISIT_ACTIONS,
  type GrowthSummary,
} from "../shared.ts";

const channelSchema = z.string().trim().min(1).max(64).regex(CHANNEL_PATTERN);
const contentGroupSchema = z.enum(CONTENT_GROUPS);

/** Strict public beacon schema: never allows spoofing `machine` exits or unbounded strings. */
export const growthEventSchema = z.discriminatedUnion("category", [
  z.strictObject({
    category: z.literal("visit"),
    channel: channelSchema,
    contentGroup: contentGroupSchema,
    action: z.enum(VISIT_ACTIONS),
  }),
  z.strictObject({
    category: z.literal("action"),
    channel: channelSchema,
    contentGroup: contentGroupSchema,
    action: z.string().trim().min(1).max(64).regex(ACTION_TARGET_PATTERN),
  }),
]);

export interface BoundedRateLimiterOptions {
  windowMs?: number;
  limit?: number;
  maxBuckets?: number;
  now?: () => number;
}

/**
 * Memory-bounded fixed-window per-client rate limiter.
 * Client addresses are kept transiently in memory only for flood protection and never persisted or logged.
 */
export class BoundedRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private readonly windowMs: number;
  private readonly limit: number;
  private readonly maxBuckets: number;
  private readonly now: () => number;

  constructor(options: BoundedRateLimiterOptions = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.limit = options.limit ?? 120;
    this.maxBuckets = options.maxBuckets ?? 5_000;
    this.now = options.now ?? (() => Date.now());
  }

  allow(clientKey: string): boolean {
    const key = clientKey || "unknown";
    const now = this.now();
    const current = this.buckets.get(key);
    if (current && now < current.resetAt) {
      if (current.count >= this.limit) return false;
      current.count += 1;
      return true;
    }
    if (this.buckets.size >= this.maxBuckets) {
      this.prune(now);
    }
    this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
    return true;
  }

  get size(): number {
    return this.buckets.size;
  }

  private prune(now: number): void {
    for (const [k, entry] of this.buckets) {
      if (now >= entry.resetAt) this.buckets.delete(k);
    }
    if (this.buckets.size >= this.maxBuckets) {
      this.buckets.clear();
    }
  }
}

export interface GrowthRouteDeps {
  aggregator: GrowthAggregator;
  loadSummary: (days: number) => Promise<GrowthSummary>;
  rateLimiter?: BoundedRateLimiter;
}

export function registerGrowthRoutes(app: FastifyInstance, deps: GrowthRouteDeps): void {
  const limiter = deps.rateLimiter ?? new BoundedRateLimiter();

  app.post("/api/growth/event", { bodyLimit: 4096 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    // Machine exit counts are recorded separately; automated browser reports are not human growth events.
    if (isBotUserAgent(req.headers["user-agent"]) || !browserReportPath(req.headers, config.siteUrl)) return reply.code(204).send();
    if (!limiter.allow(clientIp(req))) {
      return sendProblem(req, reply, {
        status: 429,
        code: "rate_limited",
        detail: "Too many growth events; try again shortly.",
        retryAfter: 60,
      });
    }
    const parsed = growthEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendProblem(req, reply, {
        status: 400,
        code: "invalid_request",
        detail: "Invalid growth event payload.",
      });
    }
    deps.aggregator.record(parsed.data);
    return reply.code(204).send();
  });

  app.get("/api/admin/growth/summary", adminPageHandler(async (req) => {
    const query = req.query as Record<string, string | undefined>;
    const days = clampedInt(query.days, 1, 90, 7);
    return deps.loadSummary(days);
  }));
}
