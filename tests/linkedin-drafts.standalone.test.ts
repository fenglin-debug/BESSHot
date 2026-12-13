import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extractCandidates,
  parseScoreResponse,
  renderMarkdownOutput,
  selectTopCandidates,
  type V1DailyReportInput,
} from "../scripts/linkedin-drafts-core.ts";
import { runLinkedInDrafts } from "../scripts/linkedin-drafts.ts";

const SAMPLE_REPORT: V1DailyReportInput = {
  schemaVersion: 1,
  report: {
    date: "2026-12-03",
    generatedAt: "2026-12-03T00:00:00.000Z",
    links: { aihot: "https://besshot.example/daily/2026-12-03" },
    highlights: [
      {
        id: "item-1",
        title: "Ofgem 推进英国 8 小时以上长时储能 Cap-and-Floor 收入底线细则",
        summary: "Ofgem 发布长时储能机制最新时间表，覆盖 8 小时以上资产的最低收益保障与并网要求。",
        source: { id: "ofgem", name: "Ofgem" },
        links: {
          aihot: "https://besshot.example/item/item-1",
          original: "https://ofgem.example/ldes-cap-floor",
        },
      },
    ],
    sections: [
      {
        label: "政策与监管",
        items: [
          {
            id: "item-1",
            title: "Ofgem 推进英国 8 小时以上长时储能 Cap-and-Floor 收入底线细则",
            summary: "Ofgem 发布长时储能机制最新时间表，覆盖 8 小时以上资产的最低收益保障与并网要求，预计首轮窗口面向电网侧项目。",
            source: { id: "ofgem", name: "Ofgem" },
            links: {
              aihot: "https://besshot.example/item/item-1",
              original: "https://ofgem.example/ldes-cap-floor",
            },
          },
        ],
      },
      {
        label: "市场与客户",
        items: [
          {
            id: "item-2",
            title: "欧洲液流电池厂商宣布扩建 500 MWh 电解液与电堆产线",
            summary: "该厂商披露新一轮融资进展，计划在欧洲本地扩产 500 MWh 年产能并锁定高纯钒原料供应。",
            source: { id: "esn", name: "Energy-Storage.News" },
            links: {
              aihot: "https://besshot.example/item/item-2",
              original: "https://esn.example/vrfb-expansion",
            },
          },
          {
            id: "item-3",
            title: "德国 1 小时调频锂电招标单价再创新低",
            summary: "一批 1 小时短时调频锂电项目完成报价。",
            source: { id: "pv", name: "pv magazine" },
            links: {
              aihot: "https://besshot.example/item/item-3",
              original: "https://pv.example/1h-fcr",
            },
          },
        ],
      },
    ],
    flashes: [
      {
        id: "item-4",
        title: "西澳某偏远矿区启动 40 MW / 240 MWh 光储微网替柴发招标",
        source: { id: "re", name: "RenewEconomy" },
        links: {
          aihot: "https://besshot.example/item/item-4",
          original: "https://re.example/wa-mine-microgrid",
        },
        publishedAt: "2026-12-03T00:10:00.000Z",
      },
    ],
  },
};

test("extractCandidates deduplicates highlight + section entries and keeps flashes", () => {
  const candidates = extractCandidates(SAMPLE_REPORT);
  assert.equal(candidates.length, 4);
  assert.equal(candidates[0]!.id, "c1");
  assert.equal(candidates[0]!.isHighlight, true);
  assert.equal(candidates[0]!.section, "政策与监管");
  assert.ok(candidates[0]!.summary.includes("预计首轮窗口面向电网侧项目"));
  assert.equal(candidates[3]!.isFlash, true);
  assert.equal(candidates[3]!.section, "快讯");
});

