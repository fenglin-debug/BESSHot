import { matchPath } from "react-router";
import { MODULES } from "@aihot/site/modules";
import { englishPages, READER_PAGES } from "./reader-pages.ts";
import { localeOf, pagePath } from "./i18n.ts";

const publicPatterns = [
  ...READER_PAGES.map(p => `/${p.path}`),
  ...MODULES.flatMap(m => (m.pages ?? []).flatMap(p => "layout" in p ? p.pages : [p]))
    .filter(p => !p.admin && !p.gray).map(p => `/${p.path}`),
];

/** A reader route, not an API, private page, asset, or search error page. */
export function pageviewPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512 || !/^\/[a-zA-Z0-9_/-]*$/.test(value) || value.includes("//")) return null;
  const path = value.replace(/\/$/, "") || "/";
  const reader = pagePath(path);
  if (/^\/(?:admin|api|preview)(?:\/|$)/i.test(reader) || /(?:^|\/)search-busy$/.test(reader)) return null;
  const patterns = localeOf(path) === "en" ? englishPages() : publicPatterns;
  return patterns.some(pattern => matchPath({ path: pattern, end: true, caseSensitive: true }, reader)) ? path : null;
}

/** Includes the JS-executing crawler identified in production on 2026-12-12. */
export function isBotUserAgent(ua: unknown): boolean {
  return typeof ua !== "string" || !ua.trim() || ua.length > 1024 ||
    /bot|spider|crawler|headless|playwright|puppeteer|selenium|webdriver|curl|wget|python|\bnode\b|\bundici\b|\baxios\b|meta-webindexer|facebookexternalhit|meta-external|scrapy|httpclient|go-http-client|lighthouse|okhttp|postmanruntime|httpx|aiohttp|libwww-perl/i.test(ua);
}

/** Same-origin evidence. Headers are not proof of humanity. */
export function browserReportPath(headers: {
  origin?: unknown; referer?: unknown; "sec-fetch-site"?: unknown;
}, siteUrl: string): string | null {
  if (typeof headers.referer !== "string" || (headers["sec-fetch-site"] && headers["sec-fetch-site"] !== "same-origin")) return null;
  try {
    const origin = new URL(siteUrl).origin;
    const ref = new URL(headers.referer);
    if (ref.origin !== origin || (headers.origin && headers.origin !== origin)) return null;
    if (headers.origin !== origin && headers["sec-fetch-site"] !== "same-origin") return null;
    return pageviewPath(ref.pathname);
  } catch {
    return null;
  }
}
