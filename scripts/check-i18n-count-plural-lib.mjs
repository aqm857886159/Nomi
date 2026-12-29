const pluralSuffix = /_(?:zero|one|two|few|many|other)$/
const units = new Set(['s', 'h', 'f', 'min', 'hr', 'sec'])
const states = new Set([
  'selected', 'running', 'failed', 'queued', 'done', 'ready', 'missing', 'more', 'total',
  'blocked', 'waiting', 'configuring', 'disabled', 'fetched', 'refunded', 'finalized',
  'generating', 'pending', 'ignored', 'unfinished', 'remaining', 'submitted', 'still',
  'completed', 'skipped', 'cancelled', 'canceled', 'enabled', 'available', 'left', 'paused',
])
const clauseStarts = new Set(['in', 'of', 'over', 'not', 'to', 'for', 'on', 'from', 'with', 'have', 'has', 'are', 'is', 'and', 'or'])

/**
 * Share exactly the same dotted leaf paths with the bilingual parity check.
 * @returns {Generator<[string, string]>}
 */
export function* translationLeaves(node, prefix = '') {
  if (typeof node === 'string') yield [prefix, node]
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      yield* translationLeaves(value, prefix ? `${prefix}.${key}` : key)
    }
  }
}

function hasCountNoun(value) {
  // Unknown words are candidates by default. A state can also modify a noun
  // ("missing required refs"), so keep reading until punctuation or a clause.
  for (const match of value.matchAll(/\{\{\s*count\s*\}\}((?:\s+\d*[a-z][a-z0-9-]*){1,3})/gi)) {
    for (const word of match[1].trim().toLowerCase().split(/\s+/)) {
      if (units.has(word) || clauseStarts.has(word)) break
      if (!states.has(word)) return true
    }
  }
  return false
}

/** @returns {Array<{key: string, value: string}>} */
export function findNonPluralCountNouns(enDict) {
  const violations = []
  for (const [key, value] of translationLeaves(enDict)) {
    if (!pluralSuffix.test(key) && hasCountNoun(value)) violations.push({ key, value })
  }
  return violations
}
