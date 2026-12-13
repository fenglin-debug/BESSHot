/// <reference lib="dom" />
// A topic page tells search engines it is a collection at its own address. It must not claim a list
// the page does not show, and a list it shows keeps its order and links to event pages only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTags } from "@aihot/backend/editorial/vocabulary";
import { findTopic, tagTopics } from "@aihot/backend/publication/topics";
import { siteUrl, topicLd } from "../apps/web/app/lib/seo.ts";

const topic = {
  locale: "zh" as const,
  path: "/topics/tutorials",
  name: "教程实践 最新动态",
  description: "值得阅读的教程与实践。",
  dateModified: "2026-10-02T08:00:00.000Z",
  lists: [] as Array<{ name: string; entries: Array<{ title: string; href: string | null }> }>,
};

test("a topic page is a collection at its own address", () => {
  const json = topicLd(topic);
  assert.equal(json["@type"], "CollectionPage");
  assert.equal(json.url, `${siteUrl()}/topics/tutorials`);
  assert.equal(json.dateModified, topic.dateModified);
  // Without a list it makes no empty claim.
  assert.equal("mainEntity" in json, false);
  assert.equal("mainEntity" in topicLd({ ...topic, lists: [{ name: "大事记", entries: [] }] }), false);
});

test("a list the page shows keeps its ordered entry names and public story links", () => {
  const json = topicLd({ ...topic, lists: [{ name: "大事记", entries: [
    { title: "正式发布", href: "/story/model-release" },
    { title: "历史节点", href: null },
  ] }] });
  const list = json.mainEntity as { numberOfItems: number; itemListElement: unknown[] };
  assert.equal(list.numberOfItems, 2);
  assert.deepEqual(list.itemListElement, [
    { "@type": "ListItem", position: 1, name: "正式发布", url: `${siteUrl()}/story/model-release` },
    { "@type": "ListItem", position: 2, name: "历史节点" },
  ]);
});

test("generic tags keep site-wide filter links while matching topic tags link directly", () => {
  assert.deepEqual(
    tagTopics(["光储", "独立储能", "容量市场", "并网", "长时储能", "CATL", "政策监管"]),
    {
      "并网": "interconnection",
      "长时储能": "ldes",
      CATL: "catl",
      "政策监管": "policy",
    },
  );
  assert.deepEqual(
    tagTopics(["欧洲", "英国", "美国", "中东", "澳大利亚", "中国", "东南亚", "拉美"]),
    {
      "欧洲": "europe",
      "美国": "usa",
      "中东": "middle-east",
      "澳大利亚": "australia",
    },
  );
});

test("regional topics bind to real regional tags and stay distinct from technical tags", () => {
  assert.deepEqual(findTopic("europe")?.tags, ["欧洲", "英国"]);
  assert.deepEqual(findTopic("usa")?.tags, ["美国"]);
  assert.deepEqual(findTopic("middle-east")?.tags, ["中东"]);
  assert.deepEqual(findTopic("australia")?.tags, ["澳大利亚"]);
  assert.deepEqual(findTopic("interconnection")?.tags, ["并网"]);
});

test("normalizeTags accepts regional tags, normalizes aliases without conflating UK/EU or Canada/US, and preserves regions under the six-tag cap", () => {
  assert.deepEqual(normalizeTags(["政策监管", "UK", "并网"]), ["政策监管", "英国", "并网"]);
  assert.deepEqual(normalizeTags(["政策监管", "德国", "EU"]), ["政策监管", "欧洲"]);
  assert.deepEqual(normalizeTags(["项目进展", "Texas", "并网"]), ["项目进展", "美国", "并网"]);
  assert.deepEqual(normalizeTags(["招标采购", "沙特", "UAE"]), ["招标采购", "中东"]);
  assert.deepEqual(normalizeTags(["项目进展", "澳洲", "光储"]), ["项目进展", "澳大利亚", "光储"]);
  // North America is a canonical region, while Canada/Global must not be guessed into US.
  assert.deepEqual(normalizeTags(["政策监管", "北美", "Canada", "全球"]), ["政策监管", "北美"]);
  // Cross-border tags survive alongside the category tag even when > 6 tags are supplied.
  assert.deepEqual(
    normalizeTags(["项目进展", "并网", "光储", "独立储能", "系统集成", "电芯", "英国", "欧洲"]),
    ["项目进展", "并网", "光储", "独立储能", "英国", "欧洲"],
  );
});
