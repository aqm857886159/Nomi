import { describe, expect, it, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { useWorkbenchStore } from '../workbenchStore'
import { TIMELINE_PANEL_MAX, TIMELINE_PANEL_MIN, clampTimelinePanelHeight, generationTimelineHeight } from './timelinePanelBounds'
import type { TimelineClip, TimelineTrack } from './timelineTypes'
import { dockCollapsedByDefault, readDockCollapsed, writeDockCollapsed } from '../generation/dockCollapsePrefs'

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), 'src/workbench/timeline', file), 'utf8')
const source = read('TimelinePanel.tsx')
const toolbar = read('TimelineToolbar.tsx')

/**
 * 原有不变量（本文件既有内容，2026-09-10 工具条改行时保留）：轨道视口必须能纵向滚动。
 *
 * 判据从「整份源码不许出现 `overflow-x-auto overflow-y-hidden`」收窄到「**轨道容器**里
 * 不许出现」：工具条头部行正当地需要 `overflow-y-hidden`（它只横向滚动），整份文件的字面量
 * 检查会把它误判成轨道视口失去纵向滚动。要守的从来是轨道视口那一处。
 */
describe('timeline panel overflow layout', () => {
  const tracksBlock = source.slice(
    source.indexOf("'workbench-timeline__tracks'"),
    source.indexOf('<TimelineRuler'),
  )

  it('keeps the track viewport vertically scrollable when derived rows exceed panel height', () => {
    expect(tracksBlock.length).toBeGreaterThan(0)
    expect(tracksBlock).toContain('overflow-y-auto')
    expect(tracksBlock).not.toContain('overflow-y-hidden')
    expect(source).toContain('new ResizeObserver(update)')
  })

  it('字幕行排在画面和声音上面', () => {
    const captions = source.indexOf('{showTextTrack ? <TimelineTextTrack /> : null}')
    expect(captions).toBeGreaterThan(source.indexOf('<TimelineRuler'))
    expect(captions).toBeLessThan(source.indexOf('{rowsOnScreen('))
    expect(source).toContain('{rowsOnScreen(')
  })
})

/**
 * 类级不变量（根因合同 2026-09-10-timeline-toolbar-overlay）：
 * **时间轴面板里的常驻控件必须占一行真实布局，不许当浮层盖在标尺/轨道上。**
 * 这里断的是「工具条不是 absolute + 面板给它留了行」这个结构条件本身——
 * 走查断的是真实 rect 不相交，两条一起才盖住「浮层化回来」这一类。
 */
