// 编辑框里提示词底下那一行「对白」：点开看全、能改。写的是原话，谁说的原样留着；存还是分开存，不混进提示词。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignTextarea } from '../../../design'
import { readShotDialogue, writeShotDialogue } from '../../../../electron/shared/storyboard/shotDialogue'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { modeSpeaksDialogue } from '../agent/storyboardDialogue'
import { resolveTaskArchetype } from '../runner/catalogTaskResolve'
import type { ComposerGraph } from './composerGraphSnapshot'
import { effectiveArchetypeMode } from './controls/archetypeMeta'
import { useNodeWriteAccess } from './nodeWriteAccess'

export function NodeDialogueLine({ node, graph, readOnly, onBlur }: {
  node: GenerationCanvasNode
  graph: ComposerGraph
  readOnly: boolean
  onBlur: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const { updateNode, latestNode } = useNodeWriteAccess()
  const id = React.useId()
  const meta = node.meta ?? {}
  const dialogue = readShotDialogue(meta.dialogue)
  if (!dialogue || getGenerationNodeExecutionKind(node.kind) !== 'video') return null
  const archetype = resolveTaskArchetype(meta)
  // 和发送时接不接这句同一个判据：声音关着就写明不会念，不让他以为片子里会说。
  const silent = !modeSpeaksDialogue(archetype ? effectiveArchetypeMode(archetype, node, graph).mode : null, meta)
  const write = (words: string): void => {
    const current = latestNode(node.id)?.meta ?? meta
    updateNode(node.id, { meta: { ...current, dialogue: writeShotDialogue(current.dialogue, words) } })
  }
  return (
    <div className="flex w-full shrink-0 items-start gap-1 text-body-sm" data-node-dialogue="" data-board="canvas.dialogue">
      <label htmlFor={id} className="shrink-0 leading-5 text-nomi-ink-60" title={dialogue.speaker || undefined}>
        {t('generationCommon.composer.dialogue')}
      </label>
      <DesignTextarea
        id={id}
        className="min-w-0 flex-1"
        classNames={{ input: 'min-h-0 p-0 text-body-sm leading-5 text-nomi-ink' }}
        variant="unstyled"
        maxRows={4}
        value={dialogue.words}
        readOnly={readOnly}
        placeholder={t('generationCommon.composer.dialogueNone')}
        onChange={(event) => write(event.currentTarget.value)}
        onBlur={onBlur}
      />
      {silent && dialogue.words.trim() ? (
        <span className="shrink-0 text-caption leading-5 text-nomi-ink-60" data-node-dialogue-silent="">{t('generationCommon.composer.dialogueSilent')}</span>
      ) : null}
    </div>
  )
}
