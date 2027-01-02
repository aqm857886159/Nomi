import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDebouncedValue } from '@mantine/hooks'
import { detectSharePlatform } from '../../../electron/shared/contracts/referenceSearch'
import { getAssistantModelPref } from '../ai/assistantModelPref'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { hasMentions } from './promptMentions'
import { cleanTranslationOutput, restoreMentions } from './promptTranslate'
import type { TranslationOffer, TranslationReason } from './referenceTranslationRequest'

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

const plainTerm = (text: string) => !/[\r\n]|:\/\//.test(text) && !detectSharePlatform(text)
  && !hasMentions(text) && restoreMentions(text, []).ok
const usableWord = (word: string) => /[a-z]/i.test(word) && !containsHan(word) && plainTerm(word)

type Input = { source: string; projectId: string | null }
type Draft = { input: Input } & (
  | { phase: 'idle'; word: string }
  | { phase: 'quoting' }
  | { phase: 'ready'; offer: TranslationOffer }
  | { phase: 'running'; offer: Pick<TranslationOffer, 'model' | 'price'> }
  | { phase: 'error'; reason: TranslationReason }
)
type Attempt = { controller: AbortController; offer?: TranslationOffer; dispatched: boolean }

/** Only an already available local translator may prefill. The two explicit model actions never search. */
export function useReferenceTranslation(source: string, projectId: string | null) {
  const input = useMemo(() => ({ source, projectId }), [source, projectId])
  const [settled] = useDebouncedValue(source, 250)
  const [draft, setDraft] = useState<Draft | null>(null)
  const current = draft?.input === input ? draft : null
  const english = current?.phase === 'idle' ? current.word : ''
  const quote = current && 'offer' in current ? current.offer : undefined
  const active = useRef<Attempt | null>(null)

  useLayoutEffect(() => () => {
    active.current?.controller.abort()
    active.current = null
  }, [input])

  useLayoutEffect(() => {
    const api = (globalThis as { Translator?: LocalTranslator }).Translator
    if (!source || !api || settled !== source || current || !plainTerm(source)) return
    const abort = new AbortController()
    const { signal } = abort
    const prefill = (word: string) => {
      if (!signal.aborted) setDraft((prev) => prev?.input === input ? prev : { input, word, phase: 'idle' })
    }
    const translate = async () => {
      if (await api.availability(direction) !== 'available' || signal.aborted) return
      const session = await api.create({ ...direction, signal })
      try {
        if (signal.aborted) return
        const word = cleanTranslationOutput(await session.translate(source, { signal }))
        if (usableWord(word)) prefill(word)
      } finally {
        session.destroy()
      }
    }
    void translate().catch(() => prefill(''))
    return () => abort.abort()
  }, [source, settled, current, input])

  const finish = (word: string, reason?: TranslationReason) => {
    active.current?.controller.abort()
    active.current = null
    setDraft(reason ? { input, phase: 'error', reason } : { input, phase: 'idle', word })
  }
  const cancel = () => finish('', active.current?.dispatched ? 'uncertain' : undefined)

  const prepare = async () => {
    if (active.current || english.trim() || !containsHan(source)) return
    if (!plainTerm(source)) return finish('', 'failed')
    const project = withProjectAction((issued) => issued)
    if (!project || project.binding.projectId !== projectId || project.signal.aborted) return finish('', 'project')
    const selected = getAssistantModelPref()
    if (!selected?.vendorKey.trim() || !selected.modelKey.trim()) return finish('', 'model')

    const op: Attempt = { controller: new AbortController(), dispatched: false }
    active.current = op
    setDraft({ input, phase: 'quoting' })
    const { signal } = op.controller
    project.signal.addEventListener('abort', () => finish('', op.dispatched ? 'uncertain' : 'project'), { signal })
    window.addEventListener('nomi:assistant-model-changed', () => {
      const pref = getAssistantModelPref()
      if (pref?.vendorKey !== selected.vendorKey || pref.modelKey !== selected.modelKey) {
        finish('', op.dispatched ? 'uncertain' : 'changed')
      }
    }, { signal })

    try {
      const { prepareTranslation } = await import('./referenceTranslationRequest')
      if (signal.aborted) return
      const offer = await prepareTranslation(source, selected, project, signal)
      if (signal.aborted) return
      if ('reason' in offer) return finish('', offer.reason)
      op.offer = offer
      setDraft({ input, phase: 'ready', offer })
    } catch {
      if (!signal.aborted) finish('', 'model')
    }
  }

  const translate = async () => {
    const op = active.current
    if (!op?.offer || current?.phase !== 'ready' || current.offer !== op.offer) return
    const offer = op.offer
    // Consume synchronously, even if a second click is delivered in the same React render.
    delete op.offer
    setDraft({ input, phase: 'running', offer: { model: offer.model, price: offer.price } })
    try {
      const result = await offer.confirm(() => { op.dispatched = true })
      if (op.controller.signal.aborted) return
      if ('reason' in result) return finish('', result.reason)
      if (!usableWord(result.word)) return finish('', 'failed')
      finish(result.word)
    } catch {
      if (!op.controller.signal.aborted) finish('', op.dispatched ? 'uncertain' : 'price')
    }
  }

  return [english, (word: string) => finish(word), {
    phase: current?.phase ?? 'idle',
    reason: current?.phase === 'error' ? current.reason : undefined,
    model: quote?.model, price: quote?.price(),
    prepare, translate, cancel,
  }] as const
}
