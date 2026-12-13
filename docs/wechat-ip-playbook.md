# 「风林手记」微信公众号日更 IP 运营与自动化出稿手册

依托 BESSHot 每日持续抓取的海外储能官方公告、招标门户与专业媒体（`/api/v1/dailies/latest`、`/api/v1/hot-topics`、`/api/v1/items`、`/api/v1/weeklies/latest`），运行 [`scripts/wechat-drafts.ts`](../scripts/wechat-drafts.ts) 可以自动完成**栏目路由、五维选题打分与公众号长文初稿生成**，输出到 `outputs/wechat/YYYY-MM-DD.md`。

---

## 一、IP 定位与内容分工

- **IP 人设**：独立海外储能观察者 —— 愿意把海外大事讲成大白话、陪读者一起算清实在账的一线同行。
- **目标读者**：储能出海企业决策者、海外 BD、以及刚进入储能行业不久的新朋友。
- **网站与公众号分工**：
  - **BESSHot（https://besshot.fenglinai.com/）**：负责「全和快」，替读者全天候汇总 20+ 海外信源与每日动态。
  - **「风林手记」公众号**：负责「深和透」，采用**高密度轻深度**节奏（主篇 **900–1200 字**，含文末最多 **3 条**「今日海外储能 30 秒速览」整篇控制在 **2.5–3 分钟读完**；周一/周六复盘专题控制在 **1200–1600 字**），每天只拆透 **1 件** 最影响海外订单、准入门槛或商业算账的事件。
- **文风与可读性纪律**：不用“不是……而是……”“而不是”等 AI 对偶句式；少用生僻行业黑话，把专业概念随手翻译成刚入行新人也能一口气看懂的大白话；保持踏实、克制、有人情味的一线手记感。
- **长时/液流视角边界**：立足大储出海全局视角，只在事件天然涉及 `4h→8h+ 长时`、`城区/高密度消防审批`、`20 年 LCOS 与补容成本` 或 `非锂/液流供应链` 时顺带探讨工程与经济性边界，不硬蹭、不做硬广。

---

## 二、六大文章类型与周排期

### 1. 六大栏目（Content Archetypes）

| 编号 | 栏目类型 | 核心素材来源 | 解决读者什么问题 |
|---|---|---|---|
| `T1` | **规则拆解 · 政策与并网变盘** | 政策监管、并网队列/承诺费、FEOC/税收合规 | 新规落地后谁出局、准入门槛怎么变 |
| `T2` | **标书复盘 · 招标与拍卖算账** | 澳洲 CIS/LTESA、意大利 MACSE、中东 SPPC、NYSERDA | 出清价与收益机制拆解，下一轮怎么卡位 |
| `T3` | **大单透视 · 项目落地与新场景** | 大型并网/FID、数据中心共址、矿区/工业微网 | 资金流向了哪类新买方、隐性交付门槛是什么 |
| `T4` | **供应链风向 · 大厂博弈与路线** | 头部厂商海外大单、本地建厂、长协、新品发布 | 巨头押注背后的关税/毛利/路线边界 |
| `T5` | **一周风向标 · 周度复盘** | 周一 `/api/v1/weeklies/latest` + 近 7 天精选 | 5 分钟拉通本周四大海外市场主线 |
| `T6` | **专题沉淀 · 赛道深潜** | 近 7 天同主题聚合 + 48 小时热点榜 | 周末深度收藏，同时充当静默日不断更兜底 |

### 2. 一周 7 天自动排期与静默日兜底

- **周一（建议 10:15 跑，周报 10:00 出刊后）**：自动路由到 `T5 一周风向标`（若暂未抓到当周周报，自动用近 7 天精选降级汇编）。
- **周二～周五（建议 08:10 跑，日报 08:00 出刊后）**：自动路由到 `T1–T4 单点深拆 + 文末 30 秒速览`。
- **周六（建议 08:30 跑）**：自动路由到 `T6 专题沉淀`，从近 7 天素材池抽出同主线 3–5 个案例写深潜专题。
- **周日（建议 08:30 跑）**：默认跑 `T1–T4 单点深拆`，遇到周末消息较少无 ≥ 6.5 分单点事件时，自动降级为 `T6 专题沉淀`。
- **静默日防断更**：任何一天只要日报候选均未达到 `6.5` 分门槛，脚本自动切换至近 7 天高分素材池输出 `T6 专题沉淀`（可通过 `--no-fallback-topic` 关闭）。

---

## 三、五维 10 分制选题标准（提示词：`scripts/prompts/wechat-score.md`）

每条候选按 5 个维度各打 `0–2` 分（`0.5` 步长），系统自动求和并结合 `/api/v1/hot-topics` 48 小时热度排序：

