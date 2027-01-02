/**
 * Single privacy-preserving projection boundary for renderer-bound catalog snapshots.
 *
 * Both initial load (`getModelCatalogSnapshot`, individual read IPCs) and commit-boundary pushes
 * (`commitCatalogChange`) pass through the exact same projections so secrets, credentials,
 * historical verification inputs, and host home paths cannot cross IPC on either path.
 */
import path from "node:path";
import type { BillingModelKind, HttpOperation, Mapping, Model, ProfileKind, Vendor } from "./types";
import type { ModelCatalogReadOnlyStatus } from "./catalogFileAccess";
import type { ModelAvailability } from "../shared/modelAvailability";
import type { GenerationConnectionPreview, GenerationRecommendationSnapshot } from "../shared/contracts/generationRecommendationContract";
import type { ModelNameSource } from "../shared/modelArchetypes/modelNameSource";
import { projectRendererCatalogModel, projectRendererCatalogVendor } from "./catalogModelAvailability";

const SENSITIVE_HEADER_NAME_RE = /^(?:authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|x-auth-token|cookie|set-cookie)$/i;
const SENSITIVE_QUERY_KEY_RE = /^(?:api[_-]?key|token|access[_-]?token|secret|auth)$/i;
const PURE_TEMPLATE_VALUE_RE = /^(?:(?:Bearer|Key|Basic|Token)\s+)?\{\{[^{}]+\}\}$/i;
const SECRET_TOKEN_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{8,}|nomi-sentinel-[A-Za-z0-9_-]+)\b/gi;
const POSIX_HOME_PATH_RE = /\/(?:Users|home)\/[^\s"'`):,]+/g;
const WINDOWS_HOME_PATH_RE = /[A-Za-z]:\\Users\\[^\s"'`):,]+/g;
const CREDENTIAL_URL_RE = /(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;

type RendererCatalogVendor = ReturnType<typeof projectRendererCatalogVendor>;
type RendererCatalogModel = Omit<
  Model & {
    published: boolean;
    publishedModes: ProfileKind[];
    availability: ModelAvailability;
    formatInProgress: boolean;
    modelNameSource: ModelNameSource;
    cannotSeePictures?: true;
  },
  "meta"
> & Pick<Model, "meta">;

type RendererCatalogHealthIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  vendorKey?: string;
  modelKey?: string;
  kind?: BillingModelKind;
};

export type RendererCatalogHealth = {
  ok: boolean;
  readOnly: ModelCatalogReadOnlyStatus | null;
  counts: {
    vendors: number;
    enabledVendors: number;
    models: number;
    enabledModels: number;
    mappings: number;
    enabledMappings: number;
    enabledApiKeys: number;
  };
  byKind: Array<{
    kind: BillingModelKind;
    enabledModels: number;
    executableModels: number;
  }>;
  issues: RendererCatalogHealthIssue[];
};

export type RendererCatalogSnapshotPayload = Readonly<{
  revision: number;
  vendors: readonly RendererCatalogVendor[];
  models: readonly RendererCatalogModel[];
  mappings: readonly Mapping[];
  health: RendererCatalogHealth;
  generationRecommendations: GenerationRecommendationSnapshot;
  connectionPreview: GenerationConnectionPreview;
}>;

/** Scrub host home paths, URL basic-auth credentials, and raw tokens from renderer-bound diagnostics. */
export function sanitizeRendererDiagnosticText(value: unknown): string {
  return String(value ?? "")
    .replace(CREDENTIAL_URL_RE, "$1***@")
    .replace(SECRET_TOKEN_RE, "[redacted]")
    .replace(POSIX_HOME_PATH_RE, (matched) => path.posix.basename(matched) || "[path]")
    .replace(WINDOWS_HOME_PATH_RE, (matched) => path.win32.basename(matched) || "[path]");
}

function sanitizeHttpOperation(op: HttpOperation | undefined): HttpOperation | undefined {
  if (!op) return undefined;
  let headersChanged = false;
  let nextHeaders: Record<string, string> | undefined = op.headers;
  if (op.headers && typeof op.headers === "object") {
    const cleaned: Record<string, string> = {};
    for (const [key, rawValue] of Object.entries(op.headers)) {
      const value = String(rawValue ?? "");
      if (SENSITIVE_HEADER_NAME_RE.test(key.trim()) && !PURE_TEMPLATE_VALUE_RE.test(value.trim())) {
        headersChanged = true;
        continue;
      }
      if (SECRET_TOKEN_RE.test(value)) {
        SECRET_TOKEN_RE.lastIndex = 0;
        headersChanged = true;
        continue;
      }
      SECRET_TOKEN_RE.lastIndex = 0;
      cleaned[key] = value;
    }
    if (headersChanged) {
      nextHeaders = Object.keys(cleaned).length > 0 ? cleaned : undefined;
    }
  }
  let queryChanged = false;
  let nextQuery: Record<string, unknown> | undefined = op.query;
  if (op.query && typeof op.query === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, rawValue] of Object.entries(op.query)) {
      if (
        SENSITIVE_QUERY_KEY_RE.test(key.trim())
        && typeof rawValue === "string"
        && !rawValue.includes("{{")
      ) {
        queryChanged = true;
        continue;
      }
      cleaned[key] = rawValue;
    }
    if (queryChanged) {
      nextQuery = Object.keys(cleaned).length > 0 ? cleaned : undefined;
    }
  }
  if (!headersChanged && !queryChanged) return op;
  const copy: HttpOperation = { ...op };
  if (nextHeaders === undefined) delete copy.headers;
  else copy.headers = nextHeaders;
  if (nextQuery === undefined) delete copy.query;
  else copy.query = nextQuery;
  return copy;
}

