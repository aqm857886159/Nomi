/* global File, FormData, Request, console */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import handler, { cleanup } from "../../workers/nomi-asset-relay/src/index.mjs";
import { createFakeR2, R2_BATCH_LIMIT } from "./fakeR2.mjs";

const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2999-01-01T00:00:00.000Z";
// Free-tier 10ms CPU budget caps per-invocation R2 calls and scanned objects well below the 1,000-subrequest cliff.
const FREE_CPU_SAFE_R2_CALLS = 32;
const FREE_CPU_SAFE_OBJECTS = 10_000;

function env(bucketOptions) { return { RELAY_TOKEN: "secret", PUBLIC_BASE_URL: "https://assets.example", ASSETS: createFakeR2(bucketOptions) }; }

test("rejects unauthenticated or unsupported uploads before R2", async () => {
  const e = env();
  const form = new FormData();
  form.append("file", new File(["x"], "x.exe", { type: "application/x-msdownload" }));
  const response = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", body: form }), e);
  assert.equal(response.status, 401);
  const authorized = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers: { Authorization: "Bearer secret" }, body: form }), e);
  assert.equal(authorized.status, 415);
  assert.equal(e.ASSETS.values.size, 0);
});

test("allows the desktop fallback without exposing the private relay token when public mode is enabled", async () => {
  const e = env();
  e.PUBLIC_UPLOAD_ENABLED = "true";
  const form = new FormData();
  form.append("file", new File(["hello"], "hello.wav", { type: "audio/wav" }));
  const response = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", body: form }), e);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).channel, "public");
});

test("fails closed when the public rate limiter is unavailable", async () => {
  const e = env();
  e.PUBLIC_UPLOAD_ENABLED = "true";
  e.PUBLIC_UPLOAD_LIMITER = { limit: async () => { throw new Error("rate limiter unavailable"); } };
  const form = new FormData();
  form.append("file", new File(["hello"], "hello.wav", { type: "audio/wav" }));
  const response = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", body: form }), e);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "public_upload_unavailable");
  assert.equal(e.ASSETS.values.size, 0);
});

test("stores an allowed file with numeric expiresAtMs and serves it until its lifecycle expiry without Date.parse", async (t) => {
  const e = env();
  const form = new FormData();
  form.append("file", new File(["hello"], "hello.wav", { type: "audio/wav" }));
  const upload = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers: { Authorization: "Bearer secret" }, body: form }), e);
  assert.equal(upload.status, 201);
  const payload = await upload.json();
  assert.match(payload.url, /^https:\/\/assets\.example\/v1\/assets\/assets%2F/);

  const [stored] = [...e.ASSETS.values.values()];
  assert.match(String(stored.customMetadata?.expiresAtMs ?? ""), /^\d{13,}$/);
  assert.equal(Number(stored.customMetadata.expiresAtMs), Date.parse(stored.customMetadata.expiresAt));

  const parseSpy = t.mock.method(Date, "parse", () => {
    throw new Error("Objects carrying numeric expiresAtMs must not call Date.parse");
  });
  const fetched = await handler.fetch(new Request(payload.url), e);
  assert.equal(fetched.status, 200);
  assert.equal(await fetched.text(), "hello");
  assert.equal(fetched.headers.get("Content-Type"), "audio/wav");
  const usage = await handler.fetch(new Request("https://assets.example/v1/usage", { headers: { Authorization: "Bearer secret" } }), e);
  assert.equal(usage.status, 200);
  const usagePayload = await usage.json();
  assert.equal(usagePayload.objectCount, 1);
  assert.equal(usagePayload.storageBytes, 5);
  assert.equal(usagePayload.estimatedMonthlyStorageUsd, 0);
  await cleanup(e);
  assert.equal(parseSpy.mock.calls.length, 0);
});

test("HEAD mirrors GET metadata without returning a body", async () => {
  const e = env();
  const form = new FormData();
  form.append("file", new File(["hello"], "hello.wav", { type: "audio/wav" }));
  const upload = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers: { Authorization: "Bearer secret" }, body: form }), e);
  const payload = await upload.json();
  const get = await handler.fetch(new Request(payload.url), e);
  const head = await handler.fetch(new Request(payload.url, { method: "HEAD" }), e);
  assert.equal(head.status, get.status);
  assert.equal(head.headers.get("Content-Type"), get.headers.get("Content-Type"));
  assert.equal(head.headers.get("Content-Length"), get.headers.get("Content-Length"));
  assert.equal(head.headers.get("Cache-Control"), get.headers.get("Cache-Control"));
  assert.equal(await head.text(), "");
});

