// Rejected public methods have one protocol response, even when their body cannot be parsed.
// Failure modes: body parsing masks 405, CORS is missing on the error, and TRACE falls into 404.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
after(() => app.close());

test("public read-only endpoints reject methods before interpreting their bodies", async () => {
  for (const url of ["/api/v1", "/api/v1/items", "/openapi-v1.json"]) {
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
    for (const bad of ["mars", "", "__proto__", "EUROPE"]) {
      const res = await app.inject({ method: "GET", url: `${base}?region=${encodeURIComponent(bad)}` });
      assert.equal(res.statusCode, 400, `${base}?region=${bad}`);
      assert.equal(res.json().code, "invalid_request", `${base}?region=${bad}`);
      assert.equal(res.json().detail, "invalid region", `${base}?region=${bad}`);
    }
  }
});
