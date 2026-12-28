// 模型目录**那一个文件**怎么安全地读、怎么校验盘面结构、怎么在迁移前留底、以及「它现在为什么只能读不能改」
// ——这几件事住这里；catalogStore 只管事务与业务写入（R9 分层：巨壳只减不增）。
//
// 6 态分流（missing / unreadable / corrupt_json / invalid_schema / newer / ok）：
//   · 只有真正 ENOENT（missing）才允许初始化；
//   · 只有语法损坏（corrupt_json）才改名留底 `.broken-*.json`；
//   · 结构非法（invalid_schema）与高版本（newer）原地保留原字节、不挪文件、拒写；
//   · 外部修好文件后下一次读自动销账恢复。
import { fileVersionStamp } from "../fileIdentity";
import fs from "node:fs";
import path from "node:path";

import { isJsonRecord } from "../jsonUtils";
import {
  clearConfigReadFailure,
  configNeverExisted,
  configQuarantineNotice,
  configReadFailure,
  quarantineUnreadableConfigFile,
  readConfigFile,
  recordConfigReadFailure,
  snapshotConfigVersion,
} from "../configFileStore";
import { CATALOG_FILE, getSettingsRoot } from "../runtimePaths";
import { extractLegacyMappingRowStages } from "./legacyMappingMigration";
import { isCatalogNetworkConflictError } from "./networkConfigStore";
import { CURRENT_CATALOG_VERSION, type CatalogState, type CatalogVersion, type PersistedCatalogState } from "./types";

export function catalogPath(): string {
  return path.join(getSettingsRoot(), CATALOG_FILE);
}

/**
 * 目录为什么读不了 / 为什么改不了的结构化答案。界面拿它出横幅（「你的配置没丢，是……」），
 * 不再靠渲染层从一个空列表里猜（根因：`rootcause-config-loss-on-reinstall.md` §0）。
 */
export type ModelCatalogReadOnlyStatus =
  | { reason: "newer_on_disk"; diskVersion: number; appVersion: number }
  | { reason: "invalid_schema"; detail: string }
  | { reason: "unreadable_file"; detail: string; quarantinedPath: string | null };

export type CatalogReadOutcome =
  | { kind: "missing" }
  | { kind: "unreadable"; detail: string }
  | { kind: "corrupt_json"; detail: string; quarantinedPath: string | null }
  | { kind: "invalid_schema"; detail: string }
  | {
      kind: "newer";
      version: number;
      compatibility: "compatible_projection" | "incompatible_projection";
      raw?: CatalogState;
    }
  | { kind: "ok"; version: CatalogVersion; raw: CatalogState };

export type CatalogDiskShapeValidation = Extract<CatalogReadOutcome, { kind: "invalid_schema" | "newer" | "ok" }>;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function describeInvalidVersion(version: unknown): string {
  if (version === undefined) return "missing";
  if (version === null) return "null";
  if (typeof version === "number") return Number.isFinite(version) ? String(version) : "non-finite number";
  if (Array.isArray(version)) return "array";
  return typeof version;
}

function safeDiagnosticFieldKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\\/@\s]/.test(trimmed) || trimmed.length > 64 || /^(?:sk-|nomi-sentinel-)/i.test(trimmed)) {
    return "[redacted-key]";
  }
  return trimmed;
}