describe('时间轴工具条 = 参与布局的头部行', () => {
  /** 横着滚的那一段；「更多」和「收起」在它后面，钉住不滚。 */
  const [scrollerBlock, tailBlock] = toolbar.slice(toolbar.indexOf('function EditingTools(')).split('workbench-timeline__controls-tail')
  const zoomBlock = toolbar.slice(toolbar.indexOf('function ZoomTools('), toolbar.indexOf('const ROW'))
  const inOrder = (text: string, order: string[]) => {
    const at = order.map((item) => text.indexOf(item))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((left, right) => left - right))
  }

  it('面板为工具条留了一行（auto）再给轨道区剩余空间', () => {
    expect(source).toContain('grid-rows-[auto_minmax(0,1fr)]')
  })

  it('工具条容器不再是绝对定位浮层', () => {
    expect(source.indexOf('<TimelineToolbar')).toBeLessThan(source.indexOf("'workbench-timeline__tracks'"))
    expect(toolbar).not.toMatch(/['" ](absolute|fixed) /)
    expect(toolbar).not.toContain('backdrop-blur')
  })

  it('放不下时整行横向滚动，不换行', () => {
    expect(scrollerBlock).toContain('overflow-x-auto')
    expect(toolbar).not.toContain('flex-wrap')
  })

  it('从左到右：撤销 重做 历史版本、分割 删除、没生成出来的那一镜、吸附、缩放、更多、收起', () => {
    inOrder(scrollerBlock + tailBlock, ['item="undo"', 'item="redo"', 'item="versions"', 'item="split"', 'item="delete"', '<ShotSlot', 'item="snap"', '<ZoomTools', 'data-toolbar-item="more"', 'data-timeline-collapse'])
    inOrder(zoomBlock, ['item="zoom-out"', '<DesignSlider', 'item="zoom-in"', 'item="fit"'])
  })

  /**
   * 2026-09-13 真机反馈「不小心点了下面的时间轴收不回去了」的结构条件
   * （合同 2026-09-15-generation-shell-bottom-band）：收起入口是**面板级动作**，
   * 必须钉在不滚动的行尾槽里，而且带可见动作词——09-13 的截图里它就在行尾、
   * 是一颗无文字的 chevron，用户仍然报「收不回去」。
   */
  it('收起入口钉在行尾固定槽里，不在横向滚动区内', () => {
    expect(tailBlock).toContain('data-timeline-collapse="true"')
    expect(scrollerBlock).not.toContain('data-timeline-collapse')
    expect(tailBlock).toContain('flex-none')
    expect(tailBlock).not.toContain('overflow-x-auto')
  })

  it('收起钮带可见动作词 + 折叠图形，hover 名字仍是长句', () => {
    expect(tailBlock).toContain('IconChevronDown')
    expect(tailBlock).toContain("label={t('timelineEditor.collapse')}")
    expect(tailBlock).toContain("hint={t('timelineEditor.collapsePanel')}")
    const named = toolbar.slice(toolbar.indexOf('function NamedTool('), toolbar.indexOf('function ZoomTools('))
    expect(named).toContain('{label}</span>')
    expect(named).toContain('aria-label={hint ?? label}')
  })

  it('onCollapse 真的被用上了（不再是下划线弃用形参）', () => {
    expect(source).not.toContain('_onCollapse')
    expect(source).toContain('onCollapse={onCollapse}')
    expect(tailBlock).toContain('onClick={onCollapse}')
  })
})

describe('面板高度下限 = 只剩头部行', () => {
  it('下限比一条轨道更矮，且等于「宿主顶缝 + 顶边线 + 工具条行 + 底下留的空」', () => {
    // 8(GenerationWorkspace pt-2) + 1(border-t) + 40(工具条) + 8(pb-2)
    expect(TIMELINE_PANEL_MIN).toBe(57)
    expect(TIMELINE_PANEL_MIN).toBeLessThan(140)
  })

  /**
   * 没拖过就贴着内容：每一行都看得见、下面不空。这里的数字独立重算，不 import 那几个常量。
   * 工具条、标尺、横向滚动条和上下的空一直在，加一行内容只加这一行的高和 2 的行距。
   */
  const around = 8 + 1 + 40 + 24 + 4 + 6 + 8
  const [imageRow, videoRow, audioRow] = [44, 84, 44]
  const track = (id: string, type: 'visual' | 'audio', filled: boolean) => ({ id, type, label: '', clips: filled ? [{} as TimelineClip] : [] }) as TimelineTrack
  const height = (image: boolean, video: boolean, audio: boolean, timelinePanelHeight: number | null = null) => generationTimelineHeight({
    timelinePanelHeight,
    timeline: { tracks: [track('imageTrack', 'visual', image), track('videoTrack', 'visual', video), track('audioTrack', 'audio', audio)] },
  })

  it('没拖过：有几行就多高，空的轨不占；一段都没有按一行画面算，放进第一镜面板不跳', () => {
    expect(height(false, true, false)).toBe(around + videoRow)
    expect(height(true, true, false)).toBe(around + imageRow + 2 + videoRow)
    expect(height(true, true, true)).toBe(around + imageRow + 2 + videoRow + 2 + audioRow)
    expect([height(false, true, false), height(true, true, false), height(true, true, true)]).toEqual([175, 221, 267])
    expect(height(false, false, false)).toBe(height(false, true, false))
  })

  it('拖过就照拖的来，内容多了少了都不动；再高也不过上限', () => {
    expect(height(true, true, true, 120)).toBe(120)
    expect(height(false, false, false, 120)).toBe(120)
    expect(height(true, true, true)).toBeLessThanOrEqual(TIMELINE_PANEL_MAX)
  })

  it('拖到的高度守住上下限；算不出来的数当没拖过', () => {
    expect(clampTimelinePanelHeight(1)).toBe(TIMELINE_PANEL_MIN)
    expect(clampTimelinePanelHeight(9999)).toBe(TIMELINE_PANEL_MAX)
    expect(clampTimelinePanelHeight(Number.NaN)).toBeNull()
  })
})

describe('收起状态记在本机偏好里', () => {
  // vitest 跑在 node 环境（vitest.config.ts:17），没有 localStorage。装一个最小内存实现——
  // 被测的是「偏好读写是否闭环」，不是浏览器实现本身。
  beforeEach(() => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, String(value)) },
        removeItem: (key: string) => { store.delete(key) },
        clear: () => { store.clear() },
        key: () => null,
        length: 0,
      },
    })
  })

  it('没存过时用默认值（收起）', () => {
    expect(readDockCollapsed('timelinePanel')).toBe(dockCollapsedByDefault('timelinePanel'))
  })

  it('写过之后读得回来（展开 / 收起两个方向都要）', () => {
    writeDockCollapsed('timelinePanel', false)
    expect(readDockCollapsed('timelinePanel')).toBe(false)
    writeDockCollapsed('timelinePanel', true)
    expect(readDockCollapsed('timelinePanel')).toBe(true)
  })

  it('store 的 setter 顺手落盘，不只改内存', () => {
    useWorkbenchStore.getState().setTimelinePanelCollapsed(false)
    expect(readDockCollapsed('timelinePanel')).toBe(false)
    useWorkbenchStore.getState().setTimelinePanelCollapsed(true)
    expect(readDockCollapsed('timelinePanel')).toBe(true)
  })
})
