// 8 个积木**逐状态**的渲染断言。
//
// 为什么用 renderToStaticMarkup 而不是截图：截图证明「这一格今天长这样」，
// 断言证明的是「这个状态一定带这个东西」——比如失败收据一定带 danger 色和原因，
// 采用的候选一定带 accent 描边而不是把整格填成 accent 底（返工前就是后者）。
// 两者互补：像素归画面对照，语义归这里。
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import React from 'react'
import { getI18n } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { collapseV4Flow } from './agentPanelV4Collapse'
import { zhAgentResident } from '../../../i18n/locales/agentResident'
import { enAgentPanelV4, zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'
import { zhLibraries } from '../../../i18n/locales/libraries'
import { V4Intervention, V4Queue } from './AgentPanelV4Cards'
import { V4AssistantMessage, V4Thinking, V4UserBubble } from './AgentPanelV4Message'
import { V4ErrorBar, V4ToolReceipt } from './AgentPanelV4Receipt'
import { AgentPanelV4Panel, V4FlowRow } from './AgentPanelV4Panel'
import ReconcileDeviationCard from '../../generationCanvas/components/ReconcileDeviationCard'
import { AgentPanelV4Composer } from './AgentPanelV4Composer'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import type { InterventionData, ToolReceipt, V4InterventionKind, V4ToolStatus } from './agentPanelV4Types'

// 介入槽的写口在生产里是必填（R28）。测试里显式给一份空壳，表示「这一格不验行为」。
const NO_HANDLERS = { onPlanToggle: () => undefined, onCollapsePlan: () => undefined }

const el = React.createElement
const html = (node: React.ReactElement): string => renderToStaticMarkup(node)

it('renders the reread as a single quiet line in both languages', () => {
  for (const locale of [zhAgentPanelV4, enAgentPanelV4]) {
    const receipt: ToolReceipt = { action: 'canvas', label: locale.rereadAfterHandEdit, status: 'output-error', rereadAfterHandEdit: true }
    const markup = html(el(V4ToolReceipt, { receipt, statusLabel: 'failed' }))
    expect(markup).toContain(locale.rereadAfterHandEdit)
    expect(markup).toContain('text-nomi-ink-40')
    expect(markup).not.toMatch(/failed|text-nomi-danger|<svg|<details|<button/)
  }
})

/** 标记里某个 `data-v4-control` 那颗按钮的 class（属性先后两种写法都认）。 */
const primaryClass = (markup: string, control: string): string | undefined =>
  markup.match(new RegExp(`data-v4-control="${control}"[^>]*class="([^"]*)"`))?.[1]
    ?? markup.match(new RegExp(`class="([^"]*)"[^>]*data-v4-control="${control}"`))?.[1]

const TOOL_STATUSES: readonly V4ToolStatus[] = [
  'input-streaming', 'input-available', 'approval-requested', 'approval-responded',
  'output-available', 'output-denied', 'output-error',
]
const SLOT_KINDS: readonly V4InterventionKind[] = [
  'approval-irreversible', 'approval-reversible', 'reject-reason', 'spend',
  'question', 'plan', 'credential', 'deviation',
]

/** 模型自己写的那几个选项（标签 + 一句说明 + 可标推荐）——契约在 agentPanelV4Question.ts。 */
const QUESTION_OPTIONS = [
  { id: 'wide', label: '16:9 横版', description: '适合横屏平台', recommended: true as const },
  { id: 'tall', label: '9:16 竖版' },
]

const askLabels = {
  dismiss: '这次不答', skip: '跳过', continueLabel: '继续', send: '发送',
  customPlaceholder: '或者直接告诉它…', recommended: '推荐',
}
const slotLabels = { confirm: '确认', reject: '不要', escalate: '不再问 →', cancel: '取消', confirmReject: '确认不要', collapsePlan: '收起 ▴', expandPlan: '展开 ▾', ask: askLabels }

beforeAll(async () => {
  // i18n 是全局单例，`initReactI18next` 注册后 useTranslation 就能拿到它（无需 Provider）。
  Reflect.set(globalThis, 'window', { localStorage: { getItem: () => null, setItem: () => {} } })
  Reflect.set(globalThis, 'document', { documentElement: { lang: '' } })
  await import('../../../i18n/index')
})

/** 组件测试用的固定 owner：值写死、编辑不写回。设计实验室那份（src/devlab/designLab/fixedEditorOwner.ts）只给实验室用，
 *  src/ 里实验室以外的文件（含测试）引它会被 check:design-lab 拦，所以测试就地写一份。 */
function fixedEditorOwner<V>(value: V): NomiEditorOwner<V> {
  return { id: 'fixed', subscribe: () => () => undefined, getSnapshot: () => value, write: () => undefined }
}

describe('① 用户气泡', () => {
  it('附件 chip 在气泡内，不是气泡外另起一行', () => {
    const markup = html(el(V4UserBubble, { text: '收紧结尾', chips: [{ kind: 'file', label: '参考.png' }] }))
    expect(markup).toContain('data-v4-block="user"')
    // chip 必须在同一个气泡 div 里：截断到 block 结束仍应含 chip。
    expect(markup).toContain('data-v4-chip="file"')
    expect(markup.indexOf('data-v4-chip')).toBeGreaterThan(markup.indexOf('data-v4-block="user"'))
  })

  it('附件：图片放它自己的小图，文档放文件图标，输入框里和发出去以后是同一格', () => {
    const shot = { id: 'a', kind: 'file' as const, label: 'image.png', reference: { url: 'nomi-local://a.png', kind: 'image' as const } }
    const doc = { id: 'b', kind: 'file' as const, label: '分镜第二稿.pdf' }
    const onRemove = () => undefined
    for (const markup of [html(el(V4UserBubble, { text: 'x', chips: [shot, doc] })),
      html(el(AgentPanelV4Composer, { draft: fixedEditorOwner(''), draftReadOnly: true, chips: [{ ...shot, onRemove }, { ...doc, onRemove }] }))]) {
      expect(markup.match(/nomi-local:\/\/a\.png/g)).toHaveLength(1)
      expect(markup.match(/data-v4-chip-icon="file"/g)).toHaveLength(1)
    }
  })

  it('浅色用温润 ink-05 气泡、暗色用 ink-10 底，气泡内 chip 保持边框可读', () => {
    const dark = html(el(V4UserBubble, { text: 'x', darkMode: true }))
    const light = html(el(V4UserBubble, { text: 'x', chips: [{ kind: 'file', label: '样图.png' }] }))
    expect(dark).toContain('bg-nomi-ink-10')
    expect(dark).toContain('text-nomi-ink')
    expect(light).toContain('bg-nomi-ink-05')
    expect(light).toContain('text-nomi-ink')
    expect(light).not.toContain('bg-nomi-ink ')
    expect(light).toContain('border-nomi-line')
  })
})

describe('② 助手文本', () => {
  const labels = { copy: zhAgentPanelV4.copyReply, retry: '重来', continue: '继续', stopped: '已停止' }
  const wired = { onCopy: () => undefined, onRetry: () => undefined, onContinue: () => undefined }
  it('流式带光标、完成不带', () => {
    expect(html(el(V4AssistantMessage, { text: 'x', status: 'streaming', labels }))).toContain('style="--streamdown-caret:')
    expect(html(el(V4AssistantMessage, { text: 'x', status: 'complete', labels }))).not.toContain('style="--streamdown-caret:')
  })

  it('完成态的复制/重来 hover 才显（默认透明）', () => {
    const markup = html(el(V4AssistantMessage, { text: 'x', status: 'complete', labels, ...wired }))
    expect(markup).toContain('data-ai-element="actions"')
    expect(markup).toContain('opacity-0')
    expect(markup).toContain('group-hover:opacity-100')
    expect(markup).toContain(labels.copy)
    expect(markup).toContain('重来')
  })

  // 没有 handler 的钮和有 handler 的钮在界面上长得**一模一样**，而按下去一个有事一个没事。
  // 2026-09-14 用户报「重试点了没反应」的机器成因就是这个：宿主从来没接 `onRetry`，
  // 钮照画。所以「钮在」从此等价于「这件事这里做得了」。
  it('宿主没接的动作**不画钮**——界面上不许有按下去没去处的钮', () => {
    const markup = html(el(V4AssistantMessage, { text: 'x', status: 'complete', labels }))
    expect(markup).not.toContain(labels.copy)
    expect(markup).not.toContain('重来')
    const copyOnly = html(el(V4AssistantMessage, { text: 'x', status: 'complete', labels, onCopy: () => undefined }))
    expect(copyOnly).toContain(labels.copy)
    expect(copyOnly).not.toContain('重来')
  })

  // 写剪贴板会失败（非安全上下文、权限被拒、文档没聚焦）。一颗「失败了也照样打勾」的钮
  // 比不打勾更糟——它把一次失败说成了成功，正是走查三升级③要拦的「假成功」。
  it('复制的 ✓ 只在宿主真的写成功之后才打', async () => {
    const { renderToString } = await import('react-dom/server')
    expect(renderToString(el(V4AssistantMessage, { text: 'x', status: 'complete', labels, onCopy: () => undefined })))
      .not.toContain('data-v4-copied')
  })

  // 停了这件事和接下来能点什么在同一行。从前有半句话时只剩「继续 ›」、没有话时只剩「已停止」，各缺一半。
  it('被叫停的那一轮：说已停止；有半句话接「继续」，一个字没说给「重来」，都接不上就只说停了', () => {
    const stopped = (text: string, handlers: Partial<typeof wired>) =>
      html(el(V4AssistantMessage, { text, status: 'interrupted', labels, ...handlers })).match(/data-v4-stopped="true">(.*?)<\/p>/)?.[1].replace(/<[^>]+>/g, '')
    expect(stopped('说到一半', wired)).toBe('已停止继续')
    expect(stopped('', { onRetry: wired.onRetry })).toBe('已停止重来')
    expect(stopped('', {})).toBe('已停止')
    expect(html(el(V4AssistantMessage, { text: 'x', status: 'interrupted', labels, ...wired }))).not.toContain('data-ai-element="actions"')
  })

  it('等着重发时说几秒后再试，不装成在思考；到点了说正在重试', () => {
    const at = (nextAttemptAt: number) => html(el(V4Thinking, { label: '正在想…', meta: '', streaming: true, retry: { attempt: 2, maxAttempts: 4, nextAttemptAt } }))
    expect(at(Date.now() + 2_500)).toContain('这次没成，3 秒后再试 2/4')
    expect(at(Date.now() - 1)).toContain('正在重试 2/4')
    expect(at(0)).not.toContain('正在想…')
  })

  it('思考行带秒数、不带纯转圈', () => {
    const markup = html(el(V4Thinking, { label: '正在想…', meta: '4s · esc 打断' }))
    expect(markup).toContain('data-v4-block="thinking"')
    expect(markup).toContain('4s · esc 打断')
    expect(markup).not.toContain('animate-spin')
  })
})

describe('③ 一行收据 · 七态', () => {
  const base: ToolReceipt = { label: '读取时间轴', action: 'timeline', status: 'output-available' }

  it('keeps a stopped read separate from an adjacent success, without a denial, error icon or retry', () => {
    const stopped = { ...base, status: 'output-denied' as const, stopOutcome: 'stopped' as const }
    const flow = collapseV4Flow([{ kind: 'tool', receipt: base }, { kind: 'tool', receipt: stopped }], key => key)
    const process = flow[0]!
    expect(process).toMatchObject({ kind: 'process', retries: 0, details: [{ item: { kind: 'tool' } }, { item: { kind: 'tool' } }] })
    expect(process).not.toHaveProperty('failed')
    expect(process).toMatchObject({ label: 'agentPanelV4.stoppedNotice' })
    const withText = collapseV4Flow([{ kind: 'tool', receipt: stopped },
      { kind: 'assistant', text: '', status: 'interrupted' }], key => key)
    expect(withText[0]).toMatchObject({ label: 'agentPanelV4.processSummary' })
    const markup = html(el(V4FlowRow, { item: process, darkMode: false }))
    expect(markup).toContain(zhAgentPanelV4.stoppedNotice)
    expect(markup).not.toContain(zhAgentPanelV4.toolStatus.outputDenied)
    expect(markup).not.toContain('text-nomi-danger')
    expect(markup).not.toContain('data-v4-tool-failed')
    expect(markup).not.toContain(zhAgentPanelV4.retry)
    const row = html(el(V4ToolReceipt, { receipt: stopped, statusLabel: 'denied' }))
    expect(row.match(/<svg/g)).toHaveLength(1) // action icon only
  })

  it('keeps the real error and check-it action visible, even when a later read is stopped', () => {
    const failed = { ...base, status: 'output-error' as const, summary: 'Read failed.', failure: { code: 'tool_execution_failed' } }
    const stopped = { ...base, status: 'output-denied' as const, stopOutcome: 'stopped' as const }
    const uncertain = { ...failed, summary: 'Check the change.', action: 'canvas' as const, stopOutcome: 'check' as const,
      failure: { code: 'capability_receipt_unresolved' } }
    const t = (key: string, options?: Record<string, unknown>) =>
      String(getI18n().t(key, { ...options, lng: 'zh-CN', defaultValue: key }))
    const flow = collapseV4Flow([failed, stopped, uncertain].map(receipt => ({ kind: 'tool' as const, receipt })), t)
    expect(flow[0]).toMatchObject({
      kind: 'process', failed: expect.stringContaining(t('agentPanelV4.processFailed', { name: failed.label })), retries: 0,
      details: [
        { index: 0, item: { kind: 'tool-failed', receipt: failed, count: 1 } },
        { index: 1, item: { kind: 'tool', receipt: stopped } },
        { index: 2, item: { kind: 'tool-failed', receipt: uncertain, count: 1 } },
      ],
    })
    const markup = html(el(V4FlowRow, { item: flow[0]!, darkMode: false, handlers: { onErrorAction: () => {} } }))
    expect(markup.match(/data-v4-tool-failed="true"/g)).toHaveLength(2)
    expect(markup.split(failed.summary)).toHaveLength(2)
    expect(markup.split(uncertain.summary)).toHaveLength(2)
    expect(markup).toContain(zhAgentPanelV4.spendCard.pointerUnclear)
    expect(markup.split(zhAgentPanelV4.retry)).toHaveLength(3)
    expect(markup).toContain(zhAgentPanelV4.stoppedNotice)
  })

  it('shows a static 待确认 tool row in the visible conversation while an offer waits', () => {
    const flow = collapseV4Flow([{ kind: 'tool', receipt: { ...base, label: zhAgentResident.toolGeneration, status: 'approval-requested' } }], key => key)
    const markup = html(el(V4FlowRow, { item: flow[0]!, darkMode: false }))
    expect(markup).toContain(zhAgentResident.toolGeneration)
    expect(markup).toContain(zhAgentPanelV4.toolStatus.approvalRequested)
    expect(markup.includes('animate-spin')).toBe(false)
    expect(markup.includes('data-v4-block="process"')).toBe(false)
  })

  it.each(TOOL_STATUSES)('%s 渲得出且带自己的 data-status', (status) => {
    const markup = html(el(V4ToolReceipt, { receipt: { ...base, status }, statusLabel: '进行中' }))
    expect(markup).toContain(`data-status="${status}"`)
    expect(markup).toContain('读取时间轴')
  })

  it('失败/拒绝走 danger，说做成了才走 success，其余走 accent', () => {
    const tone = (status: V4ToolStatus, outcome?: ToolReceipt['outcome']) => html(el(V4ToolReceipt, { receipt: { ...base, status, outcome }, statusLabel: 'x' }))
    expect(tone('output-error')).toContain('text-nomi-danger')
    expect(tone('output-denied')).toContain('text-nomi-danger')
    expect(tone('output-available', 'done')).toContain('text-nomi-success')
    for (const other of ['not_started', undefined] as const) expect(tone('output-available', other)).not.toContain('text-nomi-success')
    expect(tone('input-streaming')).toContain('text-nomi-accent')
  })

  it('没有展开体的行不给 ›（不该给用户一个空按钮）', () => {
    expect(html(el(V4ToolReceipt, { receipt: base, statusLabel: 'x' }))).not.toContain('<details')
    const withBody = html(el(V4ToolReceipt, { receipt: { ...base, output: 'ok' }, statusLabel: 'x' }))
    expect(withBody).toContain('<details')
  })

  it('单条时间轴回执和重复详情只显示一句、不给多余展开；保留额外诊断行', () => {
    const visibleText = (markup: string) => markup.replace(/<[^>]+>/g, '')
    for (const sample of [
      { line: '「镜 03」开头收紧 1.00 秒', view: '查看', locale: zhAgentPanelV4 },
      { line: 'Tightened Shot 03 by 1.00s', view: 'View', locale: enAgentPanelV4 },
    ]) {
      const single = html(el(V4ToolReceipt, {
        receipt: { ...base, ownRow: true, expanded: true, jumpable: true, undoable: true, summary: sample.line },
        statusLabel: sample.locale.toolStatus.outputAvailable,
        undoLabel: sample.locale.undo,
        viewLabel: sample.view,
      }))
      expect(single).not.toContain('<details')
      expect(visibleText(single).split(sample.line)).toHaveLength(2)

      const dupBullet = html(el(V4ToolReceipt, {
        receipt: { ...base, expanded: true, summary: sample.line, output: `- ${sample.line}` },
        statusLabel: sample.locale.toolStatus.outputAvailable,
      }))
      expect(dupBullet).not.toContain('<details')
      expect(visibleText(dupBullet).split(sample.line)).toHaveLength(2)

      const dupPlain = html(el(V4ToolReceipt, {
        receipt: { ...base, status: 'output-error', summary: sample.line, output: sample.line },
        statusLabel: sample.locale.toolStatus.outputError,
      }))
      expect(dupPlain).not.toContain('<details')
      expect(visibleText(dupPlain).split(sample.line)).toHaveLength(2)

      const withDetail = html(el(V4ToolReceipt, {
        receipt: { ...base, status: 'output-error', summary: sample.line, output: `${sample.line}\nstep: trim` },
        statusLabel: sample.locale.toolStatus.outputError,
      }))
      expect(withDetail).toContain('<details')
      expect(withDetail).toContain('group-open/receipt:line-clamp-none')
      expect(withDetail).not.toContain('group-open/receipt:hidden')
      expect(visibleText(withDetail).split(sample.line)).toHaveLength(2)
      expect(visibleText(withDetail)).toContain('step: trim')
    }

    const multi = html(el(V4ToolReceipt, {
      receipt: { ...base, ownRow: true, expanded: true, output: '- 「镜 01」结尾延长 1.00 秒\n- 顺带挪了 1 段' },
      statusLabel: zhAgentPanelV4.toolStatus.outputAvailable,
    }))
    expect(multi).toMatch(/<details[^>]* open/)
    expect(visibleText(multi).split('「镜 01」结尾延长 1.00 秒')).toHaveLength(2)
    expect(visibleText(multi).split('顺带挪了 1 段')).toHaveLength(2)
  })

  it('the collapsed tool group preserves the existing undo button on its exact receipt', () => {
    const markup = html(el(V4FlowRow, { darkMode: false, item: {
      kind: 'tool-group', label: 'Canvas', action: 'canvas', status: 'output-available', count: 2,
      trailing: 'Done', receipts: [base, { ...base, toolCallId: 'c2', undoable: true }],
    }, handlers: { onUndoTool: () => undefined } }))
    expect(markup).toContain('撤销')
    expect(markup.match(/<button/g)).toHaveLength(1)
  })

  it('可撤销的行在行尾多一个撤销', () => {
    expect(html(el(V4ToolReceipt, { receipt: { ...base, undoable: true }, statusLabel: 'x', undoLabel: '撤销' }))).toContain('撤销')
  })

  it('过程与工具收据使用克制发丝线展开，无卡片边框或胶囊底', () => {
    const receiptMarkup = html(el(V4ToolReceipt, { receipt: { ...base, output: 'ok' }, statusLabel: 'x' }))
    expect(receiptMarkup).toContain('text-nomi-ink-40')
    expect(receiptMarkup).toContain('border-l border-nomi-line')
    expect(receiptMarkup).not.toContain('bg-nomi-paper')
    expect(receiptMarkup).not.toContain('hover:bg-nomi-ink-05')

    const groupMarkup = html(el(V4FlowRow, {
      darkMode: false,
      item: {
        kind: 'tool-group', label: 'Canvas', action: 'canvas', status: 'output-available', count: 2,
        trailing: 'Done', receipts: [base, base],
      },
    }))
    expect(groupMarkup).toContain('border-l border-nomi-line')
    expect(groupMarkup).not.toContain('hover:bg-nomi-ink-05')
  })
})

describe('⑤ 介入槽 · 八种内容体', () => {
  const of = (kind: V4InterventionKind): InterventionData => ({ kind, title: '标题' })

  it.each(SLOT_KINDS)('%s 渲得出且带自己的 data-kind', (kind) => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS, data: of(kind), labels: slotLabels }))
    expect(markup).toContain(`data-kind="${kind}"`)
  })

  it('只有**可撤销的改动**显示「不再问 →」——不可逆和花钱的永远逐次问', () => {
    // 接线后「不再问 →」还多一个条件：**调用方真的能执行它**（给了 `onEscalate`）。
    // 没有去处的钮和有去处的钮长得一样，那就是在假装能按——空态发送钮那条同一个道理。
    const hasEscalate = (kind: V4InterventionKind) =>
      html(el(V4Intervention, { ...NO_HANDLERS, data: of(kind), labels: slotLabels, onEscalate: () => undefined })).includes('不再问')
    expect(hasEscalate('approval-reversible')).toBe(true)
    expect(hasEscalate('approval-irreversible')).toBe(false)
    expect(hasEscalate('spend')).toBe(false)
    expect(hasEscalate('credential')).toBe(false)
    // 计划槽没有「不再问」：它不是一个能「以后别问了」的能力。
    expect(hasEscalate('plan')).toBe(false)
  })

  it.each(['汤先到，人后到', '镜头 2：端起汤碗'])('计划人话与技术详情分开且默认折叠：%s', (label) => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'plan', title: '计划', plan: [{ label, technical: '{"kind":"text"}', detail: 'MiniMax-H3 · 768P · 8s · 16:9', checked: true }] },
      labels: slotLabels,
    }))
    expect(markup).toContain(label)
    expect(markup).toContain('MiniMax-H3 · 768P · 8s · 16:9')
    expect(markup).toMatch(/<details[^>]*>/)
    expect(markup).not.toMatch(/<details[^>]* open/)
    expect(markup).not.toMatch(/<label[^>]*>[^]*?&quot;kind&quot;[^]*?<\/label>/)
  })

  it('计划槽底栏是「主动作 · 改一下 …… 收起 ▴ · ×」', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'plan', title: '拆出 4 镜', confirmLabel: '生成 3 镜', alternateLabel: '改一下' },
      labels: slotLabels,
    }))
    expect(markup).toContain('生成 3 镜')
    expect(markup).toContain('改一下')
    expect(markup).toContain('收起 ▴')
    // 否定动作：计划卡不再是唯一没有它的档——2026-09-11 用户实测「8 镜计划卡无法取消」。
    // 2026-10-07 用户拍板（设计系统 §1.9.1）：内联卡片不是窗口，右上角不再有 ×，
    // 取消是决定栏里的**文字按钮**，锚点沿用 slot-dismiss，且在主动作左边。
    expect(markup).toContain('data-v4-control="slot-dismiss"')
    expect(markup).not.toMatch(/data-v4-control="slot-dismiss"[^>]*class="[^"]*right-1.5[^"]*top-1.5/)
    expect(markup.indexOf('data-v4-control="slot-dismiss"')).toBeLessThan(markup.indexOf('data-v4-control="confirm"'))
    expect(markup).toContain('>不要<')
  })

  it('收起态只换字、不丢底栏；展开态清单自己有滚动容器', () => {
    const plan = { kind: 'plan' as const, title: '拆出 8 镜', plan: [{ label: '镜头 1', checked: true }, { label: '镜头 2', checked: true }] }
    const expanded = html(el(V4Intervention, { ...NO_HANDLERS, data: plan, labels: slotLabels }))
    // 卡壳是 overflow-hidden，清单不自带滚动 = 第 N 行起看不见（用户 2026-09-11 实测）。
    expect(expanded).toContain('data-v4-block="plan-rows"')
    expect(expanded).toMatch(/class="[^"]*overflow-y-auto[^"]*"[^>]*data-v4-block="plan-rows"/)
    expect(expanded).toContain('镜头 2')
    expect(expanded).toContain('收起 ▴')

    const collapsed = html(el(V4Intervention, { ...NO_HANDLERS, data: plan, labels: slotLabels, planCollapsed: true }))
    expect(collapsed).not.toContain('data-v4-block="plan-rows"')
    expect(collapsed).toContain('展开 ▾')
    expect(collapsed).toContain('data-v4-control="confirm"')
  })

  it('按钮只有「确认 / 不要」，没有第三个主动作', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS, data: of('approval-irreversible'), labels: slotLabels }))
    expect(markup).toContain('确认')
    expect(markup).toContain('不要')
    expect(markup).not.toContain('取消')
  })

  it('反问卡：**和兄弟卡同一只外壳**，但没有卡头条、没有确认/不要、没有「不再问」', () => {
    const ask = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    const spend = html(el(V4Intervention, { ...NO_HANDLERS, data: of('spend'), labels: slotLabels }))
    expect(ask).toContain('data-ask-card="true"')
    expect(ask).toContain('16:9 横版')

    // ① 外壳**同族**（2026-09-21 用户：「会不会格格不入？」）。
    //    第一版反问卡自带一套壳（纸色底 + 发丝环 + 柔影），放进真面板里一点边界都没有——
    //    分不清对话在哪结束、卡从哪开始。描边/圆角/底色现在由 `V4SlotShell` 一处给，
    //    这条判据就是「它俩还是不是一家人」：两张卡的外壳类名必须逐字相同。
    // `class` 不一定是 `<aside>` 上的第一个属性（反问卡还带 data-ask-card / tabindex），
    // 所以在整段开标签里找它，别写死属性顺序——那种写法只会在另一张卡上悄悄匹配不到。
    const shellOf = (markup: string) => markup.match(/<aside\b[^>]*?\bclass="([^"]*)"/)?.[1]
    expect(shellOf(ask)).toBeTruthy()
    expect(shellOf(ask)).toBe(shellOf(spend))

    // ② **两张卡都没有带底色的卡头条了**（2026-09-22 换壳：用户说旧外壳不优雅）。
    //    这一条以前断的是「只有反问卡没有」，现在是「一张都不许有」。
    //
    //    ⚠️ 这里原来还断「一张都不许有 `border-nomi-accent`」。2026-09-22 用户在换壳之上
    //    追加了**待答态**（等用户回答时外框换 accent 发丝线），所以那句话必须换个说法：
    //    禁的是**常驻**彩色描边，不是彩色描边本身。改成对「已答 / 已确认」那一态断言
    //    ——回到普通纸面时一点 accent 都不许剩。待答态的正面断言在下面那一支里。
    const resolvedAsk = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels, waiting: false,
    }))
    const resolvedSpend = html(el(V4Intervention, { ...NO_HANDLERS, data: of('spend'), labels: slotLabels, waiting: false }))
    for (const markup of [ask, spend]) {
      expect(markup).not.toContain('bg-nomi-accent-soft px-2.5 py-2')
    }
    for (const markup of [resolvedAsk, resolvedSpend]) {
      expect(shellOf(markup)).not.toContain('border-nomi-accent')
      expect(shellOf(markup)).toContain('border-nomi-line')
    }
    // 答完之后两张卡的外壳**仍然同族**——待答态是加在同一只壳上的一个状态，
    // 不是给其中一张卡开的小灶。
    expect(shellOf(resolvedAsk)).toBe(shellOf(resolvedSpend))
    expect(ask.match(/用什么画幅？/g)).toHaveLength(1)
    expect(ask).toContain('data-v4-block="ask-question"')

    // ③ 反问卡的 × 仍由外壳钉在右上；确认类卡（spend）2026-10-07 起没有 ×，取消是决定栏里的文字按钮（§1.9.1）。
    expect(ask).toMatch(/data-v4-control="slot-dismiss"[^>]*class="[^"]*right-1.5[^"]*top-1.5/)
    expect(spend).toContain('data-v4-control="slot-dismiss"')
    expect(spend).not.toMatch(/data-v4-control="slot-dismiss"[^>]*class="[^"]*right-1.5[^"]*top-1.5/)

    // ④ 没有确认/不要，也没有「不再问」（它根本没有那颗钮）。
    expect(ask).not.toContain('不要')
    expect(ask).not.toContain('不再问')
  })

  /**
   * 待答态（2026-09-22 用户拍板）：「等你回答」时外框换 accent 发丝线 + 一层极轻的同色描边光，
   * 答完 / 收回 / 已确认回到普通纸面。
   *
   * 这几条断的是**两态之间的差**，不是「待答态长这样」——后者归画面对照。
   * 逐条的理由：
   * · 属性两态都要在（缺席既可能是「不在等」，也可能是「这一版根本没接线」，读不出区别）；
   * · 非待答态必须**一像素不变**：除了 border-color 这一处，壳的类名要与换壳前逐字相同；
   * · 强调只许加在外框上，不许把卡底染成 accent（那是旧卡头条的病，09-22 刚删掉）。
   */
  const shellClassOf = (markup: string): string =>
    markup.match(/<aside\b[^>]*?\bclass="([^"]*)"/)?.[1] ?? ''

  it.each([
    ['spend' as const, 'confirm'],
    ['approval-irreversible' as const, 'confirm'],
    ['approval-reversible' as const, 'confirm'],
    ['plan' as const, 'confirm'],
    ['question' as const, 'ask-continue'],
  ])('待答态：%s 卡在等用户时外框是 accent 发丝线 + 一层同色描边光', (kind, _waitingControl) => {
    const data: InterventionData = kind === 'question'
      ? { kind, title: '用什么画幅？', options: QUESTION_OPTIONS }
      : of(kind)
    const waiting = html(el(V4Intervention, { ...NO_HANDLERS, data, labels: slotLabels }))
    const resolved = html(el(V4Intervention, { ...NO_HANDLERS, data, labels: slotLabels, waiting: false }))

    // ① 两态都落属性，值相反。
    expect(waiting).toContain('data-waiting="true"')
    expect(resolved).toContain('data-waiting="false"')

    // ② 待答 = 深一档的灰线（2026-10-10 用户拍板去蓝色描边，与同屏 composer 聚焦同一句 `border-nomi-ink-40`）；
    //    在同一只 `<aside>` 上，不是套了一层新盒子。暗色由 token 自己翻，这里没有第二份 `dark:` 覆写。
    const waitingShell = shellClassOf(waiting)
    expect(waitingShell).toContain('border-nomi-ink-40')
    expect(waitingShell).not.toContain('border-nomi-accent')
    expect(waitingShell).not.toContain('shadow-')
    expect(waitingShell).not.toMatch(/dark:/)

    // ③ 回到普通纸面 = composer 那条发丝线，accent 一点不剩，描边光也收掉。
    const resolvedShell = shellClassOf(resolved)
    expect(resolvedShell).toContain('border-nomi-line')
    expect(resolvedShell).not.toContain('border-nomi-accent')
    expect(resolvedShell).not.toContain('accent-soft')
    expect(resolvedShell).not.toContain('shadow-')

    // ④ 非待答态**一像素不变**：两态的壳类名之差只许是 border-color 与那一层描边光，
    //    底色 / 圆角 / overflow / 定位这些一个字都不许动。
    const strip = (classes: string): string => classes
      .split(/\s+/)
      .filter((token) => token !== 'border-nomi-line' && token !== 'border-nomi-ink-40')
      .join(' ')
    expect(strip(waitingShell)).toBe(strip(resolvedShell))

    // ⑤ 强调只在框上：卡面仍是纸色，没有人把 accent 抹成底。
    expect(waitingShell).toContain('bg-nomi-paper')
    expect(waitingShell).not.toContain('bg-nomi-accent')
  })

  it('待答态不给「本该有卡却没有」那一张——它不在等回答，它在报一条断链', () => {
    // 这张卡上没有任何可点的东西（`hasActions` 对 missing-card 恒 false）。
    // 套上「在等你」的框，等于让用户去回答一张我们自己都没渲染出来的卡。
    const markup = html(el(V4Intervention, { ...NO_HANDLERS, data: of('missing-card'), labels: slotLabels }))
    expect(markup).toContain('data-waiting="false"')
    expect(shellClassOf(markup)).not.toContain('border-nomi-accent')
  })

  it('反问卡的主按钮用的是**卡族那一套**，不是自带的药丸', () => {
    const ask = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    const approval = html(el(V4Intervention, { ...NO_HANDLERS, data: of('approval-irreversible'), labels: slotLabels }))
    const askPrimary = primaryClass(ask, 'ask-continue')
    const approvalPrimary = primaryClass(approval, 'confirm')
    expect(askPrimary).toBeTruthy()
    expect(approvalPrimary).toBeTruthy()
    // 两张卡的主按钮是**同一个现役组件**（`WorkbenchButton variant="primary" size="sm"`），
    // 所以类名逐字相同——不是「长得像」，是同一件。第一版是自带的 `rounded-pill` 药丸，
    // 在这个面板里是独一份。付费那一档 2026-11-22 起有自己一个家（`V4SpendBar`，按钮一行 md），见下一条。
    for (const token of ['h-7', 'rounded-workbench-control', 'bg-nomi-ink', 'text-nomi-paper']) {
      expect(askPrimary).toContain(token)
      expect(approvalPrimary).toContain(token)
    }
    expect(askPrimary).toBe(approvalPrimary)
    expect(askPrimary).not.toContain('rounded-pill')
  })

  it('付费那一档的按钮一行是同一个现役组件的 md 档（SpendAskSplit 板 `.b1` 13px / 600 / 约 30px → md 32px），主按钮加粗、回车记号不加粗', () => {
    // 板上主按钮 13px / 600、取消 13px / 500，两颗同高；尺寸阶梯上没有 30，取 md（h-8 · text-body-sm）。
    // 走的仍是 `WorkbenchButton`：圆角、底色、反白字和审批卡逐字相同，只换尺寸档——不是另造一颗按钮。
    for (const data of [of('spend'), { kind: 'spend' as const, title: '', confirmLabel: '生成 12 段' }, { kind: 'spend' as const, title: '没成', failed: true as const, confirmLabel: '去改镜 2', confirmIcon: 'locate' as const, dismissLabel: zhAgentPanelV4.spendCard.decline }]) {
      const markup = html(el(V4Intervention, { ...NO_HANDLERS, data, labels: slotLabels }))
      const confirm = primaryClass(markup, 'confirm')
      const dismiss = primaryClass(markup, 'slot-dismiss')
      for (const token of ['h-8', 'text-body-sm', 'font-semibold', 'rounded-workbench-control', 'bg-nomi-ink', 'text-nomi-paper']) expect(confirm).toContain(token)
      expect(confirm).not.toMatch(/(^| )(h-7|text-caption|font-medium)( |$)/)
      expect(dismiss).toContain('h-8')
      expect(dismiss).toContain('text-body-sm')
      expect(markup).toMatch(/<span aria-hidden="true" class="[^"]*font-normal[^"]*">⏎<\/span>/)
    }
    // 付费字段只由付费条读：`V4Intervention` 里只剩那一处派过去的 `kind === 'spend'`，再长出第三个付费特例当场红。
    const cards = readFileSync(new URL('./AgentPanelV4Cards.tsx', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    expect(cards.match(/kind === 'spend'/g) ?? []).toHaveLength(1)
    expect(cards).not.toMatch(/data\.(progress|failed|price|confirmIcon|dismissLabel)\b/)
    expect(cards).not.toMatch(/footerDivider/)
    // 审批卡不跟着变：一张卡一个家，付费条的尺寸档不漏回审批 / 提问卡。
    const approval = html(el(V4Intervention, { ...NO_HANDLERS, data: of('approval-irreversible'), labels: slotLabels }))
    expect(primaryClass(approval, 'confirm')).toContain('h-7')
    expect(primaryClass(approval, 'slot-dismiss')).toContain('h-7')
  })

  it('选项是整行可点的 radio 行——没有方框，也没有一排宽度参差的药丸', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    // 每个选项一个**原生**单选控件（与同槽计划卡的勾选行同一写法：`accent-nomi-accent`），
    // 行是整行可点的 <label>；chip 版那两个类名（自带 border、按内容定宽）绝迹。
    expect((markup.match(/type="radio"/g) ?? []).length).toBe(QUESTION_OPTIONS.length)
    expect(markup).toContain('accent-nomi-accent')
    expect((markup.match(/data-v4-control="question-option"/g) ?? []).length).toBe(QUESTION_OPTIONS.length)
    expect(markup).toMatch(/data-v4-control="question-option"[^>]*class="[^"]*w-full/)
    expect(markup).not.toMatch(/data-v4-control="question-option"[^>]*class="[^"]*inline-flex/)
  })

  it('选项带说明与推荐时两样都印出来——模型写了我们就如实显示，但不预选', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    expect(markup).toContain('适合横屏平台')
    expect(markup).toContain('推荐')
    // 「推荐」是记号不是预选：卡一挂上来一个都不该是按下态。
    expect(markup).not.toMatch(/<input[^>]*type="radio"[^>]*checked/)
  })

  it('末行自由输入是**无边框内联**的，和拒绝原因那条带框输入不是同一件', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '用什么画幅？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    expect(markup).toContain('data-v4-control="question-answer"')
    expect(markup).toContain('或者直接告诉它…')
    const answerClass = markup.match(/data-v4-control="question-answer" class="([^"]*)"/)?.[1]
      ?? markup.match(/class="([^"]*)" data-v4-control="question-answer"/)?.[1]
    expect(answerClass).toBeTruthy()
    // 这一条就是用户骂的「蓝色粗框输入」的机器判据：它**不许**再长边框或底色。
    expect(answerClass).toContain('border-0')
    expect(answerClass).toContain('bg-transparent')
    expect(answerClass).not.toMatch(/\bborder-nomi-/)
    // 拒绝原因那条仍然有框——渐进披露出来的输入需要被看见，两者本来就不是一件。
    const reject = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'reject-reason', title: 'x', reasonPlaceholder: '拒绝原因（可选）' },
      labels: slotLabels,
    }))
    const rejectClass = reject.match(/data-v4-control="reject-reason" class="([^"]*)"/)?.[1]
      ?? reject.match(/class="([^"]*)" data-v4-control="reject-reason"/)?.[1]
    expect(rejectClass).toContain('border-nomi-line')
    expect(answerClass).not.toBe(rejectClass)
  })

  it('没有选项的反问照样有那一行——模型问的问题常常不是选择题', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '这段想要几秒？' },
      labels: slotLabels,
    }))
    expect(markup).toContain('data-v4-control="question-answer"')
    expect(markup).toContain('data-ask-card="true"')
  })

  it('只有一题时不显示页码——「1/1」是一句废话', () => {
    const one = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '这段想要几秒？', options: QUESTION_OPTIONS },
      labels: slotLabels,
    }))
    expect(one).not.toContain('data-v4-block="pager"')
    // 只有一题：页脚没有「跳过」（右上 × 就是不答）；多题才有，且它和 × 是两颗不同的钮。
    expect(one).not.toContain('data-v4-control="ask-skip"')
    const three = html(el(V4Intervention, { ...NO_HANDLERS,
      data: {
        kind: 'question', title: '第一题', questions: [
          { question: '第一题', options: QUESTION_OPTIONS },
          { question: '第二题', options: QUESTION_OPTIONS, multiSelect: true },
          { question: '第三题', options: [] },
        ],
      },
      labels: slotLabels,
    }))
    // 页码用的是面板**现役翻页器**（付费卡多镜翻页那一颗），不另画一套。
    expect(three).toContain('data-v4-block="pager"')
    expect(three).toContain('1/3')
    expect(three).toContain('data-v4-control="ask-skip"')
    expect(three).toContain('data-v4-control="slot-dismiss"')
  })

  it('多选题用原生 checkbox、单选题用原生 radio——形状由控件自己说明「能选几个」', () => {
    const multi = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'question', title: '要哪几样？', questions: [{ question: '要哪几样？', options: QUESTION_OPTIONS, multiSelect: true }] },
      labels: slotLabels,
    }))
    expect((multi.match(/type="checkbox"/g) ?? []).length).toBe(QUESTION_OPTIONS.length)
    expect(multi).not.toContain('type="radio"')
  })

  it('拒绝原因是渐进披露的输入 + 取消/确认不要', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: { kind: 'reject-reason', title: 'x', reasonPlaceholder: '拒绝原因（可选）' },
      labels: slotLabels,
    }))
    expect(markup).toContain('拒绝原因（可选）')
    expect(markup).toContain('确认不要')
  })

  it('命令确认卡：真正会跑的那一句不用点开就看得到，按钮写「运行」，不印没接线的回车；付费条仍是两步', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: {
        kind: 'approval-irreversible', title: zhAgentResident.toolShell, badge: '不能撤销', summary: '清理构建目录',
        command: 'rm -rf dist', confirmLabel: zhAgentPanelV4.commandRun,
      },
      labels: slotLabels,
    }))
    expect(markup).not.toContain('<details')
    expect(markup).toMatch(/data-v4-command-text="true">rm -rf dist</)
    expect(markup).toContain(zhAgentPanelV4.commandRun)
    expect(markup).not.toContain('⏎')
    const spendBar = readFileSync(new URL('./AgentPanelV4SpendBar.tsx', import.meta.url), 'utf8')
    expect(spendBar).toContain('useSlotReject(data, onReject)')
  })

  it('付费条逐镜小计与缺价提示常显在 summary 内，明细行仍折在 details 内', () => {
    const markup = html(el(V4Intervention, { ...NO_HANDLERS,
      data: {
        kind: 'spend',
        title: '',
        confirmLabel: zhAgentPanelV4.spendCard.generateAll,
        price: {
          perItemLabel: zhAgentPanelV4.spendParamsPerItem,
          perItem: [
            { label: 'S1 · Model · 16:9', amount: '~0.7', unit: 'credits' },
            { label: 'S2 · Model · 16:9', amount: '—', unit: 'none' },
          ],
          subtotal: { label: 'est:', amount: '约 0.7 积分' },
          summary: ', +1',
        },
      },
      labels: slotLabels,
    }))
    const summaryMatch = /<details[^>]*data-v4-block="price-per-item"[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/.exec(markup)
    expect(summaryMatch).not.toBeNull()
    const [, summaryHtml, bodyHtml] = summaryMatch!
    expect(summaryHtml).toContain(zhAgentPanelV4.spendParamsPerItem)
    expect(summaryHtml).toContain('data-v4-price-subtotal')
    expect(summaryHtml).toContain('data-v4-price-subtotal-amount')
    expect(summaryHtml).toContain('约 0.7 积分')
    expect(summaryHtml).toContain('data-v4-price-unknown-summary')
    expect(bodyHtml).toContain('data-v4-price-amount="credits"')
    expect(bodyHtml).toContain('data-v4-price-amount="none"')
    expect(bodyHtml).not.toContain('data-v4-price-subtotal')
    expect(markup).toContain('data-v4-control="confirm"')
    expect(markup).toContain('data-v4-control="slot-dismiss"')
  })
})