1. **出海市场价值（`marketValue`, 0–2）**：欧洲/澳洲/北美/中东及全球贸易规则 `2.0`；东南亚/拉美/印度 `1.5`；其余标杆市场 `1.0`；无出海映射 `0.0`。
2. **决策者痛点命中（`decisionRelevance`, 0–2）**：直接影响订单窗口、投标门槛、并网/合规成本 `2.0`；间接供需变化 `1.0`；无关 `0.0`。
3. **硬事实与数据密度（`factDensity`, 0–2）**：含「主体 + 规模/时长 + 价格/政策/时间节点」≥ 3 项 `2.0`；部分数字 `1.0`；泛泛而谈 `0.0`。
4. **观点纵深空间（`insightDepth`, 0–2）**：具备第二层商业/博弈逻辑可深拆 `2.0`；常规背景补充 `1.0`；纯快讯 `0.0`。
5. **微信传播与转发张力（`wechatVirality`, 0–2）**：强数字冲击/反常识结论/易转发工作群 `2.0`；平淡 `1.0`；枯燥公文 `0.0`。

- **一票否决（`veto: true`）**：纯展会/获奖公关稿、无落地节点的实验室早期论文、零星户用安装、缺乏硬事实易致编造的碎片消息直接置 `0`。

---

## 四、每日 15–30 分钟人工审改 SOP

脚本写入 `outputs/wechat/YYYY-MM-DD.md` 后，按以下 4 步完成人工精修（这是 IP 与纯搬运号拉开差距的关键）：

1. **选标题（2 分钟）**：从「数字冲击型 / 利害反常识型 / 实操清单型」3 选 1 微调，顺手复制 50 字微信摘要与封面大字文案。
2. **核硬事实（3 分钟）**：对照文末「待核验硬事实清单」点开 BESSHot 原文链接，确认规模（MW/GWh/小时）、币种与时间节点无误。
3. **补「风林手记 · 人工观点位」（10 分钟）**：在正文占位块填入 1–2 句你在一线对接客户/看项目时的真实体感（参考脚本提供的 2 条提示角度）。
4. **排版与发布（5 分钟）**：复制到常用公众号编辑器（mdnice / 墨滴 / 秀米），建议工作日 **12:15** 或 **18:30** 推送，周末 **09:30** 或 **20:00** 推送。

---

## 五、常用命令

```bash
# 1. 只读拉取并检查今天路由到哪个模式、有哪些候选（不调模型、不写文件）
npm run wechat:drafts -- --dry-run

# 2. 输出融合后的结构化素材 JSON（可直接交给 AI Agent 写稿）
npm run wechat:drafts -- --dump-json

# 3. 按自动排期生成今天草稿到 outputs/wechat/YYYY-MM-DD.md
npm run wechat:drafts

# 4. 手动指定栏目模式（daily / weekly / topic）或指定日期覆盖重跑
npm run wechat:drafts -- --mode daily --date 2026-12-03 --force
npm run wechat:drafts -- --mode weekly --force
npm run wechat:drafts -- --mode topic --force

# 5. 使用本地日报 JSON 离线调试
npm run wechat:drafts -- --input .data/sample-daily.json --dry-run
```

查看全部参数说明：`node scripts/wechat-drafts.ts --help`。

---

## 六、定时自动运行配置

### Windows 任务计划程序（PowerShell 创建两条分时任务）

```powershell
# 周二至周日 08:10 自动跑（日报 08:00 出刊后）
$actionDaily = New-ScheduledTaskAction -Execute "npm.cmd" -Argument "run wechat:drafts" -WorkingDirectory "E:\code\31 BESSHot"
$triggerDaily = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday -At 08:10
Register-ScheduledTask -TaskName "BESSHot-WeChat-Daily" -Action $actionDaily -Trigger $triggerDaily -Description "Tue-Sun 08:10 BESSHot to WeChat draft"

# 周一 10:15 自动跑（周报 10:00 出刊后）
$actionWeekly = New-ScheduledTaskAction -Execute "npm.cmd" -Argument "run wechat:drafts -- --mode weekly" -WorkingDirectory "E:\code\31 BESSHot"
$triggerWeekly = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At 10:15
Register-ScheduledTask -TaskName "BESSHot-WeChat-Weekly" -Action $actionWeekly -Trigger $triggerWeekly -Description "Monday 10:15 BESSHot weekly to WeChat draft"
```

### Linux / macOS Crontab

```cron
CRON_TZ=Asia/Shanghai
10 8 * * 0,2-6 cd /path/to/BESSHot && /usr/local/bin/node --env-file-if-exists=.env scripts/wechat-drafts.ts >> /tmp/wechat-drafts.log 2>&1
15 10 * * 1    cd /path/to/BESSHot && /usr/local/bin/node --env-file-if-exists=.env scripts/wechat-drafts.ts >> /tmp/wechat-drafts.log 2>&1
```

### 可选：企业微信晨间选题提醒

在 `.env` 中开启（默认 `false`）：

```dotenv
WECHAT_WECOM_ENABLED=true
WECHAT_WECOM_WEBHOOK_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=你的KEY
```
