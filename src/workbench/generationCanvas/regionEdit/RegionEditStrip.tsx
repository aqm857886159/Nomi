import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertCircle, IconArrowBackUp, IconCheck, IconWifiOff, IconX, IconZoomIn } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { NomiLoadingMark, WorkbenchButton } from '../../../design'
import { classifyGenerationError } from '../../observability/classifyError'
import { useGenerationFeedbackClock } from '../../observability/useGenerationFeedback'
import { formatElapsed } from '../../taskCenter/taskCenterEntries'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { FloatingToolbarShell, TOOLBAR_ICON as I, ToolbarButton, ToolbarIconButton } from '../nodes/NodeFloatingToolbar'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodes/nodeSizing'
import { useNodeStageHost } from '../nodes/nodeStageHostContext'
import { toolbarButtonClass } from '../nodes/toolbarButtonClass'
import { switchNodeMainVersion } from '../nodes/versionCards/switchNodeMainVersion'
import { useCanvasLiveZoom } from '../reactFlow/canvasViewportScale'
import { requestTaskCancel } from '../runner/localTaskControl'
import { regionPixels } from '../../../../electron/shared/imageRegion'
import { REGION_DEMO_FINAL_RECT, useRegionEditFirstDemoStore } from './regionEditFirstDemo'
import { closeRegionEdit, peekRegionBefore, regionDraftKey, useRegionEditSession, type RegionEditSessionView } from './regionEditSession'

function demoBounds(shell: HTMLElement): DOMRect | undefined {
  const frame = shell.parentElement?.querySelector('[data-crop-stage]')?.getBoundingClientRect()
  if (!frame?.width || !frame.height) return
  const box = regionPixels(REGION_DEMO_FINAL_RECT, frame)
  return new DOMRect(frame.left + box.x, frame.top + box.y, box.width, box.height)
}

type StripProps = { node: GenerationCanvasNode; session: RegionEditSessionView; width: number; reportFeedback: (message: string) => void }

/** 「改一块」开着时顶替图片浮条的那一条：此刻在哪一步、能退回哪儿。 */
export function RegionEditStrip({ node, session, width, reportFeedback }: StripProps): JSX.Element {
  const { t } = useTranslation()
  const { view, draft } = session
  // 第一次打开时记住这版。按下关闭会先停止演示，不能让按钮在松手前跑开。
  const [demoKey] = React.useState(() => useRegionEditFirstDemoStore.getState().active?.draftKey)
  const reserveDemo = view.kind === 'draw' && !draft.rect && !draft.text && demoKey === regionDraftKey(node)
  const switchTo = (identity: string): void => {
    peekRegionBefore(null)
    void switchNodeMainVersion(node.id, identity, { requireOpenProject: true })
  }
  return (
    <FloatingToolbarShell ariaLabel={t('generationCommon.regionEdit.title')} nodeId={null} avoidBottomDocks avoidBounds={reserveDemo ? demoBounds : undefined}>
      <div data-region-strip={view.kind} className="inline-flex items-center gap-0.5">
        {view.kind === 'running' ? <Running node={node} startedAt={view.startedAt} reportFeedback={reportFeedback} />
          : view.kind === 'failed' ? <Failed error={view.error} />
          : view.kind === 'landed' ? (
            <>
              <Saying icon={<IconCheck size={I.size} stroke={I.stroke} aria-hidden />}>{t('generationCommon.regionEdit.landed', { n: view.versionNo })}</Saying>
              <ToolbarButton icon={null} label={t('generationCommon.regionEdit.take')} actionId="region-take" onClick={() => switchTo(view.identity)} />
            </>
          ) : view.kind === 'edited' ? (
            <>
              <PeekButton nodeId={node.id} />
              <ToolbarButton
                icon={<IconArrowBackUp size={I.size} stroke={I.stroke} />}
                label={t('generationCommon.regionEdit.back')}
                actionId="region-back"
                onClick={() => switchTo(view.before.identity)}
              />
            </>
          ) : <Saying>{t(draft.rect ? 'generationCommon.regionEdit.title' : 'generationCommon.regionEdit.drag')}</Saying>}
        {view.kind === 'running' ? null : (
          <>
            <ZoomToCard nodeId={node.id} width={width} />
            <ToolbarIconButton
              icon={<IconX size={I.size} stroke={I.stroke} />}
              actionId="region-close"
              title={t('generationCommon.regionEdit.close')}
              ariaLabel={t('generationCommon.regionEdit.close')}
              onClick={() => closeRegionEdit(node.id)}
            />
          </>
        )}
      </div>
    </FloatingToolbarShell>
  )
}