test("HEAD uses the same expired and missing-object statuses as GET", async () => {
  const e = env();
  e.ASSETS.seed("assets/expired", { expiresAt: PAST });
  const expired = await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fexpired", { method: "HEAD" }), e);
  const missing = await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fmissing", { method: "HEAD" }), e);
  assert.equal(expired.status, 404);
  assert.equal(missing.status, 404);
});

test("blocks an upload that would exceed the configured storage guard", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "4";
  const form = new FormData();
  form.append("file", new File(["hello"], "hello.wav", { type: "audio/wav" }));
  const response = await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers: { Authorization: "Bearer secret" }, body: form }), e);
  assert.equal(response.status, 507);
  assert.equal((await response.json()).error, "storage_limit_reached");
  assert.equal(e.ASSETS.values.size, 0);
});

async function uploadStatus(e, content = "hello") {
  const form = new FormData();
  form.append("file", new File([content], "hello.wav", { type: "audio/wav" }));
  return (await handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers: { Authorization: "Bearer secret" }, body: form }), e)).status;
}

test("accepts a file exactly at the upload limit and rejects one byte more without storing it", async () => {
  const e = env();
  e.MAX_UPLOAD_BYTES = "5";
  assert.equal(await uploadStatus(e, "hello!"), 413);
  assert.equal(e.ASSETS.values.size, 0);
  assert.equal(await uploadStatus(e, "hello"), 201);
  assert.equal(e.ASSETS.values.size, 1);
});

async function usageOf(e) {
  const response = await handler.fetch(new Request("https://assets.example/v1/usage", { headers: { Authorization: "Bearer secret" } }), e);
  assert.equal(response.status, 200);
  return response.json();
}

test("a bucket already over the cap is refused from the cached count, before anything is stored or re-listed", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "10";
  e.ASSETS.seed("assets/existing", { size: 10, expiresAt: FUTURE });
  assert.equal(await uploadStatus(e), 507);
  assert.equal(await uploadStatus(e), 507);
  assert.equal(e.ASSETS.calls.list.length, 1, "the second refusal reuses the count");
  assert.equal(e.ASSETS.calls.put, 0);
});

test("every accepted upload is re-counted, and that count serves the next pre-check for at most 60s", async (t) => {
  const e = env();
  let nowMs = 1_795_000_000_000;
  t.mock.method(Date, "now", () => nowMs);
  assert.equal(await uploadStatus(e), 201);
  assert.equal(e.ASSETS.calls.list.length, 2, "one count before, one after");
  nowMs += 40_000;
  assert.equal(await uploadStatus(e), 201);
  assert.equal(e.ASSETS.calls.list.length, 3, "only the count after");
  nowMs += 61_000;
  assert.equal(await uploadStatus(e), 201);
  assert.equal(e.ASSETS.calls.list.length, 5);
});

test("lazy deletion of an expired asset on read invalidates the usage cache so freed headroom is usable", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "20";
  e.ASSETS.seed("assets/expired-heavy", { size: 18, expiresAt: PAST });

  // Warms cache with 18 bytes -> 10-byte upload rejected (28 > 20).
  assert.equal(await uploadStatus(e, "x".repeat(10)), 507);
  // Reading the expired key lazily deletes it and invalidates the cached snapshot.
  const read = await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fexpired-heavy"), e);
  assert.equal(read.status, 404);
  assert.equal(await uploadStatus(e, "x".repeat(10)), 201);
});

test("the fake bucket hides metadata from list() unless it is requested, like R2 does", async () => {
  const bucket = createFakeR2();
  bucket.seed("assets/a", { size: 3, expiresAt: FUTURE });
  const bare = await bucket.list({ prefix: "assets/" });
  assert.equal(bare.objects[0].customMetadata, undefined);
  assert.equal(bare.objects[0].size, 3);
  const included = await bucket.list({ prefix: "assets/", include: ["customMetadata"] });
  assert.equal(included.objects[0].customMetadata.expiresAt, FUTURE);
  await assert.rejects(() => bucket.list({ limit: R2_BATCH_LIMIT + 1 }));
  await assert.rejects(() => bucket.delete(Array.from({ length: R2_BATCH_LIMIT + 1 }, (_, i) => `assets/${i}`)));
});

