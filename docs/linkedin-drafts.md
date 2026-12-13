# 日报自动转 LinkedIn 英文草稿（寰泰储能专用）

每天早上 08:00 BESSHot 生成储能日报后，运行 [`scripts/linkedin-drafts.ts`](../scripts/linkedin-drafts.ts) 可以自动拉取当天日报，按「寰泰储能（全钒液流电池 / 钒制品与电解液全产业链）」的海外获客标准对每条候选打分，并生成 1–2 篇可直接复制发布的英文 LinkedIn 草稿到 `outputs/linkedin/YYYY-MM-DD.md`。

## 工作流程

1. **拉取日报**：读取公开接口 `/api/v1/dailies/latest`（或 `/api/v1/dailies/:date`、本地 `--input` JSON），合并去重 `highlights`、`sections` 和 `flashes`。
2. **第一阶段：五维 10 分制打分**（提示词：[`scripts/prompts/linkedin-score.md`](../scripts/prompts/linkedin-score.md)）
   - **区域权重（0–2）**：欧洲 `2.0` → 澳洲 `2.0` → 东南亚 `1.5` → 北美 `1.5` → 中东 `1.0`
   - **客户命中（0–2）**：钒制品和电解液需求商（含海外液流 OEM）、开发商/IPP、矿区/工业微网、数据中心、渠道/EPC
   - **硬事实锚点（0–2）**：主体 + 规模（MW/MWh/时长）+ 政策/价格/时间节点
   - **切入自然度（0–2）**：长时（4h→8h+）、20 年免补容 LCOS、零热失控与审批保费、极端环境/高频循环、全产业链高纯钒供给与电解液残值
   - **互动张力（0–2）**：存在海外买方真实决策权衡，适合在结尾发问筛选潜在客户
   - **一票否决**：纯 1–2h 锂电调频拼低价、户用储能、无数据的宏观水文直接置 `0`。
3. **第二阶段：英文成稿与中文复盘**（提示词：[`scripts/prompts/linkedin-write.md`](../scripts/prompts/linkedin-write.md)）
   - 仅保留总分 `≥ 7` 的前 `2` 条（若当天无合格新闻则跳过强行写稿，只输出接近门槛的候选供复核）。
   - 生成 **150–230 词英文主贴**（无外链、无 AI 陈词、无推销硬广，结尾带开放式专业提问）+ **第一条评论原文链接** + **中文获客心理与私信破冰建议** + **今日全部候选打分总表**。

## 常用命令

```bash
# 1. 先只拉取日报看候选列表，不调用模型、不写文件（验证连通性）
npm run linkedin:drafts -- --dry-run

# 1b. 输出去重后的结构化候选 JSON（供 Antigravity 自动化 Agent 直接读入并写稿）
npm run linkedin:drafts -- --dump-json

# 2. 运行最新一期日报，生成草稿到 outputs/linkedin/YYYY-MM-DD.md
npm run linkedin:drafts

# 3. 指定日期重跑并覆盖已有草稿
npm run linkedin:drafts -- --date 2026-12-03 --force

# 4. 从本地运行中的 BESSHot 实例拉取，并调低门槛测试
npm run linkedin:drafts -- --base http://localhost:3000 --min-score 6.5 --max-drafts 2
```

完整参数说明可运行 `node scripts/linkedin-drafts.ts --help` 查看。

## 提示词自定义

两个阶段的提示词全部外置在 Markdown 文件中，可直接修改并立即生效，不需要改 TypeScript 代码：

- 调整区域优先级、客户权重、一票否决规则：编辑 [`scripts/prompts/linkedin-score.md`](../scripts/prompts/linkedin-score.md)
- 调整英文口吻、篇幅、Hashtags 或评论区话术：编辑 [`scripts/prompts/linkedin-write.md`](../scripts/prompts/linkedin-write.md)

## 每天 08:05 定时自动运行

BESSHot 默认在北京时间每天 `08:00` 出刊日报，建议将脚本排在 `08:05`。脚本默认具备幂等保护（当天 `outputs/linkedin/YYYY-MM-DD.md` 已存在时会跳过），可放心重试。

### Windows 任务计划程序（PowerShell 一键创建）

```powershell
$action = New-ScheduledTaskAction -Execute "npm.cmd" -Argument "run linkedin:drafts" -WorkingDirectory "E:\code\31 BESSHot"
$trigger = New-ScheduledTaskTrigger -Daily -At 08:05
Register-ScheduledTask -TaskName "BESSHot-LinkedIn-Drafts" -Action $action -Trigger $trigger -Description "Daily 08:05 BESSHot to LinkedIn drafts for Huantai"
```

### Linux / macOS Crontab

```cron
CRON_TZ=Asia/Shanghai
5 8 * * * cd /path/to/BESSHot && /usr/local/bin/node --env-file-if-exists=.env scripts/linkedin-drafts.ts >> /tmp/linkedin-drafts.log 2>&1
```

## 可选：企业微信晨间推送

如需每天生成草稿后顺便发一条选题摘要到企业微信群，在 `.env` 中配置：

```dotenv
LINKEDIN_WECOM_ENABLED=true
LINKEDIN_WECOM_WEBHOOK_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=你的KEY
```
