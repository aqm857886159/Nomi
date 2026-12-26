import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// 拍板稿 Main 板对账（2026-10-10 用户看真 App 指出三处没对齐）的结构钉子：
// ① 加节点条在内容区底部正中的横排；② 缩放簇是「⛶ | − 100% + | ⋯」；③ 顶栏分段按整窗居中、视图切换槽不参与居中。
// 真实几何（中心偏差 ≤ 1px、横排同一行、⋯ 里一个不丢）由 tests/ux/shell-redesign.walk.mjs 的 check-canvas-chrome 段在真 Electron 里量，这里只钉写法，防回潮。
const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
const source = (relative: string): string => stripComments(readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8'))

describe('外壳 / 画布底部与拍板稿 Main 板对齐', () => {
  it('加节点条：内容区底部正中的横排，不是左缘竖排', () => {
    const toolbar = source('../../../workbench/generationCanvas/components/CanvasToolbar.tsx')
    // 居中和贴底是同一档，这一档不许换行（换行只给靠左那档，否则半幅宽里会提前折成两排）
    const centered = toolbar.match(/'left-1\/2 bottom-4 [^']*'/)?.[0] ?? ''
    expect(centered).toContain('-translate-x-1/2')
    expect(centered).not.toContain('flex-wrap')
    expect(toolbar).not.toMatch(/'absolute [^']*flex-wrap/)
    expect(toolbar).not.toMatch(/top-1\/2 left-4/)
    expect(toolbar).not.toContain('flex-col')
    // 常驻位与「+」的分法仍然来自意图表，不在这里另抄一份
    expect(toolbar).toContain('canvasResidentAddIntents(preference)')
    expect(toolbar).toContain('CanvasMoreAddMenu')
  })

  it('缩放簇：[地图][整理][编组][适应] | [− 100% +] + [?]，缩放预设与滑块收进 100% 浮层', () => {
    const stack = source('../../../workbench/generationCanvas/components/CanvasNavigationStack.tsx')
    const options = source('../../../workbench/generationCanvas/components/CanvasViewOptionsPopover.tsx')
    const help = source('../../../workbench/generationCanvas/components/CanvasControlsHelpPopover.tsx')
    expect(stack.match(/<CanvasNavigationTooltipButton/g)).toHaveLength(7)
    expect(stack).toContain('wrapperDataZoomPercent')
    expect(stack).toContain('<CanvasViewOptionsPopover')
    expect(stack).toContain('<CanvasControlsHelpPopover')
    expect(stack).not.toContain('type="range"')
    for (const option of ['minimap', 'tidy', 'frame-tool', 'fit-view']) expect(stack).toContain(`data-view-option="${option}"`)
    for (const option of ['fit-view', 'reset-view', 'zoom-50', 'zoom-200']) expect(options).toContain(`data-view-option="${option}"`)
    expect(help).toContain('data-view-option="controls-help"')
    expect(options).toContain('type="range"')
  })

  it('顶栏：分段按整个窗口居中（绝对定位 left-1/2），视图切换槽挂在分段右边、绝对定位不占位', () => {
    const bar = source('./ShellTopBar.tsx')
    expect(bar).toContain('data-shell-stage-center')
    expect(bar).toMatch(/absolute left-1\/2 top-0 flex h-full -translate-x-1\/2/)
    expect(bar).toMatch(/data-shell-view-switcher-slot/)
    expect(bar).toMatch(/absolute left-full top-1\/2/)
    // 不能回到「三列 grid 中间列居中」——那是在左右两簇之间的剩余空间里居中
    expect(bar).not.toMatch(/grid-cols-\[minmax\(0,1fr\)_auto_minmax\(0,1fr\)\]/)
  })

  it('Option 2A：顶栏右簇框成 36px 胶囊组 + 独立 36×36 侧栏开关；面板头 48px + 38px 活形象；收起态 48px 胶囊驻 ShellAgentHost', () => {
    const bar = source('./ShellTopBar.tsx')
    const btn = source('./barIconButton.ts')
    const entry = source('./ShellNomiEntry.tsx')
    const host = source('./ShellAgentHost.tsx')
    const panel = source('../../../workbench/ai/v4/AgentPanelV4Panel.tsx')

    expect(btn).toContain('h-9')
    expect(btn).toContain('bg-nomi-paper')
    expect(btn).toContain('border-nomi-line')
    expect(btn).toContain('rounded-nomi')
    expect(btn).toContain('shadow-nomi-sm')
    expect(btn).toContain('size-9')
    expect(bar).toContain('BAR_ACTIONS_GROUP')
    expect(bar).toContain('data-shell-actions-group')
    expect(entry).toContain('BAR_TOGGLE_BUTTON')
    expect(entry).not.toContain('NomiAgentFigure')
    expect(entry).not.toContain('NomiAgentFace')

    expect(host).toContain('data-shell-agent-collapsed-capsule')
    expect(host).toContain('place="corner"')
    expect(host).toContain('min-h-[44px]')
    expect(host).not.toContain('shadow-none')
    expect(host).toContain("surface !== 'storyboard'")
    expect(host).toContain("layerTarget ? 'right-4 bottom-4' : 'right-5 bottom-5'")
    expect(host).not.toContain('text-caption')
    expect(host).not.toContain('<kbd')
    expect(host).not.toContain('data-shell-agent-capsule-status')
    expect(host).not.toContain('data-shell-agent-capsule-shortcut')

    expect(panel).toContain('h-12')
    expect(panel).toContain('place="panelHeader"')
    expect(panel).toContain('place="panelGreeting"')
  })
})