test("cleanup removes expired objects and leaves live objects", async () => {
  const e = env();
  e.ASSETS.seed("assets/expired", { size: 7, expiresAt: PAST });
  e.ASSETS.seed("assets/live", { size: 1, expiresAt: FUTURE });
  assert.deepEqual(await cleanup(e), { deleted: 1, deletedBytes: 7, untrackedObjectCount: 0, r2Calls: 3, complete: true });
  assert.equal(e.ASSETS.values.has("assets/expired"), false);
  assert.equal(e.ASSETS.values.has("assets/live"), true);
});

test("cleanup never deletes objects that carry no usable expiry, and reports how many there are", async () => {
  const e = env();
  e.ASSETS.seed("assets/legacy-no-metadata", { size: 5 });
  e.ASSETS.seed("assets/legacy-other-metadata", { size: 5, customMetadata: { originalName: "a.png" } });
  e.ASSETS.seed("assets/garbled", { size: 5, expiresAt: "not-a-date" });
  e.ASSETS.seed("assets/expired", { size: 5, expiresAt: PAST });
  const result = await cleanup(e);
  assert.equal(result.deleted, 1);
  assert.equal(result.untrackedObjectCount, 3);
  assert.deepEqual([...e.ASSETS.values.keys()].sort(), ["assets/garbled", "assets/legacy-no-metadata", "assets/legacy-other-metadata"]);
  assert.equal((await usageOf(e)).untrackedObjectCount, 3);
});

test("cleanup only touches the assets/ prefix", async () => {
  const e = env();
  e.ASSETS.seed("other/expired", { expiresAt: PAST });
  e.ASSETS.seed("assets/expired", { expiresAt: PAST });
  await cleanup(e);
  assert.deepEqual([...e.ASSETS.values.keys()], ["other/expired"]);
});

test("cleanup walks every page and deletes expired objects while paging", async () => {
  const e = env({ pageCap: 3 });
  for (let i = 0; i < 20; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(3, "0")}`, { size: 2, expiresAt: i % 2 === 0 ? PAST : FUTURE });
  const result = await cleanup(e);
  assert.equal(result.deleted, 10);
  assert.equal(result.deletedBytes, 20);
  assert.deepEqual([...e.ASSETS.values.keys()].sort(), Array.from({ length: 10 }, (_, i) => `assets/${String(i * 2 + 1).padStart(3, "0")}`));
  assert.ok(e.ASSETS.calls.list.length >= 7, "20 objects at 3 per page need 7 list calls");
});

test("cleanup deletes in batches of at most 1000 keys, not one call per object", async () => {
  const e = env({ maxOperations: 50 });
  for (let i = 0; i < 2700; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(5, "0")}`, { expiresAt: i % 9 < 7 ? PAST : FUTURE });
  const result = await cleanup(e);
  assert.equal(result.deleted, 2100);
  assert.equal(e.ASSETS.values.size, 600);
  assert.equal(e.ASSETS.calls.list.length, 3);
  assert.ok(e.ASSETS.calls.delete.every((count) => count <= R2_BATCH_LIMIT));
  assert.equal(e.ASSETS.calls.delete.reduce((sum, count) => sum + count, 0), 2100);
  assert.ok(e.ASSETS.operations <= 7);
});