/** 浮条里只说话、不能点的那一截。 */
function Saying({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }): JSX.Element {
  return <span role="status" className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap px-2.5 text-body-sm font-medium leading-none text-nomi-ink">{icon}{children}</span>
}

function Running({ node, startedAt, reportFeedback }: { node: GenerationCanvasNode; startedAt: number | undefined; reportFeedback: (message: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const now = useGenerationFeedbackClock(startedAt !== undefined)
  const elapsed = startedAt === undefined ? '' : formatElapsed(Math.max(0, now - startedAt))
  return (
    <>
      <Saying icon={<NomiLoadingMark size={I.size} decorative />}>
        {t('generationCommon.regionEdit.running')}
        {elapsed ? <span className="tabular-nums text-nomi-ink-60">{elapsed}</span> : null}
      </Saying>
      {taskCancelRoute(node) ? <ToolbarButton icon={null} label={t('common.cancel')} actionId="region-cancel" onClick={() => requestTaskCancel(node, reportFeedback)} /> : null}
    </>
  )
}

function Failed({ error }: { error: string }): JSX.Element {
  const { t } = useTranslation()
  const report = classifyGenerationError(error)
  // 只有确知没发出去才说「网断了，没改成」；发出去了却没等到结果的，不许说没改成（可能已经出了、也扣了）。
  const offline = report.kind === 'network'
  const unknown = report.primary === 'release-regenerate'
  const Icon = offline ? IconWifiOff : IconAlertCircle
  return (
    <Saying icon={<Icon size={I.size} stroke={I.stroke} className="shrink-0 text-nomi-danger" aria-hidden />}>
      {unknown ? null : t(offline ? 'generationCommon.regionEdit.offline' : 'generationCommon.regionEdit.failed')}
      {offline || !report.reason ? null : <span className="max-w-[320px] truncate font-normal text-nomi-ink-60" title={report.reason}>{report.reason}</span>}
    </Saying>
  )
}

const HOLD_MS = 300

/** 点一下换成改之前、再点换回来；按住就只在按住时看。键盘回车也算点一下。 */
function PeekButton({ nodeId }: { nodeId: string }): JSX.Element {
  const { t } = useTranslation()
  const peeking = useRegionEditSession((state) => state.peekNodeId === nodeId)
  React.useEffect(() => () => { if (useRegionEditSession.getState().peekNodeId === nodeId) peekRegionBefore(null) }, [nodeId])
  const hold = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return
    const was = peeking
    const at = event.timeStamp
    peekRegionBefore(nodeId)
    const release = (up: PointerEvent): void => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      peekRegionBefore(up.type === 'pointerup' && up.timeStamp - at < HOLD_MS && !was ? nodeId : null)
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }
  return (
    <WorkbenchButton
      variant="text"
      size="sm"
      data-toolbar-action="region-peek"
      aria-pressed={peeking}
      title={t('generationCommon.regionEdit.peek')}
      className={cn(toolbarButtonClass(false), 'px-2.5', peeking && 'bg-nomi-ink-05 text-nomi-ink')}
      onPointerDown={hold}
      onClick={(event) => { if (event.detail === 0) peekRegionBefore(peeking ? null : nodeId) }}
    >
      {t(peeking ? 'generationCommon.regionEdit.after' : 'generationCommon.regionEdit.before')}
    </WorkbenchButton>
  )
}

/** 卡在屏幕上不到这么宽就框不准一只手：给一颗放大，他点了才动镜头。 */
const COMFORTABLE_WIDTH = 200

function ZoomToCard(props: { nodeId: string; width: number }): JSX.Element | null {
  return useNodeStageHost() === 'canvas' ? <CanvasZoomToCard {...props} /> : null
}

function CanvasZoomToCard({ nodeId, width }: { nodeId: string; width: number }): JSX.Element | null {
  const { t } = useTranslation()
  if (width * useCanvasLiveZoom() >= COMFORTABLE_WIDTH) return null
  return (
    <ToolbarIconButton
      icon={<IconZoomIn size={I.size} stroke={I.stroke} />}
      actionId="region-zoom"
      title={t('generationCommon.regionEdit.zoom')}
      ariaLabel={t('generationCommon.regionEdit.zoom')}
      onClick={() => window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId } }))}
    />
  )
}
