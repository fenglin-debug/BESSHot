# 自动化任务方案：寰泰储能 LinkedIn 工作日英文草稿自动生成

> 本文档为独立、完整的自动化任务迁移说明，可直接交给其他 Agent 或自动化调度系统理解背景、遵循规范并落地执行。

---

## 一、任务背景

### 1.1 依托平台：BESSHot（全球储能热点监控站）
- **代码仓库**：`E:\code\31 BESSHot`
- **线上站点**：`https://besshot.fenglinai.com/`
- **日报节奏**：每天北京时间 `08:00` 自动生成前 24 小时海外储能日报，覆盖政策监管、招标拍卖、项目并网与产业链动态。

### 1.2 业务主体与运营目标：寰泰储能（Huantai Energy Storage）
- **公司定位**：专注于**全钒液流电池（VRFB）长时储能**的生产、研发、销售一体化全产业链公司（覆盖上游钒资源与高纯钒制品、电解液制备、电堆与系统集成及规模化交付）。
- **运营目标**：每个工作日从 BESSHot 当日日报中筛选最契合的海外储能信号，输出 **1–2 篇高可信度、无广告感、可直接复制发布的英文 LinkedIn 专业帖**，打造海外行业专家 IP 并精准筛选潜在 B2B 买家。

---

## 二、触发调度与输入输出

- **原自动化标识**：`besshot-linkedin-drafts`
- **触发时间**：`CRON_TZ=Asia/Shanghai 5 8 * * 1-5`（每个工作日周一至周五北京时间 `08:05`，即日报 `08:00` 出刊后 5 分钟）
- **输出目录与文件**：`E:\code\31 BESSHot\outputs\linkedin\<YYYY-MM-DD>.md`
- **核心关联文件**：
  - 主脚本：`E:\code\31 BESSHot\scripts\linkedin-drafts.ts`
  - 核心逻辑：`E:\code\31 BESSHot\scripts\linkedin-drafts-core.ts`
  - 使用说明：`E:\code\31 BESSHot\docs\linkedin-drafts.md`
  - 评分提示词：`E:\code\31 BESSHot\scripts\prompts\linkedin-score.md`
  - 写作提示词：`E:\code\31 BESSHot\scripts\prompts\linkedin-write.md`
  - 成品参考样例：`E:\code\31 BESSHot\outputs\linkedin\2026-12-04.md`

---

## 三、核心需求与业务规则

### 3.1 目标海外区域优先级（`regionTag`）
1. **Europe（欧洲，最高优先）**：英国 Cap-and-Floor、意大利 MACSE、德国/北欧负电价与并网、EU 电池碳足迹/循环经济法规、欧洲城区消防审批、欧洲本土液流厂融资/扩产。
2. **Australia（澳洲，最高优先）**：联邦 CIS、新州 LTESA（8h+ 长时招标）、AEMO 煤电退役与并网规划、西澳/昆士兰离网矿区光储替柴发、夏季高温储能安全与保险。
3. **Southeast Asia（东南亚）**：新加坡/柔佛/巴淡岛 AI 数据中心 24/7 绿电配储、印尼矿山/冶炼园区微网（替柴发/自备煤电）、菲/越/马储能招标与电力规划。
4. **North America（北美）**：纽约 NYSERDA / 加州长时采购、ERCOT/PJM 并网拥堵与 AI 算力缺电、NFPA 855 消防与社区反对（NIMBY）、加拿大/美国极寒矿区微网、FEOC/本土化供应链。
5. **Middle East（中东）**：沙特 SPPC、阿联酋 EWEC/DEWA 超大型光储（从 4h 走向 6–8h / 24-7）、50°C 沙漠高温降额与液冷能耗、工业园/海水淡化配储。
6. **Global / Other**：全球性跨区域或对目标区域有强映射的事件。

*注：代码层的同分排序优先级严格固定为：`Europe > Australia > Southeast Asia > North America > Middle East > Global > Other`。*

