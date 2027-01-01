import { redactKernel } from './shared/redaction/redactKernel.js';

const NETWORK_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);

export type ReadOnlyConnectionStatus = "ready" | "unreachable" | "unknown";

/** Timeout, redirects, and ambiguous transport failures do not prove the instance is down. */
export function readOnlyConnectionFailureStatus(error: unknown): Exclude<ReadOnlyConnectionStatus, "ready"> {
  const code = networkFailureDetails(error)?.code;
  return code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH" ? "unreachable" : "unknown";
}

/** Inspect causes, not SDK-specific error classes. Never stringify arbitrary error objects. */
export function networkFailureDetails(error: unknown): { code?: string; message: string } | undefined {
  const pending: unknown[] = [error];
  const visited = new Set<object>();
  let fallback: string | undefined;
  for (let index = 0; index < pending.length && index < 12; index += 1) {
    const current = pending[index];
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    // Diagnostics must never replace the original failure, including unusual getters.
    try {
      const value = current as { code?: unknown; message?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
      const message = typeof value.message === 'string' ? value.message : '';
      const code = typeof value.code === 'string' ? value.code : undefined;
      if (code && (NETWORK_CODES.has(code) || /^(ERR_TLS_|ERR_SSL_)[A-Z_]+$/.test(code))) {
        return { code, message: `${code}: ${message || 'Network request failed'}` };
      }
      if (/fetch failed|network request failed/i.test(message) || value.name === 'TimeoutError') fallback ??= message;
      if (value.cause) pending.push(value.cause);
      if (Array.isArray(value.errors)) pending.push(...value.errors.slice(0, Math.max(0, 12 - pending.length)));
    } catch { /* Keep inspecting the other bounded causes, then rethrow at the caller. */ }
  }
  return fallback ? { message: fallback } : undefined;
}

/**
 * True when fetch refused a redirect (`redirect: "error"`, the credentialed-request rule in appFetch).
 * undici reports it as a `fetch failed` whose cause chain ends in `unexpected redirect`; no Location is exposed.
 */
export function isRedirectRefusal(error: unknown): boolean {
  const pending: unknown[] = [error];
  const visited = new Set<object>();
  for (let index = 0; index < pending.length && index < 12; index += 1) {
    const current = pending[index];
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    try {
      const value = current as { message?: unknown; cause?: unknown };
      if (typeof value.message === 'string' && /unexpected redirect/i.test(value.message)) return true;
      if (value.cause) pending.push(value.cause);
    } catch { /* keep inspecting the bounded chain */ }
  }
  return false;
}

/** A diagnostic endpoint never includes URL credentials, query parameters or fragments. */
export function safeNetworkUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`;
  } catch { return '[network address]'; }
}

/** Strip URL credentials and known secrets BEFORE truncation, shared by Agent and vendor HTTP. */
export function redactNetworkMessage(message: string, secrets: readonly string[] = [], maximumLength = 8192): string {
  return redactKernel(message, { secrets, urls: safeNetworkUrl, mask: '«redacted»' }).slice(0, maximumLength);
}
