import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DecisionBar } from '../../../../design'
import { useNodeStageHost } from '../nodeStageHostContext'
import type { NodeImageEditing } from '../useNodeImageEditing'
import type { CropGridResult, CropGridSize } from './ImageCropGridOverlay'

/**
 * 裁剪 / 切图的确认与取消控件（单一来源）：
 * - `canvas` 宿主嵌进 `FloatingToolbarShell`（视口夹取、不压图、不掉出竖图底边）；
 * - `list-detail` 宿主由 `ImageCropGridActionBar` 内联挂在舞台正下方。
 */
export function CropGridDecisionControls({
  editGrid,
  draft,
  busy = false,
  onCancel,
  onConfirm,
}: {
  editGrid: CropGridSize
  draft: CropGridResult | null
  busy?: boolean
  onCancel: () => void
  onConfirm: (draft: CropGridResult) => void
}): JSX.Element {
  const { t } = useTranslation()
  const cropOnly = editGrid.rows === 1 && editGrid.cols === 1
  return (
    <DecisionBar
      inline
      cancelLabel={t('generationCommon.cropGrid.cancel')}
      onCancel={onCancel}
      cancelDisabled={busy}
      primaryLabel={
        cropOnly ? t('generationCommon.cropGrid.confirmCrop') : t('generationCommon.cropGrid.confirmSplit')
      }
      primaryDisabled={!draft || busy}
      onPrimary={() => {
        if (draft) onConfirm(draft)
      }}
    />
  )
}

/**
 * `list-detail` 宿主下的内联裁剪 / 切图确认条。
 *
 * 画布宿主改由 `ImageQuickActionsToolbar` 在 `FloatingToolbarShell` 内渲染 `CropGridDecisionControls`，
 * 不再在图片下方另悬一条 `top-[calc(100%+8px)]`（竖图易掉出视口且上方工具条全灰）。
 */
export default function ImageCropGridActionBar({ editing }: { editing: NodeImageEditing }): JSX.Element | null {
  const host = useNodeStageHost()
  const gridSize = editing.editGrid
  const draft = editing.draft
  if (host !== 'list-detail' || !gridSize || !draft) return null
  return (
    <div
      data-crop-grid-action-bar="list-detail"
      className="mt-2 flex w-full justify-center"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="rounded-nomi bg-nomi-paper p-1 shadow-nomi-md">
        <CropGridDecisionControls
          editGrid={gridSize}
          draft={draft}
          busy={editing.imageOpBusy}
          onCancel={editing.cancelEdit}
          onConfirm={(confirmed) => {
            void editing.handleEditConfirm(confirmed)
          }}
        />
      </div>
    </div>
  )
}
