/* global Headers, Response, URL, Uint8Array, crypto, console */

import {
  MaxFileSizeExceededError,
  MaxTotalSizeExceededError,
  parseMultipartRequest,
} from "@remix-run/multipart-parser/future";

const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const MIN_TTL_SECONDS = 15 * 60;
const MAX_TTL_SECONDS = 365 * 24 * 60 * 60;
// The largest instant a Date can hold; anything beyond it is not a usable expiry.
const MAX_EPOCH_MS = 8.64e15;

const ASSET_PREFIX = "assets/";
// R2 caps both a list() page and a delete([keys]) call at 1000.
const R2_BATCH_LIMIT = 1000;
// Workers Free enforces both a 1,000-subrequest limit AND a hard 10ms CPU budget per invocation
// (https://developers.cloudflare.com/workers/platform/limits/#cpu-time). Bounding each scan/cleanup
// to at most 32 R2 subrequests and 10,000 objects keeps worst-case JS CPU around ~1ms while still
// covering up to 10,000 objects per invocation; keys start with the upload epoch ms (assetKey), so
// oldest expired objects are always drained first and later hourly cron runs continue cleanly.
const R2_CALL_BUDGET = 32;
const R2_OBJECT_BUDGET = 10_000;
const USAGE_CACHE_TTL_MS = 60_000;
const DEFAULT_MAX_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_STORAGE_BYTES = 8_000_000_000;
const DEFAULT_MAX_MONTHLY_BUDGET_USD = 0;
const FREE_STORAGE_BYTES = 10_000_000_000;
const STORAGE_USD_PER_GB_MONTH = 0.015;
const ALLOWED_MEDIA = new Set(["image", "video", "audio"]);
// Types a browser may show directly. Everything else (SVG and any other XML above all) is still handed over
// byte for byte, but as a download: a provider fetching a reference does not care, a browser must not run it.
const INLINE_MEDIA = /^(?:image\/(?:png|apng|jpe?g|webp|gif|avif|bmp|tiff|heic|heif|x-icon|vnd\.microsoft\.icon)|(?:video|audio)\/[a-z0-9.-]+)$/;
// Multipart framing on top of the file itself (boundaries, part headers, stray text fields).
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
// A file up to this size is stored with one put(); a larger one as equal parts of this size, so the Worker
// never holds a whole upload in its 128 MB (https://developers.cloudflare.com/r2/objects/multipart-objects/).
const PART_BYTES = 8 * 1024 * 1024;
// Where a cleanup that ran out of budget left off. Outside assets/, written at most once per hourly run
// (R2 allows one write per second to a key).
const CLEANUP_CURSOR_KEY = "_relay/cleanup-cursor";

const usageCacheByBucketObject = new WeakMap();
const usageCacheByOriginKey = new Map();

function readUsageCacheEntry(env, now = Date.now()) {
  const bucket = env?.ASSETS;
  if (!bucket || typeof bucket !== "object") return null;
  const entry = bucket.constructor?.name === "R2Bucket"
    ? usageCacheByOriginKey.get(String(env.PUBLIC_BASE_URL || "default"))
    : usageCacheByBucketObject.get(bucket);
  if (!entry || now - entry.cachedAtMs > USAGE_CACHE_TTL_MS) return null;
  return entry;
}

function readUsageCache(env, now = Date.now()) {
  return readUsageCacheEntry(env, now)?.snapshot ?? null;
}

function writeUsageCache(env, snapshot, cachedAtMs = Date.now()) {
  const bucket = env?.ASSETS;
  if (!bucket || typeof bucket !== "object") return;
  const entry = { snapshot: { ...snapshot }, cachedAtMs };
  if (bucket.constructor?.name === "R2Bucket") {
    usageCacheByOriginKey.set(String(env.PUBLIC_BASE_URL || "default"), entry);
  } else {
    usageCacheByBucketObject.set(bucket, entry);
  }
}