describe('⑥ 队列行', () => {
  it('空队列不渲染——一个空框比没有框更吵', () => {
    expect(html(el(V4Queue, { rows: [], labels: { draft: '', queued: '排队', running: '进行中', complete: '完成' } }))).toBe('')
  })

  it('完成的划掉，进行中的点是 accent', () => {
    const markup = html(el(V4Queue, {
      rows: [{ title: 'a', status: 'complete' }, { title: 'b', status: 'running' }],
      labels: { draft: '', queued: '排队', running: '进行中', complete: '完成' },
    }))
    expect(markup).toContain('line-through')
    expect(markup).toContain('bg-nomi-accent')
  })
})

// ⑦ 收起坞的「叫回面板」那颗钮已搬到顶栏（09-01 定稿 §11.2），断言随它走进
// `src/ui/app-shell/shell/ShellNomiEntry.tsx`（2026-11-22 起收起态是顶栏最右那颗 Nomi 入口）——它现在的邻居是浏览器/设置那两颗钮，
// 断言该和它们放一起，不该留在面板积木这一叠里。本文件只剩画面下沿那一坞（无自有长相）。
// （合并 origin/main 时这里冲突过：main 那侧还留着 `V4CollapsedRail` 的 32px 断言，
//  而那个组件已在本分支随收起态返工删掉——保留删除。）
describe('⑧ composer 底栏逐件', () => {
  it('发送和停止只用普通按钮，草稿与运行状态决定动作', () => {
    for (const [mode, text, intent, disabled] of [
      ['idle', '', 'send', true],
      ['idle', '生成', 'send', false],
      ['running', '', 'stop', false],
      ['running', '继续', 'send', false],
    ] as const) {
      const markup = html(el(AgentPanelV4Composer, { mode, draft: fixedEditorOwner<string>(text) }))
      expect(markup).not.toContain('<form')
      expect(markup).not.toContain('</form>')
      expect(markup).not.toContain('type="submit"')
      expect(markup).toMatch(/<div\b[^>]*data-v4-block="composer"/)
      const button = markup.match(/<button\b[^>]*data-v4-control="send"[^>]*>/)?.[0] ?? ''
      expect(button).toContain('type="button"')
      expect(button).toContain(`data-v4-send-intent="${intent}"`)
      expect(button.includes('disabled=""')).toBe(disabled)
    }
  })

  it('底栏是 [+] [模型名] ｜ [Skill] … [权限] [↑]，且没有语音钮', () => {
    const markup = html(el(AgentPanelV4Composer, {}))
    expect(markup).toContain('data-v4-control="model"')
    expect(markup).toContain('data-v4-control="skill"')
    expect(markup).toContain('data-v4-control="permission"')
    expect(markup).toContain('data-v4-control="send"')
    expect(markup).toContain(zhAgentPanelV4.addAnyFile)
    // 模型钮只显示模型名，没有 icon 跟着它。
    expect(markup).toContain('GPT-5.6')
    expect(markup.toLowerCase()).not.toContain('microphone')
  })

  it('权限两档写进 data 属性，直接对应仓库合同的 mode', () => {
    const attrs = (tier: 'request' | 'direct') => html(el(AgentPanelV4Composer, { permission: tier }))
    expect(attrs('request')).toContain('data-approval-mode="request"')
    expect(attrs('direct')).toContain('data-approval-mode="direct"')
    expect(attrs('direct')).not.toContain('data-spend-policy')
  })

  it('运行中变 ■ 停止，占位改「排队发送」', () => {
    const running = html(el(AgentPanelV4Composer, { mode: 'running' }))
    expect(running).toContain('排队发送')
    expect(running).toContain('aria-label="停止"')
    const idle = html(el(AgentPanelV4Composer, {}))
    expect(idle).toContain('aria-label="发送"')
  })

  it('Skill 选中后钮上带 accent 小点，默认宽度和 340 都带字、只在最窄（≤285）最后才收成图标', () => {
    const selected = html(el(AgentPanelV4Composer, { skillSelected: true }))
    expect(selected).toContain('aria-pressed="true"')
    const skillBtn = selected.match(/<button\b[^>]*data-v4-control="skill"[^>]*>.*?<\/button>/)?.[0] ?? ''
    expect(skillBtn).toContain('[@container_(max-width:285px)]:hidden')
    expect(skillBtn).not.toContain('max-width:403px')
    expect(html(el(AgentPanelV4Composer, {}))).toContain('aria-pressed="false"')
  })

  it('高度写进 data-height，随面板高度和内容 derive', () => {
    expect(html(el(AgentPanelV4Composer, { panelHeight: 620 }))).toContain('data-height="86"')
    expect(html(el(AgentPanelV4Composer, { panelHeight: 620, draft: fixedEditorOwner('a\nb\nc\nd\ne\nf\ng\nh') }))).toContain('data-height="178"')
    // 同一段 8 行文本：620 高的面板封在 6 行（178），900 高的面板还没到 40% 上限，长满 218。
    expect(html(el(AgentPanelV4Composer, { panelHeight: 900, draft: fixedEditorOwner('a\nb\nc\nd\ne\nf\ng\nh') }))).toContain('data-height="218"')
  })

  it('没有草稿 owner 或标了只读时共享提示词编辑器只读——受控件不假装自己能编辑', () => {
    expect(html(el(AgentPanelV4Composer, {}))).toContain('aria-readonly="true"')
    expect(html(el(AgentPanelV4Composer, { draft: fixedEditorOwner('只读'), draftReadOnly: true }))).toContain('aria-readonly="true"')
    expect(html(el(AgentPanelV4Composer, { draft: fixedEditorOwner('可编辑') }))).toContain('aria-readonly="false"')
  })

  it('推理档位并进模型钮（AgentModelThinking 板）：钮上读「名 · 档」，不支持 / 关时不带档，也没有单独的推理钮', () => {
    const modelButton = (markup: string): string => markup.match(/<button\b[^>]*data-v4-control="model"[^>]*>.*?<\/button>/)?.[0] ?? ''
    const supported = html(el(AgentPanelV4Composer, {
      modelLabel: 'GPT-6.1 Sol · APIMart',
      thinking: { supportedLevels: ['low', 'medium', 'high', 'xhigh', 'max'], level: 'high', canTurnOff: false },
      openPopover: 'model',
    }))
    const button = modelButton(supported)
    expect(supported).not.toContain('data-v4-control="thinking"')
    expect(button).toContain('aria-expanded="true"')
    expect(button).toContain('data-thinking-level="high"')
    expect(button).toContain('data-board="agent.composer.model-level"')
    // 供应商后缀只在菜单里有用：钮上是模型本身。
    expect(button).toContain('data-v4-model-name="GPT-6.1 Sol">GPT-6.1 Sol<')
    expect(button).toContain(`data-v4-model-level="high"`)
    expect(button).toContain(`>${zhAgentPanelV4.thinkingShort.high}<`)
    // 最窄面板（容器 ≤303，工具行多了用量圈）只去掉「·」，档名照留；档位用普通字色，不用强调蓝。
    expect(button).toContain('[@container_(max-width:303px)]:hidden')
    expect(button).not.toContain('text-nomi-accent')
    expect(button).toContain('title="GPT-6.1 Sol · APIMart · 高"')

    const unsupported = modelButton(html(el(AgentPanelV4Composer, {
      modelLabel: 'DeepSeek V4 Pro',
      thinking: { supportedLevels: ['off'], level: 'off', canTurnOff: true },
    })))
    expect(unsupported).not.toContain('data-v4-model-level')
    expect(unsupported).not.toContain('data-thinking-level')
    const turnedOff = modelButton(html(el(AgentPanelV4Composer, {
      modelLabel: 'Claude Sonnet 5.5',
      thinking: { supportedLevels: ['off', 'low', 'medium', 'high'], level: 'off', canTurnOff: true },
    })))
    expect(turnedOff).not.toContain('data-v4-model-level')
    // 没选模型：钮上是那句实话，不带档。
    expect(modelButton(html(el(AgentPanelV4Composer, {})))).not.toContain('data-v4-model-level')

    const permissionBtn = supported.match(/<button\b[^>]*data-v4-control="permission"[^>]*>.*?<\/button>/)?.[0]
    expect(permissionBtn).toContain(`aria-label="${zhAgentPanelV4.permission.request}"`)
    // 默认档只放一只手，不写字；切到「直接生成」才写出来，一直看得见（它就是开着的记号，没有别的提醒条）。
    expect(permissionBtn).not.toContain(`>${zhAgentPanelV4.permission.request}<`)
    const directBtn = html(el(AgentPanelV4Composer, { modelLabel: 'Claude Sonnet 5.5', permission: 'direct' })).match(/<button\b[^>]*data-v4-control="permission"[^>]*>.*?<\/button>/)?.[0]
    expect(directBtn).toContain(`${zhAgentPanelV4.permission.direct}</button>`)
  })
})


