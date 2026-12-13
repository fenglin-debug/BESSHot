import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extractRecentContextCandidates,
  extractWechatDailyCandidates,
  getBeijingWeekday,
  parseWechatScoreResponse,
  pickWechatPrimaryAndBriefs,
  resolveWechatMode,
  type V1DailyReportInput,
  type V1HotTopicsInput,
  type V1ItemsInput,
  type V1WeeklyReportInput,
} from "../scripts/wechat-drafts-core.ts";
import { runWechatDrafts } from "../scripts/wechat-drafts.ts";

const SAMPLE_DAILY: V1DailyReportInput = {
  schemaVersion: 1,
  report: {
    date: "2026-12-03", // Thursday
    generatedAt: "2026-12-03T00:00:00.000Z",
    links: { aihot: "https://besshot.example/daily/2026-12-03" },
    highlights: [
      {
        id: "item-1",
        title: "Ofgem 批准并网承诺费，英国 BESS 项目须按每 MW 3,000 英镑缴费留队",
        summary: "Ofgem 批准 CMP470 并网改革，英国储能项目需缴纳 3,000 英镑/MW 承诺费方可留在并网队列。",
        source: { id: "ess", name: "ESS News" },
        links: {
          aihot: "https://besshot.example/items/item-1",
          original: "https://ess.example/uk-cmp470",
        },
      },
    ],
    sections: [
      {
        label: "政策与监管",
        items: [
          {
            id: "item-1",
            title: "Ofgem 批准并网承诺费，英国 BESS 项目须按每 MW 3,000 英镑缴费留队",
            summary: "Ofgem 批准 CMP470 并网改革，英国储能项目需缴纳 3,000 英镑/MW 承诺费方可留在并网队列，并网投运后可退还。",
            source: { id: "ess", name: "ESS News" },
            links: {
              aihot: "https://besshot.example/items/item-1",
              original: "https://ess.example/uk-cmp470",
            },
          },
        ],
      },
      {
        label: "招标与拍卖",
        items: [
          {
            id: "item-2",
            title: "澳大利亚 CIS 第 9 轮授标 1.6 GW / 6.5 GWh 储能项目",
            summary: "澳洲联邦政府公布 CIS 第 9 轮授标结果，平均储能时长超过 4 小时。",
            source: { id: "re", name: "RenewEconomy" },
            links: {
              aihot: "https://besshot.example/items/item-2",
              original: "https://re.example/au-cis-9",
            },
          },
        ],
      },
      {
        label: "市场与客户",
        items: [
          {
            id: "item-3",
            title: "某欧洲行业展会公布明年参展早鸟优惠",
            summary: "例行展会招商通知。",
            source: { id: "expo", name: "ExpoPR" },
            links: {
              aihot: "https://besshot.example/items/item-3",
              original: "https://expo.example/early-bird",
            },
          },
        ],
      },
    ],
    flashes: [
      {
        id: "item-4",
        title: "德国四大 TSO 单日批复 12.4 GW 大型储能并网资格",
        source: { id: "ess", name: "ESS News" },
        links: {
          aihot: "https://besshot.example/items/item-4",
          original: "https://ess.example/de-tso-12gw",
        },
        publishedAt: "2026-12-03T00:10:00.000Z",
      },
    ],
  },
};

const SAMPLE_HOT: V1HotTopicsInput = {
  schemaVersion: 1,
  count: 1,
  items: [
    {
      rank: 2,
      id: "hot-1",
      title: "德国四大 TSO 单日批复 12.4 GW 大型储能并网资格",
      source: { name: "ESS News" },
      links: {
        aihot: "https://besshot.example/items/item-4",
        original: "https://ess.example/de-tso-12gw",
        story: "https://besshot.example/stories/de-grid",
      },
      sourceCount: 4,
      signalCount: 2,
      sourceNames: ["ESS News", "Energy-Storage.News", "pv magazine", "Clean Energy Wire"],
      latestAt: "2026-12-03T00:10:00.000Z",
    },
  ],
};