function invalidateUsageCache(env) {
  const bucket = env?.ASSETS;
  if (!bucket || typeof bucket !== "object") return;
  if (bucket.constructor?.name === "R2Bucket") {
    usageCacheByOriginKey.delete(String(env.PUBLIC_BASE_URL || "default"));
  } else {
    usageCacheByBucketObject.delete(bucket);
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
}

function authorized(request, env) {
  return Boolean(env.RELAY_TOKEN) && bearer(request) === env.RELAY_TOKEN;
}

async function canUpload(request, env) {
  if (authorized(request, env)) return { ok: true, mode: "private" };
  if (String(env.PUBLIC_UPLOAD_ENABLED || "").toLowerCase() !== "true") return { ok: false, mode: "disabled" };
  if (env.PUBLIC_UPLOAD_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    try {
      const result = await env.PUBLIC_UPLOAD_LIMITER.limit({ key: `public-upload:${ip}` });
      if (!result.success) return { ok: false, mode: "rate-limited" };
    } catch {
      return { ok: false, mode: "limiter-unavailable" };
    }
  }
  return { ok: true, mode: "public" };
}

function maxUploadBytes(env) {
  const value = Number(env.MAX_UPLOAD_BYTES || DEFAULT_MAX_BYTES);
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_MAX_BYTES;
}

function maxStorageBytes(env) {
  const value = Number(env.MAX_STORAGE_BYTES || DEFAULT_MAX_STORAGE_BYTES);
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_MAX_STORAGE_BYTES;
}

function monthlyBudgetUsd(env) {
  const value = Number(env.MAX_MONTHLY_BUDGET_USD ?? DEFAULT_MAX_MONTHLY_BUDGET_USD);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MAX_MONTHLY_BUDGET_USD;
}

function roundMoney(value) {
  return Math.round(value * 10000) / 10000;
}

function storageEstimateUsd(storageBytes) {
  const billableBytes = Math.max(0, storageBytes - FREE_STORAGE_BYTES);
  return roundMoney((billableBytes / 1_000_000_000) * STORAGE_USD_PER_GB_MONTH);
}

function publicBaseUrl(request, env) {
  return String(env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
}

function safeFileName(name) {
  const value = String(name || "asset").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return value.slice(-120) || "asset";
}

function assetKey(fileName) {
  return `assets/${Date.now()}-${crypto.randomUUID()}-${safeFileName(fileName)}`;
}

function assetPath(request) {
  const url = new URL(request.url);
  const prefix = "/v1/assets/";
  if (!url.pathname.startsWith(prefix)) return null;
  let key;
  try {
    key = decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    return null;
  }
  return key.startsWith("assets/") ? key : null;
}

function r2CallBudget() {
  return { limit: R2_CALL_BUDGET, used: 0, objectLimit: R2_OBJECT_BUDGET, objects: 0, exhausted: false };
}

// The only place that lists the bucket. R2 returns customMetadata from list() only when it is asked for
// with `include` (compatibility_date >= 2022-08-04); without it every object looks like it never expires,
// which is how cleanup silently deleted nothing. Every scan goes through here so the option cannot be forgotten.
// It also owns both per-invocation budgets (R2 calls and scanned objects): a page is only listed while both
// budgets still have room; otherwise it stops and marks the budget exhausted. Each page comes with the cursor
// that follows it (undefined after the last page), so a cut-short sweep can be resumed.
async function* assetPages(env, budget, callsPerPage = 0, startCursor = undefined) {
  let cursor = startCursor;
  do {
    if (budget.limit - budget.used < 1 + callsPerPage || budget.objects >= budget.objectLimit) {
      budget.exhausted = true;
      return;
    }
    const pageLimit = Math.min(R2_BATCH_LIMIT, budget.objectLimit - budget.objects);
    budget.used += 1;
    const page = await env.ASSETS.list({ prefix: ASSET_PREFIX, cursor, limit: pageLimit, include: ["customMetadata"] });
    const objects = page.objects || [];
    budget.objects += objects.length;
    cursor = page.truncated ? page.cursor : undefined;
    yield { objects, nextCursor: cursor };
  } while (cursor);
}

// Epoch ms the object expires at, or null when it carries no usable expiry (never delete those).
// Prefers numeric `expiresAtMs` in O(1) to avoid Date.parse overhead; falls back to legacy ISO `expiresAt`.
function assetExpiryMs(object) {
  const meta = object.customMetadata;
  if (!meta) return null;
  const rawMs = meta.expiresAtMs;
  if (rawMs !== undefined && rawMs !== "") {
    const numeric = Number(rawMs);
    if (numeric > 0 && numeric <= MAX_EPOCH_MS) return numeric;
  }
  const rawIso = meta.expiresAt;
  if (!rawIso) return null;
  const parsed = Date.parse(rawIso);
  return Number.isNaN(parsed) ? null : parsed;
}

// storageBytes is everything still in the bucket, expired or not: R2 bills what is stored, so the hard cap
// has to see the same bytes the bill does. `complete` is false when the call/object budget cut the scan short.
async function scanUsage(env) {
  const now = Date.now();
  const budget = r2CallBudget();
  let storageBytes = 0;
  let objectCount = 0;
  let expiredObjectCount = 0;
  let expiredStorageBytes = 0;
  let untrackedObjectCount = 0;
  for await (const { objects } of assetPages(env, budget)) {
    for (const object of objects) {
      const size = Number(object.size || 0);
      const expiresAtMs = assetExpiryMs(object);
      objectCount += 1;
      storageBytes += size;
      if (expiresAtMs === null) untrackedObjectCount += 1;
      else if (expiresAtMs <= now) {
        expiredObjectCount += 1;
        expiredStorageBytes += size;
      }
    }
  }
  const snapshot = {
    objectCount,
    storageBytes,
    expiredObjectCount,
    expiredStorageBytes,
    untrackedObjectCount,
    estimatedMonthlyStorageUsd: storageEstimateUsd(storageBytes),
  };
  if (!budget.exhausted) writeUsageCache(env, snapshot, now);
  return { snapshot, complete: !budget.exhausted };
}

// Before an upload and for /v1/usage, a total that may be short is no answer: throw, and the caller fails closed.
async function usageSnapshot(env) {
  const { snapshot, complete } = await scanUsage(env);
  if (!complete) throw new Error("usage scan stopped at the R2 call / object budget");
  return snapshot;
}

async function cachedUsageSnapshot(env) {
  return readUsageCache(env) ?? usageSnapshot(env);
}

function usagePayload(request, env, snapshot) {
  const budgetUsd = monthlyBudgetUsd(env);
  const storageLimitBytes = maxStorageBytes(env);
  return {
    ...snapshot,
    storageGb: roundMoney(snapshot.storageBytes / 1_000_000_000),
    freeStorageGb: FREE_STORAGE_BYTES / 1_000_000_000,
    storageLimitBytes,
    storageHeadroomBytes: Math.max(0, storageLimitBytes - snapshot.storageBytes),
    configuredMonthlyBudgetUsd: budgetUsd,
    estimatedMonthlyHeadroomUsd: roundMoney(Math.max(0, budgetUsd - snapshot.estimatedMonthlyStorageUsd)),
    accounting: "storage_estimate_only",
    accountingNote: "Cloudflare R2 dashboard is the source of truth for Class A/Class B operations and the current bill.",
    r2DashboardUrl: String(env.R2_DASHBOARD_URL || "https://dash.cloudflare.com/"),
    generatedAt: new Date().toISOString(),
    ...(request ? { endpoint: `${publicBaseUrl(request, env)}/v1/usage` } : {}),
  };
}

function usageResponse(request, env, snapshot) {
  return json(usagePayload(request, env, snapshot));
}

// The one rule for "may the bucket hold this much": the storage cap, then the monthly budget.
function limitError(env, snapshot, incomingBytes) {
  const projectedStorageBytes = snapshot.storageBytes + incomingBytes;
  if (projectedStorageBytes > maxStorageBytes(env)) {
    return json({ error: "storage_limit_reached", ...usagePayload(null, env, snapshot) }, 507);
  }
  // Compared in integers (bytes over free x 15 against micro-dollar-thousandths): rounding the estimate
  // first let a few MB past a zero budget.
  const billableBytes = Math.max(0, projectedStorageBytes - FREE_STORAGE_BYTES);
  if (billableBytes * (STORAGE_USD_PER_GB_MONTH * 1000) > Math.round(monthlyBudgetUsd(env) * 1e12)) {
    return json({
      error: "monthly_budget_reached",
      ...usagePayload(null, env, snapshot),
      projectedMonthlyStorageUsd: storageEstimateUsd(projectedStorageBytes),
    }, 507);
  }
  return null;
}

// Second line of the cap: once the object is stored, count the bucket again. The size of a streamed upload
// is not known beforehand, and two uploads can both pass the cached pre-check; whoever counts later sees both,
// so what is kept never exceeds the limit. A count that cannot finish keeps the file (it was already admitted).
async function rejectIfOverLimit(env, key) {
  let scan;
  try {
    scan = await scanUsage(env);
  } catch {
    scan = null;
  }
  if (!scan?.complete) {
    invalidateUsageCache(env);
    console.log(JSON.stringify({ event: "asset_quota_unverified", reason: scan ? "scan_budget" : "list_failed" }));
    return null;
  }
  const error = limitError(env, scan.snapshot, 0);
  if (!error) return null;
  try {
    await env.ASSETS.delete(key);
  } catch {
    // Still refused: the caller never gets the address, and the hourly sweep removes it once it expires.
    console.log(JSON.stringify({ event: "asset_quota_delete_failed", key }));
  }
  invalidateUsageCache(env);
  return error;
}

class UploadRejected extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

class StorageFailure extends Error {}

async function storage(operation) {
  try {
    return await operation();
  } catch (cause) {
    throw new StorageFailure("R2 operation failed", { cause });
  }
}

function concatBytes(chunks, length) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

// A picture, video or sound never starts with "<" (after a byte-order mark and blanks); markup does.
function looksLikeMarkup(bytes) {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x3c && bytes[3] === 0)
    || (bytes[0] === 0xfe && bytes[1] === 0xff && bytes[2] === 0 && bytes[3] === 0x3c)) return true;
  let index = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (bytes[index] === 0x20 || (bytes[index] >= 0x09 && bytes[index] <= 0x0d)) index += 1;
  return bytes[index] === 0x3c;
}