### 3.2 五类核心目标客户与两条内容主线
- **5 类核心客户**（`customerTypes` 枚举，每条选 1–3 个最贴合）：
  1. `"Vanadium/Electrolyte Buyer"` / `"VRFB OEM"`：海外液流电堆/系统 OEM、电解液租赁机构、大宗贸易商、关注高纯 V₂O₅ / 电解液供给与残值的采购方。
  2. `"Developer/IPP"`：评估 4h–8h+ 长时储能、容量机制拍卖、全生命周期 LCOS 与 Bankability 的业主。
  3. `"Mining/Industrial Microgrid"`：面临柴发替代、每日高频深充放、极端高低温、零容忍火灾风险的矿山、冶炼及工业园区。
  4. `"Data Center"`：24/7 绿电匹配、城区或高密度园区严苛消防、高可靠性备电与削峰需求。
  5. `"Channel/EPC"`：关心设备交付稳定性、本地化合规、集装箱集成效率、运维与保险审批摩擦的工程总包与渠道伙伴。
- **两条内容主线（`contentLine`）**：
  - `line_a_upstream`（A 线 · 上游钒/电解液）：面向「钒制品和电解液需求商」及海外 VRFB OEM，聚焦高纯钒供给、批次纯度、电解液租赁/残值与长期供货稳定性。
  - `line_b_downstream`（B 线 · 下游项目/场景）：面向「开发商/IPP、矿区/工业微网、数据中心、渠道/EPC」，聚焦长时政策、拍卖出清、20 年免补容 LCOS、消防审批与保费、极端环境耐受。

### 3.3 五维 10 分制打分与一票否决（`linkedin-score.md`）
对合并去重后的全部日报候选（覆盖 `highlights`、`sections`、`flashes`）按 5 个维度各打 `0–2` 分（`0.5` 步长），代码确定性求和得到 `totalScore`：
1. **`region`（区域权重，0–2）**：欧洲/澳洲 `2.0`；东南亚/北美 `1.5`；中东或跨区域全球液流/钒产业链事件 `1.0`；对目标区域有强映射的其他市场 `0.5`；完全不相关地区 `0.0`。
2. **`customer`（客户命中，0–2）**：直接命中 5 类核心客户之一 `2.0`；间接涉及电网/并网/融资/选型 `1.0`；无关 `0.0`。
3. **`facts`（硬事实锚点，0–2）**：含「主体名称 + 规模（MW/MWh 或时长 h）+ 政策/价格/时间节点」≥ 3 项 `2.0`；部分数字 `1.0`；几乎无数据 `0.0–0.5`。
4. **`angle`（切入自然度，0–2）**：极自然映射到长时（4h→8h+）、20 年免补容 LCOS、零热失控安全/审批、高频循环/极温耐受或全钒全产业链/电解液残值 `2.0`；需多一层推演 `1.0`；硬蹭 `0.0`。
5. **`engagement`（互动张力，0–2）**：背后存在海外买方真实商业纠结（CAPEX vs LCOS、Bankability、合规本地化、消防审批周期、电解液长协 vs 现货） `2.0`；讨论空间一般 `1.0`；纯流水账 `0.0`。

**一票否决（`veto: true` → 代码强制将 `totalScore` 置为 `0`）**：
- 纯 1–2 小时锂电调频或拼单瓦时低价的常规招标/供货，且无长时、安全、供应链合规或极端环境痛点；
- 户用储能、小型光储一体机或面向 C 端消费者的安装新闻；
- 无具体规模、价格、机构、政策或时间节点的泛宏观观点/水文/展会宣传；
- 过早期纯学术论文或实验室概念验证。

**入选门槛与数量**：
- 非否决条目按 `totalScore` 降序 → `REGION_PRIORITY` 升序 → `isHighlight` 优先 → 原列表顺序。
- 仅保留 `totalScore >= 7` 的前 **1–2 条**（`minScore = 7`，`maxDrafts = 2`）。
- **宁缺毋滥**：若当天没有任何候选达到 `>= 7` 分，**绝不强行写低质量水文**，改为输出接近门槛的前 3 条候选供人工复核。

