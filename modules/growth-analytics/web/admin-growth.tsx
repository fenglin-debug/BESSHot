// Admin-only read-only growth attribution and behavior analytics dashboard (/admin/growth).
import { data } from "react-router";
import { adminPageGet, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { L, translator, useT, type Text } from "@aihot/web/lib/i18n";
import { titled } from "@aihot/web/lib/seo";
import { bj, num, pct } from "@aihot/web/features/admin/format";
import { AdminPage, Badge, Button, Card, DataTable, Empty, FilterChips, Stat } from "@aihot/web/features/admin/ui";
import { buildGrowthCsv, type ContentGroup, type GrowthSummary } from "../shared.ts";

export async function loader({ request }: { request: Request }) {
  const raw = new URL(request.url).searchParams.get("days");
  const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : 7;
  const days = Math.min(Math.max(parsed, 1), 90);
  const summary = await adminPageGet<GrowthSummary>(request, `/api/admin/growth/summary?days=${days}`);
  return data(summary, { headers: GRAY_HEADERS });
}

export const headers = () => ({ ...GRAY_HEADERS, "X-Robots-Tag": "noindex, nofollow" });

export function meta() {
  const t = translator("zh");
  return [
    { title: titled(t("增长归因", "Growth Analytics")) },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const CONTENT_GROUP_LABELS: Record<ContentGroup, Text> = {
  home: L("精选首页", "Top Picks"),
  daily: L("日报", "Daily"),
  weekly: L("周报", "Weekly"),
  monthly: L("月报", "Monthly"),
  item: L("单条详情", "Article"),
  story: L("事件页", "Story"),
  topic: L("主题页", "Topic"),
  tracker: L("项目跟踪", "Tracker"),
  about: L("关于页", "About"),
  agent: L("Agent 接入", "Agent"),
  all: L("全部动态", "All News"),
  hot: L("热点榜", "Trending"),
  other: L("其他页面", "Other"),
};

const ACTION_LABELS: Record<string, Text> = {
  "cta:report-join-open": L("报告页打开入群弹窗", "Report join modal open"),
  "cta:item-join-open": L("详情页打开入群弹窗", "Item join modal open"),
  "cta:qr-wecom-view": L("展示企微群二维码", "WeCom QR shown"),
  "cta:qr-wechat-view": L("展示公众号二维码", "WeChat MP QR shown"),
  "share:report-copy-brief": L("复制工作群简报", "Copy work-group brief"),
  "share:item-poster-open": L("打开分享海报", "Open item poster"),
  "share:item-copy": L("复制文章链接", "Copy item link"),
  "outbound:report-original": L("报告页点击原文", "Report outbound original"),
  "outbound:item-original": L("详情页点击原文", "Item outbound original"),
};

const MACHINE_LABELS: Record<string, Text> = {
  rss: L("RSS 订阅", "RSS Feeds"),
  mcp: L("MCP 工具调用", "MCP Calls"),
  agent_md: L("Agent Markdown / llms.txt", "Agent Markdown / llms.txt"),
  v1_api: L("公开 API v1", "Public API v1"),
};

function downloadFile(filename: string, content: string, mimeType: string) {
  if (typeof window === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function GrowthAdminPage({ loaderData: summary }: { loaderData: GrowthSummary }) {
  const t = useT();
  const baseFileName = `growth-metrics-${summary.window.endDay}-${summary.window.days}d`;

  const handleExportCsv = () => {
    const csv = buildGrowthCsv(summary.rawRows);
    downloadFile(`${baseFileName}.csv`, csv, "text/csv; charset=utf-8");
  };

  const handleExportJson = () => {
    const payload = JSON.stringify(summary, null, 2);
    downloadFile(`${baseFileName}.json`, payload, "application/json; charset=utf-8");
  };

  const qrRate = summary.funnel.modalOpen > 0 ? summary.funnel.qrTotalView / summary.funnel.modalOpen : null;

  return (
    <AdminPage
      title={t("增长归因与行为统计", "Growth Attribution & Analytics")}
      subtitle={t(
        `统计窗口 ${summary.window.startDay} 至 ${summary.window.endDay}（北京时间，近 ${summary.window.days} 天）。匿名访问、漏斗行动与机器出口严格分列，不采集 IP 或用户标识；实际入群与业务对话可导出后与离线台账对照。`,
        `Window ${summary.window.startDay} to ${summary.window.endDay} (Beijing time, last ${summary.window.days} days). Anonymous visits, funnel actions, and machine exits are isolated with zero PII; export CSV/JSON to reconcile with offline logs.`,
      )}
      actions={
        <>
          <FilterChips
            param="days"
            options={[
              { value: "", label: t("近 7 天", "Last 7d") },
              { value: "30", label: t("近 30 天", "Last 30d") },
            ]}
          />
          <Button size="sm" onClick={handleExportCsv}>
            {t("导出 CSV", "Export CSV")}
          </Button>
          <Button size="sm" onClick={handleExportJson}>
            {t("导出 JSON", "Export JSON")}
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2 text-ui-caption-lg text-ink-3">
        <Badge tone="accent">{t("仅匿名日汇总", "Anonymous Daily Aggregates")}</Badge>
        <Badge tone="muted">{t("人类访问与机器出口单列", "Human vs Machine Isolated")}</Badge>
        <Badge tone="muted">{t("弹窗打开与二维码展示分开计数", "Modal Open vs QR Shown Separated")}</Badge>
        {summary.window.lastUpdatedAt && (
          <span className="ml-auto text-ui-caption text-ink-4">
            {t(`最近入库：${bj(summary.window.lastUpdatedAt, true)}`, `Last flushed: ${bj(summary.window.lastUpdatedAt, true)}`)}
          </span>
        )}
      </div>

      {/* Section 1: Anonymous Human Visits */}
      <section className="mb-6">
        <h2 className="mb-2.5 text-ui-body-sm font-semibold text-ink">
          {t("一、匿名人类访问（不含 RSS / MCP / API）", "1. Anonymous Human Visits (Excludes RSS / MCP / API)")}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label={t("总访问次数", "Total Human Visits")}
            value={num(summary.visits.total)}
            hint={t("站内 SPA 路由级匿名访问", "Anonymous SPA page visits")}
          />
          <Stat
            label={t("首次 / 新访", "First Visits")}
            value={num(summary.visits.firstVisit)}
            hint={t("无 28 天内历史访问标记", "No prior visit within 28d")}
          />
          <Stat
            label={t("28 天内回访", "28d Returning Visits")}
            value={num(summary.visits.returning28d)}
            tone={summary.visits.returning28d > 0 ? "ok" : undefined}
            hint={t("本地日期标记跨天回访", "Local day-flag return within 28d")}
          />
          <Stat
            label={t("28 天回访占比", "28d Returning Share")}
            value={summary.visits.total > 0 ? pct(summary.visits.returningRate) : "—"}
            hint={t("回访访问 / 人类总访问", "Returning / total human visits")}
          />
        </div>
      </section>

      {/* Section 2: Conversion & Engagement Funnel Actions */}
      <section className="mb-6">
        <h2 className="mb-2.5 text-ui-body-sm font-semibold text-ink">
          {t("二、转化与互动漏斗（各环节分开计数）", "2. Funnel & Engagement Actions (Separately Counted)")}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label={t("打开入群弹窗", "Join Modal Opens")}
            value={num(summary.funnel.modalOpen)}
            hint={t("cta:*-open（不含二维码曝光）", "cta:*-open (excludes QR shown)")}
          />
          <Stat
            label={t("二维码展示（合计）", "QR Shown (Total)")}
            value={num(summary.funnel.qrTotalView)}
            hint={t(
              `企微 ${num(summary.funnel.qrWecomView)} · 公众号 ${num(summary.funnel.qrWechatView)}${qrRate !== null ? ` · 弹窗展示比 ${pct(qrRate)}` : ""}`,
              `WeCom ${num(summary.funnel.qrWecomView)} · WeChat ${num(summary.funnel.qrWechatView)}${qrRate !== null ? ` · ${pct(qrRate)} of opens` : ""}`,
            )}
          />
          <Stat
            label={t("复制群简报 / 分享", "Copy Brief & Share")}
            value={num(summary.funnel.copyBrief)}
            hint={t(
              `海报 ${num(summary.funnel.posterOpen)} · 复制链接 ${num(summary.funnel.itemCopy)}`,
              `Poster ${num(summary.funnel.posterOpen)} · Copy link ${num(summary.funnel.itemCopy)}`,
            )}
          />
          <Stat
            label={t("外链回源 / 项目跟踪", "Outbound & Tracker")}
            value={num(summary.funnel.outboundOriginal)}
            hint={t(
              `原文外链 ${num(summary.funnel.outboundOriginal)} · 跟踪互动 ${num(summary.funnel.trackerActions)}`,
              `Outbound ${num(summary.funnel.outboundOriginal)} · Tracker ${num(summary.funnel.trackerActions)}`,
            )}
          />
        </div>
      </section>

      {/* Section 3: Machine Exits (Isolated) */}
      <section className="mb-6">
        <h2 className="mb-2.5 text-ui-body-sm font-semibold text-ink">
          {t("三、机器与程序出口（单独统计）", "3. Machine Exits (Isolated)")}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat
            label={t("机器出口合计", "Total Machine Exits")}
            value={num(summary.machine.total)}
            hint={t("RSS + MCP + Agent + API v1", "RSS + MCP + Agent + API v1")}
          />
          <Stat
            label={t("RSS 请求", "RSS Requests")}
            value={num(summary.machine.rss)}
            hint={t("/feed*.xml 订阅拉取", "/feed*.xml feed pulls")}
          />
          <Stat
            label={t("MCP 调用", "MCP Calls")}
            value={num(summary.machine.mcp)}
            hint={t("/api/mcp 工具调用", "/api/mcp tool calls")}
          />
          <Stat
            label={t("Agent Markdown", "Agent Markdown")}
            value={num(summary.machine.agentMd)}
            hint={t("/api/v1/agent* 与 llms.txt", "/api/v1/agent* & llms.txt")}
          />
          <Stat
            label={t("公开 API v1", "Public API v1")}
            value={num(summary.machine.v1Api)}
            hint={t("/api/v1/* JSON 读取", "/api/v1/* JSON reads")}
          />
        </div>
      </section>

      {/* Channel & Content Group Tables */}
      <div className="mb-5 grid grid-cols-1 gap-5">
        <Card
          title={t("渠道归因明细（utm_source / 外部引荐域名）", "Channel Attribution (utm_source / Referrer Host)")}
          right={<span>{t(`${summary.channels.length} 个渠道`, `${summary.channels.length} channels`)}</span>}
          pad={false}
        >
          {summary.channels.length ? (
            <DataTable
              dense
              rows={summary.channels}
              rowKey={(c) => c.channel}
              columns={[
                { key: "ch", label: t("渠道", "Channel"), render: (c) => <span className="font-mono text-ui-caption text-ink">{c.channel}</span> },
                { key: "v", label: t("访问", "Visits"), align: "right", render: (c) => num(c.visits) },
                { key: "fv", label: t("首次", "First"), align: "right", render: (c) => num(c.firstVisit) },
                { key: "rv", label: t("28d 回访", "28d Return"), align: "right", render: (c) => num(c.returning28d) },
                { key: "mo", label: t("弹窗打开", "Modal Open"), align: "right", render: (c) => num(c.modalOpen) },
                { key: "qr", label: t("二维码展示", "QR Shown"), align: "right", render: (c) => num(c.qrShown) },
                { key: "cb", label: t("复制简报", "Copy Brief"), align: "right", render: (c) => num(c.copyBrief) },
                { key: "ob", label: t("外链回源", "Outbound"), align: "right", render: (c) => num(c.outbound) },
              ]}
            />
          ) : (
            <Empty>{t("所选时间窗口内暂无渠道访问记录", "No channel activity in selected window")}</Empty>
          )}
        </Card>

        <Card
          title={t("内容板块分布（人类访问与互动）", "Content Group Breakdown (Human Visits & Actions)")}
          right={<span>{t(`${summary.contentGroups.length} 个板块`, `${summary.contentGroups.length} groups`)}</span>}
          pad={false}
        >
          {summary.contentGroups.length ? (
            <DataTable
              dense
              rows={summary.contentGroups}
              rowKey={(g) => g.contentGroup}
              columns={[
                {
                  key: "cg",
                  label: t("内容板块", "Content Group"),
                  render: (g) => (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-ink">{t(CONTENT_GROUP_LABELS[g.contentGroup])}</span>
                      <span className="font-mono text-ui-caption-md text-ink-4">{g.contentGroup}</span>
                    </span>
                  ),
                },
                { key: "v", label: t("访问", "Visits"), align: "right", render: (g) => num(g.visits) },
                { key: "fv", label: t("首次", "First"), align: "right", render: (g) => num(g.firstVisit) },
                { key: "rv", label: t("28d 回访", "28d Return"), align: "right", render: (g) => num(g.returning28d) },
                { key: "mo", label: t("弹窗打开", "Modal Open"), align: "right", render: (g) => num(g.modalOpen) },
                { key: "qr", label: t("二维码展示", "QR Shown"), align: "right", render: (g) => num(g.qrShown) },
                { key: "cb", label: t("复制简报", "Copy Brief"), align: "right", render: (g) => num(g.copyBrief) },
                { key: "ob", label: t("外链回源", "Outbound"), align: "right", render: (g) => num(g.outbound) },
              ]}
            />
          ) : (
            <Empty>{t("所选时间窗口内暂无内容访问记录", "No content group activity in selected window")}</Empty>
          )}
        </Card>
      </div>

      {/* Individual Actions & Machine Exits Breakdown */}
      <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card title={t("行动事件明细", "Action Breakdown")} pad={false}>
          {summary.funnel.byAction.length ? (
            <DataTable
              dense
              rows={summary.funnel.byAction}
              rowKey={(a) => a.action}
              columns={[
                {
                  key: "a",
                  label: t("事件", "Action"),
                  render: (a) => (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="font-mono text-ui-caption text-ink">{a.action}</span>
                      {ACTION_LABELS[a.action] && <span className="text-ui-caption text-ink-3">{t(ACTION_LABELS[a.action])}</span>}
                    </span>
                  ),
                },
                { key: "c", label: t("次数", "Count"), align: "right", render: (a) => num(a.count) },
              ]}
            />
          ) : (
            <Empty>{t("所选时间窗口内暂无点击或漏斗行动", "No action events in selected window")}</Empty>
          )}
        </Card>

        <Card title={t("机器出口分布", "Machine Exits by Surface")} pad={false}>
          {summary.machine.bySurface.length ? (
            <DataTable
              dense
              rows={summary.machine.bySurface}
              rowKey={(m) => `${m.action}:${m.contentGroup}`}
              columns={[
                {
                  key: "m",
                  label: t("出口类型", "Exit"),
                  render: (m) => (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-ink">{MACHINE_LABELS[m.action] ? t(MACHINE_LABELS[m.action]) : m.action}</span>
                      <span className="font-mono text-ui-caption-md text-ink-4">{m.action}</span>
                    </span>
                  ),
                },
                {
                  key: "cg",
                  label: t("板块", "Surface"),
                  render: (m) => <span className="text-ink-3">{t(CONTENT_GROUP_LABELS[m.contentGroup])}</span>,
                },
                { key: "c", label: t("请求数", "Requests"), align: "right", render: (m) => num(m.count) },
              ]}
            />
          ) : (
            <Empty>{t("所选时间窗口内暂无机器出口请求", "No machine exits in selected window")}</Empty>
          )}
        </Card>
      </div>

      {/* Daily Trend Table */}
      <Card title={t("按日趋势（北京时间）", "Daily Trend (Beijing Time)")} pad={false}>
        <DataTable
          dense
          rows={summary.daily}
          rowKey={(d) => d.day}
          columns={[
            { key: "day", label: t("日期", "Day"), render: (d) => <span className="num whitespace-nowrap font-mono text-ui-caption">{d.day}</span> },
            { key: "fv", label: t("首次访问", "First"), align: "right", render: (d) => num(d.firstVisit) },
            { key: "rv", label: t("28d 回访", "28d Return"), align: "right", render: (d) => num(d.returning28d) },
            { key: "mo", label: t("弹窗", "Modal"), align: "right", render: (d) => num(d.modalOpen) },
            { key: "qr", label: t("二维码", "QR"), align: "right", render: (d) => num(d.qrShown) },
            { key: "cb", label: t("简报", "Brief"), align: "right", render: (d) => num(d.copyBrief) },
            { key: "ob", label: t("外链", "Outbound"), align: "right", render: (d) => num(d.outbound) },
            { key: "rss", label: "RSS", align: "right", render: (d) => num(d.rss) },
            { key: "mcp", label: "MCP", align: "right", render: (d) => num(d.mcp) },
            { key: "api", label: "Agent/API", align: "right", render: (d) => num(d.agentMd + d.v1Api) },
          ]}
        />
      </Card>
    </AdminPage>
  );
}
