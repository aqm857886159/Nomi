import { createLayoutHistory } from '../history/historyMiddleware'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { readCurrentWorkbenchProjectPayload } from '../project/workbenchProjectSession'
import { collapseAgent, openAgent, setPreviewCardFits, shownForm, useAgentFormStore } from '../../ui/app-shell/shell/agentFormStore'
import { EDITING_PANEL_DEFAULTS, editingLayoutPreset, editingPanelLayoutSchema } from './panelLayout'
import { editingLayoutNow, LAYOUT_ACTION_LAYERS } from './editingPanelLayoutSlice'

/**
 * 剪辑页右边那张卡（选中一镜是属性，不选是对话）开没开、多宽**跟机器走**（用户 2026-11-13 拍板；2026-12-27 属性并进同一张卡）。
 * 项目文件里没有它的位置：界面上的任何动作都不能让项目因为它变脏。
 * 复盘：docs/engineering/direction-checks/2026-11-13-open-writes-project.md。
 */
type Store = ReturnType<typeof useWorkbenchStore.getState>
const store = (): Store => useWorkbenchStore.getState()
const now = () => editingLayoutNow(store())
function reset() {
  setPreviewCardFits(true)
  openAgent('preview')
  useAgentFormStore.getState().setPreviewCardWidth(null)
  useWorkbenchStore.setState({ editingPanelLayout: EDITING_PANEL_DEFAULTS, editingLegacyCustom: false, editingPanelHistory: createLayoutHistory(), editingSourceOpenedNow: false, projectAgentDockCollapsed: false, agentRecallNonce: 0 })
}

describe('右边那张卡跟机器走，不让项目变脏', () => {
  beforeEach(reset)

  it.each(['reset', 'result', 'portrait'])('旧预设 %s 只标成自定义，和当前预设同尺寸也不套用，不写回旧名字', (preset) => {
    const revision = store().persistRevision
    const raw = { ...EDITING_PANEL_DEFAULTS, visibility: { source: preset !== 'result' } }
    store().restoreEditingPanelLayout(editingPanelLayoutSchema.parse({ ...raw, preset }))
    expect(editingLayoutPreset(now(), store().editingLegacyCustom)).toBe('custom')
    expect(readCurrentWorkbenchProjectPayload().editingPanelLayout).toEqual(raw)
    expect(now().visibility.rightCard).toBe(true)
    expect(store().persistRevision).toBe(revision)
    store().setEditingPanelPreset('default')
    expect(editingLayoutPreset(now(), store().editingLegacyCustom)).toBe('default')
  })

  it('默认开着；布局菜单收起、再打开：这台机器记住，项目一个字不变', () => {
    const saved = JSON.stringify(readCurrentWorkbenchProjectPayload().editingPanelLayout)
    const revision = store().persistRevision
    expect(now().visibility).toEqual({ source: true, rightCard: true })
    store().toggleEditingPanel('rightCard')
    expect(now().visibility.rightCard).toBe(false)
    expect(shownForm('preview')).toBe('collapsed')
    store().toggleEditingPanel('rightCard')
    expect(now().visibility.rightCard).toBe(true)
    expect(store().persistRevision).toBe(revision)
    expect(JSON.stringify(readCurrentWorkbenchProjectPayload().editingPanelLayout)).toBe(saved)
  })

  it('片库开合随项目存：各记一步撤销，⌘Z 一步步退回来', () => {
    const revision = store().persistRevision
    store().showEditingPanel('source', false)
    store().toggleEditingPanel('rightCard')
    expect(store().persistRevision).toBe(revision + 1)
    store().undoEditingPanelLayout()
    expect(now().visibility).toEqual({ source: false, rightCard: true })
    store().undoEditingPanelLayout()
    expect(now().visibility).toEqual({ source: true, rightCard: true })
  })

  it('打开项目时还原落盘布局：不碰右卡，不 bump（还原不是编辑）', () => {
    collapseAgent('preview')
    const revision = store().persistRevision
    store().restoreEditingPanelLayout({ ...EDITING_PANEL_DEFAULTS, sourceWidth: 400 })
    expect(now()).toMatchObject({ sourceWidth: 400, visibility: { source: true, rightCard: false } })
    expect(store().persistRevision).toBe(revision)
  })

  it('Agent layout.write 只写右卡：这台机器变，项目不变', () => {
    const revision = store().persistRevision
    store().writeEditingPanelLayoutFromAgent({ visibility: { rightCard: false } })
    expect(now().visibility).toEqual({ source: true, rightCard: false })
    expect(store().persistRevision).toBe(revision)
  })

  it('拖出来的栏宽照旧 bump，没改动时不 bump', () => {
    const revision = store().persistRevision
    const width = store().editingPanelLayout.sourceWidth
    store().syncEditingPanelSize({ sourceWidth: width + 20 })
    expect(store().persistRevision).toBe(revision + 1)
    store().syncEditingPanelSize({ sourceWidth: width + 20 })
    expect(store().persistRevision).toBe(revision + 1)
  })

  it('窗口窄到右卡和片库只能看一样：点开片库，右卡让开；片库的开合照旧记着', () => {
    setPreviewCardFits(false)
    openAgent('preview')
    expect(now().visibility.rightCard).toBe(true)
    store().showEditingPanel('source', true)
    expect(now().visibility).toEqual({ source: true, rightCard: false })
    expect(store().editingSourceOpenedNow).toBe(true)
  })
})

