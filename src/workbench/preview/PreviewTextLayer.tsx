import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { drawTextBox, measureTextBlock } from '../timeline/textOverlayCanvas'
import { captionPaint, resolveOverlayTransform } from '../timeline/textLayout'
import type { TimelineTextClip } from '../timeline/timelineTypes'
import type { OverlayTransform, Vec2 } from '../timeline/overlayTransform'
import OverlaySelectionBox from './OverlaySelectionBox'

type Size = { width: number; height: number }

/** 一条字按成片分辨率画成整幅透明层，缩到舞台上看。画法和导出是同一个 drawTextBox。 */
export function TextFrameCanvas({ clip, width, height }: { clip: TimelineTextClip } & Size): JSX.Element {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)
    drawTextBox(ctx, clip, width, height)
  }, [clip, width, height])
  return <canvas ref={ref} width={width} height={height} aria-hidden className="absolute inset-0 h-full w-full pointer-events-none" />
}

/** 量一次记住：只有字、样子或成片尺寸变了才重量；播放头走动、舞台缩放都不量。 */
function useTextBlock(clip: TimelineTextClip, width: number, height: number) {
  return React.useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    return ctx ? measureTextBlock(ctx, clip, width, height) : null
  }, [clip, width, height])
}

type PreviewTextProps = {
  clip: TimelineTextClip
  frame: Size
  stage: Size
  selected: boolean
  /** 正在改这条时是打到一半的字，否则 null。 */
  draft: string | null
  onDraft: (text: string) => void
  onCommit: (id: string) => void
  onCancel: () => void
  onSelect: (id: string) => void
  onBeginEdit: (id: string, text: string) => void
  onTransform: (id: string, patch: Partial<Pick<OverlayTransform, 'position' | 'scale'>>) => void
  onSnapGuides: (guides: { x: number | null; y: number | null }) => void
}

/**
 * 预览里的一条字。看得见的字只来自画布（和成片同一画法）；DOM 这层不排字，
 * 只按画布量出来的范围接点击、拖动，改字时放一个透明输入框接键盘和输入法。
 */
