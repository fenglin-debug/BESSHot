// Decoupled daily report digest delivery for WeCom content groups.
// Runs asynchronously via worker schedules/queues and deduplicates each target and date.
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import { EDITION_TIMES } from "@aihot/site";
import { config } from "../config.ts";
import { dailyDigestContent, dailyFirstPublication } from "./daily-content.ts";
import { deliverContent } from "./deliver.ts";

export { wecomDailyDigestMarkdown } from "./daily-content.ts";

export interface DailyDigestOutcome {
  status: "pushed" | "skipped" | "failed" | "unknown";
  reason?: string;
  targets?: Array<{ target: string; status: string }>;
}

export const dailyDigestDedupeKey = (date: string): string => `daily_report:${date}`;

export async function pushDailyDigest(date: string, now = new Date()): Promise<DailyDigestOutcome> {
  if (!config.wecomDailyDigestEnabled) return { status: "skipped", reason: "daily digest disabled" };
  if (date !== beijingDate(now)) return { status: "skipped", reason: "not today" };

  const initial = await dailyDigestContent(date);
  if (initial.status === "skipped") return initial;
  const contentAt = await dailyFirstPublication(date);
  if (!contentAt) return { status: "skipped", reason: "report not found" };

  const targets = await deliverContent({
    subjectKind: "daily_report",
    subjectId: date,
    dedupeKey: dailyDigestDedupeKey(date),
    contentAt,
    targetKind: "wecom_webhook",
  }, now);
  if (targets.some(t => t.status === "sent")) return { status: "pushed", targets };
  if (targets.some(t => t.status === "unknown")) return { status: "unknown", targets };
  if (targets.some(t => t.status === "failed")) return { status: "failed", targets };
  return { status: "skipped", targets, reason: targets.length ? undefined : "already delivered or no enabled wecom target" };
}

/** Scheduled worker entry: once today's edition time has passed, delivers today's daily digest once. */
export async function pushDueDailyDigest(now = new Date()): Promise<DailyDigestOutcome> {
  if (!config.wecomDailyDigestEnabled) return { status: "skipped", reason: "daily digest disabled" };
  if (beijingTime(now) < EDITION_TIMES.daily) return { status: "skipped", reason: "before edition time" };
  return pushDailyDigest(beijingDate(now), now);
}
