// @vitest-environment jsdom
// 「失败动作只读一张表」对照表 #1–#14（镜头行、参考卡）：断言照 Nomi-coord/tmp/failure-actions/mapping.md 抄，
// 只读「读回什么文字 / 什么角色 / 出现几次 / 点了去哪」。五种失败都用真实形状（fiveFailures.testkit）。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import type { PlanShot, StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { deriveAnchorCardRuntimes, deriveShotRowExec } from './exec/storyboardRowStatus'
import StoryboardShotRow from './shotRow/StoryboardShotRow'
import StoryboardAnchorRow from './anchorZone/StoryboardAnchorRow'
import { StoryboardRowDensityContext } from './shotRow/storyboardRowDensity'
import type { StoryboardRowDensity } from './shotRow/shotFrameGeometry'
import { NodeErrorReport } from '../../generationCanvas/nodes/NodeErrorReport'
import { FIVE_FAILURE_CASES, METASO_400, fiveFailureRaws, type FiveFailureCase } from '../../observability/testSupport/fiveFailures'

vi.mock('../../generationCanvas/runner/generationRunController', () => ({ confirmAndRunNode: vi.fn(async () => undefined) }))

const DESIGN = 'design-fa'
const OPTIONS = [{ value: 'gpt-image-1', label: 'GPT Image', modelKey: 'gpt-image-1', vendor: 'apimart', kind: 'image' }] as ModelOption[]
const SHOT: PlanShot = { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 5, anchorIds: [], prompt: '雨夜巷口', modelKey: 'gpt-image-1', modelVendor: 'apimart' }
const ANCHOR = { id: 'anchor-1', name: '阿九', kind: 'character' as const, carrier: 'visual' as const, prompt: '短发', description: '短发', modelKey: 'gpt-image-1', modelVendor: 'apimart' }
const PLAN: StoryboardPlan = { title: 'fixture', anchors: [ANCHOR], shots: [SHOT] } as StoryboardPlan

let raws: Record<FiveFailureCase, string>
beforeAll(async () => { raws = await fiveFailureRaws() })

const owner = <V,>(value: V): NomiEditorOwner<V> => ({ id: 'fixed', subscribe: () => () => undefined, getSnapshot: () => value, write: () => undefined })
const failedNode = (raw: string, meta: Record<string, unknown>): GenerationCanvasNode =>
  ({ id: `node-${String(meta.anchorId ?? meta.shotId)}`, kind: 'image', title: '', position: { x: 0, y: 0 }, status: 'error', error: raw, meta: { storyboardDesignId: DESIGN, ...meta } }) as GenerationCanvasNode

const tx = (key: string) => String(i18n.t(key))
const label = {
  switchModel: () => tx('generationCommon.observability.action.switchModel.main'),
  retry: () => tx('generationCommon.observability.action.retry.main'),
  retryAnyway: () => tx('generationCommon.observability.action.retry.alt'),
  sendAgain: () => tx('generationCommon.observability.action.releaseRegenerate.main'),
  viewTask: () => tx('generationCommon.observability.action.reconcile.main'),
}
const T1 = () => tx('generationCommon.observability.error.submissionNotSent.reason')
const T2 = () => tx('generationCommon.observability.error.requestRejected.reason')

