// Server module for first-party, privacy-respecting growth attribution and behavior analytics.
import type { FastifyReply, FastifyRequest } from "fastify";
import { defineServerModule, type ServerModule } from "@aihot/backend/modules";
import { safeQueryParam } from "@aihot/api/http/respond";
import { BoundedRateLimiter, registerGrowthRoutes } from "./api/routes.ts";
import { GrowthAggregator } from "./backend/aggregator.ts";
import { loadGrowthSummary, writeGrowthDeltas } from "./backend/store.ts";
import {
  classifyMachineContentGroup,
  sanitizeUtmToken,
  type GrowthSummary,
  type MachineAction,
} from "./shared.ts";

export interface GrowthServerDeps {
  aggregator?: GrowthAggregator;
  loadSummary?: (days: number) => Promise<GrowthSummary>;
  rateLimiter?: BoundedRateLimiter;
}

function machineChannel(req: FastifyRequest): string {
  return sanitizeUtmToken(safeQueryParam(req, "utm_source"), 28) ?? "machine";
}

function classifyAnsweredMachineExit(path: string): MachineAction | null {
  if (
    path === "/api/v1/agent"
    || path.startsWith("/api/v1/agent/")
    || path === "/llms.txt"
    || /^\/items\/[^/]+\/markdown$/.test(path)
  ) {
    return "agent_md";
  }
  if (path.startsWith("/api/v1/") || path === "/openapi-v1.json") {
    return "v1_api";
  }
  return null;
}

export function createGrowthServerModule(deps: GrowthServerDeps = {}): ServerModule {
  const aggregator = deps.aggregator ?? new GrowthAggregator({ writer: writeGrowthDeltas });
  const loadSummary = deps.loadSummary ?? ((days: number) => loadGrowthSummary(days));

  return defineServerModule({
    name: "growth-analytics",
    http(app) {
      registerGrowthRoutes(app, {
        aggregator,
        loadSummary,
        rateLimiter: deps.rateLimiter,
      });
      aggregator.start();
      app.addHook("onClose", async () => {
        await aggregator.stop();
      });
    },
    on: {
      exitServed(exit: string, req: FastifyRequest) {
        try {
          if (exit !== "rss" && exit !== "mcp") return;
          const pathname = (req.raw.url ?? "/").split("?")[0] ?? "/";
          aggregator.record({
            category: "machine",
            channel: machineChannel(req),
            contentGroup: classifyMachineContentGroup(exit, pathname),
            action: exit,
          });
        } catch {
          // Engine contract: exitServed must never throw.
        }
      },
      requestAnswered(req: FastifyRequest, reply: FastifyReply, path: string) {
        try {
          if (req.method !== "GET" && req.method !== "HEAD") return;
          if (reply.statusCode < 200 || reply.statusCode >= 400) return;
          if (req.headers["x-aihot-ssr"] === "1") return;
          const action = classifyAnsweredMachineExit(path);
          if (!action) return;
          aggregator.record({
            category: "machine",
            channel: machineChannel(req),
            contentGroup: classifyMachineContentGroup(action, path),
            action,
          });
        } catch {
          // Engine contract: requestAnswered must never throw.
        }
      },
    },
  });
}

export default createGrowthServerModule();
