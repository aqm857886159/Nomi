// Agent 面板 v4 · 「把前面的对话整理成要点」的三处样子，都在这一个文件里：
// 用量圈里点一下的那一栏、正在整理时输入框上沿的一行、整理完留在对话里的那一行。
// 拍板图：2026-12-26 用量圈 02 / 05 / 08。
import React, { type JSX } from 'react'
import { WorkbenchButton } from '../../../design'
import { IconChevronRight } from './AgentPanelV4Icons'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { V4Row, V4Shimmer } from './AgentPanelV4Row'

export type V4TidyLabels = { remember: string; now: string; busy: string; keepsWords: string }

/** 「现在整理」那一栏。`onTidy` 收到的是他特意要记住的话，可以是空串。 */
export function V4TidyForm({ labels, busy, disabled, onTidy }: {
  labels: V4TidyLabels
  busy?: boolean
  /** 助手还在回话：先停下来才能整理。 */
  disabled?: boolean
  onTidy: (remember: string) => void
}): JSX.Element {
  const [remember, setRemember] = React.useState('')
  const locked = busy || disabled
  return (
    <form
      className="grid gap-1.5 border-t border-nomi-line p-2.5"
      data-v4-block="tidy-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (locked) return
        onTidy(remember.trim())
        setRemember('')
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={remember}
          maxLength={500}
          disabled={locked}
          onChange={(event) => setRemember(event.target.value)}
          placeholder={labels.remember}
          aria-label={labels.remember}
          data-v4-control="tidy-remember"
          className="h-7 min-w-0 flex-1 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 text-caption text-nomi-ink placeholder:text-nomi-ink-40"
        />
        <WorkbenchButton type="submit" variant="primary" size="sm" className="shrink-0" disabled={locked} data-v4-control="tidy-now">
          {busy ? labels.busy : labels.now}
        </WorkbenchButton>
      </div>
      <p className="m-0 text-nomi-ink-60">{labels.keepsWords}</p>
    </form>
  )
}

/** 正在整理：输入框还在，话照样能打。 */
export function V4TidyingNotice({ text }: { text: string }): JSX.Element {
  return (
    <V4Row role="status" className="h-5 shrink-0 px-0.5 text-caption text-nomi-ink-60" data-v4-block="tidying">
      <V4Shimmer>{text}</V4Shimmer>
    </V4Row>
  )
}

/** 整理完：一条细线，下面一行收着的要点。原话照旧在线的上面。 */
export function V4Tidied({ label, text }: { label: string; text: string }): JSX.Element {
  return (
    <div className="min-w-0 border-t border-nomi-line pt-1.5 text-caption text-nomi-ink-60" data-v4-block="tidied">
      <details className="group">
        <V4Row as="summary" className="min-h-7 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <IconChevronRight size={12} className="shrink-0 transition-transform group-open:rotate-90" />
          <span className="min-w-0 truncate">{label}</span>
        </V4Row>
        <div className="break-words py-2 [overflow-wrap:anywhere]"><AgentPanelV4Markdown text={text} /></div>
      </details>
    </div>
  )
}
