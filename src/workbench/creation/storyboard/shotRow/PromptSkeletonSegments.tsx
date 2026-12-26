import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import { AnchoredPopover } from '../../../../design'
import PromptEditor from '../../../assets/PromptEditor'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import type { MentionSuggestionItem, MentionUploadControls } from '../../../assets/AssetMentionSuggestionList'
import type { PlanShot, PromptSegmentRange, StoryboardProfile } from '../../../generationCanvas/agent/storyboardPlan'
import { replacePromptSkeletonRange, validPromptSkeletonSegments, type PromptSkeletonViewSegment } from './promptSkeletonRangeUtils'

export default function PromptSkeletonSegments({
  promptSource, profile, ranges, onChange, editorProps,
}: {
  /** 这一镜提示词的 owner 读口（store 里此刻的值）。框出生时按它读，不按渲染时的值。 */
  promptSource: NomiEditorSource<string>
  profile?: StoryboardProfile
  ranges?: PromptSegmentRange[]
  /** 改这一镜的字：最新的字和片段进、改好的出。 */
  onChange: (edit: (latest: Pick<PlanShot, 'prompt' | 'promptSegments'>) => { prompt: string; ranges: PromptSegmentRange[] }) => void
  editorProps: {
    placeholder?: string
    ariaLabel?: string
    className?: string
    mentionCandidates?: string[]
    mentionSearch?: (query: string) => MentionSuggestionItem[]
    refusedMentions?: (prompt: string) => readonly string[]
    onMentionSelect?: (item: MentionSuggestionItem) => number
    mentionUpload?: MentionUploadControls
    onReady?: (editor: import('@tiptap/react').Editor) => void
  }
}): JSX.Element | null {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState<{ segment: PromptSkeletonViewSegment; rect: DOMRect } | null>(null)
  const shellRef = React.useRef<HTMLDivElement>(null)
  const prompt = React.useSyncExternalStore(promptSource.subscribe, promptSource.getSnapshot, promptSource.getSnapshot)
  const owner = React.useMemo(() => ({
    id: promptSource.id,
    subscribe: promptSource.subscribe,
    getSnapshot: promptSource.getSnapshot,
    write: (next: string) => onChange(() => ({ prompt: next, ranges: [] })),
  }), [promptSource.id, promptSource.subscribe, promptSource.getSnapshot, onChange])
  const menuAnchorRef = React.useRef<HTMLSpanElement>(null)
  const segments = validPromptSkeletonSegments(prompt, profile, ranges)
  // 装饰段是可点元素（role=button），必须带可访问名——返工把旧胶囊按钮的 aria-label 弄丢了，这里补回。
  const decoratedSegments = React.useMemo(
    () => segments.map((segment) => ({
      ...segment,
      ariaLabel: t('storyboardEditor.promptSkeleton.segmentAria', { label: t(segment.label), value: segment.value }),
    })),
    [segments, t],
  )

  return (
    <div ref={shellRef} className="relative" data-storyboard-prompt-skeleton={segments.length > 0 ? 'true' : undefined}>
      <PromptEditor
        {...editorProps}
        owner={owner}
        promptSegments={decoratedSegments}
        onPromptSegmentClick={(segment, rect) => {
          const found = segments.find((candidate) => candidate.key === segment.key && candidate.start === segment.start && candidate.end === segment.end)
          if (found) setOpen({ segment: found, rect })
        }}
      />
      {open ? (
        <>
          {/* 0 尺寸锚点：落在被点的那枚片段的下沿。菜单本体 Portal 到 body（AnchoredPopover），
              不再原地 absolute——行在表格的 overflow-hidden 里，最后一行的菜单会被裁成一条边。 */}
          <span
            ref={menuAnchorRef}
            aria-hidden
            className="pointer-events-none absolute h-0 w-0"
            style={{ left: `${Math.max(0, open.rect.left - (shellRef.current?.getBoundingClientRect().left ?? 0))}px`, top: `${open.rect.bottom - (shellRef.current?.getBoundingClientRect().top ?? 0)}px` }}
          />
          <AnchoredPopover anchorRef={menuAnchorRef} onClose={() => setOpen(null)}>
            <div
              className="flex min-w-28 flex-col gap-0.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper p-1 shadow-nomi-sm"
              data-storyboard-prompt-menu="true"
            >
              <span className="px-1 py-0.5 text-micro text-nomi-ink-40">{t('storyboardEditor.promptSkeleton.choose')}</span>
              {open.segment.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    onChange((latest) => replacePromptSkeletonRange(latest.prompt, latest.promptSegments ?? [], open.segment, option))
                    setOpen(null)
                  }}
                  className={cn('rounded-nomi-sm px-1.5 py-1 text-left text-micro text-nomi-ink-60 hover:bg-nomi-accent-soft hover:text-nomi-accent')}
                >
                  {option}
                </button>
              ))}
            </div>
          </AnchoredPopover>
        </>
      ) : null}
    </div>
  )
}
