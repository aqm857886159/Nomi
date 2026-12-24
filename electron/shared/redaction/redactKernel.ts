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
const secretName = /(?:api[-_ ]?key|api[-_ ]?secret|client[-_ ]?secret|private[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|auth[-_ ]?token|token|secret|password|passwd|passphrase|pwd|authorization|lease(?:[-_ ]?handle)?|credentials?)/.source;
const secretField = `(?<![a-z0-9])${secretName}`;
const secretJsonKey = new RegExp(`${secretField}$`, 'i');
const authScheme = /\b(?:Bearer|Basic)[ \t]+/iy;
const secretFlag = String.raw`(?<![\w-])--${secretName}[ \t]+(?![ \t:=])`;
const assignmentBeforeFlag = new RegExp(String.raw`[^\s"';&|]+(?=[ \t]+${secretFlag}[^\s-])`, 'iy');
const credentialStart = [
  /(?<header>\bauthorization[ \t]*[:=][ \t]*)/.source,
  `(?<flag>${secretFlag})`,
  String.raw`${secretField}["']?[ \t]*[:=][ \t]*`,
  `(?<scheme>${authScheme.source}[A-Za-z0-9._~+/=-]+)`,
  // Skip log tags like [WARN] before looking for a balanced container.
  /(?<json>\{(?=\s*["}])|\[(?=\s*[[\]{"tfn\d-]))/.source,
].join('|');

function valueEnd(text: string, start: number, quote?: string, boundary?: RegExp): number {
  let end = start;
  while (end < text.length) {
    const ch = text[end]!;
    if (ch === '\r' || ch === '\n' || ch === quote || boundary?.test(ch)) break;
    end++;
    if (ch === '\\' && quote !== "'" && end < text.length && text[end] !== '\r' && text[end] !== '\n') end++;
  }
  return end;
}

function startsOption(text: string, at: number): boolean {
  return text[at] === '-' && /[-a-z]/i.test(text[at + 1] ?? '');
}

function consumeSecretValue(text: string, match: RegExpExecArray, mask: string): [number, number] {
  const { header, flag } = match.groups!;
  const start = match.index + match[0].length;
  if (flag && startsOption(text, start)) return [start, start];
  authScheme.lastIndex = start;
  const schemeEnd = authScheme.test(text) ? authScheme.lastIndex : start;

  const enclosing = text[match.index - 1];
  if (header) {
    // HTTP headers own the line or their enclosing quote. Unquoted assignments
    // can contain multiple parameters, but stop at the next shell command.
    const quote = enclosing === '"' || enclosing === "'" ? enclosing : undefined;
    if (quote || header.includes(':')) return [start, valueEnd(text, start, quote)];
    // Preserve a separate, value-bearing credential option after a bare assignment.
    assignmentBeforeFlag.lastIndex = start;
    if (schemeEnd === start && assignmentBeforeFlag.test(text)) {
      return [start, assignmentBeforeFlag.lastIndex];
    }
  }

  // A scheme owns the next word even if it starts with a dash. A leading
  // closing brace outside a validated JSON container belongs to the value.
  const value = schemeEnd;
  const leadingBrace = text[value] === '}' || text[value] === '｝';
  const boundary = header ? /["';&|]/
    : flag || leadingBrace ? /[\s"';&|，。；、！？（「『【）」』】]/
    : /[\s"';&|,｝}，。；、！？（「『【）」』】]/;
  // A caller's mask may itself contain a delimiter, e.g. [hidden].
  const cursor = text.startsWith(mask, value) ? value + mask.length : value;
  let end = cursor;
  let quotedEnd: number | undefined;
  // Adjacent quoted and unquoted segments form one shell word. Only retain
  // quotes if a single closed segment spans the entire value.
  while (true) {
    end = valueEnd(text, end, undefined, boundary);
    const quote = text[end];
    if (quote !== '"' && quote !== "'") break;
    const close = valueEnd(text, end + 1, quote);
    if (text[close] !== quote) return [start, close];
    if (end === start && !header) quotedEnd = close + 1;
    end = close + 1;
  }
  // Keep matching diagnostic wrappers without splitting a word at an interior bracket.
  const closing = enclosing === '(' ? ')' : enclosing === '[' ? ']' : undefined;
  if (closing && end > cursor && text[end - 1] === closing) end--;
  return end === quotedEnd ? [start + 1, end - 1] : [start, end];
}

// Record complete containers as they close. A truncated or invalid parent
// cannot hide a complete child. Validate each frame with its children replaced
// by empty arrays so JSON.parse never rescans a child's contents.
function jsonContainerEnds(text: string, start: number): Map<number, number> {
  const ends = new Map<number, number>();
  const stack: { start: number; cursor: number; parts: string[] }[] = [];
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      stack.push({ start: i, cursor: i, parts: [] });
    } else if (stack.length && ch === '"') {
      const end = valueEnd(text, i + 1, '"');
      // A broken quote can steal the opening quote of the next record's key.
      // Skip only a complete JSON string followed by a legal separator.
      if (text[end] === '"' && /[:,}\]]/.test(text[skipSpace(text, end + 1)] ?? '')) i = end;
      else stack.length = 0;
    } else if (ch === '\\') {
      // Outside a string this invalidates the frame. Escaped quotes in damaged
      // text must never start another scan of the same string suffix.
      stack.length = 0;
    } else if (stack.length && (ch === '}' || ch === ']')) {
      const frame = stack.pop()!;
      frame.parts.push(text.slice(frame.cursor, i + 1));
      try { JSON.parse(frame.parts.join('')); } catch {
        stack.length = 0; // No enclosing container can be valid.
        continue;
      }
      ends.set(frame.start, i + 1);
      const parent = stack.at(-1);
      if (parent) {
        parent.parts.push(text.slice(parent.cursor, frame.start), '[]');
        parent.cursor = i + 1;
      }
    }
  }
  return ends;
}

function skipSpace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at]!)) at++;
  return at;
}