function assertDeclaredContent(contentType, head) {
  if (contentType !== "image/svg+xml" && looksLikeMarkup(head)) throw new UploadRejected(415, "media_type_not_allowed");
}

// Stores a file while it arrives, copying each byte once: chunks are only views until a part is full.
// Anything that goes wrong midway aborts the parts already sent.
async function storeFile(env, key, file, contentType, options) {
  let pending = [];
  let pendingBytes = 0;
  let multipart = null;
  const parts = [];
  const takePending = () => {
    const bytes = concatBytes(pending, pendingBytes);
    pending = [];
    pendingBytes = 0;
    return bytes;
  };
  const sendPart = async (bytes) => {
    if (!multipart) {
      assertDeclaredContent(contentType, bytes);
      multipart = await storage(() => env.ASSETS.createMultipartUpload(key, options));
    }
    parts.push(await storage(() => multipart.uploadPart(parts.length + 1, bytes)));
  };
  try {
    for await (let chunk of file) {
      // A full part is sent only once more data follows it, so a file of exactly one part is one put().
      while (chunk.length > PART_BYTES - pendingBytes) {
        const room = PART_BYTES - pendingBytes;
        pending.push(chunk.subarray(0, room));
        pendingBytes += room;
        chunk = chunk.subarray(room);
        await sendPart(takePending());
      }
      pending.push(chunk);
      pendingBytes += chunk.length;
    }
    if (pendingBytes === 0) throw new UploadRejected(413, "file_too_large");
    const tail = takePending();
    if (!multipart) {
      assertDeclaredContent(contentType, tail);
      await storage(() => env.ASSETS.put(key, tail, options));
    } else {
      await sendPart(tail);
      await storage(() => multipart.complete(parts));
    }
  } catch (error) {
    // R2 drops parts that are never completed after 7 days, so a failed abort only delays the clean-up.
    await multipart?.abort().catch(() => console.log(JSON.stringify({ event: "asset_abort_failed", key })));
    throw error;
  }
}