### 3.4 英文成稿与获客纪律（`linkedin-write.md`）
1. **事实绝对忠诚**：所有容量、时长、价格、机构、政策与时间节点必须严格来自输入 JSON，严禁编造原文未给出的数字。
2. **立场克制务实（Complementary, Not Combat）**：**绝不拉踩锂电池**。承认锂电在 1–2 小时短时/调频场景的优势，仅在 4h–8h+ 长时、20 年长寿命、每日高频循环、零热失控安全/审批、极端高低温及电解液残值/全产业链供给上展示 VRFB 与 LDES 的互补价值。
3. **去广告感 & 去 AI 陈词**：
   - 全文 90% 聚焦行业事实、财务/LCOS 逻辑、合规与工程难点；严禁 `"DM me for a quote"`、`"Contact us today"`、`"We are the leading..."` 等硬广词；仅可自然带出一句一线全产业链视角（如 *"Working across the vanadium value chain..."*）。
   - **禁用 AI 高频陈词**：`game-changer`, `revolutionize`, `revolutionary`, `delve`, `unlock`, `paradigm shift`, `transformative`, `tapestry`, `testament`, `in today's rapidly evolving landscape`, `ever-changing`, `groundbreaking`, `disruptive`, `moreover`, `furthermore`, `it is worth noting`。
4. **LinkedIn 移动端结构（150–230 英文词，不含 hashtags）**：
   - **Hook（前 2 行）**：克制抓人的洞察或反常识切入，引导点开 `see more`。
   - **The Signal（2–4 行）**：用硬事实简要还原新闻。
   - **The Takeaway（3 条要点，`→` 或 `•` 开头）**：按 `line_a_upstream` 或 `line_b_downstream` 分别聚焦上游供给/残值或下游 LCOS/安全/工况。
   - **Ground Truth（1 句，可选）**：全钒产业链一线视角。
   - **Open Question（最后 1 句）**：向目标买家抛出低门槛专业提问，筛选潜在客户。
   - **正文禁止放外链**（避免 LinkedIn 限流降权），文末附 **3–5 个精准英文 Hashtags**。
5. **第一条评论（`firstCommentEn`）**：简短礼貌英文评论，附报道来源名与原文链接（优先 `originalUrl`，无则用 `aihotUrl`）。
6. **中文内部复盘**：
   - `whyItWorksZh`（80–140 字）：说明瞄准的买家心理与切入原因。
   - `followUpTipZh`（80–140 字）：说明评论区互动与私信破冰第一句话（不直接发产品手册）。
7. **幂等保护**：若当天 `outputs/linkedin/<reportDate>.md` 已存在（`alreadyExists: true`），除非显式要求重写（`--force`），否则直接读取已有文件汇报，不再重复生成。

---

## 四、技术方案与运行步骤

### 4.1 依赖的公开 API 接口
- 最新日报：`GET https://besshot.fenglinai.com/api/v1/dailies/latest`（或指定日期 `/api/v1/dailies/:date`）

### 4.2 模式一：Agent 接管模式（原 Antigravity Sidecar 方案）
适用于目标 Agent 自带推理与文件写入能力、无需额外 `.env` LLM Key 的场景：

1. **拉取日报去重候选 JSON**（需访问外网）：
   ```bash
   node "E:\code\31 BESSHot\scripts\linkedin-drafts.ts" --base https://besshot.fenglinai.com --dump-json
   ```
   解析 JSON 返回：`reportDate`、`reportUrl`、`outputPath`、`alreadyExists`、`candidateCount`、`candidates`。
   - 若 `alreadyExists === true`（且未要求重写），读取 `outputPath` 并直接向用户汇报当日草稿已存在及要点后结束。
   - 若 `candidates` 为空，直接说明当天日报暂无候选条目并结束。
2. **读取两份外部提示词规范**：
   - `E:\code\31 BESSHot\scripts\prompts\linkedin-score.md`
   - `E:\code\31 BESSHot\scripts\prompts\linkedin-write.md`
3. **执行第一阶段 10 分制打分与一票否决**：
   - 严格按 `linkedin-score.md` 对所有 `candidates` 打分、标注 `regionTag`、`customerTypes`、`contentLine` 与 `veto`。
   - 按 `totalScore` 降序 → 区域优先级（`Europe > Australia > Southeast Asia > North America > Middle East > Global > Other`）→ `isHighlight` 优先排序，选出 `totalScore >= 7` 的前 **1–2 条**（若均未达 `7` 分则跳过写稿，只整理前 3 名候选供人工复核）。