const SAMPLE_ITEMS_7D: V1ItemsInput = {
  schemaVersion: 1,
  items: [
    {
      id: "item-1",
      title: "Ofgem 批准并网承诺费，英国 BESS 项目须按每 MW 3,000 英镑缴费留队",
      summary: "重复条目应被去重排除。",
      category: "policy",
      selected: true,
      source: { name: "ESS News" },
      links: {
        aihot: "https://besshot.example/items/item-1",
        original: "https://ess.example/uk-cmp470",
      },
    },
    {
      id: "hist-1",
      title: "意大利 Terna 公布 MACSE 第二轮 16 GWh 拍卖前置时间表",
      summary: "意大利电网运营商明确第二轮长时储能拍卖的准入与交付节点。",
      reason: "欧洲长时拍卖重要政策窗口",
      category: "tenders",
      selected: true,
      source: { name: "ESS News" },
      links: {
        aihot: "https://besshot.example/items/hist-1",
        original: "https://ess.example/it-macse-2",
      },
    },
    {
      id: "hist-2",
      title: "美国 PJM 并网改革推进，数据中心与储能共址审查提速",
      summary: "针对高负荷园区与大型储能项目推出快速通道。",
      reason: "北美大储并网拥堵改善信号",
      category: "projects",
      selected: true,
      source: { name: "Utility Dive" },
      links: {
        aihot: "https://besshot.example/items/hist-2",
        original: "https://ud.example/pjm-fast-track",
      },
    },
  ],
};

const SAMPLE_WEEKLY: V1WeeklyReportInput = {
  schemaVersion: 1,
  report: {
    week: "2026-W49",
    generatedAt: "2026-11-30T02:00:00.000Z",
    links: { aihot: "https://besshot.example/weekly/2026-W49" },
    headline: "欧洲清理并网队列，澳洲长时招标落地 6.5 GWh",
    overview: "本周欧洲与澳洲同步推进并网门槛升级与长时采购。",
    sections: [
      {
        label: "政策与监管",
        summary: "欧洲电网加大对投机并网占位项目的资金筛选。",
        items: [
          {
            title: "英国批准 CMP470 并网承诺费",
            summary: "每 MW 3,000 英镑承诺费生效。",
            source: { name: "ESS News" },
            links: { aihot: "https://besshot.example/items/item-1", original: "https://ess.example/uk-cmp470" },
          },
        ],
      },
    ],
  },
};

test("extractWechatDailyCandidates deduplicates and attaches 48h hot topic rank", () => {
  const candidates = extractWechatDailyCandidates(SAMPLE_DAILY, SAMPLE_HOT);
  assert.equal(candidates.length, 4);
  assert.equal(candidates[0]!.id, "c1");
  assert.equal(candidates[0]!.isHighlight, true);
  assert.equal(candidates[0]!.section, "政策与监管");
  assert.ok(candidates[0]!.summary.includes("并网投运后可退还"));
  assert.equal(candidates[3]!.hotRank, 2);
  assert.equal(candidates[3]!.hotSourceCount, 4);
  assert.equal(candidates[3]!.storyUrl, "https://besshot.example/stories/de-grid");

  const context = extractRecentContextCandidates(SAMPLE_ITEMS_7D, candidates);
  assert.equal(context.length, 2);
  assert.equal(context[0]!.id, "r1");
  assert.equal(context[0]!.section, "招标与拍卖");
  assert.equal(context[1]!.id, "r2");
  assert.equal(context[1]!.section, "项目与并网");
});

