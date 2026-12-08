// Admin /admin/tracker page: create, edit, verify, merge evidence, seed and delete tracked projects.
import { useEffect, useState } from "react";
import { data, useLoaderData, useRevalidator } from "react-router";
import type { AdminMe } from "@aihot/contracts/admin";
import { beijingDate } from "@aihot/contracts/time";
import { adminPageGet, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { localeOf, translator, useT } from "@aihot/web/lib/i18n";
import { Link } from "@aihot/web/lib/link";
import { titled } from "@aihot/web/lib/seo";
import {
  CAPACITY_SCOPE_KINDS,
  REGION_META,
  SCOPE_KIND_META,
  STAGE_META,
  TECH_META,
  TRACKER_REGIONS,
  TRACKER_STAGES,
  TRACKER_TECH_CATEGORIES,
  formatDurationHours,
  formatEnergyMwh,
  formatPowerMw,
  normalizeSlug,
  type AdminTrackerResponse,
  type CapacityScopeKind,
  type TrackerEvidence,
  type TrackerProject,
  type TrackerRegion,
  type TrackerStage,
  type TrackerTechCategory,
} from "../shared.ts";

export async function loader({ request }: { request: Request }) {
  const payload = await adminPageGet<AdminTrackerResponse>(request, "/api/admin/tracker/projects");
  return data(payload, { headers: GRAY_HEADERS });
}

export const headers = () => ({ ...GRAY_HEADERS, "X-Robots-Tag": "noindex, nofollow" });

export function meta({ location }: { location: { pathname: string } }) {
  const t = translator(localeOf(location.pathname));
  return [
    { title: titled(t("项目跟踪管理", "Project Tracker Admin")) },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

interface FormState {
  mode: "create" | "edit";
  slug: string;
  name: string;
  region: TrackerRegion;
  country: string;
  ownerDeveloper: string;
  procurerRegulator: string;
  stage: TrackerStage;
  techCategory: TrackerTechCategory;
  technology: string;
  powerMw: string;
  energyMwh: string;
  durationHours: string;
  scopeKind: CapacityScopeKind;
  capacityScope: string;
  capacityConfirmed: boolean;
  nextMilestone: string;
  verifiedAt: string;
  notes: string;
  evidence: TrackerEvidence[];
  mergeIfExists: boolean;
  reason: string;
}

function emptyForm(): FormState {
  return {
    mode: "create",
    slug: "",
    name: "",
    region: "europe",
    country: "",
    ownerDeveloper: "",
    procurerRegulator: "",
    stage: "policy_shortlist",
    techCategory: "lithium",
    technology: "",
    powerMw: "",
    energyMwh: "",
    durationHours: "",
    scopeKind: "project_total",
    capacityScope: "",
    capacityConfirmed: false,
    nextMilestone: "",
    verifiedAt: beijingDate(Date.now()),
    notes: "",
    evidence: [{ title: "", source: "", url: "", publishedAt: "" }],
    mergeIfExists: false,
    reason: "",
  };
}

function formFromProject(p: TrackerProject): FormState {
  return {
    mode: "edit",
    slug: p.slug,
    name: p.name,
    region: p.region,
    country: p.country,
    ownerDeveloper: p.ownerDeveloper ?? "",
    procurerRegulator: p.procurerRegulator ?? "",
    stage: p.stage,
    techCategory: p.techCategory,
    technology: p.technology,
    powerMw: p.powerMw === null ? "" : String(p.powerMw),
    energyMwh: p.energyMwh === null ? "" : String(p.energyMwh),
    durationHours: p.durationHours === null ? "" : String(p.durationHours),
    scopeKind: p.scopeKind,
    capacityScope: p.capacityScope,
    capacityConfirmed: p.capacityConfirmed,
    nextMilestone: p.nextMilestone ?? "",
    verifiedAt: p.verifiedAt,
    notes: p.notes ?? "",
    evidence: p.evidence.length ? p.evidence.map((e) => ({ ...e, publishedAt: e.publishedAt ?? "" })) : [{ title: "", source: "", url: "", publishedAt: "" }],
    mergeIfExists: false,
    reason: "",
  };
}

const FIELD_CLS =
  "w-full rounded-control bg-surface px-3 py-2 text-ui-label text-ink ring-1 ring-line-strong outline-none placeholder:text-ink-4 focus:ring-2 focus:ring-accent";

export default function AdminProjectTrackerPage() {
  const { projects, summary } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const t = useT();

  const [csrf, setCsrf] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [form, setForm] = useState<FormState>(() => emptyForm());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/me", { credentials: "same-origin", headers: { accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<AdminMe>) : null))
      .then((me) => {
        if (!active) return;
        setCsrf(me?.csrf ?? null);
        setAuthChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setCsrf(null);
        setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const canWrite = Boolean(csrf);

  async function adminFetch(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) {
    if (!csrf) {
      setNotice({ kind: "error", text: t("当前账号仅有只读权限，无法修改记录。", "Read-only access: sign in as an engine admin to edit records.") });
      return null;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          "x-csrf-token": csrf,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const raw = await res.text();
      const parsed = raw ? (JSON.parse(raw) as { detail?: string }) : null;
      if (!res.ok) {
        setNotice({ kind: "error", text: parsed?.detail ?? t(`请求失败（HTTP ${res.status}）`, `Request failed (HTTP ${res.status})`) });
        return null;
      }
      revalidator.revalidate();
      return parsed ?? {};
    } catch {
      setNotice({ kind: "error", text: t("网络错误，请稍后再试。", "Network error; please try again.") });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleanedEvidence = form.evidence
      .map((e) => ({
        title: e.title.trim(),
        source: e.source.trim(),
        url: e.url.trim(),
        publishedAt: e.publishedAt?.trim() || null,
      }))
      .filter((e) => e.url !== "");

    if (!cleanedEvidence.length) {
      setNotice({ kind: "error", text: t("至少填写一条公开证据出处（标题、来源和 http/https 链接）。", "At least one public evidence source (title, source, http/https URL) is required.") });
      return;
    }

    const basePayload = {
      name: form.name.trim(),
      region: form.region,
      country: form.country.trim(),
      ownerDeveloper: form.ownerDeveloper.trim() || null,
      procurerRegulator: form.procurerRegulator.trim() || null,
      stage: form.stage,
      techCategory: form.techCategory,
      technology: form.technology.trim(),
      powerMw: form.powerMw.trim() === "" ? null : Number(form.powerMw),
      energyMwh: form.energyMwh.trim() === "" ? null : Number(form.energyMwh),
      durationHours: form.durationHours.trim() === "" ? null : Number(form.durationHours),
      scopeKind: form.scopeKind,
      capacityScope: form.capacityScope.trim(),
      capacityConfirmed: form.capacityConfirmed,
      nextMilestone: form.nextMilestone.trim() || null,
      evidence: cleanedEvidence,
      verifiedAt: form.verifiedAt.trim(),
      notes: form.notes.trim() || null,
      ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
    };

    if (form.mode === "create") {
      const res = await adminFetch("POST", "/api/admin/tracker/projects", {
        slug: normalizeSlug(form.slug),
        ...basePayload,
        mergeIfExists: form.mergeIfExists,
      });
      if (res) {
        setNotice({
          kind: "ok",
          text: form.mergeIfExists
            ? t("项目记录已保存（如已存在则按同 slug 合并证据，未重复计数）。", "Project saved (merged by slug without double-counting).")
            : t("项目记录已创建。", "Project record created."),
        });
        setForm(emptyForm());
      }
    } else {
      const res = await adminFetch("PATCH", `/api/admin/tracker/projects/${encodeURIComponent(form.slug)}`, basePayload);
      if (res) {
        setNotice({ kind: "ok", text: t(`已更新 ${form.slug}。`, `Updated ${form.slug}.`) });
      }
    }
  }

  async function handleDelete(project: TrackerProject) {
    if (!window.confirm(t(`确认删除「${project.name}」（${project.slug}）？`, `Delete "${project.name}" (${project.slug})?`))) return;
    const res = await adminFetch("DELETE", `/api/admin/tracker/projects/${encodeURIComponent(project.slug)}`, {
      reason: "admin delete",
    });
    if (res) {
      if (form.mode === "edit" && form.slug === project.slug) setForm(emptyForm());
      setNotice({ kind: "ok", text: t(`已删除 ${project.slug}。`, `Deleted ${project.slug}.`) });
    }
  }

  async function handleSeed() {
    const res = (await adminFetch("POST", "/api/admin/tracker/seed")) as { inserted?: number; skipped?: number } | null;
    if (res) {
      setNotice({
        kind: "ok",
        text: t(
          `种子导入完成：新增 ${res.inserted ?? 0} 条，跳过已存在 ${res.skipped ?? 0} 条。`,
          `Seed complete: ${res.inserted ?? 0} inserted, ${res.skipped ?? 0} skipped.`,
        ),
      });
    }
  }

  return (
    <div className="space-y-6 pb-16">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-ui-heading-lg-sm font-semibold text-ink">
            {t("海外储能项目与招标跟踪 · 后台管理", "Project Tracker · Admin")}
          </h1>
          <p className="mt-1 text-ui-label text-ink-3">
            {t(
              "按唯一 slug 管理公开跟踪记录。查不到的字段请留空，严禁编造容量或采购方；同一项目多篇报道请编辑原记录补充证据链接。",
              "Manage deduplicated public tracker records by unique slug. Leave unknown fields empty and attach additional media links to the existing record.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/tracker"
            className="inline-flex h-9 items-center rounded-control bg-surface px-3.5 text-ui-label font-medium text-ink ring-1 ring-line-strong transition-colors hover:bg-bg-sunk"
          >
            {t("查看公开页", "View Public Page")}
          </Link>
          {canWrite && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSeed}
              className="inline-flex h-9 items-center rounded-control bg-surface px-3.5 text-ui-label font-medium text-ink ring-1 ring-line-strong press hover:bg-bg-sunk disabled:opacity-45"
            >
              {t("补齐首批核验示例", "Seed Curated Records")}
            </button>
          )}
        </div>
      </header>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-panel bg-surface px-4 py-3 ring-1 ring-line">
          <div className="text-ui-caption text-ink-3">{t("去重记录数", "Unique Records")}</div>
          <div className="num mt-1 text-ui-heading font-semibold text-ink">{summary.totalProjects}</div>
        </div>
        <div className="rounded-panel bg-surface px-4 py-3 ring-1 ring-line">
          <div className="text-ui-caption text-ink-3">{t("已确认 / 待确认", "Confirmed / Pending")}</div>
          <div className="num mt-1 text-ui-heading font-semibold text-ink">
            {summary.confirmedCount} / {summary.plannedOrPendingCount}
          </div>
        </div>
        <div className="rounded-panel bg-surface px-4 py-3 ring-1 ring-line">
          <div className="text-ui-caption text-ink-3">{t("汇总功率", "Total Power")}</div>
          <div className="num mt-1 text-ui-heading font-semibold text-ink">
            {summary.powerDisclosedCount ? formatPowerMw(summary.totalPowerMw) : "—"}
          </div>
        </div>
        <div className="rounded-panel bg-surface px-4 py-3 ring-1 ring-line">
          <div className="text-ui-caption text-ink-3">{t("汇总能量", "Total Energy")}</div>
          <div className="num mt-1 text-ui-heading font-semibold text-ink">
            {summary.energyDisclosedCount ? formatEnergyMwh(summary.totalEnergyMwh) : "—"}
          </div>
        </div>
      </div>

      {authChecked && !canWrite && (
        <div className="rounded-panel bg-amber-soft px-4 py-3 text-ui-label text-amber-ink ring-1 ring-amber/25">
          {t("当前以只读后台身份访问；如需新建、编辑或删除项目记录，请先登录站长管理员账号。", "Signed in with read-only access. Sign in as an engine administrator to create, edit, or delete records.")}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`rounded-panel px-4 py-3 text-ui-label ring-1 ${
            notice.kind === "ok"
              ? "bg-ok-soft text-ok-ink ring-ok/25"
              : "bg-hot-soft text-hot ring-hot/25"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Existing records table */}
      <section className="rounded-panel bg-surface ring-1 ring-line">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-ui-body-sm font-semibold text-ink">
            {t(`已录入项目（${projects.length}）`, `Tracked Projects (${projects.length})`)}
          </h2>
          {form.mode === "edit" && (
            <button
              type="button"
              onClick={() => setForm(emptyForm())}
              className="text-ui-caption-lg font-medium text-accent hover:text-accent-ink"
            >
              {t("切回新建记录", "Switch to New Record")}
            </button>
          )}
        </div>
        {projects.length === 0 ? (
          <div className="px-4 py-10 text-center text-ui-label text-ink-4">
            {t("当前数据库尚无项目记录，可点击右上角导入首批核验示例或在下方手动录入。", "No tracked projects yet. Seed curated entries above or create one below.")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-ui-label">
              <thead>
                <tr className="border-b border-line text-ui-caption text-ink-3">
                  <th className="px-3 py-2 font-medium">{t("Slug / 名称", "Slug / Name")}</th>
                  <th className="px-3 py-2 font-medium">{t("区域 / 国家", "Region / Country")}</th>
                  <th className="px-3 py-2 font-medium">{t("阶段", "Stage")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("规模", "Scale")}</th>
                  <th className="px-3 py-2 font-medium">{t("核验日 / 证据", "Verified / Evidence")}</th>
                  {canWrite && <th className="px-3 py-2 text-right font-medium">{t("操作", "Actions")}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {projects.map((p) => (
                  <tr key={p.slug} className="align-top">
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-ink">{p.name}</div>
                      <div className="mono mt-0.5 text-ui-caption-sm text-ink-4">{p.slug}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">
                      {t(REGION_META[p.region].label)} · {p.country}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">
                      <div>{t(STAGE_META[p.stage].label)}</div>
                      <div className="text-ui-caption-sm text-ink-4">
                        {p.capacityConfirmed ? t("已确认", "Confirmed") : t("待确认", "Pending")}
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-right text-ink-2">
                      <div>{formatPowerMw(p.powerMw)}</div>
                      <div className="text-ui-caption-sm text-ink-4">
                        {formatEnergyMwh(p.energyMwh)} / {formatDurationHours(p.durationHours)}
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-ui-caption text-ink-3">
                      <div>{p.verifiedAt}</div>
                      <div className="text-ink-4">{t(`${p.evidence.length} 条出处`, `${p.evidence.length} source(s)`)}</div>
                    </td>
                    {canWrite && (
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setForm(formFromProject(p));
                              setNotice(null);
                            }}
                            className="rounded-control bg-surface px-2.5 py-1 text-ui-caption-lg font-medium text-ink ring-1 ring-line-strong hover:bg-bg-sunk"
                          >
                            {t("编辑", "Edit")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDelete(p)}
                            className="rounded-control bg-hot-soft px-2.5 py-1 text-ui-caption-lg font-medium text-hot ring-1 ring-hot/25 hover:opacity-85 disabled:opacity-45"
                          >
                            {t("删除", "Delete")}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Create / Edit form */}
      {canWrite && (
        <section className="rounded-panel bg-surface ring-1 ring-line">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-ui-body-sm font-semibold text-ink">
              {form.mode === "create"
                ? t("新增项目 / 招标记录", "Add Project / Tender Record")
                : t(`编辑记录：${form.slug}`, `Edit Record: ${form.slug}`)}
            </h2>
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, verifiedAt: beijingDate(Date.now()) }))}
              className="text-ui-caption-lg font-medium text-accent hover:text-accent-ink"
            >
              {t("核验日设为今天", "Set Verified Date to Today")}
            </button>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4 p-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">
                  {t("唯一标识（slug，防重复计数主键）*", "Unique Slug (Dedupe Key) *")}
                </span>
                <input
                  required
                  disabled={form.mode === "edit"}
                  value={form.slug}
                  onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
                  placeholder="au-cis-tender-9-storage"
                  className={`${FIELD_CLS} mono disabled:opacity-60`}
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">
                  {t("项目或标段名称 *", "Project / Tender Name *")}
                </span>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("区域 *", "Region *")}</span>
                <select
                  value={form.region}
                  onChange={(e) => setForm((p) => ({ ...p, region: e.target.value as TrackerRegion }))}
                  className={FIELD_CLS}
                >
                  {TRACKER_REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {t(REGION_META[r].label)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("具体国家 *", "Country *")}</span>
                <input
                  required
                  value={form.country}
                  onChange={(e) => setForm((p) => ({ ...p, country: e.target.value }))}
                  placeholder={t("如 澳大利亚 / 英国 / 德国", "e.g. Australia / UK / Germany")}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("机会阶段 *", "Opportunity Stage *")}</span>
                <select
                  value={form.stage}
                  onChange={(e) => setForm((p) => ({ ...p, stage: e.target.value as TrackerStage }))}
                  className={FIELD_CLS}
                >
                  {TRACKER_STAGES.map((s) => (
                    <option key={s} value={s}>
                      {t(STAGE_META[s].label)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("技术分类 *", "Tech Category *")}</span>
                <select
                  value={form.techCategory}
                  onChange={(e) => setForm((p) => ({ ...p, techCategory: e.target.value as TrackerTechCategory }))}
                  className={FIELD_CLS}
                >
                  {TRACKER_TECH_CATEGORIES.map((k) => (
                    <option key={k} value={k}>
                      {t(TECH_META[k].label)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("技术路线说明 *", "Technology Description *")}</span>
                <input
                  required
                  value={form.technology}
                  onChange={(e) => setForm((p) => ({ ...p, technology: e.target.value }))}
                  placeholder={t("如 电池储能（大储，平均时长 >4h）", "e.g. Utility-scale BESS (>4h average)")}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("功率 MW（未披露留空）", "Power MW (optional)")}</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={form.powerMw}
                  onChange={(e) => setForm((p) => ({ ...p, powerMw: e.target.value }))}
                  className={`${FIELD_CLS} num`}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("容量 MWh（未披露留空）", "Energy MWh (optional)")}</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={form.energyMwh}
                  onChange={(e) => setForm((p) => ({ ...p, energyMwh: e.target.value }))}
                  className={`${FIELD_CLS} num`}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("时长小时（未披露留空）", "Duration Hours (optional)")}</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={form.durationHours}
                  onChange={(e) => setForm((p) => ({ ...p, durationHours: e.target.value }))}
                  className={`${FIELD_CLS} num`}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("容量统计口径类型 *", "Capacity Scope Type *")}</span>
                <select
                  value={form.scopeKind}
                  onChange={(e) => setForm((p) => ({ ...p, scopeKind: e.target.value as CapacityScopeKind }))}
                  className={FIELD_CLS}
                >
                  {CAPACITY_SCOPE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(SCOPE_KIND_META[k].label)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("容量口径说明 *", "Capacity Scope Notes *")}</span>
                <input
                  required
                  value={form.capacityScope}
                  onChange={(e) => setForm((p) => ({ ...p, capacityScope: e.target.value }))}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("业主 / 开发商（查不到留空）", "Owner / Developer (optional)")}</span>
                <input
                  value={form.ownerDeveloper}
                  onChange={(e) => setForm((p) => ({ ...p, ownerDeveloper: e.target.value }))}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("采购 / 监管方（查不到留空）", "Procurer / Regulator (optional)")}</span>
                <input
                  value={form.procurerRegulator}
                  onChange={(e) => setForm((p) => ({ ...p, procurerRegulator: e.target.value }))}
                  className={FIELD_CLS}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("最后核验日（YYYY-MM-DD）*", "Last Verified (YYYY-MM-DD) *")}</span>
                <input
                  required
                  type="date"
                  value={form.verifiedAt}
                  onChange={(e) => setForm((p) => ({ ...p, verifiedAt: e.target.value }))}
                  className={`${FIELD_CLS} num`}
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("下一个公开节点（查不到留空）", "Next Public Milestone (optional)")}</span>
                <input
                  value={form.nextMilestone}
                  onChange={(e) => setForm((p) => ({ ...p, nextMilestone: e.target.value }))}
                  className={FIELD_CLS}
                />
              </label>

              <label className="flex items-center gap-2 pt-5 text-ui-label text-ink-2">
                <input
                  type="checkbox"
                  checked={form.capacityConfirmed}
                  onChange={(e) => setForm((p) => ({ ...p, capacityConfirmed: e.target.checked }))}
                />
                <span>{t("容量数值已正式确认（勾选=已确认；不勾选=计划/待确认）", "Capacity formally confirmed")}</span>
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("客观口径备注（选填）", "Objective Notes (optional)")}</span>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                className={FIELD_CLS}
              />
            </label>

            {/* Evidence rows */}
            <div className="space-y-2 rounded-control well p-3">
              <div className="flex items-center justify-between">
                <span className="text-ui-caption-lg font-semibold text-ink-2">
                  {t("公开证据出处 *（每条数字须可回溯）", "Public Evidence Sources *")}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      evidence: [...p.evidence, { title: "", source: "", url: "", publishedAt: "" }],
                    }))
                  }
                  className="text-ui-caption-lg font-medium text-accent hover:text-accent-ink"
                >
                  {t("+ 添加一条证据", "+ Add Source")}
                </button>
              </div>
              {form.evidence.map((ev, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12">
                  <input
                    placeholder={t("来源媒体/机构（如 Ofgem / ESS News）", "Source (e.g. Ofgem)")}
                    value={ev.source}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        evidence: p.evidence.map((row, i) => (i === idx ? { ...row, source: e.target.value } : row)),
                      }))
                    }
                    className={`${FIELD_CLS} sm:col-span-3`}
                  />
                  <input
                    placeholder={t("报道或公告标题", "Article / release title")}
                    value={ev.title}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        evidence: p.evidence.map((row, i) => (i === idx ? { ...row, title: e.target.value } : row)),
                      }))
                    }
                    className={`${FIELD_CLS} sm:col-span-4`}
                  />
                  <input
                    type="url"
                    placeholder="https://..."
                    value={ev.url}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        evidence: p.evidence.map((row, i) => (i === idx ? { ...row, url: e.target.value } : row)),
                      }))
                    }
                    className={`${FIELD_CLS} sm:col-span-3`}
                  />
                  <div className="flex items-center gap-1 sm:col-span-2">
                    <input
                      type="date"
                      value={ev.publishedAt ?? ""}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          evidence: p.evidence.map((row, i) => (i === idx ? { ...row, publishedAt: e.target.value } : row)),
                        }))
                      }
                      className={`${FIELD_CLS} num`}
                    />
                    {form.evidence.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((p) => ({ ...p, evidence: p.evidence.filter((_, i) => i !== idx) }))
                        }
                        className="shrink-0 px-2 text-ui-caption text-hot hover:opacity-80"
                      >
                        {t("删", "Del")}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-ui-caption-lg font-medium text-ink-2">{t("变更原因（记入审计日志，选填）", "Audit Reason (optional)")}</span>
                <input
                  value={form.reason}
                  onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
                  placeholder={t("如 补充第二家媒体报道 / 更新为并网投运", "e.g. Add second media source / mark commissioned")}
                  className={FIELD_CLS}
                />
              </label>

              {form.mode === "create" && (
                <label className="flex items-center gap-2 pt-5 text-ui-label text-ink-2">
                  <input
                    type="checkbox"
                    checked={form.mergeIfExists}
                    onChange={(e) => setForm((p) => ({ ...p, mergeIfExists: e.target.checked }))}
                  />
                  <span>{t("若 slug 已存在则合并更新与追加证据（防重复计数）", "Merge & append evidence if slug already exists")}</span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {form.mode === "edit" && (
                <button
                  type="button"
                  onClick={() => setForm(emptyForm())}
                  className="inline-flex h-9 items-center rounded-control px-3.5 text-ui-label font-medium text-ink-2 hover:bg-bg-sunk"
                >
                  {t("取消编辑", "Cancel")}
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-9 items-center rounded-control bg-ink px-4 text-ui-label font-medium text-bg press hover:opacity-85 disabled:opacity-45"
              >
                {form.mode === "create" ? t("保存新记录", "Create Record") : t("保存更新", "Save Changes")}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