test("a backlog longer than one run's 10ms-CPU-safe call budget ends cleanly, drains oldest keys first, and later runs finish it", async (t) => {
  const e = env({ pageCap: 1, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 120; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(5, "0")}`, { size: 1, customMetadata: { expiresAtMs: "1" } });
  const log = t.mock.method(console, "log", () => {});
  const runs = [];
  for (let run = 0; run < 15 && !runs.at(-1)?.complete; run += 1) {
    e.ASSETS.newInvocation();
    await handler.scheduled({}, e);
    runs.push(JSON.parse(log.mock.calls.at(-1).arguments[0]));
    assert.ok(e.ASSETS.operations <= FREE_CPU_SAFE_R2_CALLS, `run ${run + 1} spent ${e.ASSETS.operations} R2 calls`);
    assert.equal(runs.at(-1).r2Calls, e.ASSETS.operations);
    if (!runs.at(-1).complete) {
      const oldestRemaining = [...e.ASSETS.values.keys()].filter((key) => key.startsWith("assets/")).sort()[0];
      assert.equal(oldestRemaining, `assets/${String(runs.reduce((s, r) => s + r.deleted, 0)).padStart(5, "0")}`);
    }
  }
  assert.equal(e.ASSETS.values.size, 0);
  assert.equal(runs.at(-1).complete, true);
  assert.ok(runs.length > 1, "the backlog really is longer than one run");
  assert.ok(runs.slice(0, -1).every((run) => run.event === "asset_cleanup" && run.complete === false && run.deleted > 0));
  assert.equal(runs.reduce((sum, run) => sum + run.deleted, 0), 120);
});

test("cleanup also caps scanned objects per invocation at 10,000 on full 1,000-key R2 pages", async () => {
  const e = env({ pageCap: R2_BATCH_LIMIT, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 12_000; i += 1) {
    e.ASSETS.seed(`assets/${String(i).padStart(6, "0")}`, { size: 1, customMetadata: { expiresAtMs: "1" } });
  }
  const first = await cleanup(e);
  assert.equal(first.deleted, FREE_CPU_SAFE_OBJECTS);
  assert.equal(first.complete, false);
  assert.ok(first.r2Calls <= FREE_CPU_SAFE_R2_CALLS);
  assert.equal([...e.ASSETS.values.keys()].filter((key) => key.startsWith("assets/")).length, 2_000);

  e.ASSETS.newInvocation();
  const second = await cleanup(e);
  assert.equal(second.deleted, 2_000);
  assert.equal(second.complete, true);
  assert.equal(e.ASSETS.values.size, 0);
});

test("objects that stay are re-listed each run without stopping cleanup from reaching expired ones behind them", async () => {
  const e = env({ pageCap: 2, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 60; i += 1) {
    e.ASSETS.seed(`assets/${String(i).padStart(5, "0")}`, {
      customMetadata: { expiresAtMs: i % 3 === 2 ? String(Date.parse(FUTURE)) : "1" },
    });
  }
  let result;
  let runs = 0;
  do {
    e.ASSETS.newInvocation();
    result = await cleanup(e);
    runs += 1;
    assert.ok(e.ASSETS.operations <= FREE_CPU_SAFE_R2_CALLS);
  } while (!result.complete && runs < 15);
  assert.equal(result.complete, true);
  assert.equal(e.ASSETS.values.size, 20);
  assert.ok([...e.ASSETS.values.keys()].every((key) => Number(key.slice("assets/".length)) % 3 === 2));
});

test("a usage scan longer than the call or object budget answers usage_unavailable instead of a short total, and stores nothing", async () => {
  const e = env({ pageCap: 1, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 80; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(5, "0")}`, { size: 1, customMetadata: { expiresAtMs: String(Date.parse(FUTURE)) } });
  const usage = await handler.fetch(new Request("https://assets.example/v1/usage", { headers: { Authorization: "Bearer secret" } }), e);
  assert.equal(usage.status, 503);
  assert.equal((await usage.json()).error, "usage_unavailable");
  e.ASSETS.newInvocation();
  assert.equal(await uploadStatus(e), 503);
  assert.equal(e.ASSETS.calls.put, 0);
  assert.ok(e.ASSETS.operations <= FREE_CPU_SAFE_R2_CALLS);
});

test("usage and the storage cap count every byte still in the bucket, expired or not", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "120";
  e.ASSETS.seed("assets/expired", { size: 100, expiresAt: PAST });
  e.ASSETS.seed("assets/live", { size: 10, expiresAt: FUTURE });
  const usage = await usageOf(e);
  assert.equal(usage.storageBytes, 110);
  assert.equal(usage.objectCount, 2);
  assert.equal(usage.expiredObjectCount, 1);
  assert.equal(usage.expiredStorageBytes, 100);
  assert.equal(usage.storageHeadroomBytes, 10);
  assert.equal(await uploadStatus(e, "x".repeat(20)), 507, "expired-but-undeleted bytes still fill the bucket");
  assert.equal(await uploadStatus(e, "x".repeat(10)), 201);
});

test("an upload is accepted again once cleanup has removed the expired bytes", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "120";
  e.ASSETS.seed("assets/expired", { size: 115, expiresAt: PAST });
  assert.equal(await uploadStatus(e, "x".repeat(10)), 507);
  await cleanup(e);
  assert.equal(await uploadStatus(e, "x".repeat(10)), 201);
});

test("the hourly cron runs the cleanup", async () => {
  const e = env();
  e.ASSETS.seed("assets/expired", { expiresAt: PAST });
  e.ASSETS.seed("assets/live", { expiresAt: FUTURE });
  await handler.scheduled({}, e);
  assert.deepEqual([...e.ASSETS.values.keys()], ["assets/live"]);
});