test("getBeijingWeekday and resolveWechatMode route deterministically from YYYY-MM-DD", () => {
  assert.equal(getBeijingWeekday("2026-11-30"), 1); // Monday
  assert.equal(getBeijingWeekday("2026-12-03"), 4); // Thursday
  assert.equal(getBeijingWeekday("2026-12-05"), 6); // Saturday

  assert.equal(
    resolveWechatMode({ reportDate: "2026-11-30", requestedMode: "auto", hasWeekly: true }).mode,
    "weekly",
  );
  assert.equal(
    resolveWechatMode({ reportDate: "2026-11-30", requestedMode: "auto", hasWeekly: false }).mode,
    "daily",
  );
  assert.equal(
    resolveWechatMode({ reportDate: "2026-12-05", requestedMode: "auto", hasWeekly: true }).mode,
    "topic",
  );
  assert.equal(
    resolveWechatMode({ reportDate: "2026-12-03", requestedMode: "auto", hasWeekly: true }).mode,
    "daily",
  );
  assert.equal(
    resolveWechatMode({ reportDate: "2026-12-03", requestedMode: "weekly", hasWeekly: true }).mode,
    "weekly",
  );
});

test("parseWechatScoreResponse clamps dimensions, enforces veto zeroing, and ranks with hotRank tie-breaker", () => {
  const candidates = extractWechatDailyCandidates(SAMPLE_DAILY, SAMPLE_HOT);
  const scored = parseWechatScoreResponse(
    {
      scores: [
        {
          id: "c1",
          veto: false,
          marketValue: 4.0, // clamped to 2.0
          decisionRelevance: 2.0,
          factDensity: 2.0,
          insightDepth: 1.5,
          wechatVirality: 1.5,
          articleType: "T1_policy",
          regionTag: "Europe",
          hookIdea: "每 MW 先交 3000 镑，英国开始清退僵尸项目",
          ipAngleZh: "并网费提高会倒逼中国出海开发商重构英国拿单节奏。",
          ldesAngle: "",
        },
        {
          id: "c2",
          veto: false,
          marketValue: 2.0,
          decisionRelevance: 1.5,
          factDensity: 2.0,
          insightDepth: 1.5,
          wechatVirality: 1.5,
          articleType: "T2_tender",
          regionTag: "Australia",
          hookIdea: "澳洲 6.5 GWh 招标落地，4 小时以上成主流",
          ipAngleZh: "澳洲 CIS 第 9 轮数据反映大储时长向 4h+ 倾斜。",
          ldesAngle: "4h+ 长时招标趋势自然切入全生命周期衰减",
        },
        {
          id: "c3",
          veto: true,
          vetoReason: "展会招商软文",
          marketValue: 2.0,
          decisionRelevance: 2.0,
          factDensity: 0,
          insightDepth: 0,
          wechatVirality: 0,
          articleType: "T4_supply_chain",
          regionTag: "Europe",
          ipAngleZh: "",
        },
        {
          id: "c4",
          veto: false,
          marketValue: 2.0,
          decisionRelevance: 2.0,
          factDensity: 2.0,
          insightDepth: 1.5,
          wechatVirality: 1.5,
          articleType: "T3_project",
          regionTag: "Europe",
          hookIdea: "单日批复 12.4 GW，德国大储并网闸门打开",
          ipAngleZh: "德国四大 TSO 批量批复并网，揭示高负荷区域配储新需求。",
          ldesAngle: "无",
        },
      ],
    },
    candidates,
  );

  assert.equal(scored[0]!.totalScore, 9.0);
  assert.equal(scored[0]!.ldesAngle, null);
  assert.equal(scored[1]!.totalScore, 8.5);
  assert.ok(scored[1]!.ldesAngle?.includes("4h+"));
  assert.equal(scored[2]!.totalScore, 0);
  assert.equal(scored[2]!.veto, true);
  assert.equal(scored[3]!.totalScore, 9.0);
  assert.equal(scored[3]!.ldesAngle, null);

  const { primary, briefs } = pickWechatPrimaryAndBriefs(scored, { minScore: 6.5, maxBriefs: 4 });
  assert.ok(primary);
  // c1 and c4 tied at 9.0; c4 wins because it has hotRank=2 while c1 has hotRank=null
  assert.equal(primary.candidate.id, "c4");
  assert.deepEqual(
    briefs.map((b) => b.candidate.id),
    ["c1", "c2"],
  );
});

