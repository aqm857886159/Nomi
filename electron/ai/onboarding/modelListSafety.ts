import { knownSecretVariants, redactKernel, replaceKnownSecrets } from '../../shared/redaction/redactKernel';
import { sensitiveRequestHeaderValues } from "../requestPipeline";

/** Public model-discovery diagnostics never contain a credential-bearing URL. */
export function publicModelListUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch { return "[invalid API address]"; }
}

/** Keep sentence punctuation outside the URL, but retain paired path/IPv6 brackets. */
function redactDiagnosticUrl(raw: string): string {
  // systemProxy appends this prose directly to the URL. Only keep it when neither
  // the address nor suffix contains private URL parts; never split a query secret.
  const sourceSuffix = /（来源：[^（）]+）[)\]）】}.,!?;:，。！？；：、]*$/.exec(raw);
  if (sourceSuffix && !/[?@#]/.test(raw) && publicModelListUrl(raw.slice(0, sourceSuffix.index)) !== "[invalid API address]") return raw;
  const opening: Record<string, string> = { ")": "(", "]": "[", "}": "{", "）": "（", "】": "【" };
  const counts: Record<string, number> = {};
  for (const char of raw) counts[char] = (counts[char] ?? 0) + 1;
  let end = raw.length;
  while (end > 0) {
    const char = raw[end - 1];
    const paired = opening[char];
    if (paired ? counts[char] > (counts[paired] ?? 0) : /[.,!?;:，。！？；：、]/.test(char)) {
      counts[char]--;
      end--;
    } else break;
  }
  const url = raw.slice(0, end);
  const sanitized = publicModelListUrl(url);
  const privateParts = /[?@#]/.test(url);
  const visible = privateParts || sanitized === "[invalid API address]" ? sanitized : url;
  return `${visible}${privateParts ? " [REDACTED]" : ""}${raw.slice(end)}`;
}

/** Redact all caller-supplied header/query values; arbitrary gateway header names can be secrets. */
export function modelListErrorRedactor(
  baseUrl: string,
  headers: Record<string, string>,
  query: Record<string, string> = {},
): (message: string) => string {
  const secrets = [...sensitiveRequestHeaderValues(headers), ...Object.values(query)];
  for (const [key, value] of Object.entries(headers)) {
    if (/authorization/i.test(key)) secrets.push(value.replace(/^\S+\s+/, ""));
  }
  try {
    const url = new URL(baseUrl);
    secrets.push(...url.searchParams.values(), url.username, url.password);
  } catch { /* The caller reports invalid addresses without echoing them. */ }
  const variants = knownSecretVariants(secrets);
  return (message) => {
    const safe = replaceKnownSecrets(message, variants, "[REDACTED]");
    return redactKernel(safe, { urls: redactDiagnosticUrl, mask: "[REDACTED]" }).slice(0, 500);
  };
}
