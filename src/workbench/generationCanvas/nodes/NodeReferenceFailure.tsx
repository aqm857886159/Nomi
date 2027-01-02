// 画布卡上「这张参考图认不回原件」的失败态：一句话点名、一颗「去掉这张」，不写操作说明。
import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import { ReferenceRemovalNotice } from '../../common/ReferenceRemovalNotice'
import { generationFailureActions } from '../../observability/generationFailureActions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { requestNodePromptFocus } from './nodePromptFocus'
import { removeReferencePicture } from './referencePicture'

export function NodeReferenceFailure({ node, lostRef }: { node: GenerationCanvasNode; lostRef: string }): JSX.Element {
  const { t } = useTranslation()
  const back = () => requestNodePromptFocus(node.id, 'caret')
  return (
    <div className="absolute inset-0 z-[5] flex flex-col gap-2 rounded-nomi border border-[color-mix(in_oklch,var(--workbench-danger)_24%,transparent)] bg-[color-mix(in_oklch,var(--workbench-danger)_5%,var(--nomi-paper))] p-4">
      <WorkbenchIconButton
        size="sm"
        icon={<IconX aria-hidden="true" />}
        label={t('generationCommon.error.dismiss')}
        onClick={(event) => { event.stopPropagation(); useGenerationCanvasStore.getState().dismissNodeError(node.id); back() }}
        className="-mr-1 -mt-1 shrink-0 self-end"
      />
      <ReferenceRemovalNotice
        message={generationFailureActions(node.error ?? '').reason}
        onRemove={() => { removeReferencePicture(node.id, lostRef); back() }}
      />
    </div>
  )
}
