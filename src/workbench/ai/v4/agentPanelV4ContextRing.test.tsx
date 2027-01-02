// @vitest-environment jsdom
// 目标：他一眼看出这段对话占了多少，点开就能整理、能定什么时候自动整理，整理出的要点能改。
// 没有的数一律不画，不拿 0 顶。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaneTidyAt } from '../../../../electron/shared/agentLane/laneContracts'
import i18n from '../../../i18n'
import { zhAgentPanelV4 as zh } from '../../../i18n/locales/agentPanelV4'
import { AgentPanelV4Composer } from './AgentPanelV4Composer'
import { V4ContextRing, V4Tidied } from './AgentPanelV4Context'
import type { ContextUsage } from './agentPanelV4Types'

vi.mock('../../assets/PromptEditor', () => ({ default: () => null }))

const USAGE: ContextUsage = {
  percent: 62, used: '62K', parts: { film: 41, talk: 21, other: 0 }, cost: { amount: '¥0.83' }, tidyAt: 80, tidyCost: { amount: '¥0.05' },
}

let root: Root
let host: HTMLElement
beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn(() => Object.assign(new EventTarget(), { matches: false })))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await i18n.changeLanguage('zh-CN')
})
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

const show = (node: React.ReactNode) => act(() => { root.render(<MantineProvider>{node}</MantineProvider>) })
const click = (target: Element) => act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
const submit = () => act(() => { find('[data-v4-block="tidy-form"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
  // React 自己记着上一次的值，直接赋值它当没变。
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})
const find = (selector: string) => document.querySelector<HTMLElement>(selector)
const ring = () => find('[data-v4-control="context"]')
const tidyNow = () => find('[data-v4-control="tidy-now"]') as HTMLButtonElement
const rows = () => [...document.querySelectorAll('[data-v4-context-rows] > div')].map((row) => row.textContent)

describe('圈', () => {
  const tidy = { onTidy: () => undefined, onTidyAt: () => undefined }
  const mark = (usage: Partial<ContextUsage>) => show(<V4ContextRing usage={{ tidyAt: 80, tidyCost: 'nothing', ...usage }} tidy={tidy} />)

  it('还没聊过什么都不放', () => {
    mark({ cost: { amount: '¥0.00' } })
    expect(ring()).toBeNull()
  })

  it('知道能装多少就画圈，悬停说占了多少；刚整理完写约数', () => {
    mark({ percent: 62, used: '62K' })
    expect(ring()!.getAttribute('aria-label')).toBe('占了 62%，点开整理')
    expect(ring()!.querySelector('svg')).not.toBeNull()
    expect(ring()!.textContent).toBe('')
    mark({ percent: 12, used: '12K', estimated: true })
    expect(ring()!.getAttribute('aria-label')).toBe('占了 ≈12%，点开整理')
  })
  it('模型没写能装多少：圈是虚线，不写数，悬停说清为什么', () => {
    mark({ used: '33.7K' })
    expect(ring()!.querySelectorAll('circle')).toHaveLength(1)
    expect(ring()!.textContent).toBe('')
    expect(ring()!.getAttribute('aria-label')).toBe(zh.contextNoSize)
  })

  it('平时是灰的，只有不自动又真装满才变黄', () => {
    mark({ percent: 97, used: '97K' })
    expect(ring()!.className).not.toContain('warning')
    mark({ percent: 97, used: '97K', full: true })
    expect(ring()!.className).toContain('text-nomi-warning-ink')
  })
})

describe('点开', () => {
  const open = (usage: Partial<ContextUsage> = {}, tidy: Partial<Parameters<typeof V4ContextRing>[0]['tidy']> = {}) => {
    const calls = { tidy: vi.fn<(remember: string) => void>(), at: vi.fn<(at: LaneTidyAt) => void>(), toggle: vi.fn<(open: boolean) => void>() }
    show(<V4ContextRing open usage={{ ...USAGE, ...usage }} tidy={{ onTidy: calls.tidy, onTidyAt: calls.at, ...tidy }} onToggle={calls.toggle} />)
    return calls
  }

  it('三类各占多少、已花多少；占 0 的那行不画', () => {
    open()
    expect(rows()).toEqual([`${zh.contextFilm}41%`, `${zh.contextTalk}21%`, `${zh.contextSpent}¥0.83`])
    expect(find('[data-v4-context-amount]')!.textContent).toBe('占了 62%')
    expect(find('[data-v4-tidy-cost]')!.textContent).toBe('整理一次约 ¥0.05，原话都留着')
  })

  it('同一处读上一句、这段对话和本片保留对话，缺价、本地助手不冒充零', () => {
    open({ turnCost: { amount: '¥0.0067' }, projectCost: { amount: '¥1.24' } })
    expect(rows().slice(-3)).toEqual([zh.contextTurn + '≈¥0.0067', zh.contextTitle + '≈¥0.83', zh.contextProject + '≈¥1.24'])
    open({ turnCost: 'local', projectCost: 'unknown', tidyCost: 'unknown' })
    expect(rows().slice(-3)).toEqual([zh.contextTurn + zh.contextLocal, zh.contextTitle + '≈¥0.83', zh.contextProject + '价未知'])
    open({ turnCost: 'local', cost: 'local', projectCost: 'local' })
    expect(rows().slice(2)).toEqual([zh.contextSpent + zh.contextLocal])
    open({ turnCost: 'unknown', cost: 'unknown', projectCost: 'unknown', tidyCost: 'unknown' })
    expect(rows().slice(2)).toEqual([zh.contextSpent + '价未知'])
  })

  it('新开空对话可看本片留存金额，不虚构用量或整理动作', () => {
    const { toggle } = open({ used: undefined, percent: undefined, parts: undefined, cost: undefined,
      projectCost: { amount: '¥0.0067' }, tidyCost: 'nothing' })
    expect(ring()?.getAttribute('aria-label')).toBe(zh.contextSpent)
    expect(rows()).toEqual([zh.contextProject + '≈¥0.0067'])
    expect(find('[data-v4-context-amount]')).toBeNull()
    expect(find('[data-v4-block="tidy-form"]')).toBeNull()
    click(ring()!)
    expect(toggle).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('改什么时候自动整理：按数字存，「不自动」存成 off', () => {
    const { at } = open()
    const pick = (label: string) => click([...document.querySelectorAll('[role="radio"]')].find((option) => option.textContent === label)!)
    pick('90%')
    pick(zh.tidyNever)
    expect(at.mock.calls).toEqual([[90], ['off']])
  })

  it('现在整理：带上要记住的话，弹窗收起', () => {
    const { tidy, toggle } = open()
    type(find('[data-v4-control="tidy-remember"]') as HTMLInputElement, ' 主角左手戴表 ')
    submit()
    expect(tidy).toHaveBeenCalledExactlyOnceWith('主角左手戴表')
    expect(toggle).toHaveBeenCalledWith(false)
  })

  it('正在整理、助手还在回话、没有可整理的、暂时停用：都按不动，回车也不行', () => {
    for (const [usage, state] of [[{}, { busy: true }], [{}, { disabled: true }], [{}, { paused: true }], [{ tidyCost: 'nothing' }, {}]] as const) {
      const { tidy } = open(usage, state)
      expect(tidyNow().disabled).toBe(true)
      submit()
      expect(tidy).not.toHaveBeenCalled()
    }
  })

  it('整理暂时停用：钮和输入框都灰着，底下那行说为什么；放回来照常', () => {
    const pausedText = String(i18n.t('common.featurePaused'))
    open({}, { paused: true })
    expect(tidyNow().textContent).toBe(zh.tidyNow)
    expect(tidyNow().disabled).toBe(true)
    expect((find('[data-v4-control="tidy-remember"]') as HTMLInputElement).disabled).toBe(true)
    expect(find('[data-v4-tidy-cost]')!.textContent).toBe(pausedText)
    open({}, { paused: false })
    expect(tidyNow().disabled).toBe(false)
    expect((find('[data-v4-control="tidy-remember"]') as HTMLInputElement).disabled).toBe(false)
    expect(find('[data-v4-tidy-cost]')!.textContent).not.toBe(pausedText)
  })

  it('没报价、不要钱、没有可整理的，各说各的；没整理成时那颗钮写「重试」', () => {
    const note = () => find('[data-v4-tidy-cost]')!.textContent
    open({ tidyCost: 'unknown' })
    expect(note()).toBe('价未知')
    // 已花多少也不知道：只留这一句。知道整理要多少、只是已花不知道，才写在已花那行。
    open({ cost: 'unknown', tidyCost: 'unknown' })
    expect(rows()).toEqual([`${zh.contextFilm}41%`, `${zh.contextTalk}21%`])
    expect(note()).toBe('价未知')
    open({ cost: 'unknown' })
    expect(rows().at(-1)).toBe(`${zh.contextSpent}价未知`)
    open({ tidyCost: 'free' })
    expect(note()).toBe(zh.tidyKeepsWords)
    open({ tidyCost: 'nothing' })
    expect(note()).toBe(zh.tidyNothing)
    open({}, { failed: true })
    expect(tidyNow().textContent).toBe(zh.tidyRetry)
  })

  it('不知道能装多少：写用了多少，不给选什么时候自动整理', () => {
    open({ percent: undefined, parts: undefined, used: '33.7K' })
    expect(find('[data-v4-context-amount]')!.textContent).toBe('已用 33.7K token')
    expect(document.body.textContent).not.toContain(zh.tidyAt)
    expect(rows()).toEqual([`${zh.contextSpent}¥0.83`])
  })

  it('装满时光标直接停在「现在整理」', () => {
    open({ percent: 100, full: true, tidyAt: 'off' })
    expect(document.activeElement).toBe(tidyNow())
  })

  it('用量条走 DesignProgress（Mantine Progress），装满切 warning 色，不手写 width% 进度条', () => {
    open({ percent: 62, full: false })
    const section = document.querySelector<HTMLElement>('.mantine-Progress-section')
    expect(section, '必须走 DesignProgress 渲染 Mantine Progress').not.toBeNull()
    expect(section!.getAttribute('aria-valuenow')).toBe('62')
    expect(section!.style.getPropertyValue('--progress-section-color')).toBe('var(--nomi-ink-60)')

    open({ percent: 100, full: true, tidyAt: 'off' })
    const fullSection = document.querySelector<HTMLElement>('.mantine-Progress-section')
    expect(fullSection!.getAttribute('aria-valuenow')).toBe('100')
    expect(fullSection!.style.getPropertyValue('--progress-section-color')).toBe('var(--nomi-warning-ink)')
  })
})

it('装满了按发送：弹窗里说清为什么没发，发送钮跟着灰掉；弹窗关着、没写话、助手在回话时都不这样', () => {
  const written = (text: string) => ({ id: 'fixed', subscribe: () => () => undefined, getSnapshot: () => text, write: () => undefined })
  const composer = (props: Partial<Parameters<typeof AgentPanelV4Composer>[0]>) => {
    show(<AgentPanelV4Composer draft={written('再加一镜')} openPopover="context"
      context={{ usage: { ...USAGE, full: true, tidyAt: 'off' }, tidy: { onTidy: () => undefined, onTidyAt: () => undefined } }} {...props} />)
    return { why: find('[data-v4-context-held]')?.textContent, sendable: !(find('[data-v4-control="send"]') as HTMLButtonElement).disabled }
  }
  expect(composer({})).toEqual({ why: zh.contextFull, sendable: false })
  expect(composer({ openPopover: null })).toEqual({ why: undefined, sendable: true })
  expect(composer({ draft: written('') })).toEqual({ why: undefined, sendable: false })
  expect(composer({ mode: 'running' })).toEqual({ why: undefined, sendable: true })
})

describe('整理完的要点', () => {
  const notes = (props: Partial<Parameters<typeof V4Tidied>[0]> = {}) => {
    const onEditing = vi.fn<(editing: boolean) => void>()
    show(<V4Tidied text="主角：阿川" source="主角：阿川" onSave={async () => true} onEditing={onEditing} {...props} />)
    return onEditing
  }
  const edit = () => click(find('[data-v4-control="notes-edit"]')!)
  const save = () => act(async () => {
    find('[data-v4-control="notes-input"]')!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  const field = () => find('[data-v4-control="notes-input"]') as HTMLTextAreaElement | null

  it('存成了才收起；没存成，他写的还在框里', async () => {
    let saved = false
    const onSave = vi.fn(async () => saved)
    const onEditing = notes({ onSave })
    edit()
    expect(onEditing).toHaveBeenLastCalledWith(true)
    type(field()!, '主角：阿川，左手戴表')
    await save()
    expect(onSave).toHaveBeenLastCalledWith('主角：阿川，左手戴表')
    expect(field()!.value).toBe('主角：阿川，左手戴表')
    saved = true
    await save()
    expect(field()).toBeNull()
    expect(onEditing).toHaveBeenLastCalledWith(false)
  })

  it('只能看的那几份没有铅笔（更早的已经并进最近一份里）', () => {
    notes({ source: undefined })
    expect(document.body.textContent).toContain(zh.tidyDone)
    expect(find('[data-v4-control="notes-edit"]')).toBeNull()
  })
})
