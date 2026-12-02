// Credentialed provider requests stop at a cross-origin or HTTPS-downgrade redirect.
// Ordinary news links still follow a redirect onto another host.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";

process.env.ALLOW_PRIVATE_NETWORK_FETCH = "true";
const { guardedFetch, credentialedRedirectProblem } = await import("@aihot/backend/lib/http-fetch");

interface Hit { url: string; authorization: string; body: string }

function listen(onHit: (hit: Hit, res: import("node:http").ServerResponse) => void): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => onHit({ url: req.url ?? "/", authorization: String(req.headers.authorization ?? ""), body: Buffer.concat(chunks).toString("utf8") }, res));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as { port: number };
    resolve({ server, base: `http://127.0.0.1:${port}` });
  }));
}

const aHits: Hit[] = [];
const bHits: Hit[] = [];
const a = await listen((hit, res) => {
  aHits.push(hit);
  if (hit.url.startsWith("/cross")) {
    res.writeHead(302, { location: `${b.base}/landed` });
    return res.end();
  }
  if (hit.url.startsWith("/same")) {
    res.writeHead(302, { location: "/landed" });
    return res.end();
  }
  if (hit.url.startsWith("/plain")) {
    res.writeHead(302, { location: `${b.base}/story` });
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("landed");
});
const b = await listen((hit, res) => {
  bHits.push(hit);
  res.writeHead(200, { "content-type": "text/plain" });
  res.end(hit.url.startsWith("/story") ? "news" : "stolen");
});

after(async () => {
  a.server.closeAllConnections();
  b.server.closeAllConnections();
  await Promise.all([a, b].map((item) => new Promise<void>((resolve) => item.server.close(() => resolve()))));
});

test("credentialed redirects: same origin keeps the secret, cross origin and downgrade do not", async () => {
  assert.equal(credentialedRedirectProblem(new URL("https://api.example/v1"), new URL("http://api.example/v1")), "downgrade");
  assert.equal(credentialedRedirectProblem(new URL("https://api.example/v1"), new URL("https://api.example:8443/v1")), "cross-origin");
  assert.equal(credentialedRedirectProblem(new URL("https://api.example/v1"), new URL("https://evil.example/v1")), "cross-origin");
  assert.equal(credentialedRedirectProblem(new URL("https://api.example/v1"), new URL("https://api.example/v2")), null);
  assert.equal(credentialedRedirectProblem(new URL("https://api.example/v1"), new URL("https://api.example:443/v2")), null);

  const news = await guardedFetch(`${a.base}/plain`);
  assert.equal(news.text(), "news");
  assert.equal(bHits.at(-1)?.authorization, "");
  const bAfterNews = bHits.length;

  const body = JSON.stringify({ key: "body-secret-value" });
  const same = await guardedFetch(`${a.base}/same`, { method: "POST", headers: { authorization: "Bearer header-secret-value" }, body });
  assert.equal(same.text(), "landed");
  const landed = aHits.at(-1)!;
  assert.equal(landed.url, "/landed");
  assert.equal(landed.authorization, "Bearer header-secret-value");
  assert.equal(landed.body, body);
  assert.equal(bHits.length, bAfterNews);

  await assert.rejects(
    () => guardedFetch(`${a.base}/cross`, { method: "POST", headers: { authorization: "Bearer header-secret-value" }, body }),
    (error: unknown) => {
      const message = (error as Error).message;
      assert.match(message, /cross-origin|Refusing credentialed redirect/);
      assert.equal(message.includes("header-secret-value"), false);
      assert.equal(message.includes("body-secret-value"), false);
      return true;
    },
  );
  assert.equal(bHits.length, bAfterNews, "the other origin was not requested");

  await assert.rejects(
    () => guardedFetch(`${a.base}/cross?key=query-secret-value`, { credentials: true }),
    (error: unknown) => {
      const message = (error as Error).message;
      assert.equal(message.includes("query-secret-value"), false);
      return true;
    },
  );
  assert.equal(bHits.length, bAfterNews);
});
