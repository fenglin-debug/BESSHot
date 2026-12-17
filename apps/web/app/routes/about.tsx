import { ContentWidth } from "../components/ui/ContentWidth";
import { useState } from "react";
import { useLoaderData } from "react-router";
import type { SiteContact } from "@aihot/contracts/site";
import { ABOUT, AUTHOR_QR, POLICY, SEO_TITLES, SITE } from "@aihot/site";
import { ENGLISH } from "@aihot/contracts/english";
import type { Route } from "./+types/about";
import { apiGet, cachedPage } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { breadcrumbLd, organizationLd, pageMeta } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";
import { Link } from "../lib/link";
import { L, localeOf, translator, useLocale, useT } from "../lib/i18n";

export const handle: Screen = { tab: "me", name: L("关于", "About") };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: { request: Request }) {
  const contact = await apiGet<SiteContact>("/api/site/contact", { signal: request.signal }).catch(() => null);
  return cachedPage(300, { contact });
}

export function meta({ location }: Route.MetaArgs) {
  const locale = localeOf(location.pathname);
  const t = translator(locale);
  return pageMeta({
    locale,
    title: t(SEO_TITLES.about, ENGLISH?.seoTitles.about ?? SEO_TITLES.about),
    rawTitle: true,
    description: t(ABOUT.description, ENGLISH?.about.description ?? ABOUT.description),
    path: "/about",
    image: "/og/pages/about.png",
    jsonLd: [
      organizationLd(),
      breadcrumbLd([{ name: SITE.name, path: "/" }, { name: L(`关于 ${SITE.name}`, `About ${SITE.name}`), path: "/about" }], locale),
    ],
  });
}

const EN = ENGLISH?.about ?? null;
const BACK = { to: "/more", label: L("我的", "Me") };

function MakerFace({ src }: { src: string }) {
  const t = useT();
  const [fallback, setFallback] = useState(false);
  return (
    <img
      src={fallback ? "/contact/avatar.jpg" : src}
      alt={t(`${ABOUT.maker?.name ?? ""}的头像`, `${EN?.maker?.name ?? ABOUT.maker?.name ?? ""}'s photo`)}
      width={48}
      height={48}
      onError={() => setFallback(true)}
      className="size-11 shrink-0 rounded-full bg-bg-sunk object-cover ring-1 ring-line"
    />
  );
}

function QrCard({ src, kind, title, note }: { src: string; kind: string; title: string; note: string }) {
  const t = useT();
  const [fallback, setFallback] = useState(false);
  return (
    <figure className="card flex items-center gap-4 p-4 sm:p-5">
      <img
        // The image can fail before hydration attaches onError.
        ref={(img) => { if (img?.complete && !img.naturalWidth && !fallback) setFallback(true); }}
        src={fallback ? (kind === ABOUT.maker?.wechat?.kind ? "/contact/qr-wechat.jpg" : AUTHOR_QR) : src}
        onError={() => setFallback(true)}
        alt={t(`${kind}二维码`, `${kind} QR code`)}
        width={104}
        height={104}
        loading="lazy"
        className="size-[96px] shrink-0 rounded-tile border border-line bg-white object-contain p-1.5 sm:size-[104px]"
      />
      <figcaption className="min-w-0">
        <div className="text-ui-caption text-ink-4">{kind}</div>
        <div className="mt-1 text-ui-body-lg font-semibold leading-snug text-ink">{title}</div>
        <p className="mt-1.5 text-ui-label leading-[1.65] text-ink-3">{note}</p>
      </figcaption>
    </figure>
  );
}

