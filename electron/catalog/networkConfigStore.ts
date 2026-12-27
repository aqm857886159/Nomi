// 「可携带凭据的连接配置」加密编排层 —— proxyUrl（可含 user:pass）与 extraHeaders（可含 Authorization）
// 走**与 apiKey/customConfig 完全同一条 safeStorage 机制**（P1 不另起加密管线；P4 机制只感知「凭据载荷」，
// 不感知「这是代理还是头」）。与 customConfigStore.ts 平行：值加密进 ApiKeyRecord，明文永不进 catalog；
// 解密只在明确读取时发生；旧明文（vendor.network.proxyUrl / vendor.meta.extraHeaders）延迟迁移。
//
// 为什么把两者放一个 store：它们是**同一类**——「连接级、可携带密钥、随 vendor 记录一起增删」。统一边界
// 才能让「凭据字段明文落盘」这类问题整类消失（见 credentialConfigFields.ts 的结构性预防登记表）。
import { isJsonRecord, nowIso, type JsonRecord } from "../jsonUtils";
import {
  type ApiKeyRecord,
  type EncryptedSecretValue,
  type KeyStatusProbe,
  credentialMaterialSaved,
  decryptCustomSecretValue,
  encryptCustomSecretValue,
} from "./secrets";
import type { AiSdkProviderKind, CatalogState, PersistedCatalogState, ProjectedCatalogState, Vendor } from "./types";

/** 一条 vendor 记录里「网络类凭据」的加密载荷（与 customConfig 同 tier，同 record 同删除边界）。 */
export type EncryptedNetworkConfig = {
  /** 整串代理 URL（含可能的 user:pass），加密后的形。缺省 = 未配代理。 */
  proxyUrl?: EncryptedSecretValue;
  /** 自定义请求头：**每个值**独立加密（头名是公开的、值才是秘密）。缺省 = 无自定义头。 */
  extraHeaders?: Record<string, EncryptedSecretValue>;
};

export type ExplicitNetworkCredentialOp =
  | { mode: "preserve" }
  | { mode: "set"; proxyUrl?: string; extraHeaders?: Record<string, string> };

/** Whether an error is a fail-closed network credential conflict / plaintext-leak refusal. */
export function isCatalogNetworkConflictError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED")
    || message.includes("CATALOG_NETWORK_HEADER_CONFLICT");
}

/** Whether a credential record currently holds any encrypted networkConfig secret. */
export function hasEncryptedNetworkConfig(record: ApiKeyRecord | undefined): boolean {
  const net = record?.networkConfig;
  return Boolean(net?.proxyUrl?.value || (net?.extraHeaders && Object.keys(net.extraHeaders).length > 0));
}

/** Clear only the apiKey slot while retaining encrypted customConfig / networkConfig if present. */
export function clearApiKeyPreservingSecondarySecrets(state: CatalogState, key: string, t: string): void {
  const existing = state.apiKeysByVendor[key];
  const keepsSecondary = Boolean(
    (existing?.customConfig && Object.keys(existing.customConfig).length > 0) || hasEncryptedNetworkConfig(existing),
  );
  if (existing && keepsSecondary) {
    state.apiKeysByVendor[key] = { ...existing, apiKey: "", enc: "plain", enabled: false, updatedAt: t };
  } else {
    delete state.apiKeysByVendor[key];
  }
}

/** Clear only the customConfig slot while retaining apiKey or encrypted networkConfig if present. */
export function clearCustomConfigPreservingSecondarySecrets(state: CatalogState, key: string, t: string): void {
  const existing = state.apiKeysByVendor[key];
  if (!existing) return;
  if (existing.apiKey || hasEncryptedNetworkConfig(existing)) {
    const rest = { ...existing };
    delete rest.customConfig;
    state.apiKeysByVendor[key] = { ...rest, updatedAt: t };
  } else {
    delete state.apiKeysByVendor[key];
  }
}

export type VendorBasePatch = {
  key: string;
  name?: string;
  enabled?: boolean;
  baseUrlHint?: string | null;
  authType?: Vendor["authType"];
  authHeader?: string | null;
  authScheme?: string | null;
  authQueryParam?: string | null;
  providerKind?: AiSdkProviderKind;
  assetIngestion?: Vendor["assetIngestion"] | null;
  network?: { proxyEnabled?: boolean; proxyUrl?: string } | undefined;
};

