# 自动化任务方案：BESSHot 每周三小红书图文与运营包自动生成

> 本文档为独立、完整的自动化任务迁移说明，可直接交给其他 Agent 或自动化调度系统理解背景、遵循规范并落地执行。

---

## 一、任务背景

### 1.1 依托平台：BESSHot（全球储能热点监控站）
- **代码仓库**：`E:\code\31 BESSHot`
- **线上站点**：`https://besshot.fenglinai.com/`
- **站点定位**：免费、免注册的全球储能热点监控站，持续追踪海外储能政策、招标、项目与产业链信源，AI 自动筛选、去重、打分并生成 48 小时热点榜、日报（每天 `08:00`）、周报（每周一 `10:00`）与月报（每月 1 日 `10:30`）。

### 1.2 小红书周更运营定位
- **运营目标**：每周固定输出 1 篇小红书图文笔记（6 张 `1200×1600 px` 竖版配图 + 完整运营文案包），用本周真实海外储能情报干货吸引精准读者，自然露出 BESSHot 工具并引导至主页「储能情报群」或评论区互动承接。
- **四类核心受众**：
  1. **储能企业决策者与海外 BD**：紧盯欧美中东澳的政策口径、出清价与招投标大单机会。
  2. **储能行业从业者**：按公司主题或产业链标签跟进电芯、集成、并网队列与竞对动向。
  3. **对新能源和储能感兴趣的人**：免啃英文长文即可看懂全球大储与长时储能真实动向。
  4. **想转行进入储能的求职者**：把周报和项目进展当成现成案例库，提升面试专业度。
- **内容比例**：**80% 本周真实海外储能情报干货 + 20% BESSHot 工具自然露出**。

---

## 二、触发调度与相关资产

- **原自动化标识**：`besshot-weekly-xhs`
- **触发时间**：`CRON_TZ=Asia/Shanghai 0 20 * * 3`（每周三北京时间 `20:00`）
- **核心脚本与数据资产**：
  - 辅助编排脚本：`C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py`
  - 小红书模板池索引：`E:\obsidian知识库\1-小红书项目\raw\index\template_pool.json`
  - 模板管理工具：`E:\obsidian知识库\1-小红书项目\raw\index\template_picker.py`
  - 本地模板原图目录：`E:\obsidian知识库\1-小红书项目\raw\小红书推荐模板集锦\`
  - 已用模板永久台账：`E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\used_templates.json`
  - 本期输出目录：`E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>\`
  - 历史参考样例：
    - 置顶首发版：`E:\code\31 BESSHot\xhs-besshot-note\发布文案与运营包.md`
    - 周更参考版：`E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\2026-12-03\发布文案与运营包.md`

---

## 三、核心需求与硬性合规红线

### 3.1 违禁词与外链防限流红线（`prepare_run.py check` 强制机检）
1. **绝对禁用违禁词**：
   `最`、`第一`、`绝对`、`100%`、`全网最低`、`私信我`、`加微信`、`免费送`、`必看`、`AIHOT`、`aihot`
2. **绝对禁用网址与域名**：
   `http://`、`https://`、`.com`、`.cn`、`.net`、`.org`、`fenglinai` 严禁出现在：
   - 6 张配图（`_html/01_*.html ~ 06_*.html` 及最终 PNG）
   - 笔记标题（≤ 20 字）
   - 笔记正文与话题标签
   - 公开置顶评论与评论区回复话术
   - **唯一例外**：仅允许在 `发布文案与运营包.md` 文末单独的 `## 六、小红书粉丝群公告模板（仅发群内，勿贴进笔记正文或评论区）` 章节内放置 `https://besshot.fenglinai.com/` 直达链接（校验脚本在扫描到 `## 六、` 行时自动停止）。
3. **合规导流承接方式**：统一引导「进主页『储能情报群』领取，或在评论区扣『储能』」。

### 3.2 模板防重与视觉规范
1. **模板不可重复使用**：
   - `prepare_run.py pick` 会自动过滤 `missing`、`status == "rejected"`、`has_local_preview == false`、`used_templates.json` 已登记以及 `used_products` 包含 `BESSHot` 的模板，并按 `score` 降序、`used_count` 升序、`id` 升序选取最优选。
   - 必须读取选中模板的预览图，严格学习并复刻其配色、版式与视觉风格。
   - 完成后必须调用 `mark-used` 写入 `used_templates.json`，并同步调用 `template_picker.py use ... --cooldown 99` 永久锁定。
