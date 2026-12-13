# 自动化任务方案：「风林手记」微信公众号每日自动选题与初稿生成

> 本文档为独立、完整的自动化任务迁移说明，可直接交给其他 Agent 或自动化调度系统理解背景、遵循规范并落地执行。

---

## 一、任务背景

### 1.1 依托平台：BESSHot（全球储能热点监控站）
- **代码仓库**：`E:\code\31 BESSHot`
- **线上站点**：`https://besshot.fenglinai.com/`
- **站点定位**：持续抓取海外储能政策、招标、项目与产业链信源，用模型筛选、摘要、打分并将同一事件的跨媒体报道归组。
- **固定出刊时间（北京时间 `Asia/Shanghai`）**：
  - 日报：每天 `08:00`
  - 周报：每周一 `10:00`
  - 月报：每月 1 日 `10:30`

### 1.2 「风林手记」IP 定位与内容分工
- **IP 人设**：独立海外储能观察者——海外大储一线的「情报翻译官 + 商业算账人」。口吻像踏实跑过项目、愿意耐心理清门道的前辈跟老友喝茶聊天：平实、真诚、克制、有人情味。
- **目标读者**：储能出海企业决策者、海外 BD、市场与战略人员，以及刚入行不久的新人。
- **网站与公众号分工**：
  - **BESSHot 主站**：负责「全和快」，替读者汇总海外一手信源与每日动态。
  - **「风林手记」公众号**：负责「深和透」，采用**高密度轻深度**节奏，每天只拆透 **1 件** 最影响海外订单、准入门槛或商业算账的事件，并在文末附最多 3 条「今日海外储能 30 秒速览」。

---

## 二、触发调度与输入输出

- **原自动化标识**：`besshot-wechat-drafts`
- **建议触发时间**：`CRON_TZ=Asia/Shanghai 15 10 * * *`（每天北京时间 `10:15`，兼顾周二～周日 `08:00` 日报及周一 `10:00` 周报出刊）
  - *备选分时方案*（见 `docs/wechat-ip-playbook.md`）：周二～周日 `08:10` 跑日常模式，周一 `10:15` 跑周报模式。
- **输出目录与文件**：`E:\code\31 BESSHot\outputs\wechat\<YYYY-MM-DD>.md`
- **核心关联文件**：
  - 主脚本：`E:\code\31 BESSHot\scripts\wechat-drafts.ts`
  - 核心库：`E:\code\31 BESSHot\scripts\wechat-drafts-core.ts`（依赖 `E:\code\31 BESSHot\scripts\linkedin-drafts-core.ts` 中的 `extractJsonObject`、`renderTemplate`、`unwrapDailyReport`）
  - 运营手册：`E:\code\31 BESSHot\docs\wechat-ip-playbook.md`
  - 评分提示词：`E:\code\31 BESSHot\scripts\prompts\wechat-score.md`
  - 单篇写作提示词：`E:\code\31 BESSHot\scripts\prompts\wechat-write-single.md`
  - 周报/专题写作提示词：`E:\code\31 BESSHot\scripts\prompts\wechat-write-roundup.md`

---

## 三、核心需求与业务规则

### 3.1 六大栏目类型（`articleType`）
| 栏目枚举值 | 中文名称 | 核心素材来源 | 解决读者什么问题 |
|---|---|---|---|
| `T1_policy` | 规则拆解 · 政策与并网变盘 | 政策监管、并网队列/承诺费、FEOC/税收合规、碳足迹 | 新规落地后谁出局、准入门槛怎么变 |
| `T2_tender` | 标书复盘 · 招标与拍卖算账 | 澳洲 CIS/LTESA、意大利 MACSE、中东 SPPC、NYSERDA | 出清价与收益机制拆解，下一轮怎么卡位 |
| `T3_project` | 大单透视 · 项目落地与新场景 | 大型并网/FID、数据中心共址、矿区/工业微网 | 资金流向哪类新买方、隐性交付门槛是什么 |
| `T4_supply_chain` | 供应链风向 · 大厂博弈与路线 | 头部厂商海外大单、本地建厂、长协、价格波动、新品 | 巨头押注背后的关税/毛利/路线边界 |
| `T5_weekly_recap` | 一周风向标 · 周度复盘 | 周一 `/api/v1/weeklies/latest` + 近 7 天精选 | 5 分钟拉通本周海外主要市场主线 |
| `T6_topic_deep_dive` | 专题沉淀 · 赛道深潜 | 近 7 天精选 + 48 小时热点榜 | 周末深度收藏，同时充当静默日不断更兜底 |

