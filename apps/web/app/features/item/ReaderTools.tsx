// Phones: the article's own bottom toolbar in place of the tab bar — 收藏,
// 目录 for long reads (components/ui/OutlineSheet), 分享 and 原文 — sliding away while reading down and
// back on the way up or at the end; and the sheet of the article's further actions.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Presence } from "../../components/ui/Presence";
import { Sheet } from "../../components/ui/Sheet";
import { IconBookmark, IconExternal, IconList, IconShare } from "../../components/icons";
import { useStar } from "../feed/parts";
import type { FeedItemSummary } from "@aihot/contracts/site";
import { useT } from "../../lib/i18n";

type Starrable = Pick<FeedItemSummary, "id" | "title" | "summary" | "source" | "publishedAt" | "country" | "region" | "tags" | "score" | "selected">;

/** WeChat's in-app browser cannot save downloads: there the article's Markdown is copied and the poster long-pressed instead. */
export function inWeChat(): boolean {
  return typeof navigator !== "undefined" && /MicroMessenger/i.test(navigator.userAgent);
}

/** True while the reader is scrolling down through the page (not near its top or end). */
function useReadingDown(): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const end = document.documentElement.scrollHeight - window.innerHeight;
      if (y < 80 || y > end - 120) {
        setDown(false);
        last = y;
      } else if (Math.abs(y - last) > 12) {
        // A clear move, not a finger settling: the bar does not flicker in and out on small reversals.
        setDown(y > last);
        last = y;
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return down;
}

function Tool({ icon, label, onClick, href, pressed }: { icon: ReactNode; label: string; onClick?: () => void; href?: string; pressed?: boolean }) {
  const cls = `flex flex-col items-center justify-center gap-[2px] text-ui-micro-8 transition-[color,opacity] active:opacity-50 disabled:opacity-40 ${pressed ? "font-semibold text-accent" : "text-ink-3"}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} className={cls}>
      {icon}
      {label}
    </a>
  ) : (
    <button type="button" onClick={onClick} disabled={!onClick} aria-pressed={pressed} className={cls}>
      {icon}
      {label}
    </button>
  );
}

export function ReaderToolbar({ item, originalUrl, originalLabel, onOutline, onShare, onOriginalClick }: {
  item: Starrable;
  /** Missing while the article is still loading. */
  originalUrl?: string;
  originalLabel: string;
  /** Long reads: opens the outline. */
  onOutline?: () => void;
  onShare: () => void;
  onOriginalClick?: () => void;
}) {
  const t = useT();
  const hidden = useReadingDown();
  const star = useStar(item);
  return (
    <nav
      aria-label={t("阅读工具", "Reading tools")}
      className={`fixed inset-x-0 bottom-0 z-40 bg-surface/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] shadow-[0_-1px_0_var(--line)] backdrop-blur-xl backdrop-saturate-150 transition-transform duration-(--dur-move) lg:hidden ${hidden ? "translate-y-full" : ""}`}
    >
      <div className={`mx-auto grid h-[50px] max-w-[640px] ${onOutline ? "grid-cols-4" : "grid-cols-3"}`}>
        <Tool
          pressed={star.on}
          onClick={star.toggle}
          label={star.on ? t("已收藏", "Saved") : t("收藏", "Save")}
          icon={
            <span key={star.pulse} className={`flex ${star.pulse ? "anim-bump" : ""}`}>
              <IconBookmark size={22} filled={star.on} />
            </span>
          }
        />
        {onOutline && <Tool onClick={onOutline} label={t("目录", "Contents")} icon={<IconList size={22} />} />}
        <Tool onClick={onShare} label={t("分享", "Share")} icon={<IconShare size={22} />} />
        {originalUrl ? <Tool href={originalUrl} onClick={onOriginalClick} label={originalLabel} icon={<IconExternal size={22} />} /> : <Tool label={originalLabel} icon={<IconExternal size={22} />} />}
      </div>
    </nav>
  );
}

export interface ActionRow {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  href?: string;
  download?: boolean;
}

/** The article's share and export actions as a sheet of rows (phones; desktop keeps its dropdown menu). */
export function ActionsSheet({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: ActionRow[] }) {
  const t = useT();
  const row = "flex h-[52px] w-full items-center gap-3.5 rounded-tile px-3 text-left text-ui-body-lg text-ink transition-colors active:bg-bg-sunk";
  return (
    <Sheet open={open} onClose={onClose} title={t("分享", "Share")}>
      <ul className="px-2 pt-1">
        {rows.map((r) => (
          <li key={r.key}>
            {r.href ? (
              <a href={r.href} download={r.download} onClick={onClose} className={row}>
                <span className="text-ink-3">{r.icon}</span>
                {r.label}
              </a>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  r.onSelect?.();
                }}
                className={row}
              >
                <span className="text-ink-3">{r.icon}</span>
                {r.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/**
 * Accessible dropdown anchored to a labeled share button (used on feed cards and the article header):
 * supports ArrowDown/Up/Home/End, Escape focus return, Tab/Shift+Tab dismissal, and outside pointerdown close.
 */
export function ShareMenu({
  label,
  trigger,
  triggerClassName,
  openClassName = "",
  placement = "down",
  stopPropagation = false,
  onOpenChange,
  children,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName: string;
  openClassName?: string;
  placement?: "down" | "up";
  stopPropagation?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const firstFocus = useRef<"first" | "last">("first");
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const updateOpen = (next: boolean) => {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  };
  const close = () => {
    updateOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    (firstFocus.current === "last" ? items?.[items.length - 1] : items?.[0])?.focus();
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) updateOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        updateOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const panelPosition = placement === "up"
    ? "bottom-[calc(100%+8px)] right-0 origin-bottom-right"
    : "top-[calc(100%+8px)] right-0 origin-top-right";

  return (
    <div ref={ref} className="relative z-10" onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          if (stopPropagation) {
            e.preventDefault();
            e.stopPropagation();
          }
          firstFocus.current = "first";
          updateOpen(!open);
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          firstFocus.current = e.key === "ArrowUp" ? "last" : "first";
          updateOpen(true);
          if (open) {
            const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
            (e.key === "ArrowUp" ? items?.[items.length - 1] : items?.[0])?.focus();
          }
        }}
        className={`${triggerClassName}${open && openClassName ? ` ${openClassName}` : ""}`}
      >
        {trigger}
      </button>
      <div inert={!open} aria-hidden={!open || undefined}>
        <Presence show={open} motion="pop">
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            onKeyDown={(e) => {
              if (e.key === "Tab") { updateOpen(false); return; }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
              e.preventDefault();
              const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
              const current = items.indexOf(document.activeElement as HTMLElement);
              const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
                : (current + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
              items[next]?.focus();
            }}
            className={`absolute z-50 min-w-[168px] overflow-hidden rounded-tile border border-line bg-raised py-1 shadow-[var(--shadow-pop)] ${panelPosition}`}
          >
            {children(close)}
          </div>
        </Presence>
      </div>
    </div>
  );
}