2. **6 张图片内容与尺寸结构（`1200×1600 px`，3:4 竖版 PNG）**：
   - **第 1 张（封面）**：必须从用户痛点或本周重大行业变局切入（**严禁**出现“我做了什么/自己搓了个”和工具广告感），让四类受众一眼看出与自己有关。
   - **第 2–5 张（本周情报干货 + 真实站点看板）**：主讲本周 3–5 个最具冲击力的真实海外储能情报（政策、并网规则、招标出清价、大单投运、产业链动态）与核心数字；将本期抓取的 `raw_screenshots/*.png` 最新网站截图通过 `data:image/png;base64,...` 内联进 HTML，作为“情报看板 / 数据来源”自然呈现。
   - **第 6 张（四类人群用法 + 入口引导）**：总结四类储能人的日常用法，底部只写无外链合规引导：
     - `无需注册 · 零收费 · 每日 08:00 更新海外储能一手日报`
     - `需要入口：进主页「储能情报群」领取，或在评论区扣「储能」`
   - **全 6 页统一页脚署名**：`@风林 · 储能观察`。
3. **HTML/CSS 与视觉验收**：
   - 固定画布 `html, body { width: 1200px; height: 1600px; overflow: hidden; }`，中文优先字体栈（如 `'Noto Sans SC', 'Microsoft YaHei', 'Source Sans Pro', sans-serif`）。
   - 渲染成 PNG 后**必须逐张调用读图能力做视觉验收**，确认无裁切、无重叠、无文字溢出、无孤字换行；发现问题立即改 HTML 重渲。

---

## 四、7 步标准执行流水线

### Step 1：确定日期与输出目录
- 获取当前北京时间（`Asia/Shanghai`）日期 `YYYY-MM-DD`。
- 目标输出目录：`E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>\`。

### Step 2：抽取未重复模板并看图学习风格
```bash
python "C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py" pick
```
- 解析返回的 JSON：`selected.id`、`selected.title`、`selected.category`、`selected.visual_summary`、`selected.preview_abs_path`（以及 `backups` 和 `remaining_unused_count`）。
- 调用图片读取工具查看 `selected.preview_abs_path`，提取其主色调、辅助色、边框/胶囊样式与版面结构。
- 若退出码为 `2`（`NO_UNUSED_LOCAL_TEMPLATES`），立即停止并提醒用户补充本地模板库。

### Step 3：实时抓取 BESSHot 站内数据与站点截图
```bash
python "C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py" capture --out "E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>"
```
该命令会自动完成以下操作：
1. 请求 4 个公开 Agent 接口并保存至 `<输出目录>\live_context.md`：
   - 实时热点榜：`https://besshot.fenglinai.com/api/v1/agent/hot?limit=8`
   - 近 7 日精选：`https://besshot.fenglinai.com/api/v1/agent/latest?window=7d&mode=selected&limit=10`
   - 最新日报：`https://besshot.fenglinai.com/api/v1/agent/daily`
   - 最新周报：`https://besshot.fenglinai.com/api/v1/agent/weekly`