test("parseScoreResponse clamps dimensions, enforces veto zeroing, and sorts by score + region priority", () => {
  const candidates = extractCandidates(SAMPLE_REPORT);
  const scored = parseScoreResponse(
    {
      scores: [
        {
          id: "c1",
          veto: false,
          region: 3.5, // clamped to 2.0
          customer: 2.0,
          facts: 2.0,
          angle: 2.0,
          engagement: 1.5,
          regionTag: "Europe",
          customerTypes: ["Developer/IPP", "Channel/EPC"],
          contentLine: "line_b_downstream",
          hookIdea: "8+ hour assets need different math.",
          huantaiAngleZh: "英国 8h+ 底价机制直接利好 20 年免补容 LCOS 算账。",
        },
        {
          id: "c2",
          veto: false,
          region: 2.0,
          customer: 2.0,
          facts: 1.5,
          angle: 2.0,
          engagement: 2.0,
          regionTag: "Europe",
          customerTypes: ["Vanadium/Electrolyte Buyer", "VRFB OEM"],
          contentLine: "line_a_upstream",
          hookIdea: "Electrolyte supply is the real bottleneck.",
          huantaiAngleZh: "欧洲液流扩产直接拉动高纯钒与电解液长协需求。",
        },
        {
          id: "c3",
          veto: true,
          vetoReason: "纯 1h 锂电调频低价竞争",
          region: 2.0,
          customer: 0,
          facts: 1.0,
          angle: 0,
          engagement: 0,
          regionTag: "Europe",
          customerTypes: [],
          contentLine: "line_b_downstream",
          hookIdea: "",
          huantaiAngleZh: "",
        },
        {
          id: "c4",
          veto: false,
          region: 2.0,
          customer: 2.0,
          facts: 2.0,
          angle: 2.0,
          engagement: 1.5,
          regionTag: "Australia",
          customerTypes: ["Mining/Industrial Microgrid", "Channel/EPC"],
          contentLine: "line_b_downstream",
          hookIdea: "Diesel vs 45C fire safety.",
          huantaiAngleZh: "西澳矿区高温替柴发场景高度契合全钒液流安全优势。",
        },
      ],
    },
    candidates,
  );

  assert.equal(scored[0]!.totalScore, 9.5);
  assert.equal(scored[2]!.totalScore, 0);
  assert.equal(scored[2]!.veto, true);

  const selected = selectTopCandidates(scored, { minScore: 7, maxDrafts: 2 });
  assert.equal(selected.length, 2);
  // All three non-veto candidates scored 9.5; Europe (c1, c2) outranks Australia (c4) by region priority
  assert.deepEqual(
    selected.map((s) => s.candidate.id),
    ["c1", "c2"],
  );
});

test("renderMarkdownOutput handles zero qualified candidates cleanly without forcing posts", () => {
  const candidates = extractCandidates(SAMPLE_REPORT);
  const scored = parseScoreResponse(
    {
      scores: candidates.map((c) => ({
        id: c.id,
        veto: false,
        region: 1,
        customer: 1,
        facts: 1,
        angle: 1,
        engagement: 1,
        regionTag: "Other",
        customerTypes: ["Developer/IPP"],
        contentLine: "line_b_downstream",
        huantaiAngleZh: "一般相关性",
      })),
    },
    candidates,
  );
  const md = renderMarkdownOutput({
    reportDate: "2026-12-03",
    reportUrl: "https://besshot.example/daily/2026-12-03",
    generatedAtBeijing: "2026-12-03 08:05",
    model: "test-model",
    minScore: 7,
    maxDrafts: 2,
    candidates,
    scored,
    selected: [],
    drafts: [],
  });

  assert.ok(md.includes("无条目达到 ≥ 7 分门槛"));
  assert.ok(md.includes("接近门槛的候选"));
  assert.ok(md.includes("今日全部候选打分总表（共 4 条）"));
});