function validateCatalogCollections(
  raw: Record<string, unknown>,
  version: number,
): { ok: true; normalized: CatalogState } | { ok: false; detail: string } {
  if (!Array.isArray(raw.vendors)) return { ok: false, detail: "vendors must be an array" };
  for (let i = 0; i < raw.vendors.length; i += 1) {
    const vendor = raw.vendors[i];
    if (!isJsonRecord(vendor) || !isNonEmptyString(vendor.key)) {
      return { ok: false, detail: `vendors[${i}] must be an object with a non-empty key` };
    }
  }

  if (!Array.isArray(raw.models)) return { ok: false, detail: "models must be an array" };
  for (let i = 0; i < raw.models.length; i += 1) {
    const model = raw.models[i];
    if (!isJsonRecord(model) || !isNonEmptyString(model.vendorKey) || !isNonEmptyString(model.modelKey)) {
      return { ok: false, detail: `models[${i}] must be an object with non-empty vendorKey and modelKey` };
    }
  }

  if (!Array.isArray(raw.mappings)) return { ok: false, detail: "mappings must be an array" };
  for (let i = 0; i < raw.mappings.length; i += 1) {
    const mapping = raw.mappings[i];
    if (!isJsonRecord(mapping) || !isNonEmptyString(mapping.vendorKey)) {
      return { ok: false, detail: `mappings[${i}] must be an object with a non-empty vendorKey` };
    }
    if (version <= 2) {
      const stages = extractLegacyMappingRowStages(mapping);
      if (!stages.create && !stages.query) {
        return { ok: false, detail: `mappings[${i}] is missing valid legacy request/response stages` };
      }
    } else {
      if (!isJsonRecord(mapping.create) || !isNonEmptyString(mapping.create.method) || !isNonEmptyString(mapping.create.path)) {
        return { ok: false, detail: `mappings[${i}].create must be an object with method and path` };
      }
    }
  }

  if (raw.apiKeysByVendor === undefined) {
    if (version === CURRENT_CATALOG_VERSION) {
      return { ok: false, detail: "apiKeysByVendor must be an object" };
    }
    return { ok: true, normalized: { ...raw, apiKeysByVendor: {} } as unknown as CatalogState };
  }
  if (!isJsonRecord(raw.apiKeysByVendor)) {
    return { ok: false, detail: "apiKeysByVendor must be an object" };
  }
  for (const [vendorKey, record] of Object.entries(raw.apiKeysByVendor)) {
    if (!isJsonRecord(record)) {
      return { ok: false, detail: `apiKeysByVendor[${safeDiagnosticFieldKey(vendorKey)}] must be an object` };
    }
  }
  return { ok: true, normalized: raw as unknown as CatalogState };
}

/**
 * Version-aware on-disk catalog skeleton validator.
 * Rejects missing/zero/negative/non-integer versions, malformed collection shapes, and null/identitiless elements.
 * Distinguishes compatible vs incompatible future versions (both read-only) and normalizes omitted historical
 * `apiKeysByVendor` before migration.
 */
export function validateCatalogDiskShape(raw: unknown): CatalogDiskShapeValidation {
  if (!isJsonRecord(raw)) {
    return { kind: "invalid_schema", detail: "catalog root must be a JSON object" };
  }
  const version = raw.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { kind: "invalid_schema", detail: `catalog version must be a positive integer (got ${describeInvalidVersion(version)})` };
  }
  const collections = validateCatalogCollections(raw, version);
  if (version > CURRENT_CATALOG_VERSION) {
    if (collections.ok) {
      return { kind: "newer", version, compatibility: "compatible_projection", raw: collections.normalized };
    }
    return { kind: "newer", version, compatibility: "incompatible_projection" };
  }
  if (!collections.ok) {
    return { kind: "invalid_schema", detail: collections.detail };
  }
  return { kind: "ok", version: version as CatalogVersion, raw: collections.normalized };
}

function classifyParsedCatalog(value: unknown, filePath: string): CatalogReadOutcome {
  const verdict = validateCatalogDiskShape(value);
  if (verdict.kind === "invalid_schema") {
    recordConfigReadFailure(filePath, "invalid_schema", verdict.detail);
    return verdict;
  }
  clearConfigReadFailure(filePath);
  return verdict;
}

/**
 * 目录文件的唯一读口：6 态分流（missing / unreadable / corrupt_json / invalid_schema / newer / ok）。
 * 不做写盘、不改名；只记录失败账本或在新文件恢复可读时自动销账。
 */
export function readCatalogFile(): CatalogReadOutcome {
  const filePath = catalogPath();
  const outcome = readConfigFile<unknown>(filePath);
  if (outcome.status === "missing") {
    // Externally deleting an invalid/unreadable file (when not quarantined by Nomi) clears the stale ledger
    // so reads, readOnlyStatus, and writes all agree that the file is genuinely missing.
    if (!configQuarantineNotice(filePath)) clearConfigReadFailure(filePath);
    return { kind: "missing" };
  }
  if (outcome.status === "failed") {
    if (outcome.reason === "corrupt") {
      return {
        kind: "corrupt_json",
        detail: outcome.message,
        quarantinedPath: configQuarantineNotice(filePath)?.quarantinedPath ?? null,
      };
    }
    if (outcome.reason === "invalid_schema") {
      return { kind: "invalid_schema", detail: outcome.message };
    }
    return { kind: "unreadable", detail: outcome.message };
  }
  return classifyParsedCatalog(outcome.value, filePath);
}

