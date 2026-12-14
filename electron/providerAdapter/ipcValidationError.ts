const SAFE_VALIDATION_PATTERNS: readonly RegExp[] = [
  /^API (?:Key|密钥) 含非法字符（第 \d+ 位「[^」]*」，码点 \d+）/,
  /^请求头 .+ 第 \d+ 位「[^」]*」，码点 \d+：含非法字符/,
  /^Provider base URL must begin with http:\/\/ or https:\/\//,
  /^API key is required$/,
  /^Select at least one model to verify$/,
  /^The saved connection credential (?:is missing|needs to be saved again)/,
  /^Invalid provider proxy URL:/,
  /^Provider proxy URL is empty$/,
];

function scrubSecretLikeTokens(message: string): string {
  return message.replace(/\b(?:sk-[A-Za-z0-9_-]{4,}|Bearer\s+\S+)/gi, "[redacted]");
}

/**
 * Only allow recognized local input/credential validation messages across IPC
 * (never arbitrary upstream/internal Error.message that could expose secrets).
 */
export function safeCertificationIpcError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message.trim() : "";
  if (!raw) return fallback;
  if (!SAFE_VALIDATION_PATTERNS.some((pattern) => pattern.test(raw))) return fallback;
  return scrubSecretLikeTokens(raw);
}