let host: HTMLDivElement
let root: Root
beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  // jsdom 没有 scrollIntoView（换个模型会先把下拉滚进视野再点开）
  Element.prototype.scrollIntoView = function scrollIntoView() {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

async function mount(element: React.ReactElement, density: StoryboardRowDensity = 'wide') {
  await act(async () => root.render(<MantineProvider env="test"><StoryboardRowDensityContext.Provider value={density}>{element}</StoryboardRowDensityContext.Provider></MantineProvider>))
}

async function shotRow(kind: FiveFailureCase, density: StoryboardRowDensity = 'wide') {
  const onGenerate = vi.fn()
  const exec = deriveShotRowExec({ plan: PLAN, shot: SHOT, designId: DESIGN, nodes: [failedNode(raws[kind], { shotId: SHOT.shotId })], mode: null })
  await mount(<StoryboardShotRow shot={SHOT} promptSource={owner(SHOT.prompt)} anchors={[]} modelOptions={OPTIONS} exec={exec}
    aspect="16:9" frameBox={{ width: 240, height: 135 }} onChangeAspect={() => {}} onUpdate={() => null} onRemove={() => {}} onGenerate={onGenerate} />, density)
  return { scope: host.querySelector<HTMLElement>('[data-storyboard-row]')!, onGenerate, reason: () => host.querySelector<HTMLElement>('[data-storyboard-failure-reason]') }
}

async function anchorRow(kind: FiveFailureCase) {
  const onGenerate = vi.fn()
  const runtime = deriveAnchorCardRuntimes({ plan: PLAN, designId: DESIGN, nodes: [failedNode(raws[kind], { anchorId: ANCHOR.id })] })[0]
  await mount(<StoryboardAnchorRow runtime={runtime} aspect="16:9" modelOptions={OPTIONS} onUpdate={() => null} onChangeKind={() => {}} onRemove={() => {}}
    onGenerate={onGenerate} onRegenerate={() => {}} onToggleFrozen={() => {}} />)
  return { scope: host.querySelector<HTMLElement>('[data-storyboard-anchor-row]')!, onGenerate, reason: () => host.querySelector<HTMLElement>('[data-anchor-failure-reason]') }
}

const failureButtons = (scope: HTMLElement) => Array.from(scope.querySelectorAll<HTMLButtonElement>('[data-storyboard-failure-actions] button'))
const names = (buttons: HTMLElement[]) => buttons.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim())
const buttonsNamed = (scope: HTMLElement, name: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).filter((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim() === name)
/** 「换个模型」去的是这一行底栏那颗模型下拉：数它被点了几下。 */
function countModelPickerClicks(scope: HTMLElement) {
  const trigger = scope.querySelector<HTMLElement>(`[aria-label="${tx('generationCommon.parameters.model')}"]`)
  expect(trigger, 'row has its model picker').not.toBeNull()
  let clicks = 0
  trigger!.addEventListener('click', () => { clicks += 1 })
  return () => clicks
}

/** 从左到右的次序，主动作在最右（表 §二）：守卫与 400 同主次；429 主重试；余额不足与节点卡同主（检查模型）；结果不明走「再发一次 / 查看任务」。 */
const EXPECTED: Record<FiveFailureCase, () => string[]> = {
  guard: () => [label.retryAnyway(), label.switchModel()],
  rejected: () => [label.retryAnyway(), label.switchModel()],
  ratelimit: () => [label.switchModel(), label.retry()],
  'insufficient-balance': () => [label.retryAnyway(), tx('generationCommon.observability.action.modelAccess.main')],
  'unknown-result': () => [label.sendAgain(), label.viewTask()],
}

describe.each([['镜头行', shotRow], ['参考卡', anchorRow]] as const)('%s × 五种失败（表 #1/#5/#6/#9–#14）', (_surface, render) => {
  for (const lang of ['zh-CN', 'en'] as const) {
    for (const kind of FIVE_FAILURE_CASES) {
      it(`${lang} · ${kind}：按钮读回的主次、点了去哪`, async () => {
        await i18n.changeLanguage(lang)
        const { scope, onGenerate } = await render(kind)
        const buttons = failureButtons(scope)
        expect(names(buttons)).toEqual(EXPECTED[kind]())
        // 「付费重跑」那一颗（不论主次）才带忙态标记；结果不明一颗都没有
        expect(scope.querySelectorAll('[data-storyboard-retry-state]').length).toBe(kind === 'unknown-result' ? 0 : 1)
        if (kind === 'unknown-result') {
          for (const name of [label.switchModel(), label.retryAnyway(), label.retry()]) expect(buttonsNamed(scope, name)).toHaveLength(0)
          return
        }
        // 主钮实心、次钮无框文字钮
        expect(buttons[1].className).toMatch(/\bbg-(?:nomi|workbench)-danger\b/)
        expect(buttons[0].className).toMatch(/\bbg-transparent\b/)
        expect(buttons[0].className).toMatch(/\bborder-0\b/)
        if (kind === 'guard' || kind === 'rejected') expect(buttonsNamed(scope, label.retry())).toHaveLength(0)
        const pickerClicks = countModelPickerClicks(scope)
        const switchButton = buttons.find((button) => button.textContent?.trim() === label.switchModel())
        const rerunButton = scope.querySelector<HTMLButtonElement>('[data-storyboard-retry-state]')!
        if (switchButton) {
          await act(async () => switchButton.click())
          expect(pickerClicks(), '换个模型 = 打开这一行的模型下拉').toBe(1)
          expect(onGenerate, '换个模型不走付费口').not.toHaveBeenCalled()
        }
        await act(async () => rerunButton.click())
        expect(onGenerate, '付费重跑走这一镜的生成口，一次').toHaveBeenCalledTimes(1)
      })
    }
  }
})

describe('原因：一行只说一次，400 原话只在悬停（表 #7/#8/#9/#12，§六.2）', () => {
  it.each(['zh-CN', 'en'] as const)('%s · 守卫：常规档原因在格里，格下不再有同一句', async (lang) => {
    await i18n.changeLanguage(lang)
    for (const density of ['wide', 'narrow'] as const) {
      const { scope, reason } = await shotRow('guard', density)
      expect(scope.querySelectorAll('[data-storyboard-failure-reason]')).toHaveLength(1)
      expect(reason()?.textContent?.trim()).toBe(T1())
      expect(reason()?.className).toContain('line-clamp-6')
      expect(Array.from(scope.querySelectorAll('*')).filter((element) => element.children.length === 0 && element.textContent?.trim() === T1()).length).toBeLessThanOrEqual(1)
    }
  })

  it('紧凑档：格里只有警示标，原因整句在格外那一条，全行恰好一处', async () => {
    const { scope, reason } = await shotRow('guard', 'compact')
    expect(reason()?.textContent?.trim()).toBe('')
    expect(reason()?.querySelector('svg')).not.toBeNull()
    expect(scope.textContent?.split(T1()).length).toBe(2)
    expect(reason()?.contains(Array.from(scope.querySelectorAll('[data-generation-message]')).find((node) => node.textContent?.includes(T1())) ?? null)).toBe(false)
  })

  it.each(['zh-CN', 'en'] as const)('%s · 400：镜头行、参考卡、节点卡读同一个键；镜头行 / 参考卡不摆原话框，原话和技术详情在悬停', async (lang) => {
    await i18n.changeLanguage(lang)
    const shot = await shotRow('rejected')
    const shotReason = shot.reason()!
    expect(shotReason.textContent?.trim()).toBe(T2())
    expect(shot.scope.querySelector('[data-provider-quote]')).toBeNull()
    expect(shotReason.getAttribute('title')).toContain(METASO_400)
    expect(shotReason.getAttribute('title')).toContain(tx('generationCommon.error.technicalDetails'))
    const anchor = await anchorRow('rejected')
    expect(anchor.reason()?.textContent?.trim()).toBe(T2())
    expect(anchor.scope.querySelector('[data-provider-quote]')).toBeNull()
    expect(anchor.reason()?.getAttribute('title')).toContain(METASO_400)
    await act(async () => root.render(<MantineProvider env="test"><NodeErrorReport message={raws.rejected} onRetry={() => {}} /></MantineProvider>))
    expect(host.querySelector('[role="alert"]')?.getAttribute('aria-label')).toContain(T2())
  })
})

describe('余额不足：分镜的主钮与节点卡对同一条错误一致（表 #11）', () => {
  it('主钮同名、没有第二个同义钮', async () => {
    const { scope } = await shotRow('insufficient-balance')
    const shotPrimary = names(failureButtons(scope)).at(-1)!
    await act(async () => root.render(<MantineProvider env="test"><NodeErrorReport message={raws['insufficient-balance']} onRetry={() => {}} /></MantineProvider>))
    const cardPrimary = names(Array.from(host.querySelectorAll<HTMLElement>('[role="alert"] [data-decision-group] button'))).at(-1)
    expect(shotPrimary).toBe(cardPrimary)
    const again = await shotRow('insufficient-balance')
    expect(buttonsNamed(again.scope, shotPrimary)).toHaveLength(1)
  })
})

describe('节点卡 · 守卫拦下（表 #30）：标题中性化，主次与改前一致', () => {
  it.each(['zh-CN', 'en'] as const)('%s', async (lang) => {
    await i18n.changeLanguage(lang)
    const onRetry = vi.fn<() => void>()
    await act(async () => root.render(<MantineProvider env="test"><NodeErrorReport message={raws.guard} onRetry={onRetry} /></MantineProvider>))
    const card = host.querySelector<HTMLElement>('[role="alert"]')!
    expect(card.getAttribute('aria-label')).toContain(T1())
    // 旧标题（改前 T1 的说法）；卡的无障碍名前缀「生成失败：」是所有失败共用的，不在此列
    for (const stale of ['这次生成没有发出去', 'generation was never sent']) {
      expect(card.textContent).not.toContain(stale)
      expect(card.getAttribute('aria-label')).not.toContain(stale)
    }
    const actionNames = Array.from(card.querySelectorAll('button'))
      .map((button) => (button.getAttribute('aria-label') || button.textContent || '').trim())
      .filter((name) => name === label.switchModel() || name === label.retryAnyway() || name === label.retry())
    expect(actionNames).toEqual([label.retryAnyway(), label.switchModel()])
  })
})

function renderedCard(target: { shotId?: string; anchorId?: string }, locked: boolean): GenerationCanvasNode {
  return {
    id: 'ready', kind: 'image', title: '', position: { x: 0, y: 0 },
    meta: { storyboardDesignId: DESIGN, ...target, ...(locked ? { frozen: { at: 1, by: 'user' } } : {}) },
    result: { id: 'picture', type: 'image', url: 'nomi-local://fixture/frame.jpg', createdAt: 1 },
  }
}

it.each([
  ['zh-CN', 'empty'], ['zh-CN', 'done'], ['zh-CN', 'locked'], ['en', 'locked'],
] as const)('镜头菜单只提供当前画面可用的定稿动作 · %s · %s', async (lang, state) => {
  await i18n.changeLanguage(lang)
  const toggle = vi.fn()
  const nodes = state === 'empty' ? [] : [renderedCard({ shotId: SHOT.shotId! }, state === 'locked')]
  const exec = deriveShotRowExec({ plan: PLAN, shot: SHOT, designId: DESIGN, nodes, mode: null })
  await mount(<StoryboardShotRow shot={SHOT} promptSource={owner(SHOT.prompt)} anchors={[]} modelOptions={OPTIONS} exec={exec}
    aspect="16:9" frameBox={{ width: 240, height: 135 }} onChangeAspect={() => {}} onUpdate={() => null}
    onRemove={() => {}} onToggleFrozen={toggle} />)
  await act(async () => { host.querySelector<HTMLButtonElement>('[data-storyboard-row-menu-trigger]')!.click() })
  const menu = document.querySelector<HTMLElement>('[data-storyboard-row-menu]')!
  const freeze = buttonsNamed(menu, tx('storyboardEditor.frame.freeze'))
  const release = buttonsNamed(menu, lang === 'en' ? 'Undo finalization' : '取消定稿')
  expect(freeze).toHaveLength(state === 'done' ? 1 : 0)
  expect(release).toHaveLength(state === 'locked' ? 1 : 0)
  if (state === 'empty') return
  await act(async () => { (freeze[0] ?? release[0])!.click() })
  expect(toggle).toHaveBeenCalledOnce()
})

it.each(['zh-CN', 'en'] as const)('参考卡锁住后，原来重生成的位置不能点成解锁 · %s', async lang => {
  await i18n.changeLanguage(lang)
  const regenerate = vi.fn()
  const toggle = vi.fn()
  const render = async (locked: boolean) => {
    const nodes = [renderedCard({ anchorId: ANCHOR.id }, locked)]
    const [runtime] = deriveAnchorCardRuntimes({ plan: PLAN, designId: DESIGN, nodes })
    await mount(<StoryboardAnchorRow runtime={runtime} aspect="16:9" modelOptions={OPTIONS} onUpdate={() => null}
      onChangeKind={() => {}} onRemove={() => {}} onGenerate={() => {}} onRegenerate={regenerate} onToggleFrozen={toggle} />)
    return Array.from(host.querySelectorAll<HTMLButtonElement>('[data-storyboard-actbar="anchor"] button'))
  }
  const before = await render(false)
  expect(names(before)).toEqual([tx('storyboardEditor.frame.regenerate'), tx('storyboardEditor.anchor.freezeTitle')])
  expect(before[0]!.disabled).toBe(false)
  const after = await render(true)
  await act(async () => { after[0]!.click() })
  expect(toggle).not.toHaveBeenCalled()
  expect(regenerate).not.toHaveBeenCalled()
  expect(names(after)).toEqual([tx('storyboardEditor.frame.regenerate'), tx('storyboardEditor.frame.unfreeze')])
  expect(after[0]!.disabled).toBe(true)
  await act(async () => { after[1]!.click() })
  expect(toggle).toHaveBeenCalledOnce()
})
