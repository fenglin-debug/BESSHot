import { ARTICLE_ID_PATTERN } from "@aihot/contracts/taxonomy";
import { PROJECT_LEAD_STAGES, type ProjectLead } from "@aihot/contracts/site";
import { createLocalStore } from "@aihot/web/lib/local-state";
import { Link } from "@aihot/web/lib/link";
import { L, useT } from "@aihot/web/lib/i18n";
import { useState } from "react";
import { formatEnergyMwh, formatPowerMw } from "../shared.ts";

interface SavedProject extends ProjectLead {
  itemId: string;
}

const keyOf = (project: ProjectLead) => [project.country ?? "", project.name]
  .map((part) => part.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "))
  .join("|");

const EMPTY: SavedProject[] = [];
const projects = createLocalStore("besshot-followed-projects", (raw): SavedProject[] => {
  if (!Array.isArray(raw)) return EMPTY;
  return raw.filter((item): item is SavedProject => Boolean(
    item && typeof item === "object" && typeof item.name === "string" && ARTICLE_ID_PATTERN.test(item.itemId)
    && (item.country === null || typeof item.country === "string")
    && (item.owner === null || typeof item.owner === "string")
    && (item.stage === null || PROJECT_LEAD_STAGES.includes(item.stage))
    && (item.powerMw === null || Number.isFinite(item.powerMw))
    && (item.energyMwh === null || Number.isFinite(item.energyMwh)),
  ));
}, EMPTY);

const actionStyle = "inline-flex min-h-8 items-center rounded-full border border-accent/35 px-2.5 text-ui-caption-lg font-medium text-accent hover:bg-accent-soft touch:min-h-11";

export function TrackProjectButton({ project, itemId }: { project: ProjectLead; itemId: string }) {
  const t = useT();
  const saved = projects.use();
  const [temporary, setTemporary] = useState(false);
  const tracked = saved.some((item) => keyOf(item) === keyOf(project));
  if (tracked) {
    return <Link className={actionStyle} to="/tracker#my-projects">
      {temporary ? t("本次会话已跟踪", "Followed for this visit") : t("已跟踪 · 查看", "Following · View")}
    </Link>;
  }
  return (
    <button type="button" className={actionStyle} onClick={() => {
      const current = projects.fresh();
      if (!current.some((item) => keyOf(item) === keyOf(project))) {
        setTemporary(!projects.save([{ ...project, itemId }, ...current]));
      }
    }}>
      {t("+ 跟踪此项目", "+ Follow project")}
    </button>
  );
}

const STAGES = {
  announced: L("已宣布", "Announced"),
  tender: L("招标", "Tender"),
  awarded: L("已授标", "Awarded"),
  financing: L("融资", "Financing"),
  construction: L("在建", "Construction"),
  operation: L("并网投运", "Operational"),
} as const;

export function MyProjects() {
  const t = useT();
  const saved = projects.use();
  return (
    <section id="my-projects" className="card mt-4 scroll-mt-20 px-4 py-3.5" aria-labelledby="my-projects-title">
      <h2 id="my-projects-title" className="text-ui-subheading-sm font-semibold text-ink">{t("我跟踪的项目", "Projects I follow")}</h2>
      <p className="mt-1 text-ui-label text-ink-3">
        {saved.length ? t("保存于当前浏览器。项目阶段以添加时的来源为准。", "Saved in this browser. Stages reflect the source when you followed each project.")
          : t("在新闻卡片点击“跟踪此项目”，即可将项目添加到这里。", "Follow a project from a news card to add it here.")}
      </p>
      {saved.length > 0 && <ul className="mt-2 divide-y divide-line-soft">
        {saved.map((item) => (
          <li key={keyOf(item)} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <Link to={"/items/" + item.itemId} className="break-words text-ui-body-sm font-semibold text-ink hover:text-accent">{item.name}</Link>
              <p className="mt-0.5 text-ui-caption-lg text-ink-3">
                {[item.country, item.owner, item.stage && t(STAGES[item.stage]),
                  item.powerMw !== null && formatPowerMw(item.powerMw), item.energyMwh !== null && formatEnergyMwh(item.energyMwh)]
                  .filter(Boolean).join(" · ")}
              </p>
            </div>
            <button type="button" className="min-h-8 text-ui-caption-lg text-ink-3 hover:text-hot touch:min-h-11"
              aria-label={t("取消跟踪 " + item.name, "Unfollow " + item.name)}
              onClick={() => projects.save(projects.fresh().filter((candidate) => keyOf(candidate) !== keyOf(item)))}>
              {t("取消跟踪", "Unfollow")}
            </button>
          </li>
        ))}
      </ul>}
    </section>
  );
}
