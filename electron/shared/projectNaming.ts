import { documentPlainText, storedDocuments } from './document/documentContent'

export function availableProjectName(base: string, existing: readonly string[], numbered = (n: number) => `${base} (${n})`): string {
  const taken = new Set(existing)
  if (!taken.has(base)) return base
  for (let ordinal = 2; ordinal <= taken.size + 1; ordinal++) {
    const candidate = numbered(ordinal)
    if (!taken.has(candidate)) return candidate
  }
  return base
}

type ProjectName = { name: string; autoName?: boolean }
type Script = { id?: unknown; title?: unknown; contentJson?: unknown }

function scripts(payload: unknown): Script[] {
  if (!payload || typeof payload !== 'object') return []
  return storedDocuments(payload as { workbenchDocuments?: unknown; workbenchDocument?: unknown }).filter((doc): doc is Script => !!doc && typeof doc === 'object')
}

function scriptTitle(doc: Script): string {
  const title = typeof doc.title === 'string' ? doc.title.trim() : ''
  if (title) return title
  const content = (doc.contentJson as { content?: unknown } | null)?.content
  if (!Array.isArray(content)) return ''
  for (const block of content) {
    if (block?.type === 'paragraph' && !documentPlainText({ type: 'doc', content: [block] })) continue
    if (block?.type !== 'heading' || block.attrs?.level !== 1) return ''
    return documentPlainText({ type: 'doc', content: [block] })
  }
  return ''
}

// Only creation grants eligibility. Neither a translated name nor a stale save can grant it again.
export function projectNameAfterSave(current: ProjectName & { payload?: unknown }, payload: unknown, requested?: string): ProjectName {
  if (requested && requested !== current.name) return { name: requested }
  if (!current.autoName) return { name: current.name }
  const previous = new Map(scripts(current.payload).map(doc => [doc.id, doc]))
  for (const doc of scripts(payload)) {
    const name = scriptTitle(doc)
    if (!name || name.length > 120 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) continue
    const old = previous.get(doc.id)
    if (!old || name !== scriptTitle(old)) return { name }
  }
  return { name: current.name, autoName: true }
}