// Walk validated source to preserve duplicate keys, whitespace and large numbers.
function redactJson(raw: string, mask: string, depth: number, ends: Map<number, number>, offset: number): string {
  const parts: string[] = [];
  let copied = 0;
  let cursor = 0;
  while (true) {
    let start = raw.indexOf('"', cursor);
    if (start < 0) break;
    cursor = valueEnd(raw, start + 1, '"') + 1;
    const decoded: string = JSON.parse(raw.slice(start, cursor));
    const after = skipSpace(raw, cursor);
    let safe: string;
    if (raw[after] === ':') {
      if (!secretJsonKey.test(decoded)) continue;
      start = skipSpace(raw, after + 1);
      if (raw[start] === '"') {
        cursor = valueEnd(raw, start + 1, '"') + 1;
        if (JSON.parse(raw.slice(start, cursor)) === mask) continue;
      } else if (raw[start] === '[' || raw[start] === '{') {
        cursor = ends.get(offset + start)! - offset;
      } else {
        cursor = start;
        while (cursor < raw.length && !/[\s,}\]]/.test(raw[cursor]!)) cursor++;
      }
      safe = mask;
    } else {
      safe = redactCredentials(decoded, mask, depth + 1);
      if (safe === decoded) continue;
    }
    parts.push(raw.slice(copied, start), JSON.stringify(safe));
    copied = cursor;
  }
  return copied ? parts.join('') + raw.slice(copied) : raw;
}

// Containers use the iterative stack above. Only decoding a JSON string adds
// a level. Spans at each level are disjoint, so scanning costs O(d*n) for
// d <= 24. Mask deeper payloads rather than returning unchecked diagnostics.
const maxJsonStringDepth = 24;

function redactCredentials(text: string, mask: string, depth = 0): string {
  if (depth > maxJsonStringDepth) return mask;
  if (/^\s*"/.test(text)) {
    let decoded: string | undefined;
    try { decoded = JSON.parse(text); } catch { /* Mixed text, scan below. */ }
    if (decoded !== undefined) {
      const safe = redactCredentials(decoded, mask, depth + 1);
      if (safe === decoded) return text;
      return text.slice(0, text.indexOf('"')) + JSON.stringify(safe) + text.slice(text.lastIndexOf('"') + 1);
    }
  }

  const next = new RegExp(credentialStart, 'gi');
  const parts: string[] = [];
  let copied = 0;
  let ends: Map<number, number> | undefined;
  let match: RegExpExecArray | null;
  while ((match = next.exec(text))) {
    const { json, scheme } = match.groups!;
    let start = match.index;
    let end = next.lastIndex;
    let replacement = mask;
    if (json) {
      ends ??= jsonContainerEnds(text, start);
      const close = ends.get(start);
      if (close === undefined) continue;
      end = next.lastIndex = close;
      const raw = text.slice(start, end);
      replacement = redactJson(raw, mask, depth, ends, start);
      if (replacement === raw) continue;
    } else if (!scheme) {
      [start, end] = consumeSecretValue(text, match, mask);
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
  // Both URL and query spans leave semicolons and the backslashes
  // preceding a nested JSON closing quote to the surrounding text.
  text = text.replace(/\b(?:https?|socks[45]h?):\/\/[^\s<>"';，。；、！？（「『【）」』】]+(?<!\\)/gi, (url, offset: number) => {
    if (typeof urls === 'function') return urls(url);
    if (urls === 'local') return stripUrlCredentials(url);
    if (urls === 'origin') {
      try {
        const parsed = new URL(url);
        // Keep the marker's slash without trusting userinfo before a literal marker.
        if (url.endsWith('/') && text.startsWith('<path>', offset + url.length)) return parsed.origin + '/';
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
  text = text.replace(/([?&](?:api[-_]?key|access[-_]?token|token|secret|password|sig|signature|key)=)[^&;\s"'<>，。；、！？（「『【）」』】]*(?<!\\)/gi, (_, prefix: string) => prefix + mask);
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