### 3.2 自动排期路由与静默日防断更（`resolveWechatMode`）
当 `--mode auto`（默认）时，严格按 `reportDate` 对应的北京时间星期几自动路由：
- **周一**且成功获取 `/api/v1/weeklies/latest` → `weekly`（`T5_weekly_recap`）；若周一暂未拉取到周报，自动降级为 `daily`（而在 `--mode weekly` 下若未拉取到周报，会用近 7 天精选池汇编）。
- **周六** → `topic`（`T6_topic_deep_dive`），从近 7 天素材池挑 3–5 条同主线事件写深潜专题。
- **周二～周五、周日** → `daily`（`T1–T4` 单点深拆 + 文末 30 秒速览）。
- **静默日兜底规则**：在 `daily` 模式下，若当日日报没有任何候选达到 `minScore >= 6.5` 分门槛，且 `dailyCandidates.length + recentContext.length >= 2`，自动切换至 `topic`（`T6_topic_deep_dive`）从近 7 天素材聚合写作（可通过 `--no-fallback-topic` 关闭），绝不强写低质水文。

### 3.3 五维 10 分制选题打分与一票否决（`wechat-score.md`）
对当日每条候选按 5 个维度各打 `0–2` 分（步长 `0.5`），代码层确定性求和得到 `totalScore`：
1. **`marketValue`（出海市场价值，0–2）**：欧洲/澳洲/北美/中东及全球贸易合规 `2.0`；东南亚/拉美/印度 `1.5`；其他具备商业/规则标杆性的国家 `1.0`；孤立本地琐事 `0.0`。
2. **`decisionRelevance`（决策者痛点命中，0–2）**：直接影响订单窗口、投标条件、并网门槛、合规成本或大厂格局 `2.0`；间接反映供需或选型 `1.0`；无关 `0.0`。
3. **`factDensity`（硬事实与数据密度，0–2）**：包含「主体名称 + 规模（MW/MWh/时长 h）+ 价格/资金/政策条款或时间节点」≥ 3 项 `2.0`；部分数字 `1.0`；几乎无数据 `0.0–0.5`。
4. **`insightDepth`（观点纵深空间，0–2）**：存在第二层商业/博弈逻辑（如清投机队列、算账切换、合规卡位） `2.0`；常规背景补充 `1.0`；一句话快讯 `0.0`。
5. **`wechatVirality`（微信传播与转发张力，0–2）**：强数字冲击/反常识结论/易转发工作群 `2.0`；专业但平淡 `1.0`；枯燥公文或碎片消息 `0.0`。
   - *热度加权参考*：输入中的 `hotRank`（48 小时热点榜排名）和 `hotSourceCount`（多源交叉报道数）越靠前、来源越多，应在 `insightDepth` 和 `wechatVirality` 上给予合理参考。

**一票否决（`veto: true` → 代码强制将 `totalScore` 置为 `0`）**：
- 纯展会宣传、公司获奖公关稿、无实质内容的人事变动、泛泛而谈的行业展望；
- 过早期纯学术论文或实验室概念验证；
- 无政策风向或商业模式意义的零星小型户用安装；
- 信息极度匮乏、缺少关键硬事实（写成长文必然需要编造）。

**长时/非锂自然观察标记（`ldesAngle`）**：
- 仅当事件**天然涉及** `4h→8h+ 长时政策/拍卖`、`高密度/城区严格消防与非燃审批`、`20 年全生命周期衰减/LCOS 算账`、`极端高低温/高频循环微网`、`非锂或液流储能供应链` 时，用 1 句中文写明切入观察点；否则**必须留空 `""`**，严禁硬蹭。

**排序与入选**：
- 非否决条目按 `totalScore` 降序 → `hotRank` 升序 → `isHighlight` 优先 → 原列表顺序。
- 选取 `totalScore >= 6.5` 的 Top 1 作为主写选题，其余非否决条目取前 `1–3` 条（`--max-briefs 3`）作为「今日海外储能 30 秒速览」。