test("every bucket listing the worker issues asks for customMetadata under the assets/ prefix", async () => {
  const e = env({ pageCap: 2 });
  for (let i = 0; i < 5; i += 1) e.ASSETS.seed(`assets/${i}`, { expiresAt: i % 2 === 0 ? PAST : FUTURE });
  await uploadStatus(e);
  await usageOf(e);
  await handler.scheduled({}, e);
  assert.ok(e.ASSETS.calls.list.length > 0);
  for (const call of e.ASSETS.calls.list) {
    assert.equal(call.prefix, "assets/");
    assert.ok(call.include.includes("customMetadata"), "a list without include never sees expiresAt");
  }
});

// Class-level matrix: whatever mix of objects the bucket holds and however R2 happens to page it,
// cleanup removes exactly the expired objects and the usage numbers agree with what is left.
const POPULATIONS = [
  { name: "all expired", objects: [["expired", 4], ["expired", 4], ["expired", 4]] },
  { name: "all live", objects: [["live", 4], ["live", 4], ["live", 4]] },
  { name: "mixed", objects: [["expired", 1], ["live", 2], ["expired", 3], ["live", 4], ["expired", 5], ["live", 6], ["expired", 7]] },
  { name: "no expiry metadata and garbage", objects: [["none", 8], ["garbled", 8], ["expired", 8], ["live", 8]] },
  { name: "empty", objects: [] },
];
const EXPIRES_AT = { expired: PAST, live: FUTURE, garbled: "not-a-date", none: undefined };

for (const pageCap of [1, 2, 3, R2_BATCH_LIMIT]) {
  for (const population of POPULATIONS) {
    test(`matrix: ${population.name}, R2 pages of ${pageCap}: cleanup removes exactly the expired objects and usage matches the bucket`, async () => {
      const e = env({ pageCap });
      population.objects.forEach(([state, size], index) => e.ASSETS.seed(`assets/${String(index).padStart(3, "0")}`, { size, expiresAt: EXPIRES_AT[state] }));
      const totalBytes = population.objects.reduce((sum, [, size]) => sum + size, 0);
      const expired = population.objects.filter(([state]) => state === "expired");
      const before = await usageOf(e);
      assert.equal(before.storageBytes, totalBytes);
      assert.equal(before.objectCount, population.objects.length);
      assert.equal(before.expiredObjectCount, expired.length);
      const result = await cleanup(e);
      assert.equal(result.deleted, expired.length);
      assert.equal(result.deletedBytes, expired.reduce((sum, [, size]) => sum + size, 0));
      assert.equal(e.ASSETS.values.size, population.objects.length - expired.length);
      const after = await usageOf(e);
      assert.equal(after.storageBytes, totalBytes - result.deletedBytes);
      assert.equal(after.expiredObjectCount, 0);
      assert.equal(after.untrackedObjectCount, before.untrackedObjectCount);
    });
  }
}

// Source census: every R2 binding listing in a worker source names the metadata it needs, and the relay has one listing boundary.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WORKER_SOURCE_ROOTS = ["workers", "infra"];

function workerSources(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...workerSources(full));
    else if (/\.(?:mjs|js|ts)$/.test(entry.name) && !/\.(?:test|node-test)\./.test(entry.name) && !full.includes(`${path.sep}test${path.sep}`)) found.push(full);
  }
  return found;
}

test("census: every worker source that lists an R2 bucket passes include, and the relay lists its bucket in one place", () => {
  const sources = WORKER_SOURCE_ROOTS.flatMap((root) => workerSources(path.join(repoRoot, root)));
  assert.ok(sources.some((file) => file.endsWith(path.join("nomi-asset-relay", "src", "index.mjs"))), "the census must actually see the relay source");
  let relayListCalls = 0;
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/\b(?:ASSETS|BUCKET|bucket|INTAKE|FEEDBACK)\w*\.list\(([^)]*)\)/g)) {
      assert.match(match[1], /include\s*:\s*\[[^\]]*customMetadata/, `${path.relative(repoRoot, file)} lists a bucket without include: ["customMetadata"]: ${match[0]}`);
      if (file.includes("nomi-asset-relay")) relayListCalls += 1;
    }
  }
  assert.equal(relayListCalls, 1, "usage and cleanup must share assetPages() instead of listing the bucket themselves");
});

// ---------------------------------------------------------------------------------------------------------
// Public upload boundary: what may be served as a page, how much may be received, and what the bucket may hold.

