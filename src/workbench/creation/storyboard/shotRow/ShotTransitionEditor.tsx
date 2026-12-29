import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiSelect } from '../../../../design'
import { cn } from '../../../../utils/cn'
import type { PlanAnchor, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import PromptEditor from '../../../assets/PromptEditor'
import {
  setShotFrameTransitionPrompt,
  shotFrameTransitionPrompt,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { transitionPromptId } from './shotRowModel'
import type { ResolvedShotFrameDisplay, ResolvedTransitionPair } from '../../../../../electron/shared/storyboard/shotFrameResolver'

/** 镜头名与多帧计数头（左列预览框已标镜号，右侧只留标题与张数，悬停说明张数与模型上限）。 */
export function ShotHeadingBar({
  shot,
  display,
}: {
  shot: Pick<PlanShot, 'index' | 'title'>
  display: ResolvedShotFrameDisplay
}): JSX.Element | null {
  const { t } = useTranslation()
  const title = shot.title?.trim() ?? ''
  const noFramesAccepted = display.capability.maxFrames === 0 && display.totalCount > 0
  if (!title && !display.isDowngraded && !noFramesAccepted) return null
  const countTooltip = display.capability.maxFrames !== null
    ? (display.isDowngraded || noFramesAccepted)
      ? t('storyboardEditor.frames.countDowngradedTooltip', {
        count: display.totalCount,
        max: display.capability.maxFrames,
        sent: display.includedCount,
      })
      : t('storyboardEditor.frames.countTooltip', {
        count: display.totalCount,
        max: display.capability.maxFrames,
      })
    : t('storyboardEditor.frames.countOpenTooltip', { count: display.totalCount })
  return (
    <div className="flex min-w-0 items-center gap-2" data-storyboard-shot-heading={shot.index}>
      {title ? (
        <span className="min-w-0 truncate text-body-sm font-medium text-nomi-ink" title={title}>
          {title}
        </span>
      ) : null}
      {display.capability.maxFrames !== null && (display.capability.maxFrames > 0 || noFramesAccepted) ? (
        <span
          data-storyboard-frame-count={shot.index}
          title={countTooltip}
          className={cn(
            'shrink-0 text-micro tabular-nums',
            (display.isDowngraded || noFramesAccepted)
              ? 'rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-0.5 font-medium text-nomi-ink'
              : 'text-nomi-ink-40',
          )}
        >
          {noFramesAccepted
            ? t('storyboardEditor.frames.badgeExcluded')
            : display.isDowngraded
              ? t('storyboardEditor.frames.countDowngraded', {
                sent: display.includedCount,
                total: display.totalCount,
              })
              : `${display.totalCount} / ${display.capability.maxFrames}`}
        </span>
      ) : display.totalCount > 0 ? (
        <span
          data-storyboard-frame-count={shot.index}
          title={countTooltip}
          className="shrink-0 text-micro tabular-nums text-nomi-ink-40"
        >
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

/** 行 ⋯ 菜单里的一条（图标 + 文字，一行一条）。 */
export function ShotRowMenuItem({
  icon,
  label,
  danger,
  onClick,
  ...dataAttributes
}: {
  icon: React.ReactNode
  label: string
  danger?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      {...dataAttributes}
      className={cn(
        'flex items-center gap-2 whitespace-nowrap rounded-nomi-sm px-2 py-1 text-left text-micro',
        danger ? 'text-workbench-danger hover:bg-workbench-danger-soft' : 'text-nomi-ink-80 hover:bg-nomi-ink-05',
      )}
    >
      {icon}
      {label}
    </button>
  )
}

/** 参考已变警示行：只报事实 + 给一键补跑，绝不自动跑。 */
export function ShotRefChangedLine({
  shotIndex,
  changedRefs,
  onRerunFreshRefs,
  actionBusy,
}: {
  shotIndex: number
  changedRefs: readonly PlanAnchor[]
  onRerunFreshRefs?: (() => void) | undefined
  actionBusy?: boolean
}): JSX.Element | null {
  const { t } = useTranslation()
  if (changedRefs.length === 0) return null
  const firstName = changedRefs[0]!.name.trim() || t('storyboardEditor.unnamed')
  return (
    <div className="flex min-w-0 items-center gap-2" data-storyboard-ref-warnline={shotIndex}>
      <span className="min-w-0 truncate text-micro text-workbench-danger">
        {changedRefs.length > 1
          ? t('storyboardEditor.row.refChangedLineMore', { name: firstName, count: changedRefs.length })
          : t('storyboardEditor.row.refChangedLine', { name: firstName })}
      </span>
      {onRerunFreshRefs ? (
        <button
          type="button"
          onClick={onRerunFreshRefs}
          disabled={actionBusy}
          className="h-6 shrink-0 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 text-micro text-nomi-ink-80 hover:border-nomi-ink-30 hover:text-nomi-accent"
        >
          {t('storyboardEditor.row.rerunFreshRefs')}
        </button>
      ) : null}
    </div>
  )
}