### 3.4 写作纪律与质量红线
1. **篇幅与结构**：
   - `daily` 单篇正文 **900–1200 字**（每段 2–4 行 / ≤ 100 字，全篇含速览约 2.5–3 分钟读完），严格采用 5 段式骨架：开篇定调（≤ 90 字）→ 硬事实速览卡片（4–5 行 bullet）→ 两层核心门道（2 个 `###` 小节，每节 200–280 字）→ 人工观点预留位 → 留给一线同行的 1 个实在提醒（≤ 150 字）。
   - `weekly` / `topic` 正文 **1200–1600 字**（约 3 分钟读完）。
2. **彻底去 AI 味 & 禁绝对偶句式**：
   - **严禁使用**：`不是……而是……`、`不再只是……而是……`、`绝不只是……而是……`、`而不是`、`不仅……更……`、`与其……不如……`。
   - **禁止套话与黑名单禁用词**：`近年来`、`随着全球能源转型加速`、`在碳中和大背景下`、`储能行业迎来爆发式增长`、`综上所述`、`总而言之`、`值得注意的是`、`不可否认`、`不仅如此`、`毋庸置疑`、`赋能`、`抓手`、`破局`、`赛道狂飙`、`重塑格局`、`迎来前所未有的机遇`、`显而易见`、`最后需要指出的是`、`硬核`、`卡位`。
   - 克制破折号堆砌、工整三段式排比与感叹号煽情。
3. **说人话、少黑话（新人友好）**：
   - 避免生硬堆砌 `电网序列`、`电网阻塞`、`衰减补容账`、`调节缓冲池`、`接网权`、`可融资性`、`Bankability` 等黑话；遇到专业概念就地翻译成刚入行新人一口气也能读懂的大白话（如 TSO → 管高压主干电网的公司，并网排队 → 电站接进电网要领号排队）。
4. **事实零编造**：
   - 所有数字（MW/MWh/GW/GWh/时长/价格/费率/时间节点）与机构名必须严格来自输入 JSON；输入未提供的数字严禁脑补，需核验项写入 `factCheckList`。
5. **固定保留「人工观点位」**：
   - 正文后半段必须原样保留：
     ```markdown
     > **【风林手记 · 人工观点位】**
     > （此处留给风林补充 1–2 句一线客户/项目体感，参考方向见文末审改清单）
     ```
   - 同时输出 `humanNotePrompts`（2 条接地气的一线切入方向）。
6. **幂等保护**：
   - 若 `outputs/wechat/<reportDate>.md` 已存在（`alreadyExists: true`），除非显式指定重写（`--force`），否则直接读取汇报，不重复生成。

---

## 四、技术方案与运行步骤

### 4.1 依赖的公开 API 接口
- 最新日报：`GET https://besshot.fenglinai.com/api/v1/dailies/latest`（或 `/api/v1/dailies/:date`）
- 48 小时热点榜：`GET https://besshot.fenglinai.com/api/v1/hot-topics`
- 近 7 天精选：`GET https://besshot.fenglinai.com/api/v1/items?mode=selected&window=7d&limit=50`
- 最新周报：`GET https://besshot.fenglinai.com/api/v1/weeklies/latest`

### 4.2 模式一：Agent 接管模式（推荐用于有推理能力的 Agent）
此模式无需配置外部 `.env` LLM API Key，脚本仅负责拉取和融合数据，由 Agent 本身完成评分与写作：

1. **拉取融合素材 JSON**（需外网访问）：
   ```bash
   node "E:\code\31 BESSHot\scripts\wechat-drafts.ts" --base https://besshot.fenglinai.com --dump-json
   ```
   JSON 返回字段：`reportDate`、`reportUrl`、`requestedMode`、`resolvedMode`、`routingReason`、`outputPath`、`alreadyExists`、`dailyCandidateCount`、`recentContextCount`、`weeklyMeta`、`dailyCandidates`、`recentContext`、`weeklyReport`。
   - 若 `alreadyExists` 为 `true`（且未要求重写），读取 `outputPath` 并直接向用户汇报已有草稿标题与路径后结束。
   - 若 `dailyCandidates`、`recentContext` 均为空且 `weeklyReport` 为 `null`，直接汇报当天暂无可用素材并结束。
2. **读取三份外部提示词规范**：
   - `E:\code\31 BESSHot\scripts\prompts\wechat-score.md`
   - `E:\code\31 BESSHot\scripts\prompts\wechat-write-single.md`
   - `E:\code\31 BESSHot\scripts\prompts\wechat-write-roundup.md`