it('the real panel mounts the approved domain deviation card at the end of its flow', () => {
  const markup = html(el(AgentPanelV4Panel, { slotHandlers: NO_HANDLERS,
    flow: [{ kind: 'assistant', text: 'Completed image', status: 'complete' }],
    flowTail: el(ReconcileDeviationCard, {
      deviations: [{ kind: 'content', where: '镜头 1', field: '构图', expected: '杯子居中', actual: '偏左', reason: 'F_VERIFY_LOW' }],
      onDismiss: () => undefined, onAiFix: () => undefined,
    }),
  }))
  expect(markup).toContain('data-reconcile-deviation-card="true"')
  expect(markup.indexOf('F_VERIFY_LOW')).toBeGreaterThan(markup.indexOf('Completed image'))
  expect(markup.indexOf('F_VERIFY_LOW')).toBeLessThan(markup.indexOf('data-v4-block="composer"'))
})


describe('thinking disclosure boundary', () => {
  it('keeps the long body outside the summary and closed by default', () => {
    const text = 'reasoning body '.repeat(80)
    const markup = html(el(V4Thinking, { label: 'Thinking', meta: '', text, streaming: false }))
    expect(markup).toContain('<details')
    expect(markup).not.toMatch(/<details[^>]* open/)
    expect(markup.split('</summary>')[0]).not.toContain(text)
    expect(markup.split('</summary>')[1]).toContain(text)
    expect(markup).not.toContain('inline-flex h-7')
  })
})

