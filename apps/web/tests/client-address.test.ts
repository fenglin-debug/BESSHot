import assert from "node:assert/strict";
import { test } from "node:test";
import { clientAddress } from "../client-address.ts";

test("forwarded addresses are believed only from a loopback or private proxy", () => {
  assert.equal(clientAddress("8.8.8.8", "1.2.3.4", true), "8.8.8.8");
  assert.equal(clientAddress("8.8.8.8", "1.2.3.4", false), "8.8.8.8");
  assert.equal(clientAddress("127.0.0.1", "6.6.6.6, 1.2.3.4", false), "127.0.0.1");
  assert.equal(clientAddress("127.0.0.1", "6.6.6.6, 1.2.3.4", true), "1.2.3.4");
  assert.equal(clientAddress("::ffff:127.0.0.1", "1.2.3.4", true), "1.2.3.4");
  assert.equal(clientAddress("172.18.0.2", ["6.6.6.6", "203.0.113.8"], true), "203.0.113.8");
  assert.equal(clientAddress("10.0.0.4", "203.0.113.8", true), "203.0.113.8");
  assert.equal(clientAddress("192.168.1.2", "203.0.113.8", true), "203.0.113.8");
  assert.equal(clientAddress("fd00::10", "203.0.113.8", true), "203.0.113.8");
  assert.equal(clientAddress("fe80::1", "203.0.113.8", true), "203.0.113.8");
  assert.equal(clientAddress("2606:4700:4700::1111", "1.2.3.4", true), "2606:4700:4700::1111");
  assert.equal(clientAddress(undefined, "1.2.3.4", true), "");
});
