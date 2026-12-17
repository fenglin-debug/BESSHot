import { useEffect, useState } from "react";
import type { SiteContact } from "@aihot/contracts/site";
import { ABOUT, AUTHOR_QR } from "@aihot/site";
import { Sheet } from "../../components/ui/Sheet";
import { Link } from "../../lib/link";
import { reportClick } from "../../lib/clicks";
import { useT } from "../../lib/i18n";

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

export const CONTACT_LABEL = "获取更多储能情报";
export const hasContactEntry = Boolean(ABOUT.maker?.feishu);

function AuthorQr() {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchContact().then((data) => {
      if (alive) setSrc(data ? data.feishuQr : AUTHOR_QR);
      if (alive && data && !data.feishuQr) setFailed(true);
    });
    return () => { alive = false; };
  }, []);

  if (failed) return <p className="text-ui-label text-ink-3">暂时无法加载二维码，请稍后重试。</p>;
  if (!src) return <p className="text-ui-label text-ink-3">正在加载二维码…</p>;
  return (
    <img
      src={src}
      alt="作者微信二维码"
      width={208}
      height={208}
      className="size-52 rounded-md bg-white object-contain p-2"
      onLoad={() => reportClick("cta:qr-wecom-view")}
      onError={() => src === AUTHOR_QR ? setFailed(true) : setSrc(AUTHOR_QR)}
    />
  );
}

export function SubscribeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const card = ABOUT.maker?.feishu;
  if (!card) return null;
  return (
    <Sheet open={open} onClose={onClose} centered title={card.title}>
      <div className="mt-4 flex flex-col items-center gap-3 px-5 pb-5 text-center">
        {open && <AuthorQr />}
        <p className="text-ui-caption text-ink-4">{card.note}</p>
      </div>
    </Sheet>
  );
}

export function SubscriptionBar({ showDaily = false }: { showDaily?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return <div role="region" aria-label={t("储能情报", "Energy storage insights")} className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-well px-4 py-3 text-ui-label text-ink-2">
    <span>{t("每天 08:00 发布储能晨报", "Plain-text storage briefing every day at 08:00")}</span>
    <div className="flex flex-wrap items-center gap-3">
      {hasContactEntry && <button type="button" onClick={() => { reportClick(showDaily ? "cta:item-join-open" : "cta:report-join-open"); setOpen(true); }} className="h-8 rounded-full border border-accent/40 bg-accent-soft px-3 font-medium text-accent hover:border-accent">{CONTACT_LABEL}</button>}
      {showDaily && <Link to="/daily" className="text-accent hover:underline">{t("先读今日日报", "Read today's briefing")}</Link>}
    </div>
    <SubscribeDialog open={open} onClose={() => setOpen(false)} />
  </div>;
}