test("runWechatDrafts end-to-end covers daily, quiet-day fallback, weekly mode, idempotency, and WeCom valve", async (t) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "besshot-wechat-"));
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  let llmCallCount = 0;
  let forceQuietScores = false;
  let wecomCalls = 0;
  let lastWecomMarkdown = "";
  let serveMondayReport = false;

  const besshotServer = http.createServer((req, res) => {
    if (req.url === "/api/v1/dailies/latest") {
      const payload: V1DailyReportInput = serveMondayReport
        ? {
            ...SAMPLE_DAILY,
            report: { ...SAMPLE_DAILY.report!, date: "2026-11-30" },
          }
        : SAMPLE_DAILY;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.url === "/api/v1/hot-topics") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SAMPLE_HOT));
      return;
    }
    if (req.url?.startsWith("/api/v1/items")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SAMPLE_ITEMS_7D));
      return;
    }
    if (req.url === "/api/v1/weeklies/latest") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SAMPLE_WEEKLY));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  const llmServer = http.createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: Array<{ content: string }>;
    };
    llmCallCount += 1;
    const prompt = body.messages[0]!.content;

    let replyContent: string;
    if (prompt.includes("五维 10 分制打分标准")) {
      replyContent = JSON.stringify({
        scores: [
          {
            id: "c1",
            veto: false,
            vetoReason: "",
            marketValue: forceQuietScores ? 1.0 : 2.0,
            decisionRelevance: forceQuietScores ? 1.0 : 2.0,
            factDensity: forceQuietScores ? 1.0 : 2.0,
            insightDepth: 1.5,
            wechatVirality: 1.5,
            articleType: "T1_policy",
            regionTag: "Europe",
            hookIdea: "英国电网开始向排队项目收取承诺费",
            ipAngleZh: "英国并网队列规则改写出海开发节奏。",
            ldesAngle: "",
          },
          {
            id: "c2",
            veto: false,
            vetoReason: "",
            marketValue: forceQuietScores ? 1.0 : 2.0,
            decisionRelevance: 1.5,
            factDensity: 1.5,
            insightDepth: 1.0,
            wechatVirality: 1.0,
            articleType: "T2_tender",
            regionTag: "Australia",
            hookIdea: "澳洲 CIS 第 9 轮授标 6.5 GWh",
            ipAngleZh: "澳洲长时招标进入常态化兑现阶段。",
            ldesAngle: "",
          },
          {
            id: "c3",
            veto: true,
            vetoReason: "展会促销软文",
            marketValue: 0.5,
            decisionRelevance: 0,
            factDensity: 0,
            insightDepth: 0,
            wechatVirality: 0,
            articleType: "T4_supply_chain",
            regionTag: "Europe",
            ipAngleZh: "",
          },
          {
            id: "c4",
            veto: false,
            vetoReason: "",
            marketValue: forceQuietScores ? 1.0 : 2.0,
            decisionRelevance: forceQuietScores ? 1.0 : 2.0,
            factDensity: forceQuietScores ? 1.0 : 2.0,
            insightDepth: 1.5,
            wechatVirality: forceQuietScores ? 1.0 : 2.0,
            articleType: "T3_project",
            regionTag: "Europe",
            hookIdea: "德国单日批复 12.4 GW 大储并网",
            ipAngleZh: "德国电网一次放行 12.4 GW 储能与数据中心负荷。",
            ldesAngle: "",
          },
        ],
      });
    } else if (prompt.includes("今日主写新闻")) {
      replyContent = JSON.stringify({
        articleType: "T3_project",
        titles: [
          { style: "数字冲击型", title: "单日批复 12.4 GW！德国大储与数据中心并网闸门突然打开" },
          { style: "利害反常识型", title: "别只盯着投标价格了，德国 12.4 GW 并网批复透出的真正信号" },
          { style: "实操清单型", title: "德国 TSO 单日放行 35 个大储项目：出海 BD 该盯哪三类业主？" },
        ],
        wechatDigest: "德国四大 TSO 单日批复 12.4 GW 储能并网，欧洲负荷中心配储规则正在重写。",
        coverHeadline: "德国单日批复 12.4 GW",
        coverVisualTip: "德国电网地图叠加 12.4 GW 大字",
        bodyMarkdown:
          "### 一、12.4 GW 并网许可背后，德国买家结构变了\n\n德国四大输电系统运营商单日批复 12.4 GW 大型储能并网资格。\n\n> **【风林手记 · 人工观点位】**\n> （此处留给风林补充 1–2 句一线客户/项目体感，参考方向见文末审改清单）",
        humanNotePrompts: [
          "结合你最近接触的欧洲 EPC/开发商，补充一句德国并网排队实际周期的体感。",
          "对比澳洲与德国负荷中心旁大型储能的审批关注点差异。",
        ],
        factCheckList: ["核对原文中 12.4 GW 对应的项目数量与首批并网年份"],
        discussionQuestion: "你在跑欧洲项目时，目前卡住落地最久的是并网还是消防审批？",
        tags: ["储能出海", "欧洲储能", "德国大储"],
      });
    } else {
      const isWeekly = prompt.includes("当前为周一");
      replyContent = JSON.stringify({
        articleType: isWeekly ? "T5_weekly_recap" : "T6_topic_deep_dive",
        titles: [
          {
            style: isWeekly ? "复盘收藏型" : "专题深潜型",
            title: isWeekly ? "一周海外储能风向标：欧洲清退僵尸队列，澳洲落地 6.5 GWh" : "7 天海外大储合辑：并网队列收紧后谁在拿单？",
          },
        ],
        wechatDigest: isWeekly ? "本周欧澳美储能核心规则与招标出清一览。" : "从近 7 天海外动态看并网门槛升级。",
        coverHeadline: isWeekly ? "本周海外储能风向标" : "并网收紧后的新机会",
        coverVisualTip: "全球主要储能市场板块对比图",
        bodyMarkdown:
          (isWeekly ? "### 一、本周主线：门槛提高与长时落地\n\n" : "### 一、专题主线：近 7 天海外并网规则变化\n\n") +
          "结合 BESSHot 近一周追踪的一手信源梳理。\n\n> **【风林手记 · 人工观点位】**\n> （此处留给风林补充 1–2 句一线客户/项目体感，参考方向见文末审改清单）",
        humanNotePrompts: ["补一句本周被客户问到最多的问题。"],
        factCheckList: ["核对本周各区域关键项目规模与来源机构名"],
        discussionQuestion: "这周海外哪条动态对你的业务影响最大？",
        tags: ["储能出海", "海外储能"],
      });
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: replyContent } }] }));
  });

  const wecomServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      markdown?: { content?: string };
    };
    wecomCalls += 1;
    lastWecomMarkdown = parsed.markdown?.content ?? "";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ errcode: 0, errmsg: "ok" }));
  });

  await new Promise<void>((resolve) => besshotServer.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => llmServer.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => wecomServer.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    besshotServer.close();
    llmServer.close();
    wecomServer.close();
  });

  const base = `http://127.0.0.1:${(besshotServer.address() as { port: number }).port}`;
  const llmBaseUrl = `http://127.0.0.1:${(llmServer.address() as { port: number }).port}/v1`;
  const wecomWebhookUrl = `http://127.0.0.1:${(wecomServer.address() as { port: number }).port}/send`;
  const fixedNow = new Date("2026-12-03T00:10:00.000Z");

  // 1. Dry-run & dump-json make 0 LLM calls
  const dryOutcome = await runWechatDrafts({
    base,
    outDir: tempDir,
    dryRun: true,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(dryOutcome.status, "dry-run");
  assert.equal(dryOutcome.resolvedMode, "daily");
  assert.equal(dryOutcome.candidateCount, 4);
  assert.equal(llmCallCount, 0);

  let dumpedText = "";
  const dumpOutcome = await runWechatDrafts({
    base,
    outDir: tempDir,
    dumpJson: true,
    now: fixedNow,
    log: (line) => {
      dumpedText += line;
    },
  });
  assert.equal(dumpOutcome.status, "dumped-json");
  assert.equal(llmCallCount, 0);
  const dumped = JSON.parse(dumpedText) as {
    reportDate: string;
    resolvedMode: string;
    dailyCandidateCount: number;
    recentContextCount: number;
  };
  assert.equal(dumped.reportDate, "2026-12-03");
  assert.equal(dumped.resolvedMode, "daily");
  assert.equal(dumped.dailyCandidateCount, 4);
  assert.equal(dumped.recentContextCount, 2);

  // 2. Daily run: 1 score + 1 single write = 2 LLM calls; WeCom disabled by default
  const written = await runWechatDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    wecomWebhookUrl,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(written.status, "written");
  assert.equal(written.resolvedMode, "daily");
  assert.equal(written.fallbackUsed, false);
  assert.equal(written.draftGenerated, true);
  assert.equal(llmCallCount, 2);
  assert.equal(wecomCalls, 0);

  const dailyMd = readFileSync(path.join(tempDir, "2026-12-03.md"), "utf8");
  assert.ok(dailyMd.includes("生成时间（北京时间）**：2026-12-03 08:10"));
  assert.ok(dailyMd.includes("单日批复 12.4 GW！德国大储与数据中心并网闸门突然打开"));
  assert.ok(dailyMd.includes("【风林手记 · 人工观点位】"));
  assert.ok(dailyMd.includes("今日海外储能 30 秒速览"));
  assert.ok(dailyMd.includes("⛔ 展会促销软文"));

  // 3. Re-run without --force: skips LLM
  const skipped = await runWechatDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    now: fixedNow,
    log: () => {},
  });
  assert.equal(skipped.status, "skipped-existing");
  assert.equal(llmCallCount, 2);

  // 4. Quiet-day fallback with --force: all scores < 6.5 -> falls back to T6 topic mode & sends WeCom when enabled
  forceQuietScores = true;
  const fallbackRun = await runWechatDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    minScore: 6.5,
    force: true,
    notifyWecom: true,
    wecomWebhookUrl,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(fallbackRun.status, "written");
  assert.equal(fallbackRun.resolvedMode, "topic");
  assert.equal(fallbackRun.fallbackUsed, true);
  assert.equal(fallbackRun.draftGenerated, true);
  assert.equal(llmCallCount, 4); // +1 score +1 roundup write
  assert.equal(wecomCalls, 1);
  assert.ok(lastWecomMarkdown.includes("「风林手记」公众号今日选题（2026-12-03）"));

  // 5. Quiet day with fallbackToTopic=false: writes scorecard without forcing a draft
  const noFallbackRun = await runWechatDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    minScore: 6.5,
    fallbackToTopic: false,
    force: true,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(noFallbackRun.status, "written");
  assert.equal(noFallbackRun.resolvedMode, "daily");
  assert.equal(noFallbackRun.draftGenerated, false);
  assert.equal(llmCallCount, 5); // +1 score only
  const noFallbackMd = readFileSync(path.join(tempDir, "2026-12-03.md"), "utf8");
  assert.ok(noFallbackMd.includes("未强行生成低质量水文"));

  // 6. Monday auto mode -> weekly T5 recap
  forceQuietScores = false;
  serveMondayReport = true;
  const mondayRun = await runWechatDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    now: new Date("2026-11-30T02:15:00.000Z"),
    log: () => {},
  });
  assert.equal(mondayRun.status, "written");
  assert.equal(mondayRun.resolvedMode, "weekly");
  assert.equal(mondayRun.draftGenerated, true);
  assert.equal(llmCallCount, 6); // 1 roundup write directly
  const mondayMd = readFileSync(path.join(tempDir, "2026-11-30.md"), "utf8");
  assert.ok(mondayMd.includes("一周风向标 · 周度复盘"));
  assert.ok(mondayMd.includes("周报 2026-W49"));
});