export default function AboutPage() {
  const t = useT();
  const locale = useLocale();
  const { contact: loaded } = useLoaderData<typeof loader>();
  const contact = loaded ?? { makerAvatar: "/contact/avatar.jpg", wechatQr: "/contact/qr-wechat.jpg", feishuQr: AUTHOR_QR };
  const maker = ABOUT.maker;

  const qrCards = maker && locale === "zh"
    ? [
        contact?.wechatQr && maker.wechat
          ? <QrCard key="wechat" src={contact.wechatQr} kind={maker.wechat.kind} title={maker.wechat.title} note={maker.wechat.note} />
          : null,
        contact?.feishuQr && maker.feishu
          ? <QrCard key="author" src={contact.feishuQr} kind={maker.feishu.kind} title={maker.feishu.title} note={maker.feishu.note} />
          : null,
      ].filter(Boolean)
    : [];

  return (
    <ContentWidth>
      <PhoneBar back={BACK} title={t(`关于 ${SITE.name}`, `About ${SITE.name}`)} />

      {/* 2. 关于作者 */}
      {maker && (locale === "zh" || EN?.maker) && (
        <section aria-labelledby="maker" className="mt-0">
          <h1 data-page-title="" id="maker" className="flex items-center gap-3.5 text-ui-title-1 font-bold leading-[1.3] text-ink">
            {contact?.makerAvatar && <MakerFace src={contact.makerAvatar} />}
            <span>
              {t(<>嗨，我是 <span className="whitespace-nowrap text-accent">{maker.name}</span></>, <>Hi, I'm <span className="whitespace-nowrap text-accent">{EN?.maker?.name ?? maker.name}</span></>)}
            </span>
          </h1>
          <div className="mt-4 space-y-3 text-ui-body leading-[1.85] text-ink-2">
            {t(maker.greeting, EN?.maker?.greeting ?? maker.greeting).map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p className="text-ui-body-sm text-ink-3">
              {t(
                <>
                  站点改动都记在
                  <Link viewTransition to="/changelog" className="mx-1 text-accent hover:underline">
                    更新日志
                  </Link>
                  里；有建议或纠错，随时去
                  <Link viewTransition to="/feedback" className="mx-1 text-accent hover:underline">
                    反馈页
                  </Link>
                  告诉我。
                </>,
                <>
                  Follow updates in the <Link viewTransition to="/changelog" className="text-accent hover:underline">changelog</Link>; share suggestions or corrections on the{" "}
                  <Link viewTransition to="/feedback" className="text-accent hover:underline">feedback page</Link>.
                </>,
              )}
            </p>
          </div>
        </section>
      )}

      {/* 3. 关注与联系 */}
      {qrCards.length > 0 && (
        <section aria-labelledby="contact" className="mt-12 border-t border-line pt-10">
          <h2 id="contact" className="text-ui-heading font-bold text-ink">{t("关注与联系", "Follow & Contact")}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {qrCards}
          </div>
          <p className="mt-4 text-ui-label leading-[1.7] text-ink-3">
            {t(
              <>
                商务交流、推荐信源或内容更正：可添加作者微信，或通过
                <Link viewTransition to="/feedback" className="mx-1 text-accent hover:underline">
                  反馈页
                </Link>
                联系我。
              </>,
              <>
                For partnerships, source suggestions, or corrections, reach out via the{" "}
                <Link viewTransition to="/feedback" className="text-accent hover:underline">feedback page</Link>.
              </>,
            )}
          </p>
        </section>
      )}

      {/* 底部合规信息 */}
      <p className="mt-12 well rounded-card px-4 py-3.5 text-ui-caption-lg leading-[1.8] text-ink-4">
        {t(
          <>
            {ABOUT.copyright[0]}
            <Link viewTransition to="/feedback" className="text-accent hover:underline">
              反馈页
            </Link>
            {ABOUT.copyright[1]}
          </>,
          EN && <>{EN.copyright[0]}<a href="/about" className="text-accent hover:underline">{EN.copyright[1]}</a>{EN.copyright[2]}</>,
        )}
      </p>

      <footer className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-ui-caption text-ink-4">
        <span>{t<string | null>(SITE.footerNote, ENGLISH ? ENGLISH.footerNote : SITE.footerNote)}</span>
        <nav className="flex gap-5" aria-label={t("规则与隐私", "Terms and privacy")}>
          {t(
            <Link viewTransition id={ABOUT.termsAnchor ?? undefined} to="/terms" className="transition-colors hover:text-accent">
              {POLICY.terms.name}
            </Link>,
            <a id={ABOUT.termsAnchor ?? undefined} href="/terms" className="transition-colors hover:text-accent">
              {ENGLISH?.policyLinks.terms ?? POLICY.terms.name}
            </a>,
          )}
          {t(
            <Link viewTransition to="/privacy" className="transition-colors hover:text-accent">
              隐私说明
            </Link>,
            <a href="/privacy" className="transition-colors hover:text-accent">
              {ENGLISH?.policyLinks.privacy ?? "Privacy"}
            </a>,
          )}
        </nav>
      </footer>
    </ContentWidth>
  );
}
