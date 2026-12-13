// Inline side-by-side contact QR cards (WeCom group + WeChat official account): fetches /api/site/contact
// once per session and reports distinct funnel events when each QR image renders (cta:qr-wecom-view, cta:qr-wechat-view).
import { useCallback, useEffect, useRef, useState } from "react";
import type { SiteContact } from "@aihot/contracts/site";
import { ABOUT } from "@aihot/site";
import { Sheet } from "../../components/ui/Sheet";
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
export function InlineContactQr({ wecomOnly = false }: { wecomOnly?: boolean }) {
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
  if (!wecomOnly && maker.wechat && (loading || (contact?.wechatQr && !broken.wechat))) {
    slots.push({ key: "wechat", src: contact?.wechatQr ?? null, ...maker.wechat });
  }
  if (maker.feishu && (loading || (contact?.feishuQr && !broken.wecom))) {
    slots.push({ key: "wecom", src: contact?.feishuQr ?? null, ...maker.feishu });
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

  if (wecomOnly) {
    const card = slots[0]!;
    return <div className="mt-4 flex flex-col items-center gap-3">
      {card.src ? <img src={card.src} alt="企业微信储能精选群二维码" width={208} height={208} className="size-52 rounded-md bg-white object-contain p-2" onLoad={() => markQrViewed("wecom")} onError={() => setBroken((prev) => ({ ...prev, wecom: true }))} /> : <p className="text-ui-label text-ink-3">正在加载二维码…</p>}
      <p className="text-ui-caption text-ink-4">微信扫码或长按识别二维码</p>
    </div>;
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

export function SubscribeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Sheet open={open} onClose={onClose} centered title="企业微信 · 储能精选群">
    <div className="px-5 pb-5 text-center">
      <p className="text-ui-label text-ink-3">每天 08:00 推纯文字晨报 · 禁广告不刷屏 · 同行交流</p>
      {open && <InlineContactQr wecomOnly />}
    </div>
  </Sheet>;
}

export function SubscriptionBar({ showDaily = false }: { showDaily?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return <div role="region" aria-label={t("日报订阅", "Daily subscription")} className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-well px-4 py-3 text-ui-label text-ink-2">
    <span>{t("每天 08:00 同步纯文字储能晨报", "Plain-text storage briefing every day at 08:00")}</span>
    <div className="flex flex-wrap items-center gap-3">
      {hasContactEntry && <button type="button" onClick={() => { reportClick(showDaily ? "cta:item-join-open" : "cta:report-join-open"); setOpen(true); }} className="h-8 rounded-full border border-accent/40 bg-accent-soft px-3 font-medium text-accent hover:border-accent">订阅每日 08:00 日报</button>}
      {showDaily && <Link to="/daily" className="text-accent hover:underline">{t("先读今日日报", "Read today's briefing")}</Link>}
    </div>
    <SubscribeDialog open={open} onClose={() => setOpen(false)} />
  </div>;
}
