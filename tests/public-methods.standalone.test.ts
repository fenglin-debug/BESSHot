// Rejected public methods have one protocol response, even when their body cannot be parsed.
// Failure modes: body parsing masks 405, CORS is missing on the error, and TRACE falls into 404.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
after(() => app.close());

test("public read-only endpoints reject methods before interpreting their bodies", async () => {
  for (const url of ["/api/v1", "/api/v1/items"]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "TRACE"] as const) {
      for (const contentType of ["application/json", "application/octet-stream"]) {
        // Fastify and the injector accept TRACE at runtime; light-my-request omits it from its type.
        const res = await app.inject({ method: method as InjectOptions["method"], url, headers: { "content-type": contentType }, payload: "{" });
        assert.equal(res.statusCode, 405, `${method} ${url} ${contentType}`);
        assert.equal(res.json().code, "method_not_allowed");
        assert.equal(res.headers["access-control-allow-origin"], "*");
        assert.equal(res.headers.allow, "GET, HEAD, OPTIONS");
        assert.equal(res.headers["cache-control"], "no-store");
      }
    }
  }
});

test("site feed endpoints reject invalid region filter values with 400", async () => {
  for (const base of ["/api/site/timeline", "/api/site/pool", "/api/site/groups/any-fact/reports"]) {
    for (const bad of ["mars", "", "__proto__", "EUROPE", "oceania", "澳洲", "南美", "东南亚", "全球"]) {
      const res = await app.inject({ method: "GET", url: `${base}?region=${encodeURIComponent(bad)}` });
      assert.equal(res.statusCode, 400, `${base}?region=${bad}`);
      assert.equal(res.json().code, "invalid_request", `${base}?region=${bad}`);
      assert.equal(res.json().detail, "invalid region", `${base}?region=${bad}`);
    }
  }
});


test("retired AI assistant module has no public API or discovery routes", async () => {
  const redirect = await app.inject("/agent");
  assert.equal(redirect.statusCode, 301);
  assert.equal(redirect.headers.location, "/");
  for (const path of ["/api/mcp", "/api/v1/agent", "/api/v1/agent/projects", "/llms.txt", "/openapi-v1.json"]) {
    assert.equal((await app.inject(path)).statusCode, 404, path);
  }
});

test("about avatar and both packed QR images are served with the correct media type", async () => {
  for (const file of ["avatar.jpg", "qr-wechat.jpg", "qr-feishu-50cb1de0.png"]) {
    const response = await app.inject(`/contact/${file}`);
    assert.equal(response.statusCode, 200, file);
    assert.match(String(response.headers["content-type"]), file.endsWith(".png") ? /^image\/png/ : /^image\/jpeg/);
    assert.ok(response.rawPayload.length > 1000, file);
  }
});