test("runLinkedInDrafts end-to-end with local mock API + LLM servers, dry-run, and idempotency", async (t) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "besshot-linkedin-"));
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  let llmCallCount = 0;

  const besshotServer = http.createServer((req, res) => {
    if (req.url === "/api/v1/dailies/latest") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SAMPLE_REPORT));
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
            region: 2,
            customer: 2,
            facts: 2,
            angle: 2,
            engagement: 1.5,
            regionTag: "Europe",
            customerTypes: ["Developer/IPP"],
            contentLine: "line_b_downstream",
            hookIdea: "8+ hour storage needs 20-year math.",
            huantaiAngleZh: "英国 8h+ 收入底线机制直接契合全钒液流长寿命优势。",
          },
          {
            id: "c2",
            veto: false,
            vetoReason: "",
            region: 2,
            customer: 2,
            facts: 1.5,
            angle: 2,
            engagement: 1.5,
            regionTag: "Europe",
            customerTypes: ["Vanadium/Electrolyte Buyer", "VRFB OEM"],
            contentLine: "line_a_upstream",
            hookIdea: "Scaling flow batteries starts with electrolyte.",
            huantaiAngleZh: "欧洲液流扩产直接带来高纯钒与电解液合作机会。",
          },
          {
            id: "c3",
            veto: true,
            vetoReason: "1h 短时锂电低价竞标",
            region: 2,
            customer: 0,
            facts: 1,
            angle: 0,
            engagement: 0,
            regionTag: "Europe",
            customerTypes: [],
            contentLine: "line_b_downstream",
            hookIdea: "",
            huantaiAngleZh: "",
          },
          {
            id: "c4",
            veto: false,
            region: 2,
            customer: 2,
            facts: 1.5,
            angle: 1.5,
            engagement: 1,
            regionTag: "Australia",
            customerTypes: ["Mining/Industrial Microgrid"],
            contentLine: "line_b_downstream",
            hookIdea: "Remote mines need non-flammable 6h storage.",
            huantaiAngleZh: "西澳矿区高温替柴发适合液流。",
          },
        ],
      });
    } else {
      const isUpstream = prompt.includes('"contentLine": "line_a_upstream"');
      replyContent = JSON.stringify({
        postEn: isUpstream
          ? "Scaling VRFB deployments in Europe starts long before stack assembly.\n\nA European flow battery maker just outlined a 500 MWh expansion plan.\n\n→ High-purity vanadium feedstock consistency drives stack life.\n\nAre VRFB OEMs locking multi-year electrolyte supply yet?\n\n#LDES #VanadiumFlowBattery #EnergyStorage"
          : "Ofgem's 8+ hour Cap-and-Floor timeline changes European storage math.\n\nRevenue floors for multi-hour assets shift focus from upfront CAPEX to 20-year LCOS.\n\n→ Zero thermal runaway lowers permitting friction.\n\nWhat is the bigger hurdle in your 8h models: CAPEX or bankability?\n\n#LDES #EuropeanEnergy #EnergyStorage",
        firstCommentEn: isUpstream
          ? "Source via Energy-Storage.News: https://esn.example/vrfb-expansion"
          : "Source via Ofgem: https://ofgem.example/ldes-cap-floor",
        whyItWorksZh: isUpstream ? "精准触达欧洲电堆与电解液采购决策人。" : "直击欧洲长时开发商 20 年收益建模痛点。",
        followUpTipZh: "有人评论后先请教对方项目时长或纯度指标要求，再自然介绍全产业链交付经验。",
      });
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: replyContent } }] }));
  });

  await new Promise<void>((resolve) => besshotServer.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => llmServer.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    besshotServer.close();
    llmServer.close();
  });

  const besshotPort = (besshotServer.address() as { port: number }).port;
  const llmPort = (llmServer.address() as { port: number }).port;
  const base = `http://127.0.0.1:${besshotPort}`;
  const llmBaseUrl = `http://127.0.0.1:${llmPort}/v1`;
  const fixedNow = new Date("2026-12-03T00:05:00.000Z");

  // 1. Dry-run & dump-json: zero LLM calls, no file written
  const dryOutcome = await runLinkedInDrafts({
    base,
    outDir: tempDir,
    dryRun: true,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(dryOutcome.status, "dry-run");
  assert.equal(dryOutcome.candidateCount, 4);
  assert.equal(llmCallCount, 0);

  let dumpedText = "";
  const dumpOutcome = await runLinkedInDrafts({
    base,
    outDir: tempDir,
    dumpJson: true,
    now: fixedNow,
    log: (line) => {
      dumpedText += line;
    },
  });
  assert.equal(dumpOutcome.status, "dumped-json");
  assert.equal(dumpOutcome.candidateCount, 4);
  assert.equal(llmCallCount, 0);
  const dumped = JSON.parse(dumpedText) as {
    reportDate: string;
    outputPath: string;
    alreadyExists: boolean;
    candidateCount: number;
    candidates: Array<{ id: string }>;
  };
  assert.equal(dumped.reportDate, "2026-12-03");
  assert.equal(dumped.alreadyExists, false);
  assert.equal(dumped.candidateCount, 4);
  assert.equal(dumped.candidates[0]!.id, "c1");

  // 2. Full run: 1 scoring call + 2 writing calls = 3 LLM calls
  const written = await runLinkedInDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    minScore: 7,
    maxDrafts: 2,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(written.status, "written");
  assert.equal(written.selectedCount, 2);
  assert.equal(llmCallCount, 3);

  const outputText = readFileSync(path.join(tempDir, "2026-12-03.md"), "utf8");
  assert.ok(outputText.includes("生成时间（北京时间）**：2026-12-03 08:05"));
  assert.ok(outputText.includes("Ofgem's 8+ hour Cap-and-Floor timeline"));
  assert.ok(outputText.includes("Scaling VRFB deployments in Europe"));
  assert.ok(outputText.includes("Source via Ofgem: https://ofgem.example/ldes-cap-floor"));
  assert.ok(outputText.includes("⛔ 1h 短时锂电低价竞标"));

  // 3. Re-run without --force: skips LLM calls
  const skipped = await runLinkedInDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    now: fixedNow,
    log: () => {},
  });
  assert.equal(skipped.status, "skipped-existing");
  assert.equal(llmCallCount, 3);

  // 4. Re-run with --force: regenerates
  const forced = await runLinkedInDrafts({
    base,
    outDir: tempDir,
    llmBaseUrl,
    apiKey: "test-key",
    model: "mock-model",
    force: true,
    now: fixedNow,
    log: () => {},
  });
  assert.equal(forced.status, "written");
  assert.equal(llmCallCount, 6);
});
