import { Suspense } from "react";
import { ADMIN, SITE } from "@aihot/site";
import { MODULES } from "@aihot/site/modules";
import { Await, data, Outlet, useLocation, useNavigation, type ShouldRevalidateFunction } from "react-router";
import type { Route } from "./+types/layout";
import { RingMark } from "@aihot/site/brand/Logo.tsx";
import { NavigationProgress } from "../../components/shell/Chrome";
import type { AdminMe, AdminNavCounts, AdminPageviews } from "@aihot/contracts/admin";
import { num } from "../../features/admin/format";
import { Toaster } from "../../features/admin/toast";
import { adminGet } from "../../lib/admin.server";
import { NavLink } from "../../lib/link";

interface AdminNavEntry {
  to: string;
  label: string;
  /** The badge: one of the navigation counts. */
  count?: keyof AdminNavCounts;
  tone?: "bad" | "accent";
}

export async function loader({ request }: Route.LoaderArgs) {
  // A site without admin pages (null ADMIN settings) has no admin API behind them either.
  if (!ADMIN) throw data({ message: "not_found" }, { status: 404 });
  const counts = adminGet<AdminNavCounts>(request, "/api/admin/nav-counts").catch((): AdminNavCounts => ({}));
  const [me, pageviews] = await Promise.all([
    adminGet<AdminMe>(request, "/api/admin/me"),
    adminGet<AdminPageviews>(request, "/api/admin/pageviews").catch(() => null),
  ]);
  // Reset the badge boundaries so a navigation transition never keeps the old page waiting on them.
  return { me, counts, countsKey: crypto.randomUUID(), pageviews };
}

// Verify identity and update badges on every navigation/command; badges do not hold up the page.
export const shouldRevalidate: ShouldRevalidateFunction = () => true;

export const meta: Route.MetaFunction = () => [{ title: `${SITE.name} 后台` }, { name: "robots", content: "noindex, nofollow" }];

