import crypto from "node:crypto";
import { isJsonRecord, nowIso } from "../jsonUtils";
import type { HttpOperation, Mapping, ProfileKind } from "./types";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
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
  const name = String(item.name || "");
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
    if (stage.statusMapping) stages.statusMapping = { ...(stages.statusMapping || {}), ...stage.statusMapping };
  }
  const directCreate = extractLegacyStages(item.create).create;
  const directQuery = extractLegacyStages(item.query).create;
  if (directCreate) stages.create ||= directCreate;
  if (directQuery) stages.query ||= directQuery;
  if (isJsonRecord(item.statusMapping)) {
    stages.statusMapping = { ...(stages.statusMapping || {}), ...(item.statusMapping as Record<string, string[]>) };
  }
  return stages;
}

export function normalizeLegacyMappings(rawMappings: unknown): Mapping[] {
  const list = Array.isArray(rawMappings) ? rawMappings : [];
  const grouped = new Map<string, Mapping>();
  for (const item of list) {
    if (!isJsonRecord(item)) continue;
    const vendorKey = String(item.vendorKey || "").trim();
    const taskKind = (item.taskKind as ProfileKind) || "chat";
    if (!vendorKey) continue;
    const key = `${vendorKey}|${taskKind}`;
    const existing = grouped.get(key);
    const name = String(item.name || "");
    const isQueryRow = /\bquery\b/i.test(name);
    const stages = extractLegacyMappingRowStages(item);
    const id = String(item.id || "").trim() || `mapping-${crypto.randomUUID()}`;
    if (!existing) {
      if (!stages.create && !stages.query) continue;
      grouped.set(key, {
        id,
        vendorKey,
        taskKind,
        name: name.replace(/\s*\((create|query)\)\s*$/i, "").trim() || taskKind,
        enabled: typeof item.enabled === "boolean" ? item.enabled : true,
        create: stages.create || (stages.query as HttpOperation),
        ...(stages.query ? { query: stages.query } : {}),
        ...(stages.statusMapping ? { statusMapping: stages.statusMapping } : {}),
        createdAt: String(item.createdAt || nowIso()),
        updatedAt: nowIso(),
      });
      continue;
    }
    if (!existing.query && stages.query) existing.query = stages.query;
    if (!existing.query && stages.create && isQueryRow) existing.query = stages.create;
    if (stages.statusMapping) existing.statusMapping = { ...(existing.statusMapping || {}), ...stages.statusMapping };
    existing.updatedAt = nowIso();
  }
  return Array.from(grouped.values());
}
