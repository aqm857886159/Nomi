import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { DecisionBar } from '../../design'
import type { LibraryPrompt, PromptMediaType } from '../api/promptLibraryApi'
import type { UserPromptDraft } from './useUserPrompts'

type Props = {
  /** 传入则为编辑态(预填),否则新建态。 */
  initial?: LibraryPrompt | null
  onSubmit: (draft: UserPromptDraft) => Promise<void>
  onCancel: () => void
}

const TYPE_OPTIONS: PromptMediaType[] = ['image', 'video']

export type UnsavedPromptComposerSession =
  | { mode: 'create'; title: string; prompt: string; promptType: PromptMediaType }
  | { mode: 'edit'; editing: LibraryPrompt; title: string; prompt: string; promptType: PromptMediaType }

let unsavedComposerSession: UnsavedPromptComposerSession | null = null

export function readUnsavedPromptComposerSession(): UnsavedPromptComposerSession | null {
  return unsavedComposerSession
}

export function clearUnsavedPromptComposerSession(): void {
  unsavedComposerSession = null
}

function restoredDraft(initial?: LibraryPrompt | null): { title: string; prompt: string; promptType: PromptMediaType } {
  const saved = unsavedComposerSession
  if (saved && (initial ? saved.mode === 'edit' && saved.editing.id === initial.id : saved.mode === 'create')) {
    return { title: saved.title, prompt: saved.prompt, promptType: saved.promptType }
  }
  return { title: initial?.title ?? '', prompt: initial?.prompt ?? '', promptType: initial?.promptType ?? 'image' }
}

// 我的库新建/编辑表单(内联在画廊顶部)。标题选填、提示词必填、图/视频自选。
export function UserPromptComposer({ initial, onSubmit, onCancel }: Props): JSX.Element {
  const { t } = useTranslation()
  const seed = React.useMemo(() => restoredDraft(initial), [initial])
  const [title, setTitle] = React.useState(seed.title)
  const [prompt, setPrompt] = React.useState(seed.prompt)
  const [promptType, setPromptType] = React.useState<PromptMediaType>(seed.promptType)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const promptRef = React.useRef<HTMLTextAreaElement>(null)
  const finalizedRef = React.useRef(false)

  React.useEffect(() => {
    promptRef.current?.focus()
  }, [])

  React.useEffect(() => {
    if (finalizedRef.current) return
    const dirty = initial
      ? title !== (initial.title ?? '') || prompt !== initial.prompt || promptType !== initial.promptType
      : Boolean(title.trim() || prompt.trim())
    if (!dirty) {
      if (unsavedComposerSession && (initial ? unsavedComposerSession.mode === 'edit' && unsavedComposerSession.editing.id === initial.id : unsavedComposerSession.mode === 'create')) {
        unsavedComposerSession = null
      }
      return
    }
    unsavedComposerSession = initial
      ? { mode: 'edit', editing: initial, title, prompt, promptType }
      : { mode: 'create', title, prompt, promptType }
  }, [initial, title, prompt, promptType])

  const cancel = () => {
    finalizedRef.current = true
    clearUnsavedPromptComposerSession()
    onCancel()
  }

  const submit = async () => {
    const trimmed = prompt.trim()
    if (!trimmed) {
      setError(t('libraries.prompt.composer.required'))
      promptRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({ title: title.trim() || undefined, prompt: trimmed, promptType })
      finalizedRef.current = true
      clearUnsavedPromptComposerSession()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('libraries.prompt.composer.saveFailed'))
      setSaving(false)
    }
  }

  const inputCls = cn(
    'w-full bg-nomi-paper border border-nomi-line rounded-nomi px-3 py-2 text-body-sm text-nomi-ink',
    'placeholder:text-nomi-ink-40 focus:outline-none focus:border-nomi-ink-40',
  )

  return (
    <div className={cn('mb-3 p-3.5 rounded-nomi-lg border border-nomi-line bg-nomi-ink-05')}>
      <div className={cn('flex items-center gap-2 mb-2.5')}>
        <b className={cn('text-caption font-semibold text-nomi-ink')}>
          {initial ? t('libraries.prompt.composer.edit') : t('libraries.prompt.composer.create')}
        </b>
        <span className={cn('flex-1')} />
        <div
          className={cn('inline-flex bg-nomi-ink-05 rounded-full p-0.5')}
          role="tablist"
          aria-label={t('libraries.prompt.composer.typeAria')}
        >
          {TYPE_OPTIONS.map((option) => {
            const active = promptType === option
            return (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={active}
                className={cn(
                  'px-3 py-0.5 rounded-full text-caption cursor-pointer border-0 bg-transparent',
                  active
                    ? 'bg-nomi-paper text-nomi-ink font-semibold shadow-nomi-sm'
                    : 'text-nomi-ink-60 hover:text-nomi-ink',
                )}
                onClick={() => setPromptType(option)}
              >
                {t(`libraries.prompt.category.${option}` as 'libraries.prompt.category.image')}
              </button>
            )
          })}
        </div>
      </div>

      <input
        className={cn(inputCls, 'mb-2')}
        placeholder={t('libraries.prompt.composer.titlePlaceholder')}
        value={title}
        maxLength={60}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        ref={promptRef}
        className={cn(inputCls, 'resize-none h-24 leading-relaxed')}
        placeholder={t('libraries.prompt.composer.promptPlaceholder')}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void submit()
        }}
      />

      <DecisionBar
        className="mt-2.5"
        leading={error ? <span className={cn('min-w-0 text-micro text-nomi-danger')}>{error}</span> : undefined}
        cancelLabel={t('libraries.prompt.composer.cancel')}
        onCancel={cancel}
        primaryLabel={initial ? t('libraries.prompt.composer.save') : t('libraries.prompt.composer.saveToMine')}
        onPrimary={() => void submit()}
        primaryDisabled={saving}
      />
    </div>
  )
}
