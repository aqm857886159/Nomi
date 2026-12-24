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

// Match only the start of a value. JSON fields and assignments can have a
// namespace (X-API-Key, NOMI_API_KEY), while a flag must name the whole option.
const secretName = /(?:api[-_]?key|api[-_]?secret|client[-_]?secret|private[-_]?key|access[-_]?token|refresh[-_]?token|auth[-_]?token|token|secret|password|passwd|passphrase|pwd|authorization|lease(?:[-_]?handle)?|credentials?)/.source;
const secretField = `(?<![a-z0-9])${secretName}`;
const secretJsonKey = new RegExp(`${secretField}$`, 'i');
const authScheme = /\b(?:Bearer|Basic)\s+([A-Za-z0-9._~+/=-]+)/iy;
const credentialStart = [
  /(?<header>\bauthorization[ \t]*:[ \t]*)/.source,
  String.raw`(?<flag>(?<![\w-])--${secretName}[ \t]+(?![ \t:=]))`,
  String.raw`${secretField}["']?[ \t]*[:=][ \t]*`,
  `(?<scheme>${authScheme.source})`,
  // Skip log tags like [WARN] before looking for a balanced container.
  /(?<json>\{(?=\s*["}])|\[(?=\s*[[\]{"tfn\d-]))/.source,
].join('|');

function valueEnd(text: string, start: number, quote?: string, boundary?: RegExp): number {
  let end = start;
  while (end < text.length) {
    const ch = text[end]!;
    if (ch === '\r' || ch === '\n' || ch === quote || boundary?.test(ch)) break;
    end++;
    if (ch === '\\' && end < text.length && text[end] !== '\r' && text[end] !== '\n') end++;
  }
  return end;
}

function startsOption(text: string, at = 0): boolean {
  return text[at] === '-' && /[-a-z]/i.test(text[at + 1] ?? '');
}

function consumeSecretValue(text: string, match: RegExpExecArray): [number, number] {
  const { header, flag } = match.groups!;
  const start = match.index + match[0].length;
  if (flag && startsOption(text, start)) return [start, start];

  // A header owns the whole line, including scheme parameters and their quotes.
  // Only a quote enclosing the header itself can terminate it early.
  const delimiter = text[header ? match.index - 1 : start];
  const quote = delimiter === '"' || delimiter === "'" ? delimiter : undefined;
  if (header) return [start, valueEnd(text, start, quote)];
  if (quote) return [start + 1, valueEnd(text, start + 1, quote)];

  // A scheme in a bare value can own a second word on the same line, up to
  // the next option (authorization=Bearer ... or --authorization Basic ...).
  authScheme.lastIndex = start;
  const scheme = authScheme.exec(text);
  if (scheme && !/[\r\n]/.test(scheme[0]) && !startsOption(scheme[1]!)) return [start, authScheme.lastIndex];
  const boundary = flag ? /[\s"'，。；、！？（「『【）」』】]/ : /[\s"'&,;}，。；、！？（「『【）」』】]/;
  return [start, valueEnd(text, start, undefined, boundary)];
}

// JSON.parse validates the bracket types. Count nesting here just to isolate
// one candidate, ignoring brackets and escaped quotes inside JSON strings.
function jsonEnd(text: string, start: number): number {
  if (text[start] === '"') return valueEnd(text, start + 1, '"') + 1;
  if (text[start] !== '[' && text[start] !== '{') {
    // Number, boolean or null in a validated object.
    let end = start;
    while (end < text.length && !/[\s,}\]]/.test(text[end]!)) end++;
    return end;
  }
  let depth = 1;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') i = valueEnd(text, i + 1, '"');
    else if (ch === '{' || ch === '[') depth++;
    else if ((ch === '}' || ch === ']') && --depth === 0) return i + 1;
  }
  return text.length;
}

function skipSpace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at]!)) at++;
  return at;
}

function redactJson(raw: string, mask: string): string | undefined {
  try { JSON.parse(raw); } catch { return undefined; }

  // Walk the validated source, not a reviver's object tree. This handles deep
  // arrays and duplicate keys, and preserves formatting and large numbers.
  const parts: string[] = [];
  let copied = 0;
  let cursor = 0;
  while (true) {
    let start = raw.indexOf('"', cursor);
    if (start < 0) break;
    cursor = jsonEnd(raw, start);
    const decoded: string = JSON.parse(raw.slice(start, cursor));
    const after = skipSpace(raw, cursor);
    let safe: string;
    if (raw[after] === ':') {
      if (!secretJsonKey.test(decoded)) continue;
      start = skipSpace(raw, after + 1);
      cursor = jsonEnd(raw, start);
      if (raw[start] === '"' && JSON.parse(raw.slice(start, cursor)) === mask) continue;
      safe = mask;
    } else {
      safe = redactCredentials(decoded, mask);
      if (safe === decoded) continue;
    }
    parts.push(raw.slice(copied, start), JSON.stringify(safe));
    copied = cursor;
  }
  return copied ? parts.join('') + raw.slice(copied) : raw;
}

function redactCredentials(text: string, mask: string): string {
  if (/^\s*"/.test(text)) {
    const safe = redactJson(text, mask);
    if (safe !== undefined) return safe;
  }

  // Each decoded string owns its cursor. Never retry a failed JSON parse at
  // every nested opener, but still scan malformed fragments for plain secrets.
  const next = new RegExp(credentialStart, 'gi');
  const parts: string[] = [];
  let copied = 0;
  let scannedTo = 0;
  let match: RegExpExecArray | null;
  while ((match = next.exec(text))) {
    const { json, scheme } = match.groups!;
    let start = match.index;
    let end = next.lastIndex;
    let replacement = mask;
    if (json) {
      if (start < scannedTo) continue;
      scannedTo = jsonEnd(text, start);
      const raw = text.slice(start, scannedTo);
      const safe = redactJson(raw, mask);
      if (safe === undefined) continue;
      next.lastIndex = scannedTo;
      if (safe === raw) continue;
      end = scannedTo;
      replacement = safe;
    } else if (!scheme) {
      [start, end] = consumeSecretValue(text, match);
      if (start === end) continue;
      next.lastIndex = end;
    }
    parts.push(text.slice(copied, start), replacement);
    copied = end;
  }
  return copied ? parts.join('') + text.slice(copied) : text;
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
