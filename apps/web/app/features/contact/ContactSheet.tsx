// Lazy-loaded contact QR sheet (WeCom group / WeChat official account): fetches /api/site/contact on first
// open and reports distinct funnel events for each QR code actually displayed (cta:qr-wecom-view, cta:qr-wechat-view).
import { useCallback, useEffect, useRef, useState } from "react";
import type { SiteContact } from "@aihot/contracts/site";
import { ABOUT } from "@aihot/site";
import { Sheet } from "../../components/ui/Sheet";
import { Link } from "../../lib/link";
import { reportClick } from "../../lib/clicks";
import { useT } from "../../lib/i18n";

type ContactTab = "wecom" | "wechat";

let cachedContact: SiteContact | null = null;
let inflight: Promise<SiteContact | null> | null = null;

async function fetchContact(): Promise<SiteContact | null> {
  if (cachedContact) return cachedContact;
  inflight ??= fetch("/api/site/contact")
    .then((res) => (res.ok ? (res.json() as Promise<SiteContact>) : null))
    .then((data) => {
      if (data) cachedContact = data;
      return data;
    })
    .catch(() => null)
    .finally(() => { inflight = null; });
  return inflight;
}

/** Whether the site configures at least one maker contact entry (WeCom group or WeChat MP). */
export const hasContactEntry = Boolean(ABOUT.maker && (ABOUT.maker.feishu || ABOUT.maker.wechat));

export default function ContactSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const maker = ABOUT.maker;
  const [contact, setContact] = useState<SiteContact | null>(cachedContact);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<ContactTab>("wecom");
  const viewedRef = useRef<Set<ContactTab>>(new Set());
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!open) {
      viewedRef.current.clear();
      return;
    }
    if (cachedContact) {
      setContact(cachedContact);
      setFailed(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setFailed(false);
    void fetchContact().then((data) => {
      if (!alive) return;
      setLoading(false);
      if (data) setContact(data);
      else setFailed(true);
    });
    return () => { alive = false; };
  }, [open]);

  const wecomCard = contact?.feishuQr && maker?.feishu ? { src: contact.feishuQr, ...maker.feishu } : null;
  const wechatCard = contact?.wechatQr && maker?.wechat ? { src: contact.wechatQr, ...maker.wechat } : null;
  const activeTab: ContactTab | null =
    tab === "wecom" ? (wecomCard ? "wecom" : wechatCard ? "wechat" : null)
      : (wechatCard ? "wechat" : wecomCard ? "wecom" : null);
  const activeCard = activeTab === "wecom" ? wecomCard : activeTab === "wechat" ? wechatCard : null;

  const markQrViewed = useCallback((which: ContactTab) => {
    if (viewedRef.current.has(which)) return;
    viewedRef.current.add(which);
    reportClick(which === "wecom" ? "cta:qr-wecom-view" : "cta:qr-wechat-view");
  }, []);

  useEffect(() => {
    if (!open || !activeTab || !activeCard) return;
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) markQrViewed(activeTab);
  }, [open, activeTab, activeCard, markQrViewed]);

  const title = wecomCard?.title ?? wechatCard?.title ?? t("加入交流群", "Join the community");

  return (
    <Sheet open={open} onClose={onClose} title={title} centered>
      <div className="px-5 pb-2 pt-1 sm:px-6">
        {wecomCard && wechatCard && (
          <div role="tablist" aria-label={t("联系方式", "Contact channels")} className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-bg-sunk p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "wecom"}
              onClick={() => setTab("wecom")}
              className={`h-9 touch:h-11 rounded-full px-3 text-ui-label font-medium transition-colors ${activeTab === "wecom" ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink-3 hover:text-ink"}`}
            >
              {wecomCard.title}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "wechat"}
              onClick={() => setTab("wechat")}
              className={`h-9 touch:h-11 rounded-full px-3 text-ui-label font-medium transition-colors ${activeTab === "wechat" ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink-3 hover:text-ink"}`}
            >
              {wechatCard.title}
            </button>
          </div>
        )}

        {loading && !activeCard ? (
          <div className="flex flex-col items-center py-6">
            <div className="skeleton size-[184px] rounded-card" />
            <div className="skeleton mt-4 h-4 w-40 rounded-mark" />
          </div>
        ) : activeCard && activeTab ? (
          <div className="flex flex-col items-center py-2 text-center">
            <div className="rounded-card border border-line bg-white p-2.5">
              <img
                ref={imgRef}
                key={activeCard.src}
                src={activeCard.src}
                alt={t(`${activeCard.kind}二维码`, `${activeCard.kind} QR code`)}
                width={176}
                height={176}
                onLoad={() => markQrViewed(activeTab)}
                className="size-[176px] object-contain"
              />
            </div>
            <div className="mt-3.5 text-ui-caption text-ink-4">{activeCard.kind}</div>
            <div className="mt-0.5 text-ui-body-lg font-semibold text-ink">{activeCard.title}</div>
            <p className="mt-1.5 max-w-[24em] text-ui-label leading-[1.7] text-ink-3">{activeCard.note}</p>
            <p className="mt-2 text-ui-caption text-ink-4">
              {t("微信扫码或长按识别二维码", "Scan or long-press the QR code in WeChat")}
            </p>
          </div>
        ) : (
          <div className="py-6 text-center">
            <p className="text-ui-body-sm leading-[1.7] text-ink-3">
              {failed
                ? t("暂时无法加载二维码，请稍后重试或前往关于页查看。", "Unable to load QR code right now. Try again later or visit the About page.")
                : t("暂未配置二维码，可前往关于页了解更多订阅方式。", "QR code is not configured yet. Visit the About page for other ways to follow.")}
            </p>
            <Link viewTransition to="/about" onClick={onClose} className="mt-4 inline-flex h-10 touch:h-11 items-center rounded-full border border-line-strong px-4 text-ui-label font-medium text-ink-2 transition-colors hover:border-ink-4 hover:text-ink">
              {t("前往关于页", "Visit About page")}
            </Link>
          </div>
        )}
      </div>
    </Sheet>
  );
}