// 真实测试 ④（C5）：「这次改动覆盖了你在镜头 2 的手调，可撤销」由宿主确定性给出，画在流水行外面——
describe('面板顶上是助手的头，左上角一直是 Nomi', () => {
  const said = [{ kind: 'assistant' as const, text: '好了。', status: 'complete' as const }]
  const header = (props: Partial<React.ComponentProps<typeof AgentPanelV4Panel>>): string =>
    html(el(AgentPanelV4Panel, { slotHandlers: NO_HANDLERS, flow: said, ...props })).match(/<header[\s\S]*?<\/header>/)![0]

  it.each(['idle', 'running', 'needs-confirm', 'done', 'failed'] as const)('%s：一个纸人的头，没有数字、没有别的脸', (status) => {
    const markup = header({ persona: { status, pendingCount: status === 'needs-confirm' ? 12 : 0, face: status === 'needs-confirm' ? 'idle' : status } })
    expect(markup.match(/data-nomi-agent-face=/g)).toHaveLength(1)
    expect(markup).toContain('data-nomi-brand-place="panelHeader"')
    expect(markup).toContain(`data-nomi-agent-face="${status}"`)
    // 读得出来的第一个字就是 Nomi：头上不再挂数字。
    expect(markup.replace(/<[^>]*>/g, '').startsWith('Nomi')).toBe(true)
  })

  it.each(['Gemini 4 Neon', 'Claude', 'Codex'])('用 %s 说话时，左上角还是 Nomi 的名字和头', (modelLabel) => {
    expect(header({ composer: { modelLabel } })).toBe(header({}))
  })

  it.each(['idle', 'running'] as const)('头换了样子，发送和停止照常在（%s）', (mode) => {
    const markup = html(el(AgentPanelV4Panel, { slotHandlers: NO_HANDLERS, flow: said, composer: { mode, draft: fixedEditorOwner('改短一点') }, persona: { status: 'failed', pendingCount: 0, face: 'failed' } }))
    expect(markup.match(/data-v4-control="send"/g)).toHaveLength(1)
    expect(markup).not.toMatch(/data-v4-control="send"[^>]*disabled/)
  })
})