// Reads the "file" field of the multipart body and stores it. The declared length is never trusted: the
// parser counts the bytes that really arrive and stops at the limit.
async function receiveFile(request, env) {
  const maxFileSize = maxUploadBytes(env);
  const parts = parseMultipartRequest(request, {
    maxFileSize,
    maxTotalSize: maxFileSize + MULTIPART_OVERHEAD_BYTES,
    maxParts: 16,
  });
  for await (const part of parts) {
    if (part.name !== "file") continue;
    if (part.filename === undefined) break;
    const contentType = String(part.mediaType || "").toLowerCase();
    if (!ALLOWED_MEDIA.has(contentType.split("/", 1)[0])) throw new UploadRejected(415, "media_type_not_allowed");
    const rawTtl = Number(env.ASSET_TTL_SECONDS);
    const ttlSeconds = Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, rawTtl > 0 ? rawTtl : DEFAULT_TTL_SECONDS));
    const expiresAtMs = Date.now() + ttlSeconds * 1000;
    const expiresAt = new Date(expiresAtMs).toISOString();
    const key = assetKey(part.filename);
    await storeFile(env, key, part, contentType, {
      httpMetadata: { contentType, cacheControl: "private, max-age=300" },
      customMetadata: { expiresAt, expiresAtMs: String(expiresAtMs), originalName: safeFileName(part.filename) },
    });
    return { key, expiresAt };
  }
  throw new UploadRejected(400, "file_required");
}

