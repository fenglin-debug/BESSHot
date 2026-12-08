// Client-side anonymous growth attribution and behavior beacon helpers.
// Strictly uses @aihot/web/lib/browser-storage and sends zero user IDs or PII.
import { beijingDate } from "@aihot/contracts/time";
import { readJson, writeRaw } from "@aihot/web/lib/browser-storage";
import {
  CHANNEL_PATTERN,
  SESSION_CHANNEL_STORAGE_KEY,
  VISIT_DAYS_STORAGE_KEY,
  classifyContentGroup,
  evaluateVisitWindow,
  normalizeActionTarget,
  resolveAttribution,
  type GrowthEventPayload,
  type StoredSessionAttribution,
} from "../shared.ts";

const GROWTH_ENDPOINT = "/api/growth/event";
const DEDUPE_WINDOW_MS = 1500;

let lastVisitKey = "";
let lastVisitAt = 0;

function isPrivateRoute(pathname: string): boolean {
  return pathname === "/admin"
    || pathname.startsWith("/admin/")
    || pathname === "/preview"
    || pathname.startsWith("/preview/");
}

function readStoredAttribution(): StoredSessionAttribution | null {
  const raw = readJson(SESSION_CHANNEL_STORAGE_KEY, "session");
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<StoredSessionAttribution>;
  if (typeof candidate.channel !== "string" || !CHANNEL_PATTERN.test(candidate.channel)) return null;
  return {
    channel: candidate.channel,
    utmSource: typeof candidate.utmSource === "string" ? candidate.utmSource : null,
    utmMedium: typeof candidate.utmMedium === "string" ? candidate.utmMedium : null,
    utmCampaign: typeof candidate.utmCampaign === "string" ? candidate.utmCampaign : null,
    referrerHost: typeof candidate.referrerHost === "string" ? candidate.referrerHost : null,
  };
}

function currentAttribution(search: string): StoredSessionAttribution {
  const previous = readStoredAttribution();
  const resolved = resolveAttribution({
    search,
    referrer: typeof document !== "undefined" ? document.referrer : "",
    currentHost: typeof window !== "undefined" ? window.location.hostname : "",
    previous,
  });
  writeRaw(SESSION_CHANNEL_STORAGE_KEY, JSON.stringify(resolved), "session");
  return resolved;
}

function sendBeaconEvent(payload: GrowthEventPayload): void {
  if (typeof fetch !== "function") return;
  fetch(GROWTH_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

/** Tracks an anonymous human page visit on SPA navigation with 28-day returning flag. */
export function trackPageVisit(pathname: string, search: string): void {
  if (typeof window === "undefined" || isPrivateRoute(pathname)) return;
  const dedupeKey = `${pathname}${search}`;
  const now = Date.now();
  if (dedupeKey === lastVisitKey && now - lastVisitAt < DEDUPE_WINDOW_MS) return;
  lastVisitKey = dedupeKey;
  lastVisitAt = now;

  const attribution = currentAttribution(search);
  const today = beijingDate(now);
  const storedVisit = readJson(VISIT_DAYS_STORAGE_KEY, "local");
  const { action, nextState } = evaluateVisitWindow(storedVisit, today);
  writeRaw(VISIT_DAYS_STORAGE_KEY, JSON.stringify(nextState), "local");

  sendBeaconEvent({
    category: "visit",
    channel: attribution.channel,
    contentGroup: classifyContentGroup(pathname),
    action,
  });
}

/** Forwards an explicit `reportClick(target)` action with current session channel and content group. */
export function trackClickAction(target: string): void {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (isPrivateRoute(pathname)) return;
  const action = normalizeActionTarget(target);
  if (!action) return;

  const attribution = currentAttribution(search);
  sendBeaconEvent({
    category: "action",
    channel: attribution.channel,
    contentGroup: classifyContentGroup(pathname),
    action,
  });
}
