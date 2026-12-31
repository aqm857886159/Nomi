import type { HttpConfigurationValidation } from "../shared/contracts/providerAdapterContract";

const SAFE_VALIDATION_PATTERNS: readonly [RegExp, HttpConfigurationValidation][] = [
  [/^API (?:Key|密钥) 含非法字符（第 \d+ 位「[^」]*」，码点 \d+）/, "request-header-invalid"],
  [/^请求头 .+ 第 \d+ 位「[^」]*」，码点 \d+：含非法字符/, "request-header-invalid"],
  [/^Provider base URL must begin with http:\/\/ or https:\/\//, "base-url-invalid"],
  [/^API key is required$/, "api-key-missing"],
  [/^Select at least one model to verify$/, "NO_MODELS_SELECTED"],
  [/^The saved connection credential (?:is missing|needs to be saved again)/, "CREDENTIAL_MISSING"],
  [/^Invalid provider proxy URL:/, "proxy-url-invalid"],
  [/^Provider proxy URL is empty$/, "proxy-url-invalid"],
];

function scrubSecretLikeTokens(message: string): string {
  return message.replace(/\b(?:sk-[A-Za-z0-9_-]{4,}|Bearer\s+\S+)/gi, "[redacted]");
}

/**
 * Only allow recognized local input/credential validation messages across IPC
 * (never arbitrary upstream/internal Error.message that could expose secrets).
 */
export function certificationInputFailure(error: unknown): { validation: HttpConfigurationValidation; error: string } | undefined {
  const raw = error instanceof Error ? error.message.trim() : "";
  const match = SAFE_VALIDATION_PATTERNS.find(([pattern]) => pattern.test(raw));
  return match && { validation: match[1], error: scrubSecretLikeTokens(raw) };
}

export function safeCertificationIpcError(error: unknown, fallback: string): string {
  return certificationInputFailure(error)?.error ?? fallback;
}