/** 只核对同一次派发里已经读过的文件；不能作为下一次读目录的缓存键。 */
export async function dispatchFileStamp(): Promise<string | undefined> {
  try {
    const info = await fs.promises.stat(catalogPath(), { bigint: true });
    return info.isFile() && info.dev && info.ino && info.ctimeNs > 0n ? fileVersionStamp(info) : undefined;
  } catch {
    // 无法证明还是同一文件，强制下一个核对走完整读盘。
    return undefined;
  }
}

/** 盘上目录文件的原始字节（读缓存的键）；读不到返回 null，交给 readCatalogFile 走正规的缺失/失败路径。 */
export function readCatalogFileBytes(): string | null {
  try {
    return fs.readFileSync(catalogPath(), "utf8");
  } catch {
    return null;
  }
}

/**
 * Single parser for cached byte reads: parses and validates bytes through `validateCatalogDiskShape`
 * so catalogStore never maintains a second JSON/shape parser.
 */
export function readCatalogFromBytes(bytes: string | null): CatalogReadOutcome {
  if (bytes === null) return readCatalogFile();
  const filePath = catalogPath();
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const message = error.message;
    recordConfigReadFailure(filePath, "corrupt", message);
    return {
      kind: "corrupt_json",
      detail: message,
      quarantinedPath: configQuarantineNotice(filePath)?.quarantinedPath ?? null,
    };
  }
  return classifyParsedCatalog(parsed, filePath);
}

/** Map a 6-state read outcome to the UI read-only status (single owner; no duplicate checks in catalogStore). */
export function readOnlyStatusForOutcome(outcome: CatalogReadOutcome): ModelCatalogReadOnlyStatus | null {
  const filePath = catalogPath();
  switch (outcome.kind) {
    case "ok":
      return null;
    case "missing": {
      const notice = configQuarantineNotice(filePath);
      return notice
        ? { reason: "unreadable_file", detail: notice.message, quarantinedPath: notice.quarantinedPath }
        : null;
    }
    case "newer":
      return { reason: "newer_on_disk", diskVersion: outcome.version, appVersion: CURRENT_CATALOG_VERSION };
    case "invalid_schema":
      return { reason: "invalid_schema", detail: outcome.detail };
    case "corrupt_json":
      return {
        reason: "unreadable_file",
        detail: outcome.detail,
        quarantinedPath: outcome.quarantinedPath ?? configQuarantineNotice(filePath)?.quarantinedPath ?? null,
      };
    case "unreadable":
      return { reason: "unreadable_file", detail: outcome.detail, quarantinedPath: null };
  }
}

export function defaultCatalogState(): PersistedCatalogState {
  // v0.8: empty catalog. Fresh users add their own models via the Wizard.
  return {
    version: CURRENT_CATALOG_VERSION,
    unverifiedUsableRecovered: true,
    modelDeclarationDefaultsApplied: true,
    vendors: [],
    models: [],
    mappings: [],
    apiKeysByVendor: {},
  } as unknown as PersistedCatalogState;
}

/** 产品从 readOnlyStatusForOutcome 拿同一份状态。 @internal 只给测试用 */
export function modelCatalogReadOnlyStatus(): ModelCatalogReadOnlyStatus | null {
  return readOnlyStatusForOutcome(readCatalogFile());
}

/**
 * Reconcile + forward-migrate a catalog without crashing read/startup paths when an on-disk
 * network credential conflict causes the write guard to refuse persisting. On conflict refusal,
 * neither the main catalog nor a version snapshot is written and `writeRefused` is returned `true`.
 */
