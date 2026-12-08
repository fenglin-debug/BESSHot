// Pure shared types, whitelists, attribution normalization, 28-day visit state, summary assembly,
// and CSV serialization shared across backend, API, web tracker, and admin dashboard.
import { addDays, isValidDate } from "@aihot/contracts/time";

export const GROWTH_CATEGORIES = ["visit", "action", "machine"] as const;
export type GrowthCategory = (typeof GROWTH_CATEGORIES)[number];

export const CLIENT_CATEGORIES = ["visit", "action"] as const;
export type ClientGrowthCategory = (typeof CLIENT_CATEGORIES)[number];

export const CONTENT_GROUPS = [
  "home",
  "daily",
  "weekly",
  "monthly",
  "item",
  "story",
  "topic",
  "tracker",
  "about",
  "agent",
  "all",
  "hot",
  "other",
] as const;
export type ContentGroup = (typeof CONTENT_GROUPS)[number];

export const VISIT_ACTIONS = ["first_visit", "returning_28d"] as const;
export type VisitAction = (typeof VISIT_ACTIONS)[number];

export const MACHINE_ACTIONS = ["rss", "mcp", "agent_md", "v1_api"] as const;
export type MachineAction = (typeof MACHINE_ACTIONS)[number];

/** Whitelisted action target format for explicit user funnel interactions. */
export const ACTION_TARGET_PATTERN = /^(?:cta|share|outbound|tracker):[a-z0-9][a-z0-9._-]{0,47}$/;

/** Safe bounded channel key (utm_source[/medium[/campaign]], external host, direct, or machine). */
export const CHANNEL_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,63}$/;

export const VISIT_DAYS_STORAGE_KEY = "besshot_visit_days";
export const SESSION_CHANNEL_STORAGE_KEY = "besshot_growth_channel";
export const RETURNING_WINDOW_DAYS = 28;

export interface GrowthEventPayload {
  category: ClientGrowthCategory;
  channel: string;
  contentGroup: ContentGroup;
  action: string;
}

export interface GrowthMetricRow {
  day: string;
  category: GrowthCategory;
  channel: string;
  contentGroup: ContentGroup;
  action: string;
  count: number;
}

export interface GrowthChannelSummary {
  channel: string;
  visits: number;
  firstVisit: number;
  returning28d: number;
  actions: number;
  modalOpen: number;
  qrShown: number;
  copyBrief: number;
  outbound: number;
}

export interface GrowthContentGroupSummary {
  contentGroup: ContentGroup;
  visits: number;
  firstVisit: number;
  returning28d: number;
  actions: number;
  modalOpen: number;
  qrShown: number;
  copyBrief: number;
  outbound: number;
}

export interface GrowthDailyPoint {
  day: string;
  firstVisit: number;
  returning28d: number;
  modalOpen: number;
  qrShown: number;
  copyBrief: number;
  outbound: number;
  machineTotal: number;
  rss: number;
  mcp: number;
  agentMd: number;
  v1Api: number;
}

export interface GrowthSummary {
  window: {
    days: number;
    startDay: string;
    endDay: string;
    lastUpdatedAt: string | null;
  };
  visits: {
    total: number;
    firstVisit: number;
    returning28d: number;
    returningRate: number;
  };
  funnel: {
    totalActions: number;
    modalOpen: number;
    qrWecomView: number;
    qrWechatView: number;
    qrTotalView: number;
    copyBrief: number;
    posterOpen: number;
    itemCopy: number;
    outboundOriginal: number;
    trackerActions: number;
    byAction: Array<{ action: string; count: number }>;
  };
  machine: {
    total: number;
    rss: number;
    mcp: number;
    agentMd: number;
    v1Api: number;
    bySurface: Array<{ action: string; contentGroup: ContentGroup; count: number }>;
  };
  channels: GrowthChannelSummary[];
  contentGroups: GrowthContentGroupSummary[];
  daily: GrowthDailyPoint[];
  rawRows: GrowthMetricRow[];
}

export interface StoredVisitWindow {
  lastDay: string;
  returning28d: boolean;
}