describe('任意动作序列之后，项目里没有右卡的影子', () => {
  const ACTIONS: Record<keyof typeof LAYOUT_ACTION_LAYERS, (flip: boolean) => void> = {
    setProjectAgentDockCollapsed: (flip) => store().setProjectAgentDockCollapsed(flip),
    setEditingRightCardFits: (flip) => store().setEditingRightCardFits(flip),
    setTimelineSnapEnabled: (flip) => store().setTimelineSnapEnabled(flip),
    askTimelineAssets: (flip) => store().askTimelineAssets(flip ? ['audio'] : null),
    setPreviewSourceTab: (flip) => store().setPreviewSourceTab(flip ? 'captions' : 'shots'),
    restoreEditingPanelLayout: () => store().restoreEditingPanelLayout(store().editingPanelLayout),
    showEditingPanel: (flip) => store().showEditingPanel(flip ? 'rightCard' : 'source', !flip),
    toggleEditingPanel: (flip) => store().toggleEditingPanel(flip ? 'rightCard' : 'source'),
    writeEditingPanelLayoutFromAgent: (flip) => store().writeEditingPanelLayoutFromAgent({ ...now(), rightCardWidth: flip ? 420 : null, visibility: { source: flip, rightCard: !flip } }),
    setEditingPanelPreset: (flip) => store().setEditingPanelPreset(flip ? 'default' : 'focus'),
    undoEditingPanelLayout: () => { store().undoEditingPanelLayout() },
    syncEditingPanelSize: (flip) => store().syncEditingPanelSize({ sourceWidth: flip ? 300 : 320, timelineHeight: flip ? 260 : 220 }),
  }
  const names = Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>
  // 小而确定的伪随机（不引新依赖）：同一个种子每次同一串动作，红了能复现。
  const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }

  it('100 串 × 30 步：落盘那份永远只有四样东西；display 层的动作从不落盘', () => {
    for (let run = 0; run < 100; run += 1) {
      reset()
      const next = random(run + 1)
      for (let step = 0; step < 30; step += 1) {
        const name = names[Math.floor(next() * names.length)]
        const revision = store().persistRevision
        ACTIONS[name](next() < 0.5)
        const saved = readCurrentWorkbenchProjectPayload().editingPanelLayout
        expect([Object.keys(saved ?? {}).sort(), Object.keys(saved?.visibility ?? {})], `${run}/${step} ${name}`).toEqual([['assistantWidth', 'sourceWidth', 'timelineHeight', 'visibility'], ['source']])
        if (LAYOUT_ACTION_LAYERS[name] === 'display') expect(store().persistRevision, `${run}/${step} ${name}`).toBe(revision)
      }
    }
  })
})

/**
 * 「叫回 Nomi」计数（agentRecallNonce）：外壳靠它决定收着的 Agent 要不要自己展开。
 * 事故（2026-10-09，评测 j5）：投影 `projectAgentDockCollapsed` 被「关项目重置」和「开项目还原」翻了一下，外壳按翻转去猜，自己弹开盖住了生成钮。
 * 所以钉死：还原 / 重置不计数，有人要它出来才计数。
 */
describe('叫回 Nomi 的计数（别在重开项目时自己弹开）', () => {
  beforeEach(reset)

  it('收起 → 展开计一次；展开着再展开、收起都不计', () => {
    store().setProjectAgentDockCollapsed(false)
    store().setProjectAgentDockCollapsed(true)
    expect(store().agentRecallNonce).toBe(0)
    store().setProjectAgentDockCollapsed(false)
    expect(store().agentRecallNonce).toBe(1)
  })

  it('打开项目还原布局、关项目整体重置，都不计', () => {
    store().setProjectAgentDockCollapsed(true)
    store().restoreEditingPanelLayout(EDITING_PANEL_DEFAULTS)
    useWorkbenchStore.setState({ projectAgentDockCollapsed: false, editingPanelLayout: EDITING_PANEL_DEFAULTS })
    expect(store().agentRecallNonce).toBe(0)
  })
})

/**
 * 布局这一片的落盘只有 commitEditingLayout 一个口（编译期：它只收登记表里非 display 层的动作名）。
 * 这条在运行期补两处编译管不到的：登记表和切片的动作一一对应；切片源码里除了那个口，没有别处碰 persistRevision。
 */
describe('布局落盘登记表', () => {
  it('登记表里的每个名字都是切片上真实存在的动作', () => {
    const state = useWorkbenchStore.getState() as unknown as Record<string, unknown>
    for (const name of Object.keys(LAYOUT_ACTION_LAYERS)) expect(typeof state[name], name).toBe('function')
  })

  it('切片源码里只有 commitEditingLayout 能写 persistRevision', () => {
    const source = readFileSync(fileURLToPath(new URL('./editingPanelLayoutSlice.ts', import.meta.url)), 'utf8')
    const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
    const writers = code.filter((line) => /persistRevision\s*:/.test(line) && !/persistRevision:\s*number/.test(line))
    expect(writers).toEqual([expect.stringContaining('sameLayout(saved, state.editingPanelLayout)')])
  })
})