function PreviewText({ clip, frame, stage, selected, draft, onDraft, onCommit, onCancel, onSelect, onBeginEdit, onTransform, onSnapGuides }: PreviewTextProps): JSX.Element | null {
  const { t } = useTranslation()
  const editing = draft !== null
  // 清空了还没打字时照原文画：提交空串本来就保留原文。
  const text = draft?.trim() ? draft : clip.text
  const shown = React.useMemo(() => (text === clip.text ? clip : { ...clip, text }), [clip, text])
  const block = useTextBlock(shown, frame.width, frame.height)
  if (!block) return null
  const scale = stage.width / frame.width
  const centerStyle: React.CSSProperties = {
    left: `${(block.box.centerX / frame.width) * 100}%`,
    top: `${(block.box.centerY / frame.height) * 100}%`,
    transform: 'translate(-50%, -50%)',
  }
  const anchorStyle: React.CSSProperties = { width: `${block.width * scale}px`, height: `${block.height * scale}px`, fontFamily: block.box.fontFamily }
  const anchor = <span className="sr-only">{clip.text}</span>
  const transform = resolveOverlayTransform(clip, frame.height > frame.width)
  return <>
    <TextFrameCanvas clip={shown} width={frame.width} height={frame.height} />
    {editing ? (
      <textarea
        className="workbench-preview-player__text-edit absolute pointer-events-auto m-0 resize-none overflow-hidden rounded-nomi-sm border-0 bg-transparent p-0 text-center text-transparent selection:text-transparent selection:bg-[color-mix(in_srgb,var(--nomi-accent)_35%,transparent)] whitespace-pre-wrap outline-none [overflow-wrap:anywhere] shadow-[0_0_0_1px_var(--nomi-ink-40)]"
        style={{
          ...centerStyle,
          // 宽取画布最宽的那一行：匀过行的句子在输入框里也在同一处断。多给 1px 是缩小后字宽的舍入。
          width: `${Math.max(block.widestLine, block.box.fontSizePx) * scale + 1}px`,
          height: `${block.lines.length * block.lineHeightPx * scale}px`,
          fontFamily: block.box.fontFamily,
          fontWeight: block.box.fontWeight,
          fontSize: `${block.box.fontSizePx * scale}px`,
          lineHeight: `${block.lineHeightPx * scale}px`,
          letterSpacing: `${(block.letterSpacingPx ?? 0) * scale}px`,
          caretColor: captionPaint(clip).color,
          // 光标跟着画布的断法走：纯中文时画布逐字断（不做标点避头尾），输入框也逐字断。
          lineBreak: /[A-Za-z0-9]/.test(text) ? 'auto' : 'anywhere',
        }}
        value={draft}
        data-text-lines={block.lines.join('\n')}
        autoFocus
        rows={1}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onDraft(event.target.value)}
        onBlur={() => onCommit(clip.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.blur()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
      />
    ) : selected ? (
      <OverlaySelectionBox
        centerNorm={transform.position}
        scale={transform.scale}
        stageWidth={stage.width}
        stageHeight={stage.height}
        onTransform={(patch) => onTransform(clip.id, patch)}
        onSnapGuides={onSnapGuides}
        onDoubleClick={() => onBeginEdit(clip.id, clip.text)}
      >
        <div style={anchorStyle} title={t('timelinePreview.moveResizeEdit')} data-text-lines={block.lines.join('\n')}>{anchor}</div>
      </OverlaySelectionBox>
    ) : (
      <div
        className="workbench-preview-player__text-box absolute pointer-events-auto cursor-pointer select-none"
        style={{ ...centerStyle, ...anchorStyle }}
        onPointerDown={(event) => { event.stopPropagation(); onSelect(clip.id) }}
        onDoubleClick={(event) => { event.stopPropagation(); onBeginEdit(clip.id, clip.text) }}
        title={t('timelinePreview.selectEdit')}
        data-text-lines={block.lines.join('\n')}
      >
        {anchor}
      </div>
    )}
  </>
}

type PreviewTextLayerProps = Omit<PreviewTextProps, 'clip' | 'selected' | 'draft' | 'onSnapGuides'> & {
  clips: TimelineTextClip[]
  selectedIds: readonly string[]
  editingId: string
  editingDraft: string
}

/** 文字叠加层（字幕/标题卡）：z 在媒体之上；容器不拦事件，仅文本框可点选/编辑。 */
export default function PreviewTextLayer({ clips, selectedIds, editingId, editingDraft, ...shared }: PreviewTextLayerProps): JSX.Element {
  const [guides, setGuides] = React.useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const guide = (position: Vec2['x'], side: 'left' | 'top') => ({ [side]: `${position * (side === 'left' ? shared.stage.width : shared.stage.height)}px` })
  return (
    <div className="workbench-preview-player__text-layer absolute inset-0 z-[3] pointer-events-none" aria-hidden="false">
      {/* 中线吸附引导线（拖动中临时） */}
      {guides.x !== null ? <div className="absolute top-0 bottom-0 w-px bg-[var(--nomi-accent)] opacity-70 pointer-events-none" style={guide(guides.x, 'left')} aria-hidden="true" /> : null}
      {guides.y !== null ? <div className="absolute left-0 right-0 h-px bg-[var(--nomi-accent)] opacity-70 pointer-events-none" style={guide(guides.y, 'top')} aria-hidden="true" /> : null}
      {clips.map((clip) => (
        <PreviewText key={clip.id} {...shared} clip={clip} selected={selectedIds.includes(clip.id)} draft={editingId === clip.id ? editingDraft : null} onSnapGuides={setGuides} />
      ))}
    </div>
  )
}
