// Server sockets for project-tracker: HTTP routes, sitemap, llms.txt, Agent Markdown and MCP tool.
import { SITE } from "@aihot/site";
import { defineServerModule } from "@aihot/backend/modules";
import { siteUrl } from "@aihot/backend/publication/links";
import { registerTrackerRoutes } from "./api/routes.ts";
import { listProjects, renderTrackerAgentMarkdown, trackerSitemapInfo } from "./backend/store.ts";
import { MCP_LIST_PROJECTS_INPUT, type McpListProjectsArgs } from "./backend/validation.ts";

export default defineServerModule({
  name: "project-tracker",
  http: registerTrackerRoutes,
  sitemap: {
    entries: async (withRevisions) => {
      const info = await trackerSitemapInfo();
      return [
        {
          loc: "/tracker",
          lastmod: info.lastmod,
          ...(withRevisions ? { revision: info.revision } : {}),
          changefreq: "daily",
          priority: 0.8,
        },
      ];
    },
  },
  llms: () => ({
    pages: [
      `- [海外储能项目与招标跟踪](${siteUrl("/tracker")}): 面向全储能行业，按唯一项目/标段去重追踪海外储能项目与国家/电网级招标，区分政策入选、招标开放、开发商授标、并网批复、设备询价、供应商定标与并网投运阶段，每条均附公开证据出处`,
    ],
    api: [
      `- [公开 API · 海外储能项目与招标](${siteUrl("/api/tracker/projects")}): JSON，支持 region、stage、tech、confirmed 与 q 筛选，返回按唯一 slug 去重后的项目清单与分口径汇总指标`,
    ],
  }),
  agent: {
    abilities: [
      {
        path: "/projects",
        title: "海外储能项目与招标跟踪",
        ask: "最近有哪些海外储能项目、国家招标或并网批复进展？",
        answer: async () => renderTrackerAgentMarkdown(await listProjects()),
        etagPrefix: "agent-tracker-projects",
        cacheControl: "public, max-age=120, must-revalidate",
        mcp: {
          tool: "list_projects",
          use: "for structured overseas energy storage project and tender tracking by region, stage, and technology",
          description: `List tracked overseas energy storage (BESS and LDES) projects and public tenders from ${SITE.name}, deduplicated by slug with explicit opportunity stages, capacity scope/confirmation status, and public evidence links. Omit all arguments to get the latest overview.`,
          input: MCP_LIST_PROJECTS_INPUT,
          run: async (rawArgs) => {
            const args = rawArgs as McpListProjectsArgs;
            const res = await listProjects({
              region: args.region ?? null,
              stage: args.stage ?? null,
              tech: args.tech ?? null,
              q: args.q ?? null,
            });
            const limit = args.limit ?? 20;
            const projects = res.projects.slice(0, limit);
            return {
              text: renderTrackerAgentMarkdown(res, limit),
              structured: {
                schemaVersion: 1,
                filters: res.filters,
                summary: res.summary,
                count: projects.length,
                totalMatched: res.projects.length,
                projects,
                disclaimer: res.disclaimer,
                url: siteUrl("/tracker"),
              },
            };
          },
        },
      },
    ],
  },
});
