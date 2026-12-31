import { useEffect, useState } from 'react'
import { useDebouncedValue } from '@mantine/hooks'
import { cleanTranslationOutput } from './promptTranslate'

type Direction = { sourceLanguage: string; targetLanguage: string }
type LocalTranslator = {
  availability(direction: Direction): Promise<string>
  create(options: Direction & { signal: AbortSignal }): Promise<{
    translate(text: string, options: { signal: AbortSignal }): Promise<string>
    destroy(): void
  }>
}

const direction = { sourceLanguage: 'zh', targetLanguage: 'en' }
export const containsHan = (word: string) => /\p{Script=Han}/u.test(word)

/**
 * The optional browser Translator API only. A downloadable model, a failed
 * translation or an unsupported runtime leaves the editable field empty.
 * Never send a draft to a model provider or submit the paid search here.
 */
export function useReferenceTranslation(source: string) {
  const [settled] = useDebouncedValue(source, 250)
  const [draft, setDraft] = useState<{ source: string; word: string } | null>(null)
  const current = draft?.source === source ? draft : null
  useEffect(() => {
    const api = (globalThis as { Translator?: LocalTranslator }).Translator
    if (!source || !api || settled !== source || current) return
    const abort = new AbortController()
    const { signal } = abort
    const translate = async () => {
      if (await api.availability(direction) !== 'available' || signal.aborted) return
      const session = await api.create({ ...direction, signal })
      try {
        if (signal.aborted) return
        const word = cleanTranslationOutput(await session.translate(source, { signal }))
        if (!signal.aborted && word && !containsHan(word)) {
          setDraft((prev) => prev?.source === source ? prev : { source, word })
        }
      } finally {
        session.destroy()
      }
    }
    void translate().catch(() => {
      // Keep a manual fallback. Late errors must not replace a word typed by the user.
      if (!signal.aborted) setDraft((prev) => prev?.source === source ? prev : { source, word: '' })
    })
    return () => abort.abort()
  }, [source, settled, current])

  return [current?.word ?? '', (word: string) => setDraft({ source, word })] as const
}
