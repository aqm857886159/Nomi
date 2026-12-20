import { beforeAll, describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { enAgentPanelV4, zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'
import { V4TailStatus } from './AgentPanelV4Tail'
import { formatTailElapsed, tailIsLive, type V4TailView } from './agentPanelV4TailModel'

beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'zh-CN', fallbackLng: 'zh-CN',
    resources: { 'zh-CN': { translation: { agentPanelV4: zhAgentPanelV4 } }, en: { translation: { agentPanelV4: enAgentPanelV4 } } },
    interpolation: { escapeValue: false },
  })
})

const html = (view: V4TailView): string => renderToStaticMarkup(React.createElement(V4TailStatus, { view }))
const t = (key: string, options?: Record<string, unknown>): string => i18n.t(key, options)

describe('回复尾状态行（P0-U1 板 tail.status-line）', () => {
  it('用时三档：60 秒内 42s，满 60 秒 3m 05s，满 1 小时 1h 02m', () => {
    expect(formatTailElapsed(42_900, t)).toBe('42s')
    expect(formatTailElapsed(185_000, t)).toBe('3m 05s')
    expect(formatTailElapsed(3_720_000, t)).toBe('1h 02m')
    expect(formatTailElapsed(-5, t)).toBe('0s')
  })

  it('等你（Ask / Spend 卡开着）与空闲：DOM 里根本没有尾行节点', () => {
    expect(html({ activity: { kind: 'awaiting-user' } })).toBe('')
    expect(html({ activity: { kind: 'idle' } })).toBe('')
  })

  it('在跑：三柱律动、role=status、秒数 aria-hidden，起点来自主进程', () => {
    const markup = html({ activity: { kind: 'synthesizing', startedAt: Date.now() - 12_000 } })
    expect(markup).toContain('role="status"')
    expect(markup).toContain(zhAgentPanelV4.tailStatus.synthesizing)
    expect(markup).toContain('data-nomi-pulse-mark="live"')
    expect(markup).toMatch(/aria-hidden="true"[^>]*data-v4-tail-elapsed[^>]*>1[12]s</)
  })

  it('工具：显示名可截断，三柱与秒数不截；没有显示名时说「正在用工具」', () => {
    const named = html({ activity: { kind: 'tool', startedAt: Date.now(), toolName: 'x', args: {} }, toolLabel: 'TAIL_FIXTURE_LONG_TOOL_NAME' })
    expect(named).toMatch(/class="min-w-0 truncate[^"]*"[^>]*>TAIL_FIXTURE_LONG_TOOL_NAME</)
    expect(html({ activity: { kind: 'tool', startedAt: Date.now(), toolName: 'x', args: {} }, toolLabel: ' ' }))
      .toContain(zhAgentPanelV4.tailStatus.toolFallback)
  })

  it('重试：warning 色、说第几次；停止：三柱静止', () => {
    const retry = html({ activity: { kind: 'retrying', startedAt: Date.now(), attempt: 2, maxAttempts: 4, nextAttemptAt: 0 } })
    expect(retry).toContain(t('agentPanelV4.retrying', { attempt: 2, maxAttempts: 4 }))
    expect(retry).toContain('text-nomi-warning-ink')
    expect(html({ activity: { kind: 'stopped' } })).toContain('data-nomi-pulse-mark="still"')
  })

  it('英文最长定稿态照样走词条', async () => {
    await i18n.changeLanguage('en')
    expect(html({ activity: { kind: 'synthesizing', startedAt: Date.now() } })).toContain(enAgentPanelV4.tailStatus.synthesizing)
    await i18n.changeLanguage('zh-CN')
  })

  it('「回到最新」的呼吸点只在这一轮没落定时亮', () => {
    expect(tailIsLive({ kind: 'streaming', startedAt: 1 })).toBe(true)
    expect(tailIsLive({ kind: 'awaiting-user' })).toBe(false)
    expect(tailIsLive({ kind: 'stopped' })).toBe(false)
  })
})
