import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay } from '../../../vendor/tablerIcons'
import { DesignSwitch, WorkbenchButton } from '../../../design'
import { LabLocaleGate } from '../labLocaleGate'
import { fixedEditorOwner } from '../fixedEditorOwner'
import { AutoClick } from '../storyboard/storyboardLabKit'
import { StoryboardRowsBox } from '../../../workbench/creation/storyboard/shotRow/storyboardRowDensity'
import StoryboardShotRow from '../../../workbench/creation/storyboard/shotRow/StoryboardShotRow'
import StoryboardSelectionToolbar from '../../../workbench/creation/storyboard/StoryboardSelectionToolbar'
import { frameMediaBox } from '../../../workbench/creation/storyboard/shotRow/shotFrameGeometry'
import { effectiveShotAspect } from '../../../workbench/generationCanvas/agent/storyboardShotScope'
import { stableShotId, type PlanShot, type StoryboardPlan } from '../../../workbench/generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../workbench/generationCanvas/agent/storyboardPlanEdits'
import {
  hasOpeningGeneratedFrame,
  setOpeningGeneratedFrameEnabled,
  shotFrameById,
  shotFrameTransitionPrompt,
} from '../../../../electron/shared/storyboard/shotFrames'
import type { ShotRowExec } from '../../../workbench/creation/storyboard/exec/storyboardRowStatus'
import { labExec, NOOP } from '../storyboard/storyboardFixtures'
import {
  buildSixShotBatch,
  FRAMES_ALL_MODELS,
  FRAMES_IMAGE_MODELS,
  framesAnchors,
  STILL_DOOR,
  type LabLang,
} from './storyboardFramesFixtures'

export const FRAMES_STAGE_WIDTH = 900
export const FRAMES_STAGE_HEIGHT = 420

function currentLabLang(): LabLang {
  return new URL(window.location.href).searchParams.get('lang') === 'en' ? 'en' : 'zh'
}

function wrapLocale(lang: LabLang, node: JSX.Element): JSX.Element {
  return lang === 'en' ? <LabLocaleGate locale="en">{node}</LabLocaleGate> : node
}

/** 把 20 张缩略图视口滚到末尾且停在整张边界上（绝不切出半张），外层页面不动。 */
export function ScrollStripToEnd({ children }: { children: React.ReactNode }): JSX.Element {
  const ref = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    const viewport = ref.current?.querySelector<HTMLElement>('[data-shot-frame-viewport="true"]')
    if (!viewport) return
    const items = Array.from(viewport.querySelectorAll<HTMLElement>('[data-shot-frame-item]'))
    const last = items.at(-1)
    if (!last || viewport.clientWidth <= 0) {
      viewport.scrollLeft = viewport.scrollWidth
      return
    }
    const rightEdge = last.offsetLeft + last.offsetWidth + 4
    const firstFitting = items.find((item) => rightEdge - (item.offsetLeft - 4) <= viewport.clientWidth)
    viewport.scrollLeft = firstFitting ? Math.max(0, firstFitting.offsetLeft - 4) : viewport.scrollWidth
  }, [])
  return <div ref={ref}>{children}</div>
}

/** 单镜交互取景台：点图换框、「视频」、「+ 画面」、换首尾、删一张、拖动与键盘调序全部真能动。 */
export function InteractiveShotRowStage({
  initialShot,
  frameImageUrls = {},
  exec,
  width = FRAMES_STAGE_WIDTH,
  autoClickSelector,
  scrollStripToEnd = false,
}: {
  initialShot: (lang: LabLang) => PlanShot
  frameImageUrls?: Record<string, string>
  exec?: (lang: LabLang) => ShotRowExec
  width?: number
  autoClickSelector?: string
  scrollStripToEnd?: boolean
}): JSX.Element {
  const lang = currentLabLang()
  const [shot, setShot] = React.useState<PlanShot>(() => initialShot(lang))
  const shotRef = React.useRef(shot)
  shotRef.current = shot
  const listenersRef = React.useRef(new Set<() => void>())

  const subscribe = React.useCallback((listener: () => void) => {
    listenersRef.current.add(listener)
    return () => { listenersRef.current.delete(listener) }
  }, [])

  const onUpdate = React.useCallback((edit: PlanShotEdit): PlanShot | null => {
    const patch = edit(shotRef.current)
    const next = { ...shotRef.current, ...patch }
    shotRef.current = next
    setShot(next)
    for (const listener of listenersRef.current) listener()
    return next
  }, [])

  const anchors = React.useMemo(() => framesAnchors(lang), [lang])
  const plan: StoryboardPlan = React.useMemo(() => ({
    title: lang === 'en' ? 'Last Train' : '末班车',
    aspectRatio: '16:9',
    anchors,
    shots: [shot],
  }), [lang, anchors, shot])

  const row = (
    <StoryboardRowsBox
      className="overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper"
      style={{ width }}
      data-design-lab-stage="storyboard-frames"
    >
      <StoryboardShotRow
        shot={shot}
        promptSource={{
          id: stableShotId(shot),
          subscribe,
          getSnapshot: () => shotRef.current.prompt,
        }}
        framePromptSourceOf={(frameId) => ({
          id: `frame:${stableShotId(shot)}:${frameId}`,
          subscribe,
          getSnapshot: () => {
            const found = shotFrameById(shotRef.current, frameId)
            return found?.source.kind === 'generate' ? found.source.prompt : ''
          },
        })}
        transitionPromptSourceOf={(fromFrameId, toFrameId) => ({
          id: `transition:${stableShotId(shot)}:${fromFrameId}:${toFrameId}`,
          subscribe,
          getSnapshot: () => shotFrameTransitionPrompt(shotRef.current, fromFrameId, toFrameId),
        })}
        anchors={anchors}
        modelOptions={FRAMES_ALL_MODELS}
        imageModelOptions={FRAMES_IMAGE_MODELS}
        frameImageUrls={frameImageUrls}
        previousShotTail={{
          shotId: 'shot-prev',
          shotIndex: Math.max(1, shot.index - 1),
          nodeId: 'node-prev-video',
          resultId: 'res-prev-1',
          url: STILL_DOOR,
          name: lang === 'en' ? 'Previous shot last frame' : '上一镜尾帧',
        }}
        exec={exec ? exec(lang) : labExec()}
        aspect={effectiveShotAspect(plan, shot)}
        frameBox={frameMediaBox('16:9')}
        onChangeAspect={NOOP}
        onGenerate={NOOP}
        onGenerateFrame={NOOP}
        onUpdate={onUpdate}
        onRemove={NOOP}
      />
    </StoryboardRowsBox>
  )

  const withScroll = scrollStripToEnd ? <ScrollStripToEnd>{row}</ScrollStripToEnd> : row
  const content = autoClickSelector ? <AutoClick selector={autoClickSelector}>{withScroll}</AutoClick> : withScroll
  return wrapLocale(lang, content)
}