/**
 * Typed mutation input for `tx.upsertVendor`. Forbids spreading projected runtime `Vendor`
 * fields (`hasApiKey`, `credentialMaterialSaved`, `credentialBinding`) back into writes.
 */
export type VendorUpsertInput = VendorBasePatch & {
  meta?: unknown;
  networkCredentials?: ExplicitNetworkCredentialOp;
  hasApiKey?: never;
  credentialMaterialSaved?: never;
  credentialBinding?: never;
};

/** vendor 是否还带**旧明文** network/header 字段（迁移判据）。 */
export function hasLegacyNetworkConfigField(vendor: Vendor | undefined): boolean {
  const meta = isJsonRecord(vendor?.meta) ? vendor.meta : undefined;
  const hasLegacyProxy = typeof vendor?.network?.proxyUrl === "string" && vendor.network.proxyUrl.trim().length > 0;
  const hasLegacyHeaders = Boolean(meta && isJsonRecord(meta.extraHeaders) && Object.keys(meta.extraHeaders).length > 0);
  return hasLegacyProxy || hasLegacyHeaders;
}

/** 把整串 proxyUrl 加密成载荷（空串 = 清除，返回 undefined）。安全存储不可用时 fail-closed（抛错）。 */
function encryptProxyUrl(plain: string): EncryptedSecretValue | undefined {
  const trimmed = plain.trim();
  return trimmed ? encryptCustomSecretValue(trimmed) : undefined;
}

function canonicalHeaderName(name: string): string {
  return name.trim().toLowerCase();
}

function safeDiagnosticKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\\/@\s]/.test(trimmed) || trimmed.length > 64 || /^(?:sk-|nomi-sentinel-)/i.test(trimmed)) {
    return "[redacted-key]";
  }
  return trimmed;
}

/**
 * Shared canonical HTTP header collector keyed by `canonicalHeaderName(name)`.
 * Skips empty keys, non-string values, and empty trimmed values; collapses identical trimmed
 * case-variant values to one entry; in `strict` mode fails closed on conflicting case variants.
 */
function collectCanonicalHeaders(raw: unknown, options: { strict: boolean }): Record<string, string> {
  if (!isJsonRecord(raw)) return {};
  const byCanonical = new Map<string, { name: string; value: string }>();
  const entries = options.strict
    ? Object.entries(raw)
    : Object.entries(raw).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim();
    if (!name || typeof rawValue !== "string") continue;
    const value = rawValue.trim();
    if (!value) continue;
    const canonical = canonicalHeaderName(name);
    const existing = byCanonical.get(canonical);
    if (existing) {
      if (existing.value !== value && options.strict) {
        throw new Error(
          `[catalog] refusing to write: conflicting case-variant extraHeaders["${safeDiagnosticKey(name)}"] (CATALOG_NETWORK_HEADER_CONFLICT).`,
        );
      }
      continue;
    }
    byCanonical.set(canonical, { name, value });
  }
  const out: Record<string, string> = {};
  for (const entry of byCanonical.values()) out[entry.name] = entry.value;
  return out;
}

