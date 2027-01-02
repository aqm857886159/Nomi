import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { WorkbenchMenu, type WorkbenchMenuNode } from '../../design/menu'
import { arrangeMenuItem } from './arrangeableShots'
import { resolveOpenSeams } from './timelineVisualFeedback'
import { requestTimelineCopy, timelineKeyLabel } from './timelineShortcuts'
import { spansFrame } from './kernel/timelineGeometry'
import { spokenCaptionsAffectedByReplacement } from './kernel/timelineFollow'
import type { TimelineFileChoice } from './useTimelineFilePicker'
import { isFileClip } from './clipSource'
import { useClipSourceNode } from './useTimelineClipName'
import { getGenerationNodeExecutionKind } from '../generationCanvas/model/generationNodeKinds'
import { findClip, rowBeside } from './kernel/timelineClips'
import { gapAt } from './kernel/timelineKernel'
import { requestPreviewTextEdit } from '../preview/previewExportRequest'
import { pictureRows } from './timelineTypes'

/**
 * 时间轴右键菜单。**2026-09-08 刀 1：只换实现，不动形态。**
 *
 * 换掉的是壳：项、顺序、文案、快捷键、危险项、四种 target 的分支——一条没动
 * （逐项对账表在 docs/plan/2026-09-08-menu-primitive-inventory.md §1 第 17 行）。
 * 换来的是 `WorkbenchMenu`（Radix）带的四样现役没有的东西：
 *   · **点外面能关**——迁移前全仓唯一关不掉的菜单（只能 Esc 或点项，清单 C16）；
 *   · **方向键 / Home / End / 首字母跳转**——迁移前 0 项支持；
 *   · **按真实盒子避让**——迁移前是 `menuItems.length * 34 - 12` 猜一个高度再夹边，
 *     项数一变（clip 8 项 / text 4 项 / transition 3 项 / track 2 项）夹得就不对；
 *   · 焦点与 `role` 语义由 Radix 保证。
 *
 * 外观用 className 把**现状原样带过来**（`min-w-52` / `rounded-nomi-lg` / `p-1` /
 * 项 `text-micro` + `py-1.5` + `rounded-nomi-sm` + `--workbench-hover` 底色 / 快捷键
 * `--workbench-muted`）。它与画布菜单的视觉差异（清单 C11–C14）是**已知的、这一刀不动的**。
 */

export type TimelineContextTarget =
  | { kind: 'clip'; clipId: string; trackId: string }
  | { kind: 'text'; textClipId: string }
  | { kind: 'transition'; fromClipId: string; toClipId: string }
  | { kind: 'track'; trackId: string; /** 右键点在第几帧。 */ frame: number }