export const headers: Route.HeadersFunction = () => ({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Accel-Buffering": "no" });

/** Every module admin page without parameters in its address, in the order the site lists its modules. */
const moduleNav: AdminNavEntry[] = MODULES.flatMap((m) =>
  (m.pages ?? []).flatMap((p) => ("layout" in p || !p.admin || p.path.includes(":") ? [] : [{ to: `/admin/${p.path}`, label: p.nav ?? p.path }])),
);

const nav = (): Array<{ group: string; items: AdminNavEntry[] }> => [
  {
    group: "内容",
    items: [
      { to: "/admin/content", label: "内容诊断" },
      { to: "/admin/sources", label: "信源", count: "sources", tone: "bad" },
      { to: "/admin/feedback", label: "反馈", count: "feedback", tone: "accent" },
    ],
  },
  {
    group: "系统",
    items: [
      { to: "/admin/runs", label: "运行", count: "runs", tone: "bad" },
      { to: "/admin/models", label: "模型与评测" },
      { to: "/admin/selectbench", label: "SelectBench" },
      { to: "/admin/settings", label: "设置" },
      { to: "/admin/audit", label: "审计记录" },
    ],
  },
  ...(moduleNav.length ? [{ group: "模块", items: moduleNav }] : []),
];

type Counts = Pick<Route.ComponentProps["loaderData"], "counts" | "countsKey">;

function NavCount({ counts, countsKey, name, className }: Counts & { name: keyof AdminNavCounts | undefined; className: string }) {
  if (!name) return null;
  return (
    <Suspense key={countsKey} fallback={null}>
      <Await resolve={counts} errorElement={null}>
        {(resolved: AdminNavCounts) => resolved[name] ? <span className={className}>{resolved[name]}</span> : null}
      </Await>
    </Suspense>
  );
}

function NavItem({ to, label, count, counts, countsKey, tone }: AdminNavEntry & Counts) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center justify-between rounded-control px-3 py-[7px] text-ui-label-lg transition-colors ${isActive ? "bg-surface font-medium text-ink shadow-sm ring-1 ring-line" : "text-ink-3 hover:text-ink"}`
      }
    >
      <span>{label}</span>
      <NavCount counts={counts} countsKey={countsKey} name={count} className={`num min-w-5 rounded-full px-1.5 text-center text-ui-caption-sm font-semibold leading-5 ${tone === "bad" ? "bg-hot text-white" : "bg-accent-soft text-accent"}`} />
    </NavLink>
  );
}

function PageviewLine({ stats }: { stats: AdminPageviews | null }) {
  if (!stats?.filtered) return <p className="text-ui-caption-md text-ink-4">访问统计暂不可用</p>;
  const { filtered } = stats;
  const rejected = filtered.bot + filtered.invalid + filtered.duplicate + filtered.rateLimited;
  return (
    <div className="space-y-0.5 text-ui-caption-md leading-relaxed text-ink-4">
      <p>今日 UV / PV <span className="num text-ink-3">{num(stats.todayUv)} / {num(stats.todayPv)}</span></p>
      <p title="新版上线后每日 UV 之和（访客人次）及 PV">累计 UV / PV <span className="num text-ink-3">{num(stats.totalUv)} / {num(stats.totalPv)}</span></p>
      <details>
        <summary className="cursor-pointer">今日过滤 <span className="num text-ink-3">{num(rejected)}</span>（Bot {num(filtered.bot)}）</summary>
        <p>无效上报 {num(filtered.invalid)} · 重复 {num(filtered.duplicate)} · 超频 {num(filtered.rateLimited)}</p>
      </details>
      <p title={`旧口径今日 PV ${num(stats.legacyToday)}；包含未过滤流量，无历史 UV`}>旧口径累计 PV <span className="num text-ink-3">{num(stats.legacyTotal)}</span></p>
    </div>
  );
}

export default function AdminLayout({ loaderData }: Route.ComponentProps) {
  const { me, counts, countsKey, pageviews } = loaderData;
  const navigation = useNavigation();
  const location = useLocation();
  const groups = nav();
  const flat = groups.flatMap((g) => g.items);
  return (
    <div className="flex min-h-dvh bg-bg">
      <NavigationProgress active={navigation.state === "loading"} />
      <aside className="sticky top-0 hidden h-dvh w-[216px] shrink-0 flex-col border-r border-line bg-bg-sunk/50 px-3 py-4 lg:flex">
        <a href="/" className="mb-5 flex items-center gap-2 px-2">
          <RingMark className="size-6 text-accent" />
          <span className="text-ui-body font-semibold tracking-tight text-ink">{`${SITE.name} 后台`}</span>
        </a>
        <nav className="scrollbar-thin flex-1 space-y-4 overflow-y-auto">
          {groups.map((g) => (
            <div key={g.group}>
              <div className="mb-1 px-3 text-ui-caption-md font-medium tracking-wide text-ink-4">{g.group}</div>
              <div className="space-y-0.5">
                {g.items.map((i) => (
                  <NavItem key={i.to} {...i} counts={counts} countsKey={countsKey} />
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="mt-3 border-t border-line px-2 pt-3 text-ui-caption-lg text-ink-3">
          <PageviewLine stats={pageviews} />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="truncate">{me.name}</span>
            {me.dev && <span className="rounded-mark bg-amber/15 px-1.5 text-ui-caption-sm font-medium text-amber">开发</span>}
          </div>
          <form method="post" action="/api/auth/logout" className="mt-1.5">
            <button type="submit" className="text-ink-4 hover:text-ink-2">退出登录</button>
          </form>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur lg:hidden">
          <div className="flex items-center gap-2 px-4 pt-3">
            <RingMark className="size-5 text-accent" />
            <span className="text-ui-body-sm font-semibold text-ink">{`${SITE.name} 后台`}</span>
            {me.dev && <span className="rounded-mark bg-amber/15 px-1.5 text-ui-caption-sm font-medium text-amber">开发</span>}
          </div>
          <nav className="scrollbar-none flex gap-1 overflow-x-auto px-3 py-2">
            {flat.map((i) => {
              const active = location.pathname === i.to || location.pathname.startsWith(`${i.to}/`);
              return (
                <NavLink key={i.to} to={i.to} className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-ui-label ${active ? "bg-ink text-bg" : "text-ink-3"}`}>
                  {i.label}
                  <NavCount counts={counts} countsKey={countsKey} name={i.count} className="num ml-1 text-ui-caption-sm opacity-70" />
                </NavLink>
              );
            })}
          </nav>
          <div className="px-4 pb-2">
            <PageviewLine stats={pageviews} />
          </div>
        </div>
        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
      <Toaster />
    </div>
  );
}
