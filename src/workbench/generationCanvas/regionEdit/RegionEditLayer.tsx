import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import ImageCropGridOverlay from '../nodes/render/ImageCropGridOverlay'
import { CROP_ONLY } from '../nodes/render/cropGridGeometry'
import { useNodeStageHost } from '../nodes/nodeStageHostContext'
import { useCanvasLiveZoom } from '../reactFlow/canvasViewportScale'
import { closeRegionEdit, noteRegionSourceSize, peekRegionBefore, regionDraftKey, updateRegionDraft, useRegionEditOf, useRegionEditSession, type RegionEditSessionView } from './regionEditSession'
import { useRegionEditFirstDemoForNode } from './regionEditFirstDemo'

/** 写字框的 textarea 带这个记号；框好以后光标落过去，画布一像素不动。 */
export const REGION_TEXT_ATTRIBUTE = 'data-region-text'

function focusRegionText(nodeId: string): void {
  // 写字框和图不在同一棵子树（画布上它钉在卡的下沿）：按记号找，下一帧它已经不是禁用的了。
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[${REGION_TEXT_ATTRIBUTE}="${CSS.escape(nodeId)}"]`)?.focus({ preventScroll: true }))
}

type LayerProps = { node: GenerationCanvasNode; session: RegionEditSessionView; away: boolean }

/** 图上那一层：框、正在改时的呼吸、改之前那一版。开着才挂，平时每张卡上什么都没有。 */
export function RegionEditLayer({ node, away }: Omit<LayerProps, 'session'>): JSX.Element | null {
  const host = useNodeStageHost()
  const session = useRegionEditOf(node)
  // 什么都没框、没写就去了别的卡：没有东西要留，下回照平常开始。
  const leftEmpty = Boolean(session && away && !session.draft.rect && !session.draft.text.trim() && (session.view.kind === 'draw' || session.view.kind === 'edited'))
  React.useEffect(() => { if (leftEmpty) closeRegionEdit(node.id) }, [leftEmpty, node.id])
  if (!session || (away && !session.draft.rect)) return null
  return host === 'canvas'
    ? <CanvasRegionLayer node={node} session={session} away={away} />
    : <RegionLayer node={node} session={session} away={away} zoom={1} />
}

function CanvasRegionLayer(props: LayerProps): JSX.Element {
  return <RegionLayer {...props} zoom={useCanvasLiveZoom()} />
}

function RegionLayer({ node, session, away, zoom }: LayerProps & { zoom: number }): JSX.Element {
  const { t } = useTranslation()
  const peeking = useRegionEditSession((state) => state.peekNodeId === node.id)
  const { draft, view, size } = session
  const url = node.result?.url ?? ''
  const demo = useRegionEditFirstDemoForNode(node.id, regionDraftKey(node), view.kind === 'draw' && !away && !draft.rect && !draft.text)
  return (
    <ImageCropGridOverlay
      imageUrl={url}
      gridSize={CROP_ONLY}
      region={{
        rect: draft.rect,
        away,
        busy: view.kind === 'running',
        zoom,
        size,
        label: t('generationCommon.regionEdit.boxLabel'),
        before: view.kind === 'edited' && !away ? { url: view.before.url, shown: peeking } : null,
        demo,
        onRect: (rect) => updateRegionDraft(node, { rect }),
        onBegin: () => peekRegionBefore(null),
        onDrawn: () => focusRegionText(node.id),
        onNaturalSize: (natural) => noteRegionSourceSize(url, natural),
      }}
    />
  )
}