export function TimelineContextMenu({
  target,
  x,
  y,
  onClose,
  onRegenerate,
  onChooseFile,
  onChangeTransition,
  onArrange,
  onAddAssets,
  onFeedback,
}: {
  target: TimelineContextTarget
  x: number
  y: number
  onClose: () => void
  onFeedback: (message: string) => void
  onChooseFile?: (choice: TimelineFileChoice) => void
  onRegenerate?: (clipId: string) => void
  onChangeTransition?: (fromClipId: string, toClipId: string) => void
  /** 空轨上的「按顺序排好镜头」= 工具条「更多」里那一项，不是第二条链路。 */
  onArrange?: () => void
  onAddAssets?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const splitTimelineClip = useWorkbenchStore((state) => state.splitTimelineClip)
  const duplicateTimelineClips = useWorkbenchStore((state) => state.duplicateTimelineClips)
  const pasteTimelineClips = useWorkbenchStore((state) => state.pasteTimelineClips)
  const hasClipboard = useWorkbenchStore((state) => state.timelineClipboard !== null)
  const removeTimelineClips = useWorkbenchStore((state) => state.removeTimelineClips)
  const cutTimelineClipAtPlayhead = useWorkbenchStore((state) => state.cutTimelineClipAtPlayhead)
  const moveTimelineClipByRow = useWorkbenchStore((state) => state.moveTimelineClipByRow)
  const closeTimelineGap = useWorkbenchStore((state) => state.closeTimelineGap)
  const removeTimelineTransition = useWorkbenchStore((state) => state.removeTimelineTransition)
  const setTimelineTransition = useWorkbenchStore((state) => state.setTimelineTransition)
  const setTimelineClipAudio = useWorkbenchStore((state) => state.setTimelineClipAudio)
  const retimeTimelineTextClip = useWorkbenchStore((state) => state.retimeTimelineTextClip)
  // 右键在选区里的一项上 = 对整个选区动手（和键盘一样）。
  const withSelection = (id: string): string[] => {
    const selected = useWorkbenchStore.getState().selectedTimelineClipIds
    return selected.includes(id) ? selected : [id]
  }
  const pasteItem = (atFrame?: number): MenuItem => ({
    id: 'paste', label: t('timelineEditor.context.paste'), shortcut: timelineKeyLabel('paste'), disabled: !hasClipboard,
    onClick: () => pasteTimelineClips(atFrame),
  })
  // 镜头和字幕同一组：复制、剪切、粘贴、创建副本。复制和剪切走按键那个事件，对象是选区。
  const clipboardItems = (id: string): MenuItem[] => {
    const copy = (command: 'copy' | 'cut') => {
      useWorkbenchStore.getState().setTimelineSelection(withSelection(id))
      requestTimelineCopy(command)
    }
    return [
      { id: 'copy', label: t('timelineEditor.context.copy'), shortcut: timelineKeyLabel('copy'), onClick: () => copy('copy') },
      { id: 'cut', label: t('timelineEditor.context.cut'), shortcut: timelineKeyLabel('cutClips'), onClick: () => copy('cut') },
      pasteItem(),
      { id: 'duplicate', label: t('timelineEditor.context.duplicate'), shortcut: timelineKeyLabel('duplicate'), onClick: () => duplicateTimelineClips(withSelection(id)) },
    ]
  }
  // id 只做 React key 与走查锚点（`data-menu-item`），不进界面。
  type MenuItem = { id: string; label: string; shortcut?: string; danger?: boolean; disabled?: boolean; disabledReason?: string; onClick: () => void }
  const menuItems: Array<MenuItem | { kind: 'separator'; id: string }> = []
  const clip = target.kind === 'clip' ? findClip(timeline, target.clipId)?.clip : undefined
  const node = useClipSourceNode(clip)
  if (target.kind === 'clip') {
    const sourceActions: MenuItem[] = []
    if (clip && isFileClip(clip, node) && onChooseFile) {
      const spoken = spokenCaptionsAffectedByReplacement(timeline, clip)
      const trackId = target.trackId
      if (spoken.length > 0) sourceActions.push({
        id: 'relink-file', label: t('timelineEditor.relinkFile'), onClick: () => onChooseFile({ clip, trackId, spoken, relink: true }),
      })
      sourceActions.push({
        id: 'choose-file', label: t(spoken.length > 0 ? 'timelineEditor.replaceFile' : 'timelineEditor.chooseFile'),
        onClick: () => onChooseFile({ clip, trackId, spoken, relink: false }),
      })
    } else if (node && getGenerationNodeExecutionKind(node.kind) && onRegenerate) {
      sourceActions.push({ id: 'regenerate', label: t('timelineEditor.regenerate'), onClick: () => onRegenerate(target.clipId) })
    }
    // 打开菜单那一刻的播放头压不压得着这一段。
    const under = clip ? spansFrame(clip, useWorkbenchStore.getState().timelinePlayheadFrame) : false
    const cutItem = (side: 'left' | 'right', row: 'trimLeft' | 'trimRight'): MenuItem => ({
      id: `trim-${side}`, label: t(side === 'left' ? 'timelineEditor.context.trimLeft' : 'timelineEditor.context.trimRight'), shortcut: timelineKeyLabel(row), disabled: !under,
      disabledReason: under ? undefined : t('timelineEditor.context.trimNeedsPlayhead'),
      onClick: () => cutTimelineClipAtPlayhead(side, target.clipId),
    })
    const rowItem = (way: 'up' | 'down'): MenuItem => {
      const free = rowBeside(timeline, target.clipId, way) !== undefined
      return { id: `row-${way}`, label: t(way === 'up' ? 'timelineEditor.context.rowUp' : 'timelineEditor.context.rowDown'), shortcut: timelineKeyLabel(way === 'up' ? 'rowUp' : 'rowDown'),
        disabled: !free, disabledReason: free ? undefined : t('timelineEditor.context.rowOutermost'), onClick: () => moveTimelineClipByRow(target.clipId, way) }
    }
    menuItems.push(
      { id: 'split', label: t('timelineEditor.context.split'), shortcut: timelineKeyLabel('split'), onClick: () => clip && splitTimelineClip(clip.id, useWorkbenchStore.getState().timelinePlayheadFrame) },
      cutItem('left', 'trimLeft'),
      cutItem('right', 'trimRight'),
      { kind: 'separator', id: 'edit-separator' },
      ...clipboardItems(target.clipId),
      { kind: 'separator', id: 'row-separator' },
      rowItem('up'),
      rowItem('down'),
      ...(sourceActions.length || clip?.type !== 'image' ? [{ kind: 'separator' as const, id: 'clip-separator' }] : []),
      ...sourceActions,
      // 菜单是从**这一段**上点开的，静音就只静这一段（写 clip.audio，合同 §④#4）。
      // 上一版这里调的是 setTimelineTrackMuted：菜单写「静音」，动作却把整条轨都静了——
      // 名实不符，而且整轨静音在轨道头本来就有自己的按钮。
      ...(!clip || clip.type === 'image' ? [] : [{ id: 'mute', label: clip.audio?.muted ? t('timelineEditor.context.unmute') : t('timelineEditor.context.mute'), onClick: () => {
        setTimelineClipAudio([clip.id], { muted: !(clip.audio?.muted === true) })
        useWorkbenchStore.getState().selectTimelineClip(clip.id)
      } }]),
      { kind: 'separator', id: 'delete-separator' },
      { id: 'delete', label: t('timelineEditor.context.delete'), shortcut: timelineKeyLabel('delete'), danger: true, onClick: () => removeTimelineClips(withSelection(target.clipId), true) },
      { id: 'delete-keep-gap', label: t('timelineEditor.context.deleteKeepGap'), shortcut: timelineKeyLabel('deleteKeepGap'), danger: true, onClick: () => removeTimelineClips(withSelection(target.clipId), false) },
    )
  } else if (target.kind === 'text') {
    menuItems.push(
      { id: 'edit-text', label: t('timelineEditor.context.editText'), onClick: () => requestPreviewTextEdit(target.textClipId) },
      // 「对齐到所在镜头」：把字幕的起止对到它落在的那一段画面上。上一版这一项 onClick 就是
      // onClose——菜单收起、什么都没改，用户以为自己点错了。
      { id: 'align-to-shot', label: t('timelineEditor.context.alignToShot'), onClick: () => {
        const textClip = timeline.textClips.find((item) => item.id === target.textClipId)
        if (!textClip) return
        const centre = (textClip.startFrame + textClip.endFrame) / 2
        const shot = pictureRows(timeline)[0]?.clips.find((item) => item.startFrame <= centre && centre < item.endFrame)
        if (!shot) {
          onFeedback(t('timelineEditor.context.alignToShotMissing'))
          return
        }
        retimeTimelineTextClip(textClip.id, shot.startFrame, shot.endFrame)
      } },
      { kind: 'separator', id: 'edit-separator' },
      ...clipboardItems(target.textClipId),
      { kind: 'separator', id: 'delete-separator' },
      { id: 'delete', label: t('timelineEditor.context.delete'), shortcut: timelineKeyLabel('delete'), danger: true, onClick: () => removeTimelineClips(withSelection(target.textClipId), true) },
    )
  } else if (target.kind === 'transition') {
    menuItems.push(
      { id: 'change-transition', label: t('timelineEditor.context.changeTransition'), onClick: () => onChangeTransition?.(target.fromClipId, target.toClipId) },
      // 「套用到所有接缝」：拿这条转场当模板，铺到每一条**放得下**的接缝（判据与接缝把手
      // 灰不灰是同一把尺子），整批一次 set，一次 ⌘Z 全撤。
      { id: 'apply-transition-all', label: t('timelineEditor.context.applyTransitionAll'), onClick: () => {
        const source = (timeline.transitions ?? []).find((item) => item.fromClipId === target.fromClipId && item.toClipId === target.toClipId)
        if (!source) return
        const { type, durationFrames } = source
        // 只铺这一行：别的行盖在上面、垫在下面，接缝不在一处。
        const row = timeline.tracks.find((track) => track.clips.some((clip) => clip.id === source.fromClipId))
        const seams = (row ? resolveOpenSeams(row, { type, durationFrames }) : []).map((seam) => ({
          ...seam.transition, durationFrames: seam.durationFrames || undefined,
        }))
        if (seams.length === 0) {
          onFeedback(t('timelineEditor.context.applyTransitionAllNone'))
          return
        }
        setTimelineTransition(seams)
      } },
      { id: 'remove-transition', label: t('timelineEditor.context.removeTransition'), danger: true, onClick: () => removeTimelineTransition(target.fromClipId, target.toClipId) },
    )
  } else {
    if (gapAt(timeline, target.frame)) {
      menuItems.push(
        { id: 'close-gap', label: t('timelineEditor.context.closeGap'), onClick: () => closeTimelineGap(target.frame) },
        pasteItem(target.frame),
        { kind: 'separator', id: 'gap-separator' },
      )
    }
    // 空轨两项以前都只是 onClose：菜单弹出来、点哪个都没反应。现在它们各自接到既有链路上
    // ——「按顺序排好镜头」就是工具条「更多」里那一项，「从素材库添加…」把左栏切到素材页（顺带展开左栏）。
    menuItems.push(
      { ...arrangeMenuItem(), onClick: () => onArrange?.() },
      { id: 'add-from-assets', label: t('timelineEditor.context.addFromAssets'), onClick: () => onAddAssets?.() },
    )
  }
  return (
    <WorkbenchMenu
      open
      onOpenChange={(next) => { if (!next) onClose() }}
      point={{ x, y }}
      // 项的收尾不再各自补一次 onClose：选中 → Radix 关 → onOpenChange(false) → onClose。
      items={menuItems.map((item): WorkbenchMenuNode => 'kind' in item ? item : {
        id: item.id,
        label: item.label,
        shortcut: item.shortcut,
        danger: item.danger,
        disabled: item.disabled,
        disabledReason: item.disabledReason,
        onSelect: item.onClick,
      })}
      // 现状原样带过来（清单 C11/C13/C14：这一族的宽度、字号、hover 底色与画布菜单本来就不同）。
      className="min-w-52 gap-0 rounded-nomi-lg p-1"
      itemClassName="min-h-0 gap-5 rounded-nomi-sm py-1.5 text-micro data-[highlighted]:bg-workbench-hover"
      shortcutClassName="font-mono text-workbench-muted"
      data-testid="timeline-context-menu"
    />
  )
}
