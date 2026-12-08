// Inline side-by-side contact QR cards (WeCom group + WeChat official account): fetches /api/site/contact
// once per session and reports distinct funnel events when each QR image renders (cta:qr-wecom-view, cta:qr-wechat-view).
import { useCallback, useEffect, useRef, useState } from "react";
import type { SiteContact } from "@aihot/contracts/site";
import { ABOUT } from "@aihot/site";
import { Link } from "../../lib/link";
import { reportClick } from "../../lib/clicks";
import { useT } from "../../lib/i18n";

type ContactChannel = "wecom" | "wechat";

interface QrSlot {
  key: ContactChannel;
  src: string | null;
  kind: string;
  title: string;
  note: string;
}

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

/** Displays WeCom group and WeChat MP QR codes side-by-side inline with no click required. */
export function InlineContactQr() {
  const t = useT();
  const maker = ABOUT.maker;
  const [contact, setContact] = useState<SiteContact | null>(cachedContact);
  const [failed, setFailed] = useState(false);
  const [broken, setBroken] = useState<Record<ContactChannel, boolean>>({ wecom: false, wechat: false });
  const viewedRef = useRef<Set<ContactChannel>>(new Set());
  const imgRefs = useRef<Partial<Record<ContactChannel, HTMLImageElement | null>>>({});

  useEffect(() => {
    if (!hasContactEntry) return;
    if (cachedContact) {
      setContact(cachedContact);
      setFailed(false);
      return;
    }
    let alive = true;
    setFailed(false);
    void fetchContact().then((data) => {
      if (!alive) return;
      if (data) setContact(data);
      else setFailed(true);
    });
    return () => { alive = false; };
  }, []);

  const markQrViewed = useCallback((which: ContactChannel) => {
    if (viewedRef.current.has(which)) return;
    viewedRef.current.add(which);
    reportClick(which === "wecom" ? "cta:qr-wecom-view" : "cta:qr-wechat-view");
  }, []);

  useEffect(() => {
    if (!contact) return;
    for (const ch of ["wecom", "wechat"] as const) {
      const img = imgRefs.current[ch];
      if (img && img.complete && img.naturalWidth > 0) markQrViewed(ch);
    }
  }, [contact, broken, markQrViewed]);

  if (!maker || (!maker.feishu && !maker.wechat)) return null;

  const loading = !contact && !failed;
  const slots: QrSlot[] = [];
  if (maker.feishu && (loading || (contact?.feishuQr && !broken.wecom))) {
    slots.push({ key: "wecom", src: contact?.feishuQr ?? null, ...maker.feishu });
  }
  if (maker.wechat && (loading || (contact?.wechatQr && !broken.wechat))) {
    slots.push({ key: "wechat", src: contact?.wechatQr ?? null, ...maker.wechat });
  }

  if (slots.length === 0) {
    return (
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface px-3.5 py-3 text-ui-label text-ink-3">
        <span>
          {failed
            ? t("暂时无法加载二维码，请稍后重试或前往关于页查看。", "Unable to load QR codes right now. Try again later or visit the About page.")
            : t("暂未配置二维码，可前往关于页了解更多订阅方式。", "QR codes are not configured yet. Visit the About page for other ways to follow.")}
        </span>
        <Link viewTransition to="/about" className="inline-flex h-8 shrink-0 items-center rounded-full border border-line-strong px-3 text-ui-caption-lg font-medium text-ink-2 transition-colors hover:border-ink-4 hover:text-ink touch:h-11">
          {t("前往关于页", "Visit About page")}
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className={slots.length > 1 ? "grid grid-cols-2 gap-2.5 sm:gap-3.5" : "grid max-w-[340px] grid-cols-1"}>
        {slots.map((card) => (
          <figure
            key={card.key}
            className="flex min-w-0 flex-col items-center rounded-panel border border-line bg-surface p-2.5 text-center sm:flex-row sm:items-center sm:gap-3.5 sm:p-3.5 sm:text-left"
          >
            <div className="aspect-square w-full max-w-[116px] shrink-0 overflow-hidden rounded-control border border-line-soft bg-white p-1.5 sm:size-[104px] sm:max-w-none">
              {card.src ? (
                <img
                  ref={(el) => { imgRefs.current[card.key] = el; }}
                  src={card.src}
                  alt={t(`${card.kind}二维码`, `${card.kind} QR code`)}
                  width={92}
                  height={92}
                  loading="lazy"
                  decoding="async"
                  onLoad={() => markQrViewed(card.key)}
                  onError={() => setBroken((prev) => ({ ...prev, [card.key]: true }))}
                  className="size-full object-contain"
                />
              ) : (
                <div className="skeleton size-full rounded-mark" aria-hidden="true" />
              )}
            </div>
            <figcaption className="mt-2 min-w-0 sm:mt-0">
              <div className="text-ui-caption text-ink-4">{card.kind}</div>
              <div className="mt-0.5 text-ui-body-sm font-semibold leading-snug text-ink sm:text-ui-body">{card.title}</div>
              <p className="mt-1 text-ui-caption leading-[1.55] text-ink-3 sm:text-ui-label sm:leading-[1.6]">{card.note}</p>
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="mt-2.5 text-center text-ui-caption text-ink-4 sm:text-left">
        {t("微信扫码或长按识别二维码", "Scan or long-press the QR codes in WeChat")}
      </p>
    </div>
  );
}