/** 把 extraHeaders（明文 map）逐值加密（保留头名，只加密值）。空 map = undefined。fail-closed。 */
function encryptExtraHeaders(plain: Record<string, string>): Record<string, EncryptedSecretValue> | undefined {
  const canonical = collectCanonicalHeaders(plain, { strict: true });
  const out: Record<string, EncryptedSecretValue> = {};
  for (const [name, value] of Object.entries(canonical)) {
    out[name] = encryptCustomSecretValue(value);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 解出整串 proxyUrl 明文（解不开 → 空串，与 apiKey 解密同容错）。 @internal 只给测试用 */
export function decryptProxyUrl(record: EncryptedNetworkConfig | undefined): string {
  return decryptCustomSecretValue(record?.proxyUrl);
}

/** 解出 extraHeaders 明文 map（逐值解密，按规范头名去重）。 @internal 只给测试用 */
export function decryptExtraHeaders(record: EncryptedNetworkConfig | undefined): Record<string, string> {
  const byCanonical = new Map<string, { name: string; value: string }>();
  const entries = Object.entries(record?.extraHeaders || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [name, secret] of entries) {
    const key = name.trim();
    if (!key) continue;
    const value = decryptCustomSecretValue(secret);
    if (value) byCanonical.set(canonicalHeaderName(key), { name: key, value });
  }
  const out: Record<string, string> = {};
  for (const entry of byCanonical.values()) out[entry.name] = entry.value;
  return out;
}

function findEncryptedHeaders(
  encryptedHeaders: Record<string, EncryptedSecretValue> | undefined,
  rawName: string,
): Array<{ name: string; secret: EncryptedSecretValue }> {
  if (!encryptedHeaders) return [];
  const target = canonicalHeaderName(rawName);
  if (!target) return [];
  const matches: Array<{ name: string; secret: EncryptedSecretValue }> = [];
  for (const [key, secret] of Object.entries(encryptedHeaders)) {
    if (secret?.value && canonicalHeaderName(key) === target) {
      matches.push({ name: key, secret });
    }
  }
  return matches;
}

function hasDuplicateCanonicalEncryptedHeaders(
  encryptedHeaders: Record<string, EncryptedSecretValue> | undefined,
): boolean {
  if (!encryptedHeaders) return false;
  const seen = new Set<string>();
  for (const [key, secret] of Object.entries(encryptedHeaders)) {
    if (!secret?.value) continue;
    const canonical = canonicalHeaderName(key);
    if (!canonical) continue;
    if (seen.has(canonical)) return true;
    seen.add(canonical);
  }
  return false;
}

/**
 * 把一次 vendor upsert 携带的明文 proxyUrl/extraHeaders 加密进它的 ApiKeyRecord（原地改 state），
 * 并从待写 vendor 上摘掉明文——写边界的单一入口（applyVendorUpsert 调它）。safeStorage 不可用时
 * encrypt* 抛错，事务整体不写（与 customConfig 一致，fail-closed）。
 *
 * `incoming.proxyUrl` / `incoming.extraHeaders` 为 undefined 时保留已存密文；空串 / 空 map 表示显式清空。
 * `incoming.mergeExtraHeaders` 仅加密尚无密文的遗留头，保留已有密文字节不重加密。
 */
export function applyPlainNetworkConfig(
  state: CatalogState,
  vendorKey: string,
  incoming: {
    proxyUrl?: string;
    extraHeaders?: Record<string, string>;
    mergeExtraHeaders?: Record<string, string>;
  },
): void {
  const existing = credentialRecordForNetworkWrite(state, vendorKey);
  const existingNetwork = existing.networkConfig || {};

  let nextProxy: EncryptedSecretValue | undefined = existingNetwork.proxyUrl;
  if (incoming.proxyUrl !== undefined) nextProxy = encryptProxyUrl(incoming.proxyUrl);
  let nextHeaders: Record<string, EncryptedSecretValue> | undefined = existingNetwork.extraHeaders;
  if (incoming.extraHeaders !== undefined) {
    nextHeaders = encryptExtraHeaders(incoming.extraHeaders);
  } else if (incoming.mergeExtraHeaders && Object.keys(incoming.mergeExtraHeaders).length > 0) {
    const added = encryptExtraHeaders(incoming.mergeExtraHeaders);
    if (added) {
      const merged: Record<string, EncryptedSecretValue> = { ...(existingNetwork.extraHeaders || {}) };
      for (const [name, secret] of Object.entries(added)) {
        if (findEncryptedHeaders(merged, name).length === 0) {
          merged[name] = secret;
        }
      }
      nextHeaders = merged;
    }
  }

  const nextNetwork: EncryptedNetworkConfig = {
    ...(nextProxy ? { proxyUrl: nextProxy } : {}),
    ...(nextHeaders ? { extraHeaders: nextHeaders } : {}),
  };
  const t = nowIso();

  if (Object.keys(nextNetwork).length > 0) {
    state.apiKeysByVendor[vendorKey] = { ...existing, networkConfig: nextNetwork, updatedAt: t };
    return;
  }
  // 无网络凭据了：若记录还有别的凭据（apiKey / customConfig）则只去掉 networkConfig，否则整条清除。
  const rest = { ...existing };
  delete rest.networkConfig;
  if (rest.apiKey || (rest.customConfig && Object.keys(rest.customConfig).length > 0)) {
    state.apiKeysByVendor[vendorKey] = { ...rest, updatedAt: t };
  } else {
    delete state.apiKeysByVendor[vendorKey];
  }
}

/**
 * Explicitly copy encrypted networkConfig ciphertexts from one connection to an isolated candidate
 * without decrypting or calling safeStorage.encryptString (works even when secure storage is locked).
 */
export function copyEncryptedNetworkConfig(
  state: CatalogState,
  sourceVendorKey: string,
  targetVendorKey: string,
): void {
  if (!sourceVendorKey || sourceVendorKey === targetVendorKey) return;
  const sourceNetwork = state.apiKeysByVendor[sourceVendorKey]?.networkConfig;
  if (!sourceNetwork || (!sourceNetwork.proxyUrl && (!sourceNetwork.extraHeaders || Object.keys(sourceNetwork.extraHeaders).length === 0))) {
    return;
  }
  const existing = credentialRecordForNetworkWrite(state, targetVendorKey);
  state.apiKeysByVendor[targetVendorKey] = {
    ...existing,
    networkConfig: structuredClone(sourceNetwork),
    updatedAt: nowIso(),
  };
}

/** Ensure a credential record exists for a network-config write (mirrors customConfigStore.credentialRecord). */
function credentialRecordForNetworkWrite(state: CatalogState, vendorKey: string): ApiKeyRecord {
  const existing = state.apiKeysByVendor[vendorKey];
  if (existing) return existing;
  const t = nowIso();
  return { vendorKey, apiKey: "", enc: "plain", enabled: false, createdAt: t, updatedAt: t };
}

/** Drop plaintext extraHeaders from the meta that will be persisted on the vendor row. */
export function metaWithoutExtraHeaders(meta: unknown): unknown {
  if (!isJsonRecord(meta) || !Object.prototype.hasOwnProperty.call(meta, "extraHeaders")) return meta;
  const clean = { ...meta };
  delete clean.extraHeaders;
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/** string→string, trimmed, canonicalized, failing closed on conflicting case variants. */
function normalizedExtraHeaders(raw: unknown): Record<string, string> {
  return collectCanonicalHeaders(raw, { strict: true });
}

/** 盘上的明文和同名的加密值比：有一个解不开就算 locked，全一样才是 same。 */
function comparePlainWithEncrypted(
  plain: string,
  matches: ReadonlyArray<{ secret: EncryptedSecretValue }>,
  decryptSecret: (secret: EncryptedSecretValue) => string,
): "locked" | "same" | "different" {
  const values = matches.map((match) => decryptSecret(match.secret).trim());
  if (values.some((value) => !value)) return "locked";
  return values.every((value) => value === plain) ? "same" : "different";
}

/**
 * Reconcile persisted on-disk vendors against their encrypted networkConfig records (F29 recovery):
 *   - Clean vendors (no plaintext proxyUrl/extraHeaders and no duplicate encrypted header variants)
 *     skip keychain entirely.
 *   - Plaintext-only legacy fields (no corresponding ciphertext) stay preserved until explicit migration.
 *   - Redundant leaked plaintext proven equal to ALL matching decrypted ciphertexts is stripped per
 *     field so the next write heals the catalog cleanly without re-encrypting.
 *   - Locked ciphertext or plaintext/ciphertext value conflict keeps original data untouched so
 *     pre-write assertions fail closed regardless of disk key order.
 */
export function reconcilePersistedCatalogNetworkConfig(
  state: CatalogState,
  decryptSecret: (secret: EncryptedSecretValue) => string = decryptCustomSecretValue,
): { state: PersistedCatalogState; hadLockedCheck: boolean } {
  const apiKeysByVendor = state.apiKeysByVendor || {};
  let nextApiKeysByVendor = apiKeysByVendor;
  let apiKeysChanged = false;
  let hadLockedCheck = false;
  let vendorsChanged = false;

  const vendors = state.vendors.map((stored) => {
    const vendor = stored;
    const record = nextApiKeysByVendor[vendor.key];
    const encrypted = record?.networkConfig;
    const hasDupEncrypted = hasDuplicateCanonicalEncryptedHeaders(encrypted?.extraHeaders);
    if (!hasLegacyNetworkConfigField(vendor) && !hasDupEncrypted) return stored;
    if (!encrypted) return stored;

    let nextNetwork = vendor.network;
    let changed = false;
    const plainProxy = typeof vendor.network?.proxyUrl === "string" ? vendor.network.proxyUrl.trim() : "";
    if (plainProxy && encrypted.proxyUrl?.value) {
      const decrypted = decryptSecret(encrypted.proxyUrl).trim();
      if (!decrypted) {
        hadLockedCheck = true;
      } else if (decrypted === plainProxy) {
        const restNetwork = { ...(vendor.network || {}) };
        delete restNetwork.proxyUrl;
        nextNetwork = Object.keys(restNetwork).length > 0 ? restNetwork : undefined;
        changed = true;
      }
    }

    let nextMeta = vendor.meta;
    const metaRec = isJsonRecord(vendor.meta) ? vendor.meta : undefined;
    if (metaRec && isJsonRecord(metaRec.extraHeaders) && encrypted.extraHeaders) {
      const keptHeaders: Record<string, unknown> = {};
      let headersStripped = false;
      for (const [rawName, rawValue] of Object.entries(metaRec.extraHeaders)) {
        const name = rawName.trim();
        const plainVal = typeof rawValue === "string" ? rawValue.trim() : "";
        const encMatches = name ? findEncryptedHeaders(encrypted.extraHeaders, name) : [];
        if (name && plainVal && encMatches.length > 0) {
          const verdict = comparePlainWithEncrypted(plainVal, encMatches, decryptSecret);
          if (verdict === "locked") hadLockedCheck = true;
          if (verdict === "same") headersStripped = true;
          else keptHeaders[rawName] = rawValue;
        } else {
          keptHeaders[rawName] = rawValue;
        }
      }
      if (headersStripped) {
        changed = true;
        if (Object.keys(keptHeaders).length > 0) {
          nextMeta = { ...metaRec, extraHeaders: keptHeaders };
        } else {
          nextMeta = metaWithoutExtraHeaders(metaRec);
        }
      }
    }

    if (hasDupEncrypted && record && encrypted.extraHeaders) {
      const grouped = new Map<string, Array<{ name: string; secret: EncryptedSecretValue }>>();
      for (const [hName, secret] of Object.entries(encrypted.extraHeaders).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const canonical = canonicalHeaderName(hName);
        if (!canonical || !secret?.value) continue;
        const list = grouped.get(canonical) ?? [];
        list.push({ name: hName, secret });
        grouped.set(canonical, list);
      }
      const dedupedHeaders: Record<string, EncryptedSecretValue> = {};
      let collapsedAny = false;
      for (const group of grouped.values()) {
        if (group.length === 1) {
          dedupedHeaders[group[0]!.name] = group[0]!.secret;
          continue;
        }
        const values = group.map((entry) => decryptSecret(entry.secret).trim());
        if (values.some((v) => !v)) {
          hadLockedCheck = true;
          for (const entry of group) dedupedHeaders[entry.name] = entry.secret;
        } else if (values.every((v) => v === values[0])) {
          dedupedHeaders[group[0]!.name] = group[0]!.secret;
          collapsedAny = true;
        } else {
          for (const entry of group) dedupedHeaders[entry.name] = entry.secret;
        }
      }
      if (collapsedAny) {
        if (!apiKeysChanged) {
          nextApiKeysByVendor = { ...apiKeysByVendor };
          apiKeysChanged = true;
        }
        nextApiKeysByVendor[vendor.key] = {
          ...record,
          networkConfig: { ...encrypted, extraHeaders: dedupedHeaders },
        };
      }
    }

    if (!changed) return stored;
    vendorsChanged = true;
    const updated: Vendor = { ...vendor };
    if (nextNetwork === undefined) delete updated.network;
    else updated.network = nextNetwork;
    if (nextMeta === undefined) delete updated.meta;
    else updated.meta = nextMeta;
    return updated;
  });

  const persisted = (vendorsChanged || apiKeysChanged || !state.apiKeysByVendor
    ? { ...state, vendors, apiKeysByVendor: nextApiKeysByVendor }
    : state) as PersistedCatalogState;
  return { state: persisted, hadLockedCheck };
}

/**
 * Pre-write invariant: once a vendor's proxyUrl or extraHeaders entry is stored encrypted in
 * `apiKeysByVendor[key].networkConfig`, plaintext for that field MUST NOT be written back onto
 * the vendor row in `model-catalog.json`, and duplicate conflicting case-variant encrypted headers
 * MUST NOT be silently carried across writes.
 */
export function assertNoEncryptedNetworkPlaintextLeak(state: CatalogState): void {
  const apiKeysByVendor = state.apiKeysByVendor || {};
  for (const vendor of state.vendors) {
    const encrypted = apiKeysByVendor[vendor.key]?.networkConfig;
    if (!encrypted) continue;
    const plainProxy = typeof vendor.network?.proxyUrl === "string" ? vendor.network.proxyUrl.trim() : "";
    if (plainProxy && encrypted.proxyUrl?.value) {
      throw new Error(
        `[catalog] refusing to write: vendor "${safeDiagnosticKey(vendor.key)}" has both encrypted and plaintext proxyUrl (CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED).`,
      );
    }
    const metaRec = isJsonRecord(vendor.meta) ? vendor.meta : undefined;
    if (metaRec && isJsonRecord(metaRec.extraHeaders) && encrypted.extraHeaders) {
      for (const [rawName, rawValue] of Object.entries(metaRec.extraHeaders)) {
        const name = rawName.trim();
        const plainVal = typeof rawValue === "string" ? rawValue.trim() : "";
        if (name && plainVal && findEncryptedHeaders(encrypted.extraHeaders, name).length > 0) {
          throw new Error(
            `[catalog] refusing to write: vendor "${safeDiagnosticKey(vendor.key)}" has both encrypted and plaintext extraHeaders["${safeDiagnosticKey(name)}"] (CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED).`,
          );
        }
      }
    }
    if (encrypted.extraHeaders) {
      const seenCanonical = new Set<string>();
      for (const [rawName, secret] of Object.entries(encrypted.extraHeaders)) {
        if (!secret?.value) continue;
        const canonical = canonicalHeaderName(rawName);
        if (!canonical) continue;
        if (seenCanonical.has(canonical)) {
          throw new Error(
            `[catalog] refusing to write: vendor "${safeDiagnosticKey(vendor.key)}" has conflicting duplicate encrypted extraHeaders["${safeDiagnosticKey(rawName)}"] (CATALOG_NETWORK_HEADER_CONFLICT).`,
          );
        }
        seenCanonical.add(canonical);
      }
    }
  }
}

/**
 * Resolve the credential-bearing network fields to encrypt for one vendor upsert. A field the
 * upsert explicitly supplies (raw.network for proxy, raw.meta.extraHeaders for headers) wins,
 * including an explicit empty value (which clears it). A field the upsert omits migrates only
 * unencrypted legacy plaintext per field without re-encrypting already-encrypted secrets.
 */
export function resolveNetworkConfigForWrite(
  raw: JsonRecord,
  incomingMeta: unknown,
  existing: Vendor | undefined,
  existingRecord: ApiKeyRecord | undefined,
): {
  proxyUrl?: string;
  extraHeaders?: Record<string, string>;
  mergeExtraHeaders?: Record<string, string>;
} {
  const out: {
    proxyUrl?: string;
    extraHeaders?: Record<string, string>;
    mergeExtraHeaders?: Record<string, string>;
  } = {};
  const encrypted = existingRecord?.networkConfig;

  const rawNetwork = raw.network;
  if (rawNetwork !== undefined) {
    const hasProxyUrl = isJsonRecord(rawNetwork) && Object.prototype.hasOwnProperty.call(rawNetwork, "proxyUrl");
    const proxyUrl = hasProxyUrl && isJsonRecord(rawNetwork) ? rawNetwork.proxyUrl : undefined;
    if (hasProxyUrl) out.proxyUrl = typeof proxyUrl === "string" ? proxyUrl : "";
    else if (!encrypted?.proxyUrl) {
      const legacyProxy = typeof existing?.network?.proxyUrl === "string" ? existing.network.proxyUrl.trim() : "";
      if (legacyProxy) out.proxyUrl = legacyProxy;
    }
  } else if (!encrypted?.proxyUrl) {
    const legacyProxy = typeof existing?.network?.proxyUrl === "string" ? existing.network.proxyUrl.trim() : "";
    if (legacyProxy) out.proxyUrl = legacyProxy;
  }

  const suppliesHeaders = raw.meta !== undefined
    && ((isJsonRecord(incomingMeta) && Object.prototype.hasOwnProperty.call(incomingMeta, "extraHeaders"))
      || (isJsonRecord(raw.meta) && Object.prototype.hasOwnProperty.call(raw.meta, "extraHeaders")));
  if (suppliesHeaders) {
    const source = isJsonRecord(incomingMeta) && Object.prototype.hasOwnProperty.call(incomingMeta, "extraHeaders")
      ? (incomingMeta as JsonRecord).extraHeaders
      : (raw.meta as JsonRecord).extraHeaders;
    out.extraHeaders = normalizedExtraHeaders(source);
  } else {
    const legacyHeaders = normalizedExtraHeaders(isJsonRecord(existing?.meta) ? existing.meta.extraHeaders : undefined);
    const missingFromEncrypted: Record<string, string> = {};
    for (const [name, value] of Object.entries(legacyHeaders)) {
      if (findEncryptedHeaders(encrypted?.extraHeaders, name).length === 0) {
        missingFromEncrypted[name] = value;
      }
    }
    if (Object.keys(missingFromEncrypted).length > 0) {
      if (!encrypted?.extraHeaders) out.extraHeaders = missingFromEncrypted;
      else out.mergeExtraHeaders = missingFromEncrypted;
    }
  }
  return out;
}

function preserveUnencryptedLegacyNetworkFields(
  state: CatalogState,
  key: string,
  existing: Vendor | undefined,
  options: {
    proxyEnabled: boolean | undefined;
    incomingMeta: unknown;
    keepLegacyProxy: boolean;
    keepLegacyHeaders: boolean;
  },
): { network: Vendor["network"]; meta: unknown } {
  const enc = state.apiKeysByVendor[key]?.networkConfig;
  const legacyProxy = options.keepLegacyProxy
    && !enc?.proxyUrl
    && typeof existing?.network?.proxyUrl === "string"
    && existing.network.proxyUrl.trim()
    ? existing.network.proxyUrl
    : undefined;
  const network: Vendor["network"] = options.proxyEnabled !== undefined || legacyProxy !== undefined
    ? {
        ...(options.proxyEnabled !== undefined ? { proxyEnabled: options.proxyEnabled } : {}),
        ...(legacyProxy !== undefined ? { proxyUrl: legacyProxy } : {}),
      }
    : undefined;

  const cleanedMeta = metaWithoutExtraHeaders(options.incomingMeta);
  const unencryptedLegacyHeaders: Record<string, unknown> = {};
  if (options.keepLegacyHeaders && isJsonRecord(existing?.meta) && isJsonRecord(existing.meta.extraHeaders)) {
    for (const [hName, hVal] of Object.entries(existing.meta.extraHeaders)) {
      if (findEncryptedHeaders(enc?.extraHeaders, hName).length === 0) {
        unencryptedLegacyHeaders[hName] = hVal;
      }
    }
  }
  const meta = Object.keys(unencryptedLegacyHeaders).length > 0
    ? { ...(isJsonRecord(cleanedMeta) ? cleanedMeta : {}), extraHeaders: unencryptedLegacyHeaders }
    : cleanedMeta;
  return { network, meta };
}

/**
 * Apply network credential semantics for `applyVendorUpsert`.
 * Only accepts typed `internalNetworkOp` (`preserve` / `set`) from trusted host callers — never
 * reads `networkCredentials` from untrusted payload JSON, and never exposes ciphertext cloning here.
 */
export function applyVendorNetworkCredentials(
  state: CatalogState,
  key: string,
  raw: JsonRecord,
  incomingMeta: unknown,
  existing: Vendor | undefined,
  internalNetworkOp?: ExplicitNetworkCredentialOp,
): { network: Vendor["network"]; meta: unknown } {
  const rawNetwork = isJsonRecord(raw.network) ? raw.network : undefined;
  const proxyEnabled = typeof rawNetwork?.proxyEnabled === "boolean"
    ? rawNetwork.proxyEnabled
    : existing?.network?.proxyEnabled;

  if (internalNetworkOp?.mode === "preserve") {
    return preserveUnencryptedLegacyNetworkFields(state, key, existing, {
      proxyEnabled,
      incomingMeta,
      keepLegacyProxy: true,
      keepLegacyHeaders: true,
    });
  }

  if (internalNetworkOp?.mode === "set") {
    if (internalNetworkOp.proxyUrl !== undefined || internalNetworkOp.extraHeaders !== undefined) {
      applyPlainNetworkConfig(state, key, {
        ...(internalNetworkOp.proxyUrl !== undefined ? { proxyUrl: internalNetworkOp.proxyUrl } : {}),
        ...(internalNetworkOp.extraHeaders !== undefined ? { extraHeaders: internalNetworkOp.extraHeaders } : {}),
      });
    }
    return preserveUnencryptedLegacyNetworkFields(state, key, existing, {
      proxyEnabled,
      incomingMeta,
      keepLegacyProxy: internalNetworkOp.proxyUrl === undefined,
      keepLegacyHeaders: internalNetworkOp.extraHeaders === undefined,
    });
  }

  const networkIncoming = resolveNetworkConfigForWrite(raw, incomingMeta, existing, state.apiKeysByVendor[key]);
  if (
    networkIncoming.proxyUrl !== undefined
    || networkIncoming.extraHeaders !== undefined
    || networkIncoming.mergeExtraHeaders !== undefined
  ) {
    applyPlainNetworkConfig(state, key, networkIncoming);
  }
  return {
    network: proxyEnabled !== undefined ? { proxyEnabled } : undefined,
    meta: metaWithoutExtraHeaders(incomingMeta),
  };
}

/**
 * Project a persisted catalog state into its runtime-readable `ProjectedCatalogState`
 * (overlaying derived credential flags and decrypted proxyUrl / extraHeaders without mutating persisted state).
 */
export function projectPersistedCatalogState(
  persisted: Readonly<PersistedCatalogState>,
  deps: {
    normalizeProviderKind: (value: unknown) => AiSdkProviderKind;
    probeKey: KeyStatusProbe;
    cachedNetwork: ReadonlyMap<string, string>;
  },
): {
  projected: ProjectedCatalogState;
  unlockedKeys: Set<string>;
  unlockedNetwork: Map<string, string>;
  hadLockedSecret: boolean;
} {
  const apiKeysByVendor = persisted.apiKeysByVendor || {};
  const unlockedKeys = new Set<string>();
  const unlockedNetwork = new Map<string, string>();
  let hadLockedSecret = false;

  const unlock = (secret?: EncryptedSecretValue): string => {
    if (!secret?.value) return "";
    const text = unlockedNetwork.get(secret.value) ?? deps.cachedNetwork.get(secret.value) ?? decryptCustomSecretValue(secret);
    if (text) unlockedNetwork.set(secret.value, text);
    else hadLockedSecret = true;
    return text;
  };

  const projected = {
    ...persisted,
    vendors: persisted.vendors.map((stored) => {
      // 0.24.1 把派生的「待验证」也落了盘：在运行投影边界剥掉，任何 DTO / 导出都拿不到它。
      const { credentialVerificationPending: _legacyPending, ...vendor } = stored as Vendor & {
        credentialVerificationPending?: unknown;
      };
      const key = apiKeysByVendor[vendor.key];
      const keyStatus = deps.probeKey(key);
      if (keyStatus === "locked") hadLockedSecret = true;
      if (keyStatus === "ok") unlockedKeys.add(key.apiKey);
      const base: Vendor = {
        ...vendor,
        providerKind: deps.normalizeProviderKind(vendor.providerKind),
        hasApiKey: keyStatus === "ok",
        credentialMaterialSaved: credentialMaterialSaved(apiKeysByVendor[vendor.key]),
      };
      const proxyUrl = unlock(key?.networkConfig?.proxyUrl);
      if (proxyUrl) base.network = { ...vendor.network, proxyUrl };
      const mergedMap = new Map<string, { name: string; value: string }>();
      const legacyHeaders = collectCanonicalHeaders(
        isJsonRecord(vendor.meta) ? vendor.meta.extraHeaders : undefined,
        { strict: false },
      );
      for (const [name, value] of Object.entries(legacyHeaders)) {
        mergedMap.set(canonicalHeaderName(name), { name, value });
      }
      const encryptedEntries = Object.entries(key?.networkConfig?.extraHeaders ?? {})
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      for (const [name, secret] of encryptedEntries) {
        const trimmed = name.trim();
        if (!trimmed) continue;
        const value = unlock(secret);
        if (value) {
          mergedMap.set(canonicalHeaderName(trimmed), { name: trimmed, value });
        }
      }
      const mergedHeaders: Record<string, string> = {};
      for (const entry of mergedMap.values()) {
        mergedHeaders[entry.name] = entry.value;
      }
      const hasRawExtraHeaders = isJsonRecord(vendor.meta) && Object.prototype.hasOwnProperty.call(vendor.meta, "extraHeaders");
      if (Object.keys(mergedHeaders).length > 0) {
        const cleanMeta = metaWithoutExtraHeaders(vendor.meta);
        base.meta = { ...(isJsonRecord(cleanMeta) ? cleanMeta : {}), extraHeaders: mergedHeaders };
      } else if (hasRawExtraHeaders) {
        const cleanMeta = metaWithoutExtraHeaders(vendor.meta);
        if (cleanMeta === undefined) delete base.meta;
        else base.meta = cleanMeta;
      }
      return base;
    }),
    apiKeysByVendor,
  } as unknown as ProjectedCatalogState;

  return { projected, unlockedKeys, unlockedNetwork, hadLockedSecret };
}