const AUTH = { Authorization: "Bearer secret" };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(document.domain)"><script>alert(1)</script></svg>';
const MiB = 1024 * 1024;

async function send(e, file, headers = AUTH) {
  const form = new FormData();
  form.append("file", file);
  return handler.fetch(new Request("https://assets.example/v1/assets", { method: "POST", headers, body: form }), e);
}

/** A multipart request whose body is produced on demand, so a test can see how much the Worker pulled. */
function streamedUpload({ size, chunkSize = 64 * 1024, contentType = "video/mp4", declaredLength, failAfter }) {
  const boundary = "test-boundary";
  const encode = (text) => new globalThis.TextEncoder().encode(text);
  const chunks = (function* produce() {
    yield encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.mp4"\r\nContent-Type: ${contentType}\r\n\r\n`);
    for (let sent = 0; sent < size; sent += chunkSize) {
      if (failAfter !== undefined && sent >= failAfter) throw new Error("client went away");
      yield new Uint8Array(Math.min(chunkSize, size - sent)).fill(7);
    }
    yield encode(`\r\n--${boundary}--\r\n`);
  })();
  const seen = { bytes: 0 };
  const body = new globalThis.ReadableStream({
    pull(controller) {
      const next = chunks.next();
      if (next.done) return controller.close();
      seen.bytes += next.value.length;
      controller.enqueue(next.value);
    },
  }, { highWaterMark: 0 });
  const headers = { ...AUTH, "Content-Type": `multipart/form-data; boundary=${boundary}` };
  if (declaredLength !== undefined) headers["Content-Length"] = String(declaredLength);
  return { seen, request: new Request("https://assets.example/v1/assets", { method: "POST", headers, body, duplex: "half" }) };
}