3. **按 `resolvedMode` 执行评分与写作**：
   - `daily`：先按 `wechat-score.md` 对所有 `dailyCandidates` 打分与否决判断；若存在 `totalScore >= 6.5` 的条目，选第 1 名按 `wechat-write-single.md` 写主篇，其余非否决前 `1–3` 条生成 `### 今日海外储能 30 秒速览`；若无条目达标且合计素材 `>= 2` 条，自动降级为 `topic`（`T6_topic_deep_dive`）并按 `wechat-write-roundup.md` 写专题沉淀。
   - `weekly`（周一）或 `topic`（周六）：按 `wechat-write-roundup.md` 结合 `weeklyReport` 与 `recentContext` 撰写 `1200–1600` 字复盘或专题。
4. **写入成品文件 `E:\code\31 BESSHot\outputs\wechat\<reportDate>.md`**，固定包含以下板块：
   - 顶部元信息（生成北京时间、栏目与模式、素材来源、候选规模、是否触发静默日兜底）
   - `## 一、标题候选（3 选 1）与发布元信息`（3 个标题 + 50 字内微信摘要 + 封面大字与配图建议 + 建议话题标签 + 主写事件得分）
   - `## 二、正文初稿（复制到排版工具后即可发布）`（正文含人工观点位 + `### 今日海外储能 30 秒速览` + 今日互动提问 + BESSHot 原文溯源与「储能精选群」软引导尾注）
   - `## 三、15 分钟人工审改清单`（个人观点位注入建议 1–2 条 + 待核验硬事实复选框）
   - `## 四、今日日报候选打分总表`（Markdown 表格列出每条候选 ID、总分/否决状态、栏目、区域、48h 热度、原始标题链接及切入/否决说明）
5. **向用户汇报**：输出保存路径、今日路由栏目、3 个标题候选、微信摘要和 2 条人工观点注入建议。

### 4.3 模式二：纯脚本无人值守模式（CLI + OpenAI 兼容 LLM）
此模式由脚本直接调用 OpenAI 兼容接口完成评分与写稿，适合接入 Windows 任务计划程序、Crontab 或 CI：

1. **环境变量配置（`.env`）**：
   ```dotenv
   LLM_BASE_URL=https://你的OpenAI兼容接口/v1
   LLM_API_KEY=你的APIKey
   LLM_MODEL=你的模型名
   # 可选覆盖：
   # WECHAT_LLM_MODEL=
   # WECHAT_BESSHOT_BASE_URL=https://besshot.fenglinai.com
   # LLM_JSON_MODE=true
   # LLM_EXTRA_JSON=
   # 可选企业微信通知：
   # WECHAT_WECOM_ENABLED=false
   # WECHAT_WECOM_WEBHOOK_URL=
   ```
2. **常用 CLI 命令（工作目录 `E:\code\31 BESSHot`）**：
   ```bash
   # 只读检查路由模式与候选，不调模型不写文件
   npm run wechat:drafts -- --dry-run

   # 按自动排期执行并写入 outputs/wechat/YYYY-MM-DD.md
   npm run wechat:drafts

   # 手动指定模式 / 日期 / 强制覆盖 / 推送企业微信
   npm run wechat:drafts -- --mode daily --date 2026-12-03 --force
   npm run wechat:drafts -- --mode weekly --force
   npm run wechat:drafts -- --mode topic --force --notify-wecom
   ```

---

## 五、跨 Agent / 跨环境迁移检查清单

1. **运行环境**：Node.js 24（可直接运行 `.ts`，无需编译步骤），且在 `E:\code\31 BESSHot` 已安装 npm 依赖（`@aihot/contracts` workspace）。
2. **网络权限**：需允许访问外网 `https://besshot.fenglinai.com`；若走纯脚本模式还需允许访问 `LLM_BASE_URL` 及可选 `qyapi.weixin.qq.com`。
3. **文件读写权限**：
   - 只读：`E:\code\31 BESSHot\scripts\prompts\`、`E:\code\31 BESSHot\scripts\`
   - 读写：`E:\code\31 BESSHot\outputs\wechat\`
4. **可迁移资产包**：若迁移至新机器，需一并拷贝 `scripts/wechat-drafts.ts`、`scripts/wechat-drafts-core.ts`、`scripts/linkedin-drafts-core.ts`、`scripts/prompts/wechat-*.md` 及 `package.json` / workspace 依赖。