2. 启动无头 Microsoft Edge（`--headless=new --window-size=560,1020 --virtual-time-budget=8000`），截取 5 张最新页面截图到 `<输出目录>\raw_screenshots\`：
   - `01_home.png`（`/`）
   - `02_all.png`（`/all`）
   - `03_hot.png`（`/hot`）
   - `04_weekly.png`（`/weekly`）
   - `05_topics.png`（`/topics`）
- 随后阅读 `live_context.md` 并看图检查 `raw_screenshots\` 下 5 张截图，从中挑选本周 3–5 个最具冲击力的真实海外储能情报作为本期主干内容。

### Step 4：编写 6 张 `1200×1600 px` HTML 图文卡片
- 在 `<输出目录>\_html\` 目录下编写 `01_*.html ~ 06_*.html`：
  - 将需要展示的 `raw_screenshots\*.png` 转为 base64 内联写入 `<img src="data:image/png;base64,..." />`；
  - 复刻 Step 2 选中模板的视觉风格；
  - 确保正文、卡片、截图注释和页脚零违禁词、零外链。

### Step 5：渲染 PNG 并逐张视觉验收
```bash
python "C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py" render --html-dir "E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>\_html" --out-dir "E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>"
```
- `prepare_run.py render` 使用无头 Edge 渲染所有 `0*.html` 为同名的 PNG，并通过 Pillow 校验尺寸必须严格等于 `(1200, 1600)`。
- **必须**逐张读取生成的 6 张 PNG 进行视觉质量检查（无裁切/重叠/溢出/孤字换行）；若有瑕疵立即修改对应 HTML 并重新运行 `render`。

### Step 6：撰写无外链运营文案包
写入 `<输出目录>\发布文案与运营包.md`，必须包含以下板块：
1. 顶部元信息（选用模板 ID 与预览路径、本期实时热点切入、输出目录）
2. `## 一、标题候选`：3 个痛点/干货向标题（均 ≤ 20 字：主推标题 + 备选 A + 备选 B）
3. `## 二、正文文案`：2 版正文（版本 A 主推：痛点切入 + 本周真实情报 + 工具自然露出；版本 B 备选：速览清单风；均满足 80% 干货 + 20% 工具 + 结尾双承接）
4. `## 三、话题标签`：三层结构（核心行业词 + 垂类业务词 + 人群与工具词）
5. `## 四、评论区运营与合规引导话术`：发布后自留置顶互动评论 + 常见评论分批回复模板（严禁网址与触发词）
6. `## 五、合规自检`：模板防重、外链清零、违禁词清零勾选清单
7. `## 六、小红书粉丝群公告模板（仅发群内，勿贴进笔记正文或评论区）`：仅此节可附 `https://besshot.fenglinai.com/` 直达地址

### Step 7：程序化合规校验与永久锁定模板
1. 执行合规扫描：
   ```bash
   python "C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py" check --dir "E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\<YYYY-MM-DD>"
   ```
   - 扫描范围：`发布文案与运营包.md`（至 `## 六、` 前停止）及 `_html/0*.html`（剥离 `<style>`、`src="data:..."` 和 HTML 标签后的纯文本）。
   - 必须输出 `Compliance check passed: 0 banned words and 0 URLs found.` 且退出码为 `0`；若未通过则立即修正并重检。
2. 永久登记已用模板：
   ```bash
   python "C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py" mark-used --template-id <selected.id> --date <YYYY-MM-DD> --angle "<主推标题>"
   ```
   - 写入 `used_templates.json`，并调用 `template_picker.py use <template_id> --product "BESSHot周更-<YYYY-MM-DD>" --cooldown 99 --note "<主推标题>"`。
3. 向用户汇报：本次选用的模板 ID、主推痛点标题、合规检查结果，以及 6 张成品 PNG 与 `发布文案与运营包.md` 路径。

---

## 五、跨 Agent / 跨环境迁移检查清单

1. **运行环境依赖**：
   - Python 3 + `Pillow`（`from PIL import Image`）
   - 无头浏览器：目前 `prepare_run.py` 硬编码 `EDGE_EXE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")`。若迁移到 macOS / Linux 或无 Edge 环境，需将 `EDGE_EXE` 及截图命令替换为本地 Chrome / Chromium / Playwright。
2. **Agent 必备能力**：
   - Shell 命令执行权限（需能访问外网 `besshot.fenglinai.com`）
   - 文件读写权限（读写 `E:\obsidian知识库\1-小红书项目\` 及读取 `prepare_run.py`）
   - **多模态看图能力（Vision）**：必须能查看模板预览图、站点截图和逐张验收 6 张成品 PNG。
3. **可迁移资产包**：
   - `C:\Users\fengl\.gemini\config\sidecars\besshot-weekly-xhs\prepare_run.py`
   - `E:\obsidian知识库\1-小红书项目\raw\index\template_pool.json`
   - `E:\obsidian知识库\1-小红书项目\raw\index\template_picker.py`
   - `E:\obsidian知识库\1-小红书项目\raw\小红书推荐模板集锦\`
   - `E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\used_templates.json`
   - 参考样例：`E:\code\31 BESSHot\xhs-besshot-note\发布文案与运营包.md`、`E:\obsidian知识库\1-小红书项目\成果\BESSHot周更\2026-12-03\发布文案与运营包.md`
