// Pure so that the renderer, main process and R2 Worker apply the same rules.
// No size limit here. Each destination owns its framing and truncates *after* redaction.
import { mapNomiErrorText } from '../nomiErrorCodes';

export const REDACTED = '<redacted>';

type Options = {
  /** Only local diagnostics may retain a public endpoint or non-credential query fields. */
  urls?: 'origin' | 'local' | ((url: string) => string);
  mask?: string;
  pathMask?: string;
  /** Local replay preserves long opaque values (sidecars and manuscript text). */
  preserveOpaque?: boolean;
  secrets?: readonly string[];
};

export function isSecretFieldName(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return /apikey|accesskey|secretkey|privatekey|authorization|accesstoken|token|secret|password|passphrase|credential|cookie|proxyurl|leasehandle/.test(normalized)
    || /^(auth|key|sig|signature|lease|passwd|pwd)$/.test(normalized)
    || /(?:^|[-_])(?:auth|signature|sig)(?:$|[-_])/i.test(key);
}

/** Locations refer to the immutable original pi message (UTF-16 string indices). */
export function secretRanges(input: string, secrets: readonly string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const secret of secrets) {
    if (!secret) continue;
    for (let at = input.indexOf(secret); at !== -1; at = input.indexOf(secret, at + 1)) {
      ranges.push([at, at + secret.length]);
    }
  }
  return ranges;
}

/** Upstreams echo literal, decoded, URI-encoded and form-encoded credential values. */
export function knownSecretVariants(secrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const secret of secrets.filter(Boolean)) {
    let decoded = secret;
    try { decoded = decodeURIComponent(secret); } catch { /* Already decoded. */ }
    let frontier = new Set([secret, decoded]);
    for (let depth = 0; depth < 3; depth++) {
      const next = new Set<string>();
      for (const plain of frontier) {
        variants.add(plain);
        let encoded: string;
        try { encoded = encodeURIComponent(plain); } catch { continue; }
        const form = new URLSearchParams({ value: plain }).toString().slice(6);
        for (const wire of [encoded, form, encoded.replace(/%[\dA-F]{2}/g, x => x.toLowerCase())]) {
          if (!variants.has(wire)) next.add(wire);
          variants.add(wire);
        }
      }
      frontier = next;
    }
  }
  return [...variants].sort((left, right) => right.length - left.length);
}

export function replaceKnownSecrets(input: string, variants: readonly string[], mask: string, wholeShortValues = false): string {
  let safe = input;
  for (const variant of variants) {
    if (wholeShortValues && variant.length < 4) {
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      safe = safe.replace(new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'g'), (_, lead: string) => lead + mask);
    } else {
      safe = safe.split(variant).join(mask);
    }
  }
  // A credential can itself be a URL delimiter or scheme. If replacing it destroyed
  // the URL structure, the subsequent endpoint policy can no longer identify userinfo.
  if (safe !== input && /\b(?:https?|socks[45]h?):\/\//i.test(input)) {
    const boundaries = /(?:https?|socks[45]h?):\/\/|[?@#]/gi;
    if ((safe.match(boundaries)?.length ?? 0) < (input.match(boundaries)?.length ?? 0)) return mask;
  }
  return safe;
}

function stripUrlCredentials(value: string): string {
  return value.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]+@/gi, '$1');
}

export function redactKernel(input: string, options: Options = {}): string {
  const text = options.secrets?.length
    ? replaceKnownSecrets(input, knownSecretVariants(options.secrets), options.mask ?? REDACTED, true) : input;
  return mapNomiErrorText(text, (part) => redactText(part, options), options.mask ?? REDACTED);
}