/** Renderer boundary for mappings: preserve request/wire structure, strip any literal credentials. */
export function projectRendererCatalogMapping(mapping: Mapping): Mapping {
  const create = sanitizeHttpOperation(mapping.create) ?? mapping.create;
  const query = sanitizeHttpOperation(mapping.query);
  const result = sanitizeHttpOperation(mapping.result);
  if (create === mapping.create && query === mapping.query && result === mapping.result) {
    return mapping;
  }
  return {
    ...mapping,
    create,
    ...(query !== undefined ? { query } : {}),
    ...(result !== undefined ? { result } : {}),
  };
}

function sanitizeReadOnlyStatus(readOnly: ModelCatalogReadOnlyStatus | null | undefined): ModelCatalogReadOnlyStatus | null {
  if (!readOnly) return null;
  if (readOnly.reason === "newer_on_disk") {
    return {
      reason: "newer_on_disk",
      diskVersion: readOnly.diskVersion,
      appVersion: readOnly.appVersion,
    };
  }
  if (readOnly.reason === "invalid_schema") {
    return {
      reason: "invalid_schema",
      detail: sanitizeRendererDiagnosticText(readOnly.detail),
    };
  }
  const rawQuarantined = typeof readOnly.quarantinedPath === "string" ? readOnly.quarantinedPath.trim() : "";
  const sanitizedQuarantined = rawQuarantined
    ? (rawQuarantined.includes("\\") ? path.win32.basename(rawQuarantined) : path.posix.basename(rawQuarantined))
    : null;
  return {
    reason: "unreadable_file",
    detail: sanitizeRendererDiagnosticText(readOnly.detail),
    quarantinedPath: sanitizedQuarantined,
  };
}

/** Renderer boundary for catalog health: allowlist fields and strip host home paths / tokens. */
export function projectRendererCatalogHealth(raw: unknown): RendererCatalogHealth {
  const health = (raw && typeof raw === "object" ? raw : {}) as Partial<RendererCatalogHealth>;
  const counts = health.counts ?? {
    vendors: 0,
    enabledVendors: 0,
    models: 0,
    enabledModels: 0,
    mappings: 0,
    enabledMappings: 0,
    enabledApiKeys: 0,
  };
  return {
    ok: health.ok === true,
    readOnly: sanitizeReadOnlyStatus(health.readOnly),
    counts: {
      vendors: Number(counts.vendors) || 0,
      enabledVendors: Number(counts.enabledVendors) || 0,
      models: Number(counts.models) || 0,
      enabledModels: Number(counts.enabledModels) || 0,
      mappings: Number(counts.mappings) || 0,
      enabledMappings: Number(counts.enabledMappings) || 0,
      enabledApiKeys: Number(counts.enabledApiKeys) || 0,
    },
    byKind: Array.isArray(health.byKind)
      ? health.byKind.map((item) => ({
          kind: item.kind,
          enabledModels: Number(item.enabledModels) || 0,
          executableModels: Number(item.executableModels) || 0,
        }))
      : [],
    issues: Array.isArray(health.issues)
      ? health.issues.map((issue) => ({
          code: String(issue.code),
          severity: issue.severity === "warning" ? "warning" : "error",
          message: sanitizeRendererDiagnosticText(issue.message),
          ...(issue.vendorKey ? { vendorKey: String(issue.vendorKey) } : {}),
          ...(issue.modelKey ? { modelKey: String(issue.modelKey) } : {}),
          ...(issue.kind ? { kind: issue.kind } : {}),
        }))
      : [],
  };
}

/** Build the single sanitized, revisioned catalog snapshot shared by initial load and commit pushes. */
export function buildRendererCatalogSnapshot(input: {
  revision: number;
  vendors: readonly Vendor[];
  models: readonly (Model & {
    published: boolean;
    publishedModes: ProfileKind[];
    availability: ModelAvailability;
    formatInProgress: boolean;
    modelNameSource: ModelNameSource;
    cannotSeePictures?: true;
  })[];
  mappings: readonly Mapping[];
  health: unknown;
  generationRecommendations: GenerationRecommendationSnapshot;
  connectionPreview: GenerationConnectionPreview;
}): RendererCatalogSnapshotPayload {
  return {
    revision: input.revision,
    vendors: input.vendors.map(projectRendererCatalogVendor),
    models: input.models.map(projectRendererCatalogModel),
    mappings: input.mappings.map(projectRendererCatalogMapping),
    health: projectRendererCatalogHealth(input.health),
    generationRecommendations: input.generationRecommendations,
    connectionPreview: input.connectionPreview,
  };
}
