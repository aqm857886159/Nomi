import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import type { Editor } from '@tiptap/react'
import { NomiLogoMark } from '../../../design/identity'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import { canvasSlashRows } from '../../assets/promptSlashRows'
import type { PromptSlashSource } from '../../assets/promptSuggestionMenu'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { useAiRewrite, type AiRewrite } from '../../creation/aiRewrite/aiRewriteBinding'
import { rewriteDocumentIdentity, setRewriteDocumentIdentityTransaction } from '../../creation/aiRewrite/rewriteSession'
import { useOpenProjectId } from '../../project/useOpenProjectId'
import { NodePromptToolIconButton } from './NodePromptToolCluster'

export function canvasSlashMenu({ items, hasTextModel, rewrite, isVideo, getDraft, onPrompt }: {
  items: readonly LibraryPrompt[]
  hasTextModel: boolean | null
  rewrite: AiRewrite
  isVideo: boolean
  getDraft(): string
  onPrompt(item: LibraryPrompt): void
}): PromptSlashSource {
  return {
    host: 'canvas',
    assistIcon: <NomiLogoMark size={16} />,
    rows: query => canvasSlashRows(items, query, hasTextModel, getDraft().trim() === ('/' + query).trim()),
    onSelect(row) {
      if (row.prompt) onPrompt(row.prompt)
      else if (row.id === 'translate') rewrite.controller?.open('translate')
      else if (row.id === 'assist') rewrite.controller?.open(isVideo ? 'video' : 'image')
    },
  }
}

/** The same editor can be reused for another node with identical text. Invalidate by project and node. */
export function useNodePromptRewrite(editor: Editor | null, nodeId: string, enabled: boolean): AiRewrite {
  const projectId = useOpenProjectId()
  const identity = enabled ? rewriteDocumentIdentity(projectId, nodeId) : null
  React.useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.view.dispatch(setRewriteDocumentIdentityTransaction(editor.state, identity))
  }, [editor, identity])
  return useAiRewrite(enabled ? editor : null)
}

export function NodePromptOptimizer({ rewrite, isVideo }: { rewrite: AiRewrite; isVideo: boolean }) {
  const { t } = useTranslation()
  const { session, controller } = rewrite
  const open = Boolean(session && session.promptIntent !== 'translate')
  return (
    <NodePromptToolIconButton
      toolId="optimize"
      data-board="assist.trigger"
      icon={open ? <IconX size={16} stroke={2} /> : <NomiLogoMark size={16} />}
      label={t(open ? 'creationAi.rewrite.discard' : 'generationCommon.optimizer.aria')}
      aria-expanded={open}
      disabled={!controller}
      onClick={() => open ? controller?.discard() : controller?.open(isVideo ? 'video' : 'image')}
      {...TEXT_ACTION_INTENT_PROPS}
    />
  )
}