// Use the same value grammar for headers, assignments and flags, including
// escaped delimiters in diagnostic fragments that contain JSON.
function credentialAfter(prefix: RegExp, bare: RegExp): RegExp {
  const quoted = /(?<escaped>\\+["'])[\s\S]*?(?<!\\)\k<escaped>|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/;
  return new RegExp(prefix.source + '(?:' + quoted.source + '|' + bare.source + ')', 'gi');
}

const assignment = /(["']?(?<![a-z0-9])(?:api[_ -]?(?:key|secret)|client[_ -]?secret|private[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|passwd|passphrase|pwd|authorization|lease(?:handle)?|credentials?)(?:\\*["'])?\s*[:=]\s*)/i;
const authHeader = credentialAfter(
  /(\bauthorization[ \t]*:[ \t]*)(?!')[\w!#$%&'*+.^`|~-]+[ \t]+/,
  /[^\s"',;，。；、！？（「『【）」』】]+/,
);
const assignedSecret = credentialAfter(
  assignment,
  /[^\s"'&,;}，。；、！？（「『【）」』】]+/,
);
const cliSecret = credentialAfter(
  /((?<![\w-])--(?:api[-_]key|token|secret|password|access-token|client-secret|private-key|auth-token|lease-handle)[ \t]+)(?![ \t]|--)/,
  /[^\s"'，。；、！？（「『【）」』】]+/,
);

// Decode JSON strings one layer at a time so escaped tabs, quotes and newlines
// have the same boundaries as raw stderr. Preserve every unchanged byte.
function redactCredentials(text: string, mask: string): string {
  if (/^\s*[[{"]/.test(text)) {
    try {
      JSON.parse(text);
      // Match scalar values with their optional field names. Leave containers,
      // whitespace and unrelated values (including large numbers) untouched.
      return text.replace(/("(?:\\.|[^"\\])*"\s*:\s*)?("(?:\\.|[^"\\])*"|[^\s",:{}[\]]+)/g,
        (match: string, field: string | undefined, raw: string) => {
          if (field && assignment.test(field)) return field + JSON.stringify(mask);
          if (!raw.startsWith('"')) return match;
          const value: string = JSON.parse(raw);
          const safe = redactCredentials(value, mask);
          return safe === value ? match : (field ?? '') + JSON.stringify(safe);
        });
    } catch { /* A log fragment can start with a bracket or quote. */ }
  }

  // A header can name any scheme. Consume it with its credential before the
  // assignment rule can mistake the scheme alone for the entire value.
  text = text.replace(authHeader, (_, prefix: string) => prefix + mask);
  text = text.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, mask);
  text = text.replace(/(?<![\w-])(?:Api[-_]?Key|Token)[ \t]+(?![=]|--)([A-Za-z0-9._~+/=-]+)/gi,
    (match: string, value: string, at: number) => {
      // "token" and "API-key" also occur in prose. Accept plain words as
      // credentials only in a standalone scheme/value line or quoted string.
      const adjacent = (text[at - 1] ?? '') + (text[at + match.length] ?? '');
      return /^[a-z]*[./-]?$/i.test(value) && /[^\r\n"']/.test(adjacent) ? match : mask;
    });
  const maskValue = (match: string, prefix: string, escaped: string | undefined) => {
    const quote = escaped ?? (/^["']/.exec(match.slice(prefix.length))?.[0] ?? '');
    return prefix + quote + mask + quote;
  };
  text = text.replace(assignedSecret, maskValue);
  text = text.replace(cliSecret, maskValue);
  return text;
}

function redactText(text: string, options: Options): string {
  const mask = options.mask ?? REDACTED;
  const home = options.pathMask ?? '~';
  const path = options.pathMask ?? '<path>';
  text = text.replace(/\b(?:data|blob):[^\s"'<>]+/gi, '<blob>');
  const urls = options.urls;
  text = text.replace(/\b(?:https?|socks[45]h?):\/\/[^\s<>"'，。；、！？（「『【）」』】]+/gi, (url) => {
    if (typeof urls === 'function') return urls(url);
    if (urls === 'local') return stripUrlCredentials(url);
    if (urls === 'origin') {
      try {
        const parsed = new URL(url);
        return parsed.origin + (parsed.pathname !== '/' || parsed.search || parsed.hash ? '/<path>' : '');
      } catch { /* Unparseable URL: omit it all. */ }
    }
    return '<url>';
  });

  // Treat file URIs as local paths first so spaces inside a quoted filename stay covered.
  text = text.replace(/\bfile:\/\/(?=\/)/gi, '').replace(/\b(?:file|nomi-local):\/\/[^\s"'<>]+/gi, path);
  // Quoted paths have an unambiguous end even with spaces in the final filename.
  const pathReplacement = (raw: string) => /^(?:\/(?:Users|home)\/|[A-Za-z]:[\\/]+Users[\\/])/i.test(raw) ? home : path;
  text = text.replace(/(['"])((?:[A-Za-z]:[\\/]|\/)[^'"\n]*)\1/g,
    (_, quote: string, raw: string) => quote + pathReplacement(raw) + quote);
  text = text.replace(/(?<![A-Za-z])[A-Za-z]:[\\/]+(?:[^\\/\n"'<>|?*:]*[\\/])*[^\s"'()\\/<>|?*:]*/g, pathReplacement);
  text = text.replace(/\/(?:Users|home|Volumes|private|tmp|var|Applications|opt|mnt|media|root|srv|etc|data)\/(?:[^/\\\n"'():\]<>]*\/)*[^\s"'():\]<>/\\]*/g, pathReplacement);
  text = text.replace(/(^|[\s"'(=[])(\/[^\s"'):\]]*\/[^\s"'):\]]*)/g, (_, lead: string) => lead + path);

  text = text.replace(/(?<![A-Z0-9.!#$%&'*+/=?^_`{|}~-])[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi, mask);
  text = text.replace(/([?&](?:api[-_]?key|access[-_]?token|token|secret|password|sig|signature|key)=)[^&\s"'<>，。；、！？（「『【）」』】]*/gi, (_, prefix: string) => prefix + mask);
  text = redactCredentials(text, mask);
  text = text.replace(/\b(?:sk|pk|rk|ghp|gho|xox[abps]|token)[-_][A-Za-z0-9._-]{8,}/gi, mask);
  text = text.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, mask);
  // A key- prefix is also used by human-readable event names such as key-status-probe-skipped.
  text = text.replace(/(?<![\w-])key[-_](?![a-z]+(?:-[a-z]+)+\b)[A-Za-z0-9._-]{8,}/gi, mask);
  text = text.replace(/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, mask);
  text = text.replace(/(?<![\w\d])(?:(?:\+?86[ -]?)?1[3-9]\d(?:[ -]?\d{4}){2}|(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}|\+[1-9](?:[ -]?\d){7,14})(?!\w)/g, mask);
  return options.preserveOpaque ? text : text.replace(/\b[A-Za-z0-9+/]{40,}={0,2}\b/g, mask);
}

/** Scrub a local diagnostic tree without changing its keys or mutating the input.
 * The bare property 'key' is a public entity ID in the catalog and local replay.
 * Request previews designate that field as secret when constructing the preview. */
export function redactDeep<T>(value: T, secrets: readonly string[] = [], mask = '«redacted»', maskBareKey = false): T {
  const variants = knownSecretVariants(secrets);
  function visit(node: unknown): unknown {
    if (typeof node === 'string') {
      const safe = replaceKnownSecrets(node, variants, mask, true);
      return redactKernel(safe, { urls: 'local', mask, preserveOpaque: true });
    }
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(Object.entries(node).map(([key, item]) => {
      const sensitive = (maskBareKey || key !== 'key') && isSecretFieldName(key);
      return [key, sensitive && typeof item === 'string' && item ? mask : visit(item)];
    }));
  }
  return visit(value) as T;
}
