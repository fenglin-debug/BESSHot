// Agent page documentation fragment for project-tracker (lazy-loaded on /agent).
import { mcpToolName } from "@aihot/contracts/mcp";
import type { AgentPart } from "@aihot/web/modules";
import { L } from "@aihot/web/lib/i18n";

const agentPart: AgentPart = {
  tools: [
    {
      name: mcpToolName("list_projects"),
      does: L(
        "按区域、机会阶段、技术路线或关键词查询去重后的海外储能项目与招标清单",
        "List deduplicated overseas energy storage projects and tenders by region, stage, technology, or keyword",
      ),
      ask: L(
        "最近海外有哪些已授标或刚获并网批复的大型储能项目？",
        "Which overseas utility-scale energy storage tenders were recently awarded or grid-approved?",
      ),
    },
  ],
  api: {
    group: L("海外储能项目与招标跟踪", "Overseas Storage Project Tracker"),
    rows: [
      [
        "/api/tracker/projects",
        L(
          "去重后的海外储能项目与招标清单（支持 region、stage、tech、confirmed、q 筛选）",
          "Deduplicated overseas energy storage project & tender list with region, stage, tech, confirmed and q filters",
        ),
        L("按小时或按需查询", "Hourly or on demand"),
      ],
      [
        "/api/tracker/projects/{slug}",
        L("按稳定项目标识获取单条项目详情与全部公开证据链接", "Fetch a single tracked project and its public evidence links by slug"),
        L("按需查询", "On demand"),
      ],
    ],
  },
  resources: [
    [
      L("项目跟踪 Markdown", "Project Tracker Markdown"),
      "/api/v1/agent/projects",
      L("面向 Agent 的海外储能项目与招标结构化摘要", "Agent-ready Markdown summary of tracked overseas storage projects"),
    ],
  ],
};

export default agentPart;