// 过程行收起时，里面那条收据看不见，这句话也不能跟着藏起来。
it('the host notice on a receipt shows even when its process row is collapsed', () => {
  const noted: ToolReceipt = { label: '3D 预演', action: 'canvas', status: 'output-available', toolCallId: 'call-2', notice: '这次改动覆盖了你在镜头 2 的手调，可撤销' }
  const markup = html(el(AgentPanelV4Panel, { slotHandlers: NO_HANDLERS, flow: [
    { kind: 'process', label: '处理中', segments: [], details: [{ index: 0, item: { kind: 'tool', receipt: noted } }] },
    { kind: 'assistant', text: '第二镜已改成特写。', status: 'complete' },
  ] }))
  expect(markup.match(/data-v4-notice="director-patch"/g)).toHaveLength(1)
  expect(markup).toContain('这次改动覆盖了你在镜头 2 的手调，可撤销')
  expect(markup.indexOf('data-v4-notice')).toBeLessThan(markup.indexOf('第二镜已改成特写'))
})

describe('V4ErrorBar, V4ToolFailureRow & receipt tooltip projection', () => {
  it('点开没做成的那一步：原因写全、只写一遍，右边是「重来」，不再有第二处展开', () => {
    const reason = zhAgentPanelV4.capErrMoveOverlapSummary
    const markup = html(el(AgentPanelV4Panel, {
      slotHandlers: NO_HANDLERS,
      flowHandlers: { onErrorAction: () => undefined },
      flow: [
        { kind: 'user', text: '把第 1 镜移到 24 帧' },
        {
          kind: 'process', running: false, failed: '调整时间轴没成', toolCount: 1, retries: 0, label: '已调用 move_clips', segments: [],
          details: [{ index: 1, item: { kind: 'tool-failed', count: 1, receipt: {
            label: '调整时间轴', action: 'timeline', status: 'output-error', toolCallId: 'call-err-1', summary: reason,
            failure: { code: 'move_overlap', recoveryAction: 'refresh-state' },
          } } }],
        },
      ],
    }))
    expect(markup.split(reason)).toHaveLength(2)
    expect(markup).not.toContain('data-v4-block="errorbar"')
    expect(markup).not.toContain(zhLibraries.skill.unknownError)
    const row = markup.slice(markup.indexOf('data-v4-tool-failed'), markup.indexOf('</button>', markup.indexOf('data-v4-tool-failed')))
    expect(row).toContain(zhAgentPanelV4.retry)
    expect(row).not.toContain('truncate')
  })

  it('adds full-summary title tooltip on truncated tool receipts', () => {
    const longSummary = '把镜头 1 到镜头 4 写入时间轴并设置 12 帧交叉溶解转场效果的完整摘要'
    const receipt: ToolReceipt = {
      label: '调整时间轴',
      action: 'timeline',
      status: 'output-available',
      toolCallId: 'call-tooltip-1',
      summary: longSummary,
    }
    const markup = html(el(V4ToolReceipt, { receipt, statusLabel: '已完成' }))
    expect(markup).toContain(`title="${longSummary}"`)
  })

  it('UI-3: renders inline errorBanner inside AgentPanelV4Panel right above the composer without pushing header down', () => {
    const markup = html(el(AgentPanelV4Panel, {
      slotHandlers: NO_HANDLERS,
      flow: [{ kind: 'user', text: '帮我改一下第 2 镜' }],
      errorBanner: el('div', { role: 'alert', 'data-agent-error': 'true' },
        el(V4ErrorBar, {
          reason: '发送失败：请重试',
          localizedReason: '发送失败：请重试',
          raw: 'agent_lane_invalid_command',
          action: zhAgentPanelV4.retry,
          onAction: () => undefined,
          onDismiss: () => undefined,
        }),
      ),
    }))
    const headerIndex = markup.indexOf('data-board="agent.header.crisp-single-tier"')
    const flowIndex = markup.indexOf('data-v4-flow="true"')
    const errorIndex = markup.indexOf('data-agent-error="true"')
    const composerIndex = markup.indexOf('data-v4-block="composer"')
    expect(headerIndex).toBeGreaterThan(-1)
    expect(errorIndex).toBeGreaterThan(headerIndex)
    expect(errorIndex).toBeGreaterThan(flowIndex)
    expect(errorIndex).toBeLessThan(composerIndex)
    expect(markup).toContain('rounded-nomi border border-nomi-danger-edge bg-nomi-danger-soft')
    expect(markup).toContain('data-v4-error-dismiss="true"')
    expect(markup).toContain('发送失败：请重试')

    const nonDismissible = html(el(V4ErrorBar, {
      reason: '连接已断开',
      localizedReason: '连接已断开',
      raw: 'agent_lane_closed',
      action: zhAgentPanelV4.reconnect,
      onAction: () => undefined,
    }))
    expect(nonDismissible).not.toContain('data-v4-error-dismiss="true"')
  })
})
