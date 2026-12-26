import crypto from "node:crypto";
import { isJsonRecord, nowIso } from "../jsonUtils";
import type { HttpOperation, Mapping, ProfileKind } from "./types";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function extractLegacyStages(raw: unknown): {
  create?: HttpOperation;
  query?: HttpOperation;
  statusMapping?: Record<string, string[]>;
} {
  if (!isJsonRecord(raw)) return {};
  const out: { create?: HttpOperation; query?: HttpOperation; statusMapping?: Record<string, string[]> } = {};
  const opFrom = (value: unknown): HttpOperation | undefined => {
    if (!isJsonRecord(value)) return undefined;
    const inner = isJsonRecord(value.default) ? value.default : value;
    return isNonEmptyString(inner.method) && isNonEmptyString(inner.path)
      ? inner as unknown as HttpOperation
      : undefined;
  };
  // A bare operation can itself contain HTTP query parameters. Only treat the
  // payload as an envelope when its v2 marker or nested operations prove it.
  if (isNonEmptyString(raw.method) && isNonEmptyString(raw.path)) {
    out.create = raw as unknown as HttpOperation;
  } else if (raw.version === "v2" || opFrom(raw.create) || opFrom(raw.query)) {
    const create = opFrom(raw.create);
    const query = opFrom(raw.query);
    if (create) out.create = create;
    if (query) out.query = query;
    if (isJsonRecord(raw.status_mapping)) out.statusMapping = raw.status_mapping as Record<string, string[]>;
  }
  return out;
}

function mergeStatusMappings(
  primary: Record<string, string[]> | undefined,
  secondary: Record<string, string[]> | undefined,
): Record<string, string[]> | undefined {
  if (!primary && !secondary) return undefined;
  const keys = Array.from(new Set([...Object.keys(primary || {}), ...Object.keys(secondary || {})])).sort();
  if (keys.length === 0) return undefined;
  const out: Record<string, string[]> = {};
  for (const key of keys) {
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const source of [primary, secondary]) {
      const list = source?.[key];
      if (!Array.isArray(list)) continue;
      for (const value of list) {
        if (typeof value !== "string" || seen.has(value)) continue;
        seen.add(value);
        merged.push(value);
      }
    }
    if (merged.length > 0) out[key] = merged;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Single source of truth for extracting executable stages from a legacy v1/v2 mapping row.
 * Shared by `validateCatalogDiskShape` and `normalizeLegacyMappings` so a row that passes
 * validation can never be silently dropped during v2→v3 migration.
 */
export function extractLegacyMappingRowStages(item: Record<string, unknown>): {
  create?: HttpOperation;
  query?: HttpOperation;
  statusMapping?: Record<string, string[]>;
} {
  const name = stringOrEmpty(item.name);
  const isQueryRow = /\bquery\b/i.test(name);
  const stages: { create?: HttpOperation; query?: HttpOperation; statusMapping?: Record<string, string[]> } = {};
  for (const stage of [
    extractLegacyStages(item.requestMapping),
    extractLegacyStages(item.requestProfile),
    extractLegacyStages(item.responseMapping),
  ]) {
    if (stage.create && isQueryRow && !stage.query) stages.query ||= stage.create;
    else {
      if (stage.create) stages.create ||= stage.create;
      if (stage.query) stages.query ||= stage.query;
    }
    if (stage.statusMapping) stages.statusMapping = mergeStatusMappings(stages.statusMapping, stage.statusMapping);
  }
  const directCreate = extractLegacyStages(item.create).create;
  const directQuery = extractLegacyStages(item.query).create;
  if (directCreate) stages.create ||= directCreate;
  if (directQuery) stages.query ||= directQuery;
  if (isJsonRecord(item.statusMapping)) {
    stages.statusMapping = mergeStatusMappings(stages.statusMapping, item.statusMapping as Record<string, string[]>);
  }
  return stages;
}

type LegacyMappingBucket = {
  vendorKey: string;
  taskKind: ProfileKind;
  create?: HttpOperation;
  query?: HttpOperation;
  createStatusMapping?: Record<string, string[]>;
  queryStatusMapping?: Record<string, string[]>;
  createItem?: Record<string, unknown>;
  fallbackItem: Record<string, unknown>;
};

export function normalizeLegacyMappings(rawMappings: unknown): Mapping[] {
  const list = Array.isArray(rawMappings) ? rawMappings : [];
  const grouped = new Map<string, LegacyMappingBucket>();
  for (const item of list) {
    if (!isJsonRecord(item)) continue;
    const vendorKey = stringOrEmpty(item.vendorKey).trim();
    const taskKind = (isNonEmptyString(item.taskKind) ? (item.taskKind as ProfileKind) : "chat");
    if (!vendorKey) continue;
    const stages = extractLegacyMappingRowStages(item);
    if (!stages.create && !stages.query) continue;
    const key = `${vendorKey}|${taskKind}`;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { vendorKey, taskKind, fallbackItem: item };
      grouped.set(key, bucket);
    }
    if (stages.create && !bucket.create) {
      bucket.create = stages.create;
      bucket.createItem = item;
    }
    if (stages.query && !bucket.query) {
      bucket.query = stages.query;
    }
    if (stages.statusMapping) {
      if (stages.create && !stages.query) {
        bucket.createStatusMapping = mergeStatusMappings(bucket.createStatusMapping, stages.statusMapping);
      } else {
        bucket.queryStatusMapping = mergeStatusMappings(bucket.queryStatusMapping, stages.statusMapping);
      }
    }
  }
  const now = nowIso();
  return Array.from(grouped.values()).map((bucket) => {
    const primary = bucket.createItem ?? bucket.fallbackItem;
    const id = stringOrEmpty(primary.id).trim() || `mapping-${crypto.randomUUID()}`;
    const rawName = stringOrEmpty(primary.name);
    const createdAt = stringOrEmpty(primary.createdAt) || now;
    const statusMapping = mergeStatusMappings(bucket.queryStatusMapping, bucket.createStatusMapping);
    return {
      id,
      vendorKey: bucket.vendorKey,
      taskKind: bucket.taskKind,
      name: rawName.replace(/\s*\((create|query)\)\s*$/i, "").trim() || bucket.taskKind,
      enabled: typeof primary.enabled === "boolean" ? primary.enabled : true,
      create: bucket.create ?? (bucket.query as HttpOperation),
      ...(bucket.query ? { query: bucket.query } : {}),
      ...(statusMapping ? { statusMapping } : {}),
      createdAt,
      updatedAt: now,
    };
  });
}