test("an uploaded SVG is stored for providers to fetch but never opens as a page", async () => {
  const e = env();
  const response = await send(e, new File([SVG], "x.svg", { type: "image/svg+xml" }));
  assert.equal(response.status, 201);
  const { url } = await response.json();
  for (const method of ["GET", "HEAD"]) {
    const served = await handler.fetch(new Request(url, { method }), e);
    assert.equal(served.headers.get("Content-Disposition"), "attachment");
    assert.equal(served.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");
    assert.equal(served.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(served.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(served.headers.get("Content-Type"), "image/svg+xml");
  }
});

test("objects stored earlier with a script-capable type are not served as a page either", async () => {
  const e = env();
  for (const [name, contentType] of [["a", "text/html"], ["b", "image/svg+xml; charset=utf-8"], ["c", "audio/x+xml"]]) {
    e.ASSETS.seed(`assets/${name}`, { expiresAt: FUTURE, contentType });
    const served = await handler.fetch(new Request(`https://assets.example/v1/assets/assets%2F${name}`), e);
    assert.equal(served.headers.get("Content-Disposition"), "attachment", contentType);
  }
});

test("markup labelled as a picture or a video is refused and not stored", async () => {
  const e = env();
  for (const [body, type] of [
    [SVG, "image/png"],
    ["<!doctype html><script>1</script>", "video/mp4"],
    [`\uFEFF${" ".repeat(600)}<!-- c --><svg/>`, "image/jpeg"],
    [new Uint8Array([0xff, 0xfe, 0x3c, 0, 0x73, 0]), "image/webp"],
  ]) {
    assert.equal((await send(e, new File([body], "fake", { type }))).status, 415, type);
  }
  assert.equal((await send(e, new File(["<html></html>"], "p.html", { type: "text/html" }))).status, 415);
  assert.equal(e.ASSETS.values.size, 0);
});

test("png, jpg, mp4 and a file with a Chinese name upload, open inline and come back byte for byte", async () => {
  const e = env();
  for (const [bytes, name, type] of [[PNG, "a.png", "image/png"], [JPG, "b.jpg", "image/jpeg"], [MP4, "c.mp4", "video/mp4"], [PNG, "镜头一 参考图.png", "image/png"]]) {
    const response = await send(e, new File([bytes], name, { type }));
    assert.equal(response.status, 201, name);
    const served = await handler.fetch(new Request((await response.json()).url), e);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("Content-Type"), type);
    assert.equal(served.headers.get("Content-Disposition"), null, `${name} opens inline`);
    assert.deepEqual(new Uint8Array(await served.arrayBuffer()), bytes);
  }
});

for (const [name, declaredLength] of [["no declared length", undefined], ["a lying declared length", 100]]) {
  test(`an oversized body with ${name} is cut off while being received`, async () => {
    const e = env();
    e.MAX_UPLOAD_BYTES = String(MiB);
    const { request, seen } = streamedUpload({ size: 64 * MiB, declaredLength });
    const response = await handler.fetch(request, e);
    assert.equal(response.status, 413);
    assert.ok(seen.bytes < 2 * MiB, `pulled ${seen.bytes} bytes of a 64 MiB body`);
    assert.equal(e.ASSETS.values.size, 0);
  });
}

test("a file larger than one part is stored in equal parts while being received, never as a stream", async () => {
  const e = env();
  const response = await handler.fetch(streamedUpload({ size: 20 * MiB + 5 }).request, e);
  assert.equal(response.status, 201);
  const [upload] = e.ASSETS.calls.uploads;
  assert.deepEqual(upload.parts.map((part) => part.length), [8 * MiB, 8 * MiB, 4 * MiB + 5]);
  assert.equal([...e.ASSETS.values.values()][0].bytes.length, 20 * MiB + 5);
  assert.equal(e.ASSETS.calls.put, 0);
});

for (const [name, options, status] of [
  ["goes over the limit", { size: 20 * MiB }, 413],
  ["breaks off", { size: 20 * MiB, failAfter: 17 * MiB }, 400],
]) {
  test(`a large upload that ${name} midway aborts its parts and stores nothing`, async () => {
    const e = env();
    if (status === 413) e.MAX_UPLOAD_BYTES = String(17 * MiB);
    const response = await handler.fetch(streamedUpload(options).request, e);
    assert.equal(response.status, status);
    assert.deepEqual(e.ASSETS.calls.uploads.map((upload) => upload.state), ["aborted"]);
    assert.equal(e.ASSETS.values.size, 0);
  });
}

test("a bucket that fails answers 503 storage_unavailable instead of throwing", async () => {
  const boom = async () => { throw new Error("R2 down"); };
  const e = env();
  e.ASSETS.put = boom;
  const stored = await send(e, new File([PNG], "a.png", { type: "image/png" }));
  assert.equal(stored.status, 503);
  assert.equal((await stored.json()).error, "storage_unavailable");
  e.ASSETS.get = boom;
  e.ASSETS.head = boom;
  for (const method of ["GET", "HEAD"]) {
    assert.equal((await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fx", { method }), e)).status, 503);
  }
});

test("HEAD asks only whether the object is there and never downloads it", async () => {
  const e = env();
  e.ASSETS.seed("assets/a", { size: 9, expiresAt: FUTURE });
  const response = await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fa", { method: "HEAD" }), e);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Length"), "9");
  assert.equal(e.ASSETS.calls.get, 0);
});

test("a malformed address, an absurd TTL and an absurd stored expiry each get a plain answer", async () => {
  const e = env();
  assert.equal((await handler.fetch(new Request("https://assets.example/v1/assets/%E0%A4%A"), e)).status, 404);
  e.ASSETS.seed("assets/huge", { customMetadata: { expiresAtMs: "1e300" } });
  assert.equal((await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fhuge"), e)).status, 200);
  for (const ttl of ["1e300", "nonsense", "Infinity"]) {
    e.ASSET_TTL_SECONDS = ttl;
    assert.equal((await send(e, new File([PNG], "a.png", { type: "image/png" }))).status, 201, ttl);
  }
});

test("an expired object that cannot be deleted is still not served", async () => {
  const e = env();
  e.ASSETS.seed("assets/old", { expiresAt: PAST });
  e.ASSETS.delete = async () => { throw new Error("R2 down"); };
  assert.equal((await handler.fetch(new Request("https://assets.example/v1/assets/assets%2Fold"), e)).status, 404);
});

test("with a zero budget, one byte past R2's free storage is refused", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "20000000000";
  e.ASSETS.seed("assets/full", { reportedSize: 10_000_000_000, expiresAt: FUTURE });
  const response = await send(e, new File([PNG], "a.png", { type: "image/png" }));
  assert.equal(response.status, 507);
  assert.equal((await response.json()).error, "monthly_budget_reached");
  assert.equal(e.ASSETS.values.size, 1);
});

/** Holds each put until `count` uploads have written, so their counts really do overlap. */
function overlapPuts(bucket, count) {
  const put = bucket.put.bind(bucket);
  let waiting = 0;
  let release;
  const all = new Promise((resolve) => { release = resolve; });
  bucket.put = async (...args) => {
    await put(...args);
    if (++waiting === count) release();
    await all;
  };
}

test("two uploads at once that together exceed the cap are both refused and nothing is kept", async () => {
  const e = env();
  e.MAX_STORAGE_BYTES = "15";
  overlapPuts(e.ASSETS, 2);
  const file = () => new File([PNG], "a.png", { type: "image/png" });
  const responses = await Promise.all([send(e, file()), send(e, file())]);
  assert.deepEqual(responses.map((response) => response.status), [507, 507]);
  assert.equal(e.ASSETS.values.size, 0);
});

test("two uploads at once within the cap both succeed", async () => {
  const e = env();
  overlapPuts(e.ASSETS, 2);
  const file = () => new File([PNG], "a.png", { type: "image/png" });
  const responses = await Promise.all([send(e, file()), send(e, file())]);
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  assert.equal(e.ASSETS.values.size, 2);
});

test("when the count after storing cannot finish, the file is kept and the gap is logged", async (t) => {
  const e = env({ pageCap: 1 });
  const log = t.mock.method(console, "log", () => {});
  for (let i = 0; i < FREE_CPU_SAFE_R2_CALLS; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(3, "0")}`, { expiresAt: FUTURE });
  assert.equal((await send(e, new File([PNG], "a.png", { type: "image/png" }))).status, 201);
  assert.equal(e.ASSETS.values.size, FREE_CPU_SAFE_R2_CALLS + 1);
  assert.match(String(log.mock.calls.at(-1).arguments[0]), /asset_quota_unverified/);
});

test("when the file that broke the cap cannot be deleted, the answer is still storage full", async (t) => {
  const e = env();
  e.MAX_STORAGE_BYTES = "5";
  t.mock.method(console, "log", () => {});
  e.ASSETS.delete = async () => { throw new Error("R2 down"); };
  const response = await send(e, new File([PNG], "a.png", { type: "image/png" }));
  assert.equal(response.status, 507);
  assert.equal(e.ASSETS.values.size, 1, "left for the hourly sweep once it expires");
});

async function sweepUntilComplete(e, maxRuns = 20) {
  let result;
  let runs = 0;
  do {
    e.ASSETS.newInvocation();
    result = await cleanup(e);
    runs += 1;
  } while (!result.complete && runs < maxRuns);
  return result;
}

test("expired files behind more live ones than one run can list are still reclaimed", async () => {
  const e = env({ pageCap: 1, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 70; i += 1) e.ASSETS.seed(`assets/a-live-${String(i).padStart(3, "0")}`, { expiresAt: FUTURE });
  for (let i = 0; i < 3; i += 1) e.ASSETS.seed(`assets/b-old-${i}`, { expiresAt: PAST });
  assert.equal((await sweepUntilComplete(e)).complete, true);
  assert.equal(e.ASSETS.values.size, 70, "the three expired files are gone and no bookkeeping is left behind");
});

test("a saved position R2 no longer accepts is dropped and the next run starts over", async () => {
  const e = env({ pageCap: 1, maxOperations: FREE_CPU_SAFE_R2_CALLS });
  for (let i = 0; i < 40; i += 1) e.ASSETS.seed(`assets/${String(i).padStart(3, "0")}`, { expiresAt: PAST });
  await cleanup(e);
  const list = e.ASSETS.list.bind(e.ASSETS);
  e.ASSETS.list = async (options) => { if (options.cursor) throw new Error("invalid cursor"); return list(options); };
  e.ASSETS.newInvocation();
  assert.equal((await cleanup(e)).complete, false);
  e.ASSETS.list = list;
  assert.equal((await sweepUntilComplete(e)).complete, true);
  assert.equal(e.ASSETS.values.size, 0);
});

test("a page whose delete fails is tried again next run instead of being skipped", async () => {
  const e = env({ pageCap: 2 });
  for (let i = 0; i < 6; i += 1) e.ASSETS.seed(`assets/${i}`, { expiresAt: PAST });
  const remove = e.ASSETS.delete.bind(e.ASSETS);
  let failed = false;
  e.ASSETS.delete = async (keys) => {
    if (!failed && Array.isArray(keys) && keys.includes("assets/2")) { failed = true; throw new Error("R2 down"); }
    return remove(keys);
  };
  const first = await cleanup(e);
  assert.equal(first.complete, false);
  assert.equal(first.deleted, 2);
  assert.equal((await sweepUntilComplete(e)).complete, true);
  assert.equal(e.ASSETS.values.size, 0);
});
