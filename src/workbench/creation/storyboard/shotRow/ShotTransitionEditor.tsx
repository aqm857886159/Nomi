import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiSelect } from '../../../../design'
import { cn } from '../../../../utils/cn'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import PromptEditor from '../../../assets/PromptEditor'
import {
  setShotFrameTransitionPrompt,
  shotFrameTransitionPrompt,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { transitionPromptId } from './shotRowModel'
import type { ResolvedShotFrameDisplay, ResolvedTransitionPair } from './shotFrameResolver'

/** 镜头名与多帧计数头（只在有镜头名或降级计数需要交代时渲染，镜头名窄时可缩短）。 */
export function ShotHeadingBar({
  shot,
  display,
}: {
  shot: Pick<PlanShot, 'index' | 'title'>
  display: ResolvedShotFrameDisplay
}): JSX.Element | null {
  const { t } = useTranslation()
  const title = shot.title?.trim() ?? ''
  if (!title && !display.isDowngraded) return null
  return (
    <div className="flex min-w-0 items-center gap-2" data-storyboard-shot-heading={shot.index}>
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="shrink-0 text-micro font-medium tabular-nums text-nomi-ink-40">
          {t('storyboardEditor.frames.shotCode', { code: String(shot.index).padStart(2, '0') })}
        </span>
        {title ? (
          <span className="min-w-0 truncate text-body-sm font-medium text-nomi-ink" title={title}>
            {title}
          </span>
        ) : null}
      </div>
      {display.capability.maxFrames !== null ? (
        <span
          data-storyboard-frame-count={shot.index}
          className={cn(
            'shrink-0 text-micro tabular-nums',
            display.isDowngraded
              ? 'rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-0.5 font-medium text-nomi-ink'
              : 'text-nomi-ink-40',
          )}
        >
          {display.isDowngraded
            ? `${display.totalCount} → ${display.includedCount}`
            : `${display.totalCount} / ${display.capability.maxFrames}`}
        </span>
      ) : display.totalCount > 0 ? (
        <span data-storyboard-frame-count={shot.index} className="shrink-0 text-micro tabular-nums text-nomi-ink-40">
          {display.totalCount}
        </span>
      ) : null}
    </div>
  )
}

/** 3+ 张段间过渡多帧模型在「视频」态使用的同框过渡选择器 + 提示词编辑器。 */
export function ShotTransitionEditor({
  shot,
  shotKey,
  pairs,
  active,
  onSelectPair,
  sourceOf,
  onUpdate,
}: {
  shot: PlanShot
  shotKey: string
  pairs: readonly ResolvedTransitionPair[]
  active: ResolvedTransitionPair
  onSelectPair: (key: string) => void
  sourceOf?: (fromFrameId: string, toFrameId: string) => NomiEditorSource<string>
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
}): JSX.Element {
  const { t } = useTranslation()
  const ariaLabel = t('storyboardEditor.frames.transitionAria', {
    index: shot.index,
    from: active.fromPos,
    to: active.toPos,
  })
  return (
    <>
      <div className="flex items-center gap-2 border-b border-nomi-line-soft px-2.5 py-1.5" data-shot-transition-bar="true">
        <NomiSelect
          size="xs"
          value={`${active.fromFrameId}:${active.toFrameId}`}
          onChange={onSelectPair}
          ariaLabel={ariaLabel}
          options={pairs.map((pair) => ({
            value: `${pair.fromFrameId}:${pair.toFrameId}`,
            label: t('storyboardEditor.frames.transitionLabel', { from: pair.fromPos, to: pair.toPos }),
          }))}
        />
      </div>
      <PromptEditor
        key={`${active.fromFrameId}:${active.toFrameId}`}
        owner={{
          ...(sourceOf
            ? sourceOf(active.fromFrameId, active.toFrameId)
            : {
              id: transitionPromptId(shotKey, active.fromFrameId, active.toFrameId),
              subscribe: () => () => {},
              getSnapshot: () => shotFrameTransitionPrompt(shot, active.fromFrameId, active.toFrameId),
            }),
          write: (nextPrompt) => {
            onUpdate((latest) => setShotFrameTransitionPrompt(latest, active.fromFrameId, active.toFrameId, nextPrompt))
          },
        }}
        ariaLabel={ariaLabel}
        placeholder={t('storyboardEditor.frames.transitionPlaceholder', { from: active.fromPos, to: active.toPos })}
        className="flex-1 px-2.5 py-2 text-body-sm leading-normal [&_.ProseMirror]:min-h-[42px] [&_.ProseMirror]:max-h-[105px] [&_.ProseMirror]:overflow-y-auto"
      />
    </>
  )
}
