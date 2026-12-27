import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 生成面外壳的容器关系（根因合同 2026-09-15-generation-shell-bottom-band）。
 *
 * 守的不变量：**底部带横贯整个工作区，右侧 AI 面板被它顶上去，第 2 行没有空格子。**
 *
 * 为什么需要这份结构测试：09-13 的「右下角缺了一大块」是一串 Tailwind 类名改错的结果
 * （`d2bb622c1` 把底部带从横贯两列收进第 1 列），而这条关系当时没有任何断言看着它——
 * 连同一晚落地的走查注释都还写着「时间轴是 col-span-full」，代码和注释当场对不上也没人红。
 * 走查量的是真实矩形（那是最终判据），这份测试守的是**结构条件本身**：
 * 两头一起才盖住「布局类名被改回去」这一类。
 *
 * 只扫源码文本、不渲染：要断的就是「源码里写的是哪几个类名」。
 */

const workspaceFile = path.join(process.cwd(), 'src/workbench/generation/GenerationWorkspace.tsx')

/**
 * 剥注释再判。不剥的话本文件上方那段「曾经写成 col-start-1」的说明本身会把断言打红
 * （走查门岗 `source-scan-without-strip` 抓的正是这一类反噬）。
 */
function stripComments(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

const source = stripComments(fs.readFileSync(workspaceFile, 'utf8'))

describe('生成面外壳：底部带横贯、面板被顶上去', () => {
  it('工作区是「内容行 + 时间轴行」两行、「画布列 + 助手列」两列的网格', () => {
    expect(source).toContain('grid-rows-[minmax(0,1fr)_var(--workbench-timeline-height)]')
    // 两列出自唯一出处 assistantDockColumns*（内容先保底、停靠栏放不下就让，不读窗口、不写存档）；停靠栏那一轨的最宽是会动画的变量。
    expect(source).toContain("gridTemplateColumns: isDockedAssistant ? assistantDockColumnsAnimated('var(--generation-assistant-width)') : 'minmax(0,1fr)'")
    expect(source).toContain('gridTemplateRows: `minmax(0,1fr) ${timelineCollapsed ? \'0px\' : `${timelineHeight}px`}`')
  })

  it('时间轴容器横贯所有列（不是只占画布那一列）', () => {
    const timelineBlock = source.slice(
      source.indexOf("'workbench-generation__timeline'"),
      source.indexOf('TimelineResizeHandle />'),
    )
    expect(timelineBlock.length).toBeGreaterThan(0)
    expect(timelineBlock).toContain('col-span-full')
    // 收进单列的写法不许回来：它就是「右下角缺一块」的直接成因。
    expect(timelineBlock).not.toMatch(/col-start-\d/)
    expect(timelineBlock).not.toMatch(/col-span-(?!full)\d/)
  })

  /**
   * 助手面板的落位**两态都由外壳写明**，不靠自动落位（2026-09-15 第二轮）。
   *
   * 收起态尤其关键：那时 aside 是 `absolute inset-0` 的浮层，而作为网格容器的直接子节点 +
   * 确定的网格落位，它的包含块就是那一格网格区域（CSS Grid 绝对定位规则）。
   * 写 `row-start-1 col-span-full` = 「收起后的坞属于**内容行**」，于是那条浮起的输入条
   * 锚的是内容行下沿而不是整个工作区下沿——这正是 09-13「收起 Nomi 后输入条压住时间轴」的修法。
   * 任何 `row-start-2` / `row-span` 都会把它放回底部带那一行上。
   */
  it('助手面板两态都落在内容行，绝不跨到时间轴那一行', () => {
    const assistantBlock = source.slice(
      source.indexOf('<AssistantPane'),
      source.indexOf("'workbench-generation__timeline'"),
    )
    expect(assistantBlock.length).toBeGreaterThan(0)
    expect(assistantBlock).toContain("aiCollapsed ? 'row-start-1 row-end-2 col-span-full' : 'row-start-1 row-end-2 col-start-2'")
    expect(assistantBlock).not.toMatch(/row-start-[2-9]|row-span|h-screen/)
    // 只写 start 不算「确定的落位」：那一轴是 auto 时包含块的两条边退回网格容器的 padding 边，
    // 实测仍量到整个工作区（top 对、bottom 错）。所以两端都得写，两态各一份。
    expect(assistantBlock.match(/row-start-1 row-end-2/g)?.length).toBe(2)
    // 落位顺序也是结构条件：画布工作面 → 助手 → 时间轴。助手排到时间轴之后会落进第 2 行。
    expect(source.indexOf('<AssistantPane')).toBeGreaterThan(source.indexOf("'workbench-generation__surface'"))
    expect(source.indexOf('<AssistantPane')).toBeLessThan(source.indexOf("'workbench-generation__timeline'"))
  })
})

/**
 * 时间轴收起态（10-08 外壳重设计）：贴画布工作面底边的窄条，不再是浮在画布上的胶囊。
 * 守的不变量：窄条在画布那一格**之外**（同一个工作面里、画布下面），所以加节点条、缩放、Agent 浮窗
 * 这些住在画布那一格里的浮件天然给它让位，不靠避让名单或偏移量兜底。
 * 旧的「胶囊按停靠区算横向落位」（timelineHandlePlacement / useTimelineHandleLeft）随胶囊一起删掉。
 */
describe('时间轴收起 = 工作面底边窄条', () => {
  it('窄条是画布那一格的兄弟，不是画布里的浮件', () => {
    const surface = source.slice(source.indexOf("'workbench-generation__surface'"), source.indexOf('<AssistantPane'))
    expect(surface).toContain("'workbench-generation__canvas'")
    expect(surface).toContain('<TimelineStrip')
    const canvasBlock = surface.slice(surface.indexOf("'workbench-generation__canvas'"), surface.indexOf('<TimelineStrip'))
    // 画布那一格在窄条之前闭合：窄条不在画布的绝对定位层里。
    expect(canvasBlock).toContain('data-generation-agent-layer')
    expect(source).not.toContain('useTimelineHandleLeft')
    expect(source).not.toContain('timelineHandlePlacement')
  })
})

/**
 * 页内全屏层的挂载点（2026-10-29，导演台收进生成页；设计卡 docs/plan/2026-10-29-director-layer-in-page.md ★2）。
 * 守的不变量：挂载点由 GenerationWorkspace 提供并命名、**唯一一处**——「画布那一格」（workbench-generation__canvas）里会被灯箱盖住的那一层
 *（data-generation-canvas-content，不占盒子，矩形就是格子；2026-12-17 起格子里点不点得动只在它上面算一次），
 * 而且「看得见」= 生成页是当前页 && 画布视图（列表视图开着时画布那一格是被藏起来的，挂在里面的导演台跟着藏）。
 * 层在 Agent 浮窗层（z-[60]）之下，所以 Agent 不管停靠还是浮窗都不被盖（收起时入口在顶栏，页内层本来就盖不到）——这条关系写在 pageLayer.tsx 的层级里，这里钉住挂载点这一头。
 */
describe('页内全屏层的挂载点 = 画布那一格', () => {
  it('挂载点是画布那一格里「会被灯箱盖住的那一层」（ref 回调写进 state，不按 class 名在 DOM 里查）', () => {
    expect(source).toContain("<div ref={setCanvasCell} className={cn('workbench-generation__canvas'")
    // 不占盒子：页内层的 absolute inset-0 仍以格子为包含块；inert 只在这里由登记表算出（2026-12-17）。
    expect(source).toContain('<div ref={setPageLayerHost} className="contents" inert={canvasCovered} data-generation-canvas-content>')
    expect(source.indexOf('ref={setPageLayerHost}')).toBeGreaterThan(source.indexOf('ref={setCanvasCell}'))
    expect(source).toContain('useRegionCoveredByModalInputLayer(canvasCell)')
    expect(source).toContain('React.useState<HTMLDivElement | null>(null)')
  })

  it('这一格「看得见」= 外壳传来的槽位 active && 不是列表视图，经 Provider 下发', () => {
    expect(source).toContain('active: active && !listOpen')
    expect(source).toContain('<GenerationPageLayerProvider value={pageLayer}>')
  })

  it('GenerationWorkspace 不自己读 workspaceMode / Agent 形态来摆页内层（版面归网格，可见性归外壳传来的 active）', () => {
    expect(source).not.toContain('workspaceMode')
    expect(source).not.toContain('useShownForm')
    expect(source).not.toContain('agentFormStore')
  })
})

describe('生成面右下角列：迷你预览在纸人上方，底边工具条保持同排', () => {
  it('预览和纸人都在列内，按从上到下的顺序排布', () => {
    const marker = source.indexOf('data-generation-corner-column')
    expect(marker).toBeGreaterThan(-1)
    const openStart = source.lastIndexOf('<div', marker)
    const closeIndex = source.indexOf('</div>', marker)
    expect(openStart).toBeGreaterThan(-1)
    expect(closeIndex).toBeGreaterThan(marker)
    const block = source.slice(openStart, closeIndex + '</div>'.length)
    expect(source).toContain('anchor-name:--canvas-add')
    for (const token of ['absolute right-3 bottom-0', 'z-[8]', 'anchor(--canvas-add_right,0px)', 'flex-col', 'items-end', 'gap-2', 'flex-wrap-reverse', 'before:h-14']) {
      expect(block).toContain(token)
    }
    const slotIndex = block.indexOf('data-generation-agent-corner-slot')
    const previewIndex = block.indexOf('<TimelineMiniPreview')
    expect(slotIndex).toBeGreaterThan(-1)
    expect(previewIndex).toBeGreaterThan(-1)
    expect(previewIndex).toBeLessThan(slotIndex)
  })

  it('ShellAgentHost 把收起态纸人 portal 进 cornerTarget 并切为 relative', () => {
    const hostFile = path.join(process.cwd(), 'src/ui/app-shell/shell/ShellAgentHost.tsx')
    const hostSource = stripComments(fs.readFileSync(hostFile, 'utf8'))
    expect(hostSource).toMatch(/import\s*\{[^}]*\bBOTTOM_DOCK_ATTR\b[^}]*\}\s*from\s*'[^']*workspaceBottomDocks'/)
    expect(hostSource).toContain('const capsuleTarget = cornerTarget ?? layerTarget')
    expect(hostSource).toContain("cornerTarget ? 'relative'")
    const capsuleStart = hostSource.indexOf('const collapsedCapsule =')
    const capsuleEnd = hostSource.indexOf('</WorkbenchButton>', capsuleStart)
    expect(capsuleStart).toBeGreaterThan(-1)
    expect(capsuleEnd).toBeGreaterThan(capsuleStart)
    const capsuleBlock = hostSource.slice(capsuleStart, capsuleEnd)
    expect(capsuleBlock).toContain('data-shell-agent-collapsed-capsule=""')
    expect(capsuleBlock).toContain("{...{ [BOTTOM_DOCK_ATTR]: cornerTarget ? 'true' : undefined }}")
    expect(hostSource).toContain('createPortal(collapsedCapsule, capsuleTarget)')
  })

  it('TimelineMiniPreview 两种根容器都去掉了 absolute，靠父列排布并带 pointer-events-auto', () => {
    const miniFile = path.join(process.cwd(), 'src/workbench/timeline/TimelineMiniPreview.tsx')
    const miniSource = stripComments(fs.readFileSync(miniFile, 'utf8'))
    for (const marker of ["'workbench-timeline-minipreview__pill'", "'workbench-timeline-minipreview'"]) {
      const start = miniSource.indexOf(marker)
      expect(start).toBeGreaterThan(-1)
      const rootBlock = miniSource.slice(start, miniSource.indexOf('data-canvas-bottom-dock="true"', start))
      expect(rootBlock).not.toContain('absolute')
      expect(rootBlock).toContain('pointer-events-auto')
    }
  })
})
