// What a module's web.tsx (modules/<name>/web.tsx) may add to the engine's pages: navigation entries and
// the parts of a few pages that leave room for them. Its own pages come from its module.ts (routes.ts).
// The site's list is read through site-modules.ts.
//
// Every page loads web.tsx. A part only one page draws is given as its loader (`Part`), so it ships with that
// page's code: the page waits for its parts while its own code loads (site-modules.ts `loadParts`) and then
// renders them like any import.
import type { ComponentType, ReactNode } from "react";
import type { ProjectLead, TopicSummary } from "@aihot/contracts/site";
import type { NavItem, Tab } from "./components/shell/nav";
import type { Text } from "./lib/i18n";

export type Part<T> = () => Promise<{ default: T }>;

/** A module's part of a topic page (routes/topic.tsx), from what its server module's topics.page returned for it. */
export interface TopicPagePart {
  /** What it is called: after "最新动态与" in the page's title, and in the name of its structured-data list. */
  name: Text;
  /** Whether it has anything on this page; without, the page leaves it out of its body and its head. */
  shows: (data: unknown, topic: TopicSummary) => boolean;
  /** Drawn between the page's header and its list. */
  Block: ComponentType<{ data: unknown; topic: TopicSummary }>;
  /** Its entries for the page's structured data, newest first; one with an event page links to it. */
  entries: (data: unknown) => Array<{ title: string; href: string | null }>;
  /** The headlines of its most important recent events: the search snippet leads with the first two. */
  news: (data: unknown) => string[];
}

/** Where the reader's account shows: the 我的 page's first row, the first row of the desktop sidebar's 更多 menu, the 收藏 page's note, the 卡册. */
export type AccountPlace = "me" | "menu" | "starred" | "album";

export interface WebModule {
  /** Its folder under modules/. */
  name: string;
  /** The reader's account, from a module that offers one, drawn where the place asks (before hydration: signed out). */
  account?: ComponentType<{ place: AccountPlace }>;
  /** The email of the reader signed in in this browser, or null (read after hydration). */
  signedInEmail?: () => string | null;
  /** Desktop sidebar: entries in a section between the engine's 内容 and its last one (关于, 更新日志…); modules sharing sectionKey (or section title) share it. */
  sidebar?: { sectionKey?: string; section: Text; items: NavItem[] };
  /** Phone tab bar: tabs before 我的. */
  tabs?: Tab[];
  /** The 我的 page: rows ahead of the engine's tools. */
  tools?: Array<{ to: string; label: Text; icon: ReactNode }>;
  /** Parts of every public page (root.tsx); the admin has its own chrome and gets none of them. */
  root?: {
    /** An inline script in <head>, after the theme's: it runs before the page paints. */
    bootScript?: string;
    /** Above the page's content. */
    Top?: ComponentType;
    /** After the page. */
    Bottom?: ComponentType;
    /** Headers for a counted page, sent to the API after its HTTP status is known. */
    documentHeaders?: (request: Request) => Record<string, string> | undefined;
  };
  projectLead?: ComponentType<{ project: ProjectLead; itemId: string }>;
  topicPage?: Part<TopicPagePart>;
  /** Paths of the marks it serves that are drawn in white, for a dark tile (components/BrandMark.tsx). */
  darkMarks?: string[];
  /** The starred page (routes/starred.tsx): buttons ahead of 导入文件 that bring stars in from elsewhere, each resolving to the line it reports. */
  starredImports?: Array<{ label: Text; run: () => Promise<{ ok: boolean; text: Text }> }>;
  /**
   * The feedback page (routes/feedback.tsx): a draft kept elsewhere in this browser, read when the page
   * keeps none of its own ({ content, email, pageUrl }), and cleared once its own is saved or sent.
   */
  feedbackDraft?: { read: () => unknown; clear: () => void };
  /**
   * The feedback page opened from one of its buttons, a link carrying `state: { feedbackFor: <its name> }`: the
   * heading, the line under it, the example in the box and the tips beside the form, in place of the site's.
   * The link may also carry `content`, what the reader has already typed there: the page's box starts with it.
   */
  feedbackGuide?: { title: string; lead: string; example: string; tips: string[] };
  /** A press a page reports for the site's own counts (lib/clicks.ts): what was pressed, nothing about the reader. */
  onClick?: (target: string) => void;
  /** The terms page's footer: links after the engine's (routes/terms.tsx). */
  termsLinks?: Array<{ to: string; label: string }>;
}

export function defineWebModule(module: WebModule): WebModule {
  return module;
}