export function migrateReconciledCatalogNonFatal(
  raw: CatalogState,
  deps: {
    reconcile: (state: CatalogState) => { state: PersistedCatalogState; hadLockedCheck: boolean };
    migrate: (state: CatalogState, write: (next: CatalogState) => CatalogState) => CatalogState;
    writeCatalog: (state: PersistedCatalogState, options?: { skipPreMigrationSnapshot?: boolean }) => PersistedCatalogState;
  },
): { state: PersistedCatalogState; wroteOrRefused: boolean; writeRefused: boolean; hadLockedCheck: boolean } {
  const preReconciled = deps.reconcile(raw);
  let wroteOrRefused = false;
  let writeRefused = false;
  let snapshotted = false;
  const migrated = deps.migrate(preReconciled.state, (next) => {
    wroteOrRefused = true;
    try {
      const written = deps.writeCatalog(next as PersistedCatalogState, { skipPreMigrationSnapshot: snapshotted });
      snapshotted = true;
      return written;
    } catch (error) {
      if (isCatalogNetworkConflictError(error)) {
        writeRefused = true;
        return next;
      }
      throw error;
    }
  });
  return {
    state: migrated as PersistedCatalogState,
    wroteOrRefused,
    writeRefused,
    hadLockedCheck: preReconciled.hadLockedCheck,
  };
}

/**
 * Run startup seed application on the catalog file without crashing when an on-disk network
 * credential conflict blocks persisting either forward migration or seed updates.
 */
export function runCatalogStartupSeed(deps: {
  reconcile: (state: CatalogState) => { state: PersistedCatalogState; hadLockedCheck: boolean };
  migrate: (state: CatalogState, write: (next: CatalogState) => CatalogState) => CatalogState;
  writeCatalog: (state: PersistedCatalogState, options?: { skipPreMigrationSnapshot?: boolean }) => PersistedCatalogState;
  applySeeds: (base: CatalogState, now: string, opts: { isFreshCatalog: boolean }) => { state: CatalogState; changed: boolean };
  commit: (state: PersistedCatalogState) => void;
  onFreshInstall?: () => void;
}): void {
  const outcome = readCatalogFile();
  if (outcome.kind !== "missing" && outcome.kind !== "ok") return;
  if (outcome.kind === "missing" && configQuarantineNotice(catalogPath())) return;
  // 启动时在写入种子前认定。只有正本缺失且连备份、改名留底都没有，才可能是新装。
  const firstInstall = outcome.kind === "missing" && configNeverExisted(catalogPath());
  const current = outcome.kind === "ok" ? outcome.raw : null;
  const migrated = current ? migrateReconciledCatalogNonFatal(current, deps) : null;
  if (migrated?.writeRefused) return;
  const { state, changed } = deps.applySeeds(migrated ? migrated.state : defaultCatalogState(), new Date().toISOString(), {
    isFreshCatalog: current === null,
  });
  if (!current || changed) {
    try {
      deps.commit(state as PersistedCatalogState);
    } catch (error) {
      if (!isCatalogNetworkConflictError(error)) throw error;
      return;
    }
    if (firstInstall) deps.onFreshInstall?.();
  }
}

/**
 * Single owner of the 6-state catalog load transition (missing / corrupt_json / unreadable /
 * invalid_schema / newer / ok) from raw bytes into a persisted state + readOnly status.
 */
export function loadPersistedCatalogFromBytes(
  bytes: string | null,
  deps: {
    writeCatalog: (state: PersistedCatalogState, options?: { skipPreMigrationSnapshot?: boolean }) => PersistedCatalogState;
    migrate: (state: CatalogState, write: (next: CatalogState) => CatalogState) => CatalogState;
    reconcile: (state: CatalogState) => { state: PersistedCatalogState; hadLockedCheck: boolean };
  },
): { persisted: PersistedCatalogState; readOnly: ModelCatalogReadOnlyStatus | null; cacheable: boolean } {
  const filePath = catalogPath();
  const outcome = readCatalogFromBytes(bytes);
  if (outcome.kind === "missing") {
    if (configQuarantineNotice(filePath)) {
      return { persisted: defaultCatalogState(), readOnly: readOnlyStatusForOutcome(outcome), cacheable: false };
    }
    return { persisted: deps.writeCatalog(defaultCatalogState()), readOnly: null, cacheable: false };
  }
  if (outcome.kind === "corrupt_json" || outcome.kind === "unreadable" || outcome.kind === "invalid_schema") {
    const finalOutcome = outcome.kind === "corrupt_json"
      ? { ...outcome, quarantinedPath: quarantineUnreadableConfigFile(filePath) }
      : outcome;
    return { persisted: defaultCatalogState(), readOnly: readOnlyStatusForOutcome(finalOutcome), cacheable: false };
  }
  if (outcome.kind === "newer") {
    const base = outcome.compatibility === "compatible_projection" && outcome.raw
      ? (outcome.raw as PersistedCatalogState)
      : ({ ...defaultCatalogState(), version: outcome.version as CatalogVersion } as PersistedCatalogState);
    return { persisted: base, readOnly: readOnlyStatusForOutcome(outcome), cacheable: bytes !== null };
  }
  const migrated = migrateReconciledCatalogNonFatal(outcome.raw, deps);
  return {
    persisted: migrated.state,
    readOnly: null,
    cacheable: bytes !== null && !migrated.wroteOrRefused && !migrated.hadLockedCheck,
  };
}