async function refuse(request, response) {
  await request.body?.cancel().catch(() => undefined);
  return response;
}

async function upload(request, env) {
  const access = await canUpload(request, env);
  if (!access.ok) {
    if (access.mode === "rate-limited") return refuse(request, json({ error: "rate_limited" }, 429));
    if (access.mode === "limiter-unavailable") return refuse(request, json({ error: "public_upload_unavailable" }, 503));
    return refuse(request, json({ error: "unauthorized" }, 401));
  }
  // Only an early exit for an honest client; receiveFile enforces the limit on the bytes themselves.
  if (Number(request.headers.get("Content-Length") || 0) > maxUploadBytes(env) + MULTIPART_OVERHEAD_BYTES) {
    return refuse(request, json({ error: "file_too_large" }, 413));
  }
  try {
    // A bucket that is already full is refused from the (at most 60s old) count, before anything is written.
    const full = limitError(env, await cachedUsageSnapshot(env), 1);
    if (full) return refuse(request, full);
  } catch {
    return refuse(request, json({ error: "usage_unavailable", message: "无法确认当前 R2 用量，已停止上传以避免产生不可控费用。" }, 503));
  }
  let stored;
  try {
    stored = await receiveFile(request, env);
  } catch (error) {
    if (error instanceof UploadRejected) return json({ error: error.code }, error.status);
    if (error instanceof StorageFailure) return json({ error: "storage_unavailable" }, 503);
    if (error instanceof MaxFileSizeExceededError || error instanceof MaxTotalSizeExceededError) {
      return json({ error: "file_too_large" }, 413);
    }
    return json({ error: "multipart_required" }, 400);
  }
  const over = await rejectIfOverLimit(env, stored.key);
  if (over) return over;
  const url = `${publicBaseUrl(request, env)}/v1/assets/${encodeURIComponent(stored.key)}`;
  return json({ url, expiresAt: stored.expiresAt, channel: access.mode }, 201);
}