function SixShotTableContent({ width }: { width: number }): JSX.Element {
  const { t } = useTranslation()
  const lang = currentLabLang()
  const initial = React.useMemo(() => buildSixShotBatch(lang), [lang])
  const [plan, setPlan] = React.useState<StoryboardPlan>(initial.plan)
  const [selectedIds, setSelectedIds] = React.useState<ReadonlySet<string>>(new Set())
  const videoShots = plan.shots.filter((shot) => shot.shotKind !== 'image')
  const allFirstFrame = videoShots.length > 0 && videoShots.every(hasOpeningGeneratedFrame)

  const updateShot = (shotId: string, edit: PlanShotEdit): PlanShot | null => {
    let updated: PlanShot | null = null
    setPlan((current) => ({
      ...current,
      shots: current.shots.map((shot) => {
        if (stableShotId(shot) !== shotId) return shot
        updated = { ...shot, ...edit(shot) }
        return updated
      }),
    }))
    return updated
  }

  return (
    <div
      className="flex flex-col overflow-hidden rounded-nomi-lg border border-nomi-line bg-nomi-paper"
      style={{ width }}
      data-design-lab-stage="storyboard-frames-table"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-nomi-line px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="min-w-0 truncate text-body-sm font-medium text-nomi-ink">
            {plan.title}
          </span>
          <div className="shrink-0" data-storyboard-film-first-frame="true">
            <DesignSwitch
              checked={allFirstFrame}
              label={t('storyboardEditor.filmFirstFrame')}
              onChange={(event) => {
                const enabled = event.currentTarget.checked
                setPlan((current) => ({
                  ...current,
                  shots: current.shots.map((shot) => (
                    shot.shotKind === 'image' ? shot : { ...shot, ...setOpeningGeneratedFrameEnabled(shot, enabled) }
                  )),
                }))
              }}
            />
          </div>
        </div>
        <WorkbenchButton size="sm" variant="primary" iconTier="corner" onClick={NOOP} className="shrink-0">
          <IconPlayerPlay aria-hidden />
          {t('storyboardEditor.footer.generateRemaining')}
        </WorkbenchButton>
      </div>

      <StoryboardRowsBox className="divide-y divide-nomi-line-soft">
        {plan.shots.map((shot) => {
          const shotKey = stableShotId(shot)
          return (
            <StoryboardShotRow
              key={shotKey}
              shot={shot}
              promptSource={fixedEditorOwner(shot.prompt)}
              anchors={plan.anchors}
              modelOptions={FRAMES_ALL_MODELS}
              imageModelOptions={FRAMES_IMAGE_MODELS}
              frameImageUrls={initial.frameImageUrlsByShotId[shotKey]}
              exec={initial.execByShotId[shotKey]}
              aspect={effectiveShotAspect(plan, shot)}
              frameBox={frameMediaBox('16:9')}
              selected={selectedIds.has(shotKey)}
              onToggleSelect={() => {
                setSelectedIds((prev) => {
                  const next = new Set(prev)
                  if (next.has(shotKey)) next.delete(shotKey)
                  else next.add(shotKey)
                  return next
                })
              }}
              onChangeAspect={NOOP}
              onGenerate={NOOP}
              onUpdate={(edit) => updateShot(shotKey, edit)}
              onRemove={NOOP}
            />
          )
        })}
      </StoryboardRowsBox>

      {selectedIds.size > 0 ? (
        <div className="px-3 pb-2">
          <StoryboardSelectionToolbar
            selectedCount={selectedIds.size}
            onGenerate={NOOP}
            onAgentHandoff={NOOP}
            onDelete={() => setSelectedIds(new Set())}
            onClear={() => setSelectedIds(new Set())}
          />
        </div>
      ) : null}
    </div>
  )
}

export function SixShotTableStage({ width = FRAMES_STAGE_WIDTH }: { width?: number }): JSX.Element {
  const lang = currentLabLang()
  return wrapLocale(lang, <SixShotTableContent width={width} />)
}