export interface StoredSessionAttribution {
  channel: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  referrerHost: string | null;
}

/** Strips an optional /en prefix and trailing slashes before classifying a public pathname. */
export function classifyContentGroup(pathname: string): ContentGroup {
  const clean = pathname.split(/[?#]/)[0] || "/";
  const stripped = clean === "/en" ? "/" : clean.startsWith("/en/") ? clean.slice(3) : clean;
  const normalized = stripped.length > 1 ? stripped.replace(/\/+$/, "") : stripped;
  if (normalized === "/") return "home";
  if (normalized === "/daily" || normalized.startsWith("/daily/")) return "daily";
  if (normalized === "/weekly" || normalized.startsWith("/weekly/")) return "weekly";
  if (normalized === "/monthly" || normalized.startsWith("/monthly/")) return "monthly";
  if (normalized.startsWith("/items/")) return "item";
  if (normalized.startsWith("/story/")) return "story";
  if (normalized === "/topics" || normalized.startsWith("/topics/")) return "topic";
  if (normalized === "/tracker" || normalized.startsWith("/tracker/")) return "tracker";
  if (normalized === "/about") return "about";
  if (normalized === "/agent") return "agent";
  if (normalized === "/all" || normalized.startsWith("/all/")) return "all";
  if (normalized === "/hot") return "hot";
  return "other";
}

/** Classifies RSS / API / Agent Markdown paths into the same clean content group vocabulary. */
export function classifyMachineContentGroup(action: MachineAction, pathname: string): ContentGroup {
  const clean = pathname.split(/[?#]/)[0] || "/";
  const stripped = clean.startsWith("/en/") ? clean.slice(3) : clean;
  if (action === "mcp") return "agent";
  if (action === "rss") {
    if (stripped === "/feed.xml" || stripped === "/feed/full.xml") return "home";
    if (stripped === "/feed/all.xml") return "all";
    if (stripped === "/feed/daily.xml") return "daily";
    if (stripped === "/feed/weekly.xml") return "weekly";
    if (stripped === "/feed/monthly.xml") return "monthly";
    if (stripped.startsWith("/feed/category/") || stripped.startsWith("/feed/full/category/")) return "topic";
    return "other";
  }
  if (action === "agent_md") {
    if (stripped === "/llms.txt" || stripped === "/api/v1/agent") return "agent";
    if (/^\/items\/[^/]+\/markdown$/.test(stripped)) return "item";
    const sub = stripped.slice("/api/v1/agent/".length);
    if (sub === "daily" || sub.startsWith("daily/")) return "daily";
    if (sub === "weekly" || sub.startsWith("weekly/")) return "weekly";
    if (sub === "monthly" || sub.startsWith("monthly/")) return "monthly";
    if (sub === "hot") return "hot";
    if (sub.startsWith("stories/")) return "story";
    if (sub === "latest" || sub === "search") return "all";
    if (sub === "projects" || sub.startsWith("projects/")) return "tracker";
    return "agent";
  }
  if (stripped === "/openapi-v1.json") return "agent";
  if (stripped.startsWith("/api/v1/daily")) return "daily";
  if (stripped.startsWith("/api/v1/weekly")) return "weekly";
  if (stripped.startsWith("/api/v1/monthly")) return "monthly";
  if (stripped.startsWith("/api/v1/hot")) return "hot";
  if (stripped.startsWith("/api/v1/stories")) return "story";
  if (stripped.startsWith("/api/v1/items") || stripped.startsWith("/api/v1/selected")) return "all";
  return "other";
}

/** Sanitizes a single UTM token (lowercase ASCII alphanumeric, dot, underscore, hyphen). */
export function sanitizeUtmToken(raw: string | null | undefined, maxLen = 24): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .slice(0, maxLen);
  return cleaned || null;
}

/** Extracts a normalized external referrer hostname (strips www., ignores same-host or non-HTTP). */
export function normalizeReferrerHost(referrer: string | null | undefined, currentHost?: string | null): string | null {
  if (!referrer) return null;
  try {
    const parsed = new URL(referrer);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const own = (currentHost ?? "").toLowerCase().replace(/^www\./, "");
    if (!host || (own && host === own)) return null;
    if (!/^[a-z0-9][a-z0-9.-]{0,62}[a-z0-9]$/.test(host) && !/^[a-z0-9]$/.test(host)) return null;
    return host.slice(0, 64);
  } catch {
    return null;
  }
}

/** Builds a bounded channel identifier from UTM params (requires utm_source). */
export function buildUtmChannel(source: string | null, medium: string | null, campaign: string | null): string | null {
  const s = sanitizeUtmToken(source, 28);
  if (!s) return null;
  const m = sanitizeUtmToken(medium, 16);
  const c = sanitizeUtmToken(campaign, 16);
  const parts = [s];
  if (m && m !== s) parts.push(m);
  if (c && c !== s && c !== m) parts.push(c);
  const joined = parts.join("/").slice(0, 64);
  return CHANNEL_PATTERN.test(joined) ? joined : s;
}

/** Resolves session attribution from URL UTM parameters, existing session attribution, or external referrer. */
export function resolveAttribution(input: {
  search: string;
  referrer: string;
  currentHost: string;
  previous: StoredSessionAttribution | null;
}): StoredSessionAttribution {
  const params = new URLSearchParams(input.search);
  const utmSource = sanitizeUtmToken(params.get("utm_source"), 28);
  const utmMedium = sanitizeUtmToken(params.get("utm_medium"), 16);
  const utmCampaign = sanitizeUtmToken(params.get("utm_campaign"), 16);
  const utmChannel = buildUtmChannel(utmSource, utmMedium, utmCampaign);
  const referrerHost = normalizeReferrerHost(input.referrer, input.currentHost);

  if (utmChannel) {
    return {
      channel: utmChannel,
      utmSource,
      utmMedium,
      utmCampaign,
      referrerHost: referrerHost ?? input.previous?.referrerHost ?? null,
    };
  }
  if (input.previous && CHANNEL_PATTERN.test(input.previous.channel) && input.previous.channel !== "direct") {
    return input.previous;
  }
  if (referrerHost) {
    return {
      channel: referrerHost,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      referrerHost,
    };
  }
  return {
    channel: "direct",
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    referrerHost: null,
  };
}

/** Normalizes and validates an explicit click target name; returns null if outside the allowlist. */
export function normalizeActionTarget(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return ACTION_TARGET_PATTERN.test(cleaned) ? cleaned : null;
}

/** Whole calendar days from `fromDay` to `toDay` (both YYYY-MM-DD). */
export function calendarDaysBetween(fromDay: string, toDay: string): number {
  const a = Date.parse(`${fromDay}T00:00:00Z`);
  const b = Date.parse(`${toDay}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Pure anonymous 28-day returning visit state machine.
 * Uses only a local calendar day (`YYYY-MM-DD`) and a boolean flag — no user ID or timestamp fingerprint.
 */
export function evaluateVisitWindow(
  stored: unknown,
  today: string,
): { action: VisitAction; nextState: StoredVisitWindow } {
  const prev =
    stored &&
    typeof stored === "object" &&
    typeof (stored as StoredVisitWindow).lastDay === "string" &&
    isValidDate((stored as StoredVisitWindow).lastDay) &&
    typeof (stored as StoredVisitWindow).returning28d === "boolean"
      ? (stored as StoredVisitWindow)
      : null;

  if (!prev) {
    return { action: "first_visit", nextState: { lastDay: today, returning28d: false } };
  }
  if (prev.lastDay === today) {
    return { action: prev.returning28d ? "returning_28d" : "first_visit", nextState: prev };
  }
  const diff = calendarDaysBetween(prev.lastDay, today);
  if (diff >= 1 && diff <= RETURNING_WINDOW_DAYS) {
    return { action: "returning_28d", nextState: { lastDay: today, returning28d: true } };
  }
  return { action: "first_visit", nextState: { lastDay: today, returning28d: false } };
}

export function isModalOpenAction(action: string): boolean {
  return action === "cta:report-join-open" || (action.startsWith("cta:") && action.endsWith("-open") && !action.startsWith("cta:qr-"));
}

export function isQrShownAction(action: string): boolean {
  return action === "cta:qr-wecom-view" || action === "cta:qr-wechat-view" || action.startsWith("cta:qr-");
}

export function isCopyBriefAction(action: string): boolean {
  return action === "share:report-copy-brief";
}

export function isOutboundAction(action: string): boolean {
  return action.startsWith("outbound:");
}

/** Assembles the admin dashboard summary from raw daily aggregate rows, strictly isolating human vs machine metrics. */
export function summarizeGrowthRows(
  rows: readonly GrowthMetricRow[],
  days: number,
  startDay: string,
  endDay: string,
  lastUpdatedAt: string | null,
): GrowthSummary {
  let firstVisit = 0;
  let returning28d = 0;

  let totalActions = 0;
  let modalOpen = 0;
  let qrWecomView = 0;
  let qrWechatView = 0;
  let qrTotalView = 0;
  let copyBrief = 0;
  let posterOpen = 0;
  let itemCopy = 0;
  let outboundOriginal = 0;
  let trackerActions = 0;
  const actionMap = new Map<string, number>();

  let rss = 0;
  let mcp = 0;
  let agentMd = 0;
  let v1Api = 0;
  let machineTotal = 0;
  const machineSurfaceMap = new Map<string, { action: string; contentGroup: ContentGroup; count: number }>();

  const channelMap = new Map<string, GrowthChannelSummary>();
  const groupMap = new Map<ContentGroup, GrowthContentGroupSummary>();
  const dailyMap = new Map<string, GrowthDailyPoint>();

  for (let i = 0; i < days; i++) {
    const day = addDays(startDay, i);
    if (day > endDay) break;
    dailyMap.set(day, {
      day,
      firstVisit: 0,
      returning28d: 0,
      modalOpen: 0,
      qrShown: 0,
      copyBrief: 0,
      outbound: 0,
      machineTotal: 0,
      rss: 0,
      mcp: 0,
      agentMd: 0,
      v1Api: 0,
    });
  }

  const getChannel = (channel: string): GrowthChannelSummary => {
    let entry = channelMap.get(channel);
    if (!entry) {
      entry = { channel, visits: 0, firstVisit: 0, returning28d: 0, actions: 0, modalOpen: 0, qrShown: 0, copyBrief: 0, outbound: 0 };
      channelMap.set(channel, entry);
    }
    return entry;
  };

  const getGroup = (contentGroup: ContentGroup): GrowthContentGroupSummary => {
    let entry = groupMap.get(contentGroup);
    if (!entry) {
      entry = { contentGroup, visits: 0, firstVisit: 0, returning28d: 0, actions: 0, modalOpen: 0, qrShown: 0, copyBrief: 0, outbound: 0 };
      groupMap.set(contentGroup, entry);
    }
    return entry;
  };

  for (const row of rows) {
    const count = Number(row.count) || 0;
    if (count <= 0) continue;
    const dayEntry = dailyMap.get(row.day);

    if (row.category === "visit") {
      const ch = getChannel(row.channel);
      const grp = getGroup(row.contentGroup);
      ch.visits += count;
      grp.visits += count;
      if (row.action === "returning_28d") {
        returning28d += count;
        ch.returning28d += count;
        grp.returning28d += count;
        if (dayEntry) dayEntry.returning28d += count;
      } else {
        firstVisit += count;
        ch.firstVisit += count;
        grp.firstVisit += count;
        if (dayEntry) dayEntry.firstVisit += count;
      }
      continue;
    }

    if (row.category === "action") {
      totalActions += count;
      actionMap.set(row.action, (actionMap.get(row.action) ?? 0) + count);
      const ch = getChannel(row.channel);
      const grp = getGroup(row.contentGroup);
      ch.actions += count;
      grp.actions += count;

      if (isModalOpenAction(row.action)) {
        modalOpen += count;
        ch.modalOpen += count;
        grp.modalOpen += count;
        if (dayEntry) dayEntry.modalOpen += count;
      } else if (isQrShownAction(row.action)) {
        qrTotalView += count;
        if (row.action === "cta:qr-wecom-view") qrWecomView += count;
        else if (row.action === "cta:qr-wechat-view") qrWechatView += count;
        ch.qrShown += count;
        grp.qrShown += count;
        if (dayEntry) dayEntry.qrShown += count;
      } else if (isCopyBriefAction(row.action)) {
        copyBrief += count;
        ch.copyBrief += count;
        grp.copyBrief += count;
        if (dayEntry) dayEntry.copyBrief += count;
      } else if (row.action === "share:item-poster-open") {
        posterOpen += count;
      } else if (row.action === "share:item-copy") {
        itemCopy += count;
      } else if (isOutboundAction(row.action)) {
        outboundOriginal += count;
        ch.outbound += count;
        grp.outbound += count;
        if (dayEntry) dayEntry.outbound += count;
      } else if (row.action.startsWith("tracker:")) {
        trackerActions += count;
      }
      continue;
    }

    if (row.category === "machine") {
      machineTotal += count;
      if (dayEntry) dayEntry.machineTotal += count;
      if (row.action === "rss") {
        rss += count;
        if (dayEntry) dayEntry.rss += count;
      } else if (row.action === "mcp") {
        mcp += count;
        if (dayEntry) dayEntry.mcp += count;
      } else if (row.action === "agent_md") {
        agentMd += count;
        if (dayEntry) dayEntry.agentMd += count;
      } else if (row.action === "v1_api") {
        v1Api += count;
        if (dayEntry) dayEntry.v1Api += count;
      }
      const key = `${row.action}\t${row.contentGroup}`;
      const existing = machineSurfaceMap.get(key);
      if (existing) existing.count += count;
      else machineSurfaceMap.set(key, { action: row.action, contentGroup: row.contentGroup, count });
    }
  }

  const totalVisits = firstVisit + returning28d;
  const sortByCountDesc = <T extends { count: number }>(list: T[]) => list.sort((a, b) => b.count - a.count);

  const channels = [...channelMap.values()].sort((a, b) => b.visits - a.visits || b.actions - a.actions || a.channel.localeCompare(b.channel));
  const contentGroups = [...groupMap.values()].sort((a, b) => b.visits - a.visits || b.actions - a.actions || a.contentGroup.localeCompare(b.contentGroup));
  const byAction = sortByCountDesc([...actionMap.entries()].map(([action, count]) => ({ action, count })));
  const bySurface = sortByCountDesc([...machineSurfaceMap.values()]);
  const daily = [...dailyMap.values()].sort((a, b) => b.day.localeCompare(a.day));
  const rawRows = [...rows].sort((a, b) =>
    b.day.localeCompare(a.day)
    || a.category.localeCompare(b.category)
    || a.channel.localeCompare(b.channel)
    || a.contentGroup.localeCompare(b.contentGroup)
    || a.action.localeCompare(b.action));

  return {
    window: { days, startDay, endDay, lastUpdatedAt },
    visits: {
      total: totalVisits,
      firstVisit,
      returning28d,
      returningRate: totalVisits > 0 ? returning28d / totalVisits : 0,
    },
    funnel: {
      totalActions,
      modalOpen,
      qrWecomView,
      qrWechatView,
      qrTotalView,
      copyBrief,
      posterOpen,
      itemCopy,
      outboundOriginal,
      trackerActions,
      byAction,
    },
    machine: {
      total: machineTotal,
      rss,
      mcp,
      agentMd,
      v1Api,
      bySurface,
    },
    channels,
    contentGroups,
    daily,
    rawRows,
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Builds an RFC-4180 CSV export (with formula-injection protection) for offline funnel/CRM reconciliation. */
export function buildGrowthCsv(rows: readonly GrowthMetricRow[]): string {
  const header = "day,category,channel,content_group,action,count";
  const lines = rows.map((r) => [r.day, r.category, r.channel, r.contentGroup, r.action, r.count].map(escapeCsvCell).join(","));
  return [header, ...lines].join("\r\n") + "\r\n";
}