async function readAsset(request, env) {
  const key = assetPath(request);
  if (!key) return json({ error: "not_found" }, 404);
  const headOnly = request.method === "HEAD";
  const object = headOnly ? await env.ASSETS.head(key) : await env.ASSETS.get(key);
  if (!object) return json({ error: "not_found" }, 404);
  const expiresAtMs = assetExpiryMs(object);
  if (expiresAtMs !== null && expiresAtMs <= Date.now()) {
    await object.body?.cancel().catch(() => undefined);
    try {
      await env.ASSETS.delete(key);
      invalidateUsageCache(env);
    } catch {
      // Not served either way; the hourly sweep will try again.
    }
    return json({ error: "expired" }, 404);
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  const mediaType = String(headers.get("Content-Type") || "").split(";", 1)[0].trim().toLowerCase();
  if (!INLINE_MEDIA.test(mediaType)) headers.set("Content-Disposition", "attachment");
  if (!mediaType) headers.set("Content-Type", "application/octet-stream");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cache-Control", "private, max-age=300");
  headers.set(
    "X-Nomi-Asset-Expires-At",
    object.customMetadata?.expiresAt || (expiresAtMs !== null ? new Date(expiresAtMs).toISOString() : ""),
  );
  if (Number.isFinite(object.size)) headers.set("Content-Length", String(object.size));
  return new Response(headOnly ? null : object.body, { headers });
}

// Deletes objects whose expiry has passed, one batched delete per listed page (a page holds at most
// R2_BATCH_LIMIT keys, so it is always one call). Objects without a usable expiry are left alone and only
// counted. A backlog longer than one run's 10ms-CPU-safe call/object budget ends the run with complete: false
// and remembers where it stopped, so the next hourly run carries on instead of re-listing the same live
// objects forever. A page whose delete fails is not passed over; a saved position R2 rejects is dropped.
export async function cleanup(env) {
  const now = Date.now();
  const budget = r2CallBudget();
  // One call reads the saved position now, one is held back to write or clear it at the end.
  budget.used = 1;
  budget.limit -= 1;
  const saved = await env.ASSETS.get(CLEANUP_CURSOR_KEY);
  const startCursor = saved ? await new Response(saved.body).text() : undefined;
  let resume = startCursor;
  let failed = false;
  let deleted = 0;
  let deletedBytes = 0;
  let untrackedObjectCount = 0;
  try {
    for await (const { objects, nextCursor } of assetPages(env, budget, 1, startCursor)) {
      const expired = [];
      for (const object of objects) {
        const expiresAtMs = assetExpiryMs(object);
        if (expiresAtMs === null) untrackedObjectCount += 1;
        else if (expiresAtMs <= now) expired.push(object);
      }
      if (expired.length > 0) {
        budget.used += 1;
        await env.ASSETS.delete(expired.map((object) => object.key));
        deleted += expired.length;
        deletedBytes += expired.reduce((sum, object) => sum + Number(object.size || 0), 0);
      }
      resume = nextCursor;
    }
  } catch {
    failed = true;
    // Nothing listed or deleted from a saved position: treat it as stale and start over next time.
    if (resume === startCursor && deleted === 0) resume = undefined;
  }
  if (resume !== startCursor) {
    budget.used += 1;
    if (resume) await env.ASSETS.put(CLEANUP_CURSOR_KEY, resume);
    else await env.ASSETS.delete(CLEANUP_CURSOR_KEY);
  }
  invalidateUsageCache(env);
  return { deleted, deletedBytes, untrackedObjectCount, r2Calls: budget.used, complete: !failed && !budget.exhausted };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/v1/assets") return upload(request, env);
    if (request.method === "GET" && url.pathname === "/v1/usage") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      try {
        return usageResponse(request, env, await usageSnapshot(env));
      } catch {
        return json({ error: "usage_unavailable" }, 503);
      }
    }
    if (["GET", "HEAD"].includes(request.method) && url.pathname.startsWith("/v1/assets/")) {
      try {
        return await readAsset(request, env);
      } catch {
        return json({ error: "storage_unavailable" }, 503);
      }
    }
    return json({ error: "not_found" }, 404);
  },
  async scheduled(_event, env) {
    console.log(JSON.stringify({ event: "asset_cleanup", ...(await cleanup(env)) }));
  },
};