4. **执行第二阶段英文成稿与中文复盘**：
   - 严格按 `linkedin-write.md` 为每条入选新闻生成 `postEn`（150–230 词，无外链，末尾 3–5 hashtags + 开放式提问）、`firstCommentEn`、`whyItWorksZh` 和 `followUpTipZh`。
5. **写入成品文件 `E:\code\31 BESSHot\outputs\linkedin\<reportDate>.md`**，固定包含以下结构：
   - 顶部元信息（日报日期、生成北京时间、日报来源、候选总数、入选门槛与成稿数、使用模型）
   - 若成稿数为 0：输出 `> [!NOTE]` 说明及 `## 接近门槛的候选（仅供人工复核）`
   - 每篇推荐发布卡片 `## 推荐发布 #N（总分 X.X / 10｜区域｜A/B 线）`：
     - 原始标题、信源/栏目、目标客户、五维打分、原文链接、BESSHot 卡片链接
     - `### English Post (Ready to Copy)`（`text` 代码块）
     - `### First Comment (Source Link)`（`text` 代码块）
     - `### 选型与获客说明（中文复盘）`（为什么适合发 + 互动/私信破冰建议）
   - 文末 `## 今日全部候选打分总表（共 N 条）`（Markdown 表格列出 `#`、总分/否决状态、区域、路线、目标客户、原始标题链接、切入点/否决原因）
6. **对话汇报**：列出保存路径，并直接展示今天选出的 1–2 篇英文主贴、第一条评论和中文破冰建议，方便用户直接复制发布。

### 4.3 模式二：纯脚本无人值守模式（CLI + OpenAI 兼容 LLM）
适用于 Windows 任务计划程序、Linux Crontab 或 CI 直接定时运行：

1. **环境变量配置（`.env`）**：
   ```dotenv
   LLM_BASE_URL=https://你的OpenAI兼容接口/v1
   LLM_API_KEY=你的APIKey
   LLM_MODEL=你的模型名
   # 可选覆盖：
   # LINKEDIN_LLM_MODEL=
   # LINKEDIN_BESSHOT_BASE_URL=https://besshot.fenglinai.com
   # LLM_JSON_MODE=true
   # LLM_EXTRA_JSON=
   # 可选企业微信晨间推送：
   # LINKEDIN_WECOM_ENABLED=false
   # LINKEDIN_WECOM_WEBHOOK_URL=
   ```
2. **常用 CLI 命令（工作目录 `E:\code\31 BESSHot`）**：
   ```bash
   # 仅拉取日报展示候选列表，不调模型不写文件
   npm run linkedin:drafts -- --dry-run

   # 运行最新一期日报，生成草稿到 outputs/linkedin/YYYY-MM-DD.md
   npm run linkedin:drafts

   # 指定日期覆盖重跑 / 调低门槛测试 / 推送企业微信
   npm run linkedin:drafts -- --date 2026-12-03 --force
   npm run linkedin:drafts -- --base http://localhost:3000 --min-score 6.5 --max-drafts 2
   npm run linkedin:drafts -- --notify-wecom
   ```

---

## 五、跨 Agent / 跨环境迁移检查清单

1. **运行环境**：Node.js 24（可直接运行 `.ts`，无需构建），且在 `E:\code\31 BESSHot` 已安装 npm 依赖（`@aihot/contracts` workspace）。
2. **网络权限**：需允许访问外网 `https://besshot.fenglinai.com`；若走纯脚本模式还需允许访问 `LLM_BASE_URL` 及可选 `qyapi.weixin.qq.com`。
3. **文件读写权限**：
   - 只读：`E:\code\31 BESSHot\scripts\prompts\`、`E:\code\31 BESSHot\scripts\`
   - 读写：`E:\code\31 BESSHot\outputs\linkedin\`
4. **可迁移资产包**：若迁移至新机器，需一并拷贝 `scripts/linkedin-drafts.ts`、`scripts/linkedin-drafts-core.ts`、`scripts/prompts/linkedin-score.md`、`scripts/prompts/linkedin-write.md` 及 `package.json` / workspace 依赖。
