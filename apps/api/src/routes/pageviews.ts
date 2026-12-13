import { isIP } from "node:net";
import type { FastifyInstance } from "fastify";
import { browserReportPath, isBotUserAgent, pageviewPath } from "@aihot/contracts/pageviews";
import { config } from "@aihot/backend/config";
import { recordFilteredPageview, recordPageview } from "@aihot/backend/site/pageviews";
import { clientIp } from "../http/respond.ts";

/** Fixed minute window, bounded even when rejected requests keep arriving. */
function rateLimiter() {
  const buckets = new Map<string, { until: number; count: number }>();
  return (ip: string, now: number) => {
    const bucket = buckets.get(ip);
    if (bucket && bucket.until > now) {
      if (bucket.count >= 60) return false;
      bucket.count++;
      return true;
    }
    if (buckets.size >= 20_000) {
      for (const [key, value] of buckets) if (value.until <= now) buckets.delete(key);
      if (buckets.size >= 20_000) return false;
    }
    buckets.set(ip, { until: now + 60_000, count: 1 });
    return true;
  };
}

export function registerPageviews(app: FastifyInstance, deps = {
  record: recordPageview, reject: recordFilteredPageview, siteUrl: config.siteUrl,
}) {
  const allow = rateLimiter();
  app.post("/api/site/pageview", { bodyLimit: 2048 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const now = new Date();
    const ua = req.headers["user-agent"];
    const path = pageviewPath((req.body as { path?: unknown } | null)?.path);
    const reported = browserReportPath(req.headers, deps.siteUrl);
    const ip = clientIp(req).trim().toLowerCase().replace(/^::ffff:/, "");
    if (isBotUserAgent(ua)) await deps.reject("bot", now);
    else if (!path || path !== reported || !isIP(ip)) await deps.reject("invalid", now);
    else if (!allow(ip, now.getTime())) await deps.reject("rateLimited", now);
    else await deps.record(ip, ua!.trim(), path, now);
    return reply.code(204).send();
  });
}