/**
 * 跨版本迁移前留一份带版本号的底（`model-catalog.v<旧版本>.bak.json`，保留最近几份）。
 *
 * 这是「装了新版、又装回旧版」唯一的解药：新版把文件升到 v13 之后旧版读不懂它，但旧版能认领
 * v9 那一份。日常写轮转出来的 `.bak` 救不了这个场景——它会被升级之后的每一次写覆盖掉。
 * 幂等（同版本留过就跳过），所以它挂在每次读上也只在真要迁移的那一次做一次拷贝。
 */
export function snapshotBeforeMigration(parsed: CatalogState): CatalogState {
  const version = typeof parsed.version === "number" ? parsed.version : null;
  if (version != null && version >= 1 && (version < CURRENT_CATALOG_VERSION || (version === CURRENT_CATALOG_VERSION && (!parsed.unverifiedUsableRecovered || !parsed.modelDeclarationDefaultsApplied)))) {
    snapshotConfigVersion(catalogPath(), version);
  }
  return parsed;
}

/**
 * 只读保护（唯一写前守门）：写盘前先看磁盘当前文件——若不可读、语法损坏、结构非法或高于本应用版本，
 * 一律拒绝写回（抛错），保留磁盘原字节。外部修好文件后 readCatalogFile 自动销账放行。
 */
export function assertCatalogWritable(): CatalogState | null {
  const outcome = readCatalogFile();
  if (outcome.kind === "invalid_schema") {
    throw new Error(
      `[catalog] refusing to write: catalog file has an invalid schema (${outcome.detail}). `
        + `CATALOG_INVALID_SCHEMA_READ_ONLY — the existing file is left untouched in place.`,
    );
  }
  if (outcome.kind === "unreadable" || outcome.kind === "corrupt_json") {
    const quarantined = outcome.kind === "corrupt_json" ? outcome.quarantinedPath : null;
    throw new Error(
      `[catalog] refusing to write: the catalog file could not be read (${outcome.kind}: ${outcome.detail}). `
        + `CATALOG_UNREADABLE_READ_ONLY — the existing file is left untouched${quarantined ? ` (kept as ${quarantined})` : ""}.`,
    );
  }
  if (outcome.kind === "newer") {
    throw new Error(
      `[catalog] refusing to write: on-disk version ${outcome.version} > app version ${CURRENT_CATALOG_VERSION} (read-only to avoid silent downgrade). Update the app to edit this catalog.`,
    );
  }
  const failure = configReadFailure(catalogPath());
  if (failure) {
    throw new Error(
      `[catalog] refusing to write: the catalog file could not be read (${failure.reason}: ${failure.message}). `
        + `CATALOG_UNREADABLE_READ_ONLY — the existing file is left untouched${failure.quarantinedPath ? ` (kept as ${failure.quarantinedPath})` : ""}.`,
    );
  }
  return outcome.kind === "ok" ? outcome.raw : null;
}

/** Write-boundary guard: checks disk writability AND guarantees the outgoing catalog state satisfies disk schema. */
export function assertCatalogStateWritable(state: PersistedCatalogState): CatalogState | null {
  const diskRaw = assertCatalogWritable();
  const shape = validateCatalogDiskShape(state);
  if (shape.kind !== "ok") {
    const reason = shape.kind === "invalid_schema" ? shape.detail : `version ${shape.version} exceeds ${CURRENT_CATALOG_VERSION}`;
    throw new Error(`[catalog] refusing to write invalid catalog shape (${reason}). CATALOG_WRITE_SCHEMA_INVALID`);
  }
  return diskRaw;
}
