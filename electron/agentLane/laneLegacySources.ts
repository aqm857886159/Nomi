// Pure legacy container decoding shared by L2 replay and stage-4 migration.
// Decoding is NOT integrity validation or permission to import: retain the raw
// envelope/binding for the migration boundary's checksum and ownership checks.
export type LegacySourceKind = 'agent-chat-v2'
type LegacyFormat = 'ai-sdk'
export interface LegacyItem {
  readonly sourceIndex: number
  readonly raw: unknown
}
export interface LegacyConversation {
  readonly key: string
  readonly format: LegacyFormat
  readonly state: 'ready' | 'cleared' | 'empty' | 'unsupported'
  readonly items: readonly LegacyItem[]
  /** Original record/envelope, including settings, binding and native leaf. */
  readonly raw: unknown
  readonly threadId?: string
  readonly sessionKey?: string
}
export interface LegacySource {
  readonly kind: LegacySourceKind
  readonly status: 'decoded' | 'invalid' | 'unsupported'
  readonly raw: unknown
  readonly conversations: readonly LegacyConversation[]
  /** Stable classification only; never put raw bytes or parser errors in logs. */
  readonly reason?: string
}

export function legacyRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function itemsOf(value: readonly unknown[]): LegacyItem[] {
  return value.map((raw, sourceIndex) => ({ sourceIndex, raw }))
}
function conversation(key: string, format: LegacyFormat, items: readonly unknown[], raw: unknown): LegacyConversation {
  return { key, format, state: items.length ? 'ready' : 'empty', items: itemsOf(items), raw }
}

function sessionsOf(raw: Record<string, unknown>): LegacyConversation[] | undefined {
  const sessions = legacyRecord(raw.sessions)
  if (!sessions || Object.values(sessions).some(value => !Array.isArray(value))) return undefined
  return Object.entries(sessions).map(([key, items]) => ({
    ...conversation(key, 'ai-sdk', items as unknown[], raw), sessionKey: key,
  }))
}

/** Retains every JSON field and every array member, including null/unknown items. */
export function parseLegacySource(kind: LegacySourceKind, bytes: Uint8Array | string): LegacySource {
  let raw: unknown
  try {
    raw = JSON.parse(typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const record = legacyRecord(raw)
    if (!record) return { kind, status: 'invalid', raw, conversations: [], reason: 'invalid-container' }
    const conversations = sessionsOf(record)
    if (!conversations) return { kind, status: 'unsupported', raw, conversations: [], reason: 'unsupported-container' }
    return { kind, status: 'decoded', raw, conversations }
  } catch {
    return { kind, status: 'invalid', raw, conversations: [], reason: 'invalid-json-or-encoding' }
  }
}
