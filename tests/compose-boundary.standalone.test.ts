// The web service must not inherit backend credentials, the data volume, or the database network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const text = readFileSync(path.join(import.meta.dirname, "..", "docker-compose.yml"), "utf8").replace(/\r\n/g, "\n");

function between(start: string, end: string): string {
  const i = text.indexOf(start);
  const j = text.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, `${start} .. ${end}`);
  return text.slice(i, j);
}

test("web is limited to the public-site variables, the loopback port, and the edge and app networks", () => {
  const image = between("x-image:", "x-backend:");
  assert.equal(image.includes("env_file"), false);
  assert.equal(image.includes("DATABASE_URL"), false);
  assert.equal(image.includes("volumes"), false);

  const backend = between("x-backend:", "services:");
  assert.match(backend, /env_file: \.env/);
  assert.match(backend, /DATABASE_URL:/);
  assert.match(backend, /data:\/data/);

  const web = between("\n  web:\n", "\n  caddy:\n");
  assert.deepEqual(
    [...web.matchAll(/^ {6}([A-Z0-9_]+):/gm)].map((m) => m[1]),
    ["NODE_ENV", "API_BASE_URL", "SITE_URL", "TRUST_PROXY", "AIHOT_RELEASE", "WEB_HOST", "WEB_PORT"],
  );
  assert.match(web, /127\.0\.0\.1:3000:3000/);
  assert.match(web, /- edge\n/);
  assert.match(web, /- app\n/);
  for (const forbidden of ["env_file", "DATABASE_URL", "AIHOT_DATA_DIR", "POSTGRES", "*backend", "data:/data", "\n      - data\n"]) {
    assert.equal(web.includes(forbidden), false, forbidden);
  }

  const db = between("\n  db:\n", "\n  setup:\n");
  assert.equal(db.includes("ports:"), false);
  assert.match(db, /- data\n/);
  assert.equal(db.includes("- edge"), false);
  assert.equal(db.includes("- app"), false);

  const api = between("\n  api:\n", "\n  worker:\n");
  assert.equal(api.includes("ports:"), false);
  assert.match(api, /- data\n/);
  assert.match(api, /- app\n/);
  assert.equal(api.includes("- edge"), false);

  const worker = between("\n  worker:\n", "\n  web:\n");
  assert.match(worker, /- data\n/);
  assert.match(worker, /- app\n/);
  assert.equal(worker.includes("ports:"), false);
});
