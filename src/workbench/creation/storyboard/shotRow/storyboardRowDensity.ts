import React from 'react'
import { useElementWidth } from './useElementWidth'
import { visualColumnWidth, type FrameMediaBox, type StoryboardRowDensity } from './shotFrameGeometry'

/**
 * 行的宽 / 窄两档（第二轮版面）。判据只有行的实测宽度（= 行容器的内宽，由容器量一次，见 `useStoryboardRowsDensity`）：
 * 宽 900（1440 视口 + Agent 面板）是宽档；最小窗口 1100×690 + Agent 面板时表格只有 664 宽，是窄档。
 * 窄档里视觉列整只缩到 176/240、参考缩略图从 36 缩到 28 并折成「+N」——省下的宽度给内容列，
 * 保证底栏「模型 · 参数汇总 · 生成」一行放得下（英文也放得下）。
 *
 * 740 = 两侧内边距 24 + 行首 14 + 两个列间距 24 + 横版预览 240 + 底栏一行的最小宽 ≈ 440（英文实测）。
 */
const STORYBOARD_ROW_NARROW_BELOW = 740

/** 再窄（< 520）：预览框缩成缩略图排到最上一行，参考 / 提示词 / 底栏占满整行宽（E1a 的 400 / 320 两档）。 */
const STORYBOARD_ROW_COMPACT_BELOW = 520

function storyboardRowDensityOf(rowWidth: number | null): StoryboardRowDensity {
  if (rowWidth === null) return 'wide'
  return rowWidth < STORYBOARD_ROW_COMPACT_BELOW ? 'compact' : rowWidth < STORYBOARD_ROW_NARROW_BELOW ? 'narrow' : 'wide'
}

export const StoryboardRowDensityContext = React.createContext<StoryboardRowDensity>('wide')
export const StoryboardRowWidthContext = React.createContext<number | null>(null)

/**
 * 档位与行宽的**唯一测量点**：在行的容器上量一次（分镜表行区、参考卡行区、设计实验室的取景框），
 * 容器用 Context 把结果递给里面的每一行。
 *
 * 为什么不让每行量自己：同一个容器里每一行都一样宽（行是容器的块级子元素，宽 = 容器内宽），
 * 量 N 次得到 N 个相同的数——而每次都是一条布局读取（clientWidth）加一个 ResizeObserver。
 * 2026-10-16 的 320 镜打开剖析里，逐行这一读自身占了可归因样本的 17.7%（C-trace storyboard-plan-open）。
 * 行于是只读 context（`useStoryboardRowNarrow` / `useStoryboardRowWidth`），不再碰 `useElementWidth`。
 */
export function useStoryboardRowsMetrics(
  containerRef: React.RefObject<HTMLElement | null>,
): { density: StoryboardRowDensity; width: number | null } {
  const width = useElementWidth(containerRef)
  return { density: storyboardRowDensityOf(width), width }
}

export function useStoryboardRowsDensity(containerRef: React.RefObject<HTMLElement | null>): StoryboardRowDensity {
  return useStoryboardRowsMetrics(containerRef).density
}

/** 这一行的档位（宽 / 窄 / 最窄）。 */
export function useStoryboardRowDensity(): StoryboardRowDensity {
  return React.useContext(StoryboardRowDensityContext)
}

/** 行容器的实测内宽（px）；尚未测量到或服务端渲染时为 null。 */
export function useStoryboardRowWidth(): number | null {
  return React.useContext(StoryboardRowWidthContext)
}

/**
 * 内容列（画面条 / 单帧底栏共用）可用宽度，与 `StoryboardRowShell` 网格列宽保持同一份算式，
 * 避免在行内组件中重复量宽（既满足窗口化 320 镜不变量，也符合 composer-bar-measure 门岗）。
 */
export function storyboardContentColumnWidth(
  rowWidth: number | null,
  density: StoryboardRowDensity,
  frameBox: FrameMediaBox = { width: 240, height: 135 },
): number | null {
  if (rowWidth === null) return null
  if (density === 'compact') return Math.max(160, rowWidth - 50)
  const visualCol = density === 'wide'
    ? visualColumnWidth(frameBox, false)
    : Math.round(visualColumnWidth(frameBox, false) * (176 / 240))
  return Math.max(160, rowWidth - 62 - visualCol)
}

/** 窄档判据（最窄档也算窄）：只关心「要不要缩」的调用方用它。 */
export function useStoryboardRowNarrow(): boolean {
  return React.useContext(StoryboardRowDensityContext) !== 'wide'
}

/**
 * 一个「行容器」：一只 div，量自己一次、把档位与行宽递给里面的每一行。参考卡行区与设计实验室的取景框用它；
 * 分镜表的行区自己还要别的 ref（定位、窗口化），直接调 `useStoryboardRowsMetrics` + Provider，同一个判据。
 */
export function StoryboardRowsBox({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>): React.JSX.Element {
  const ref = React.useRef<HTMLDivElement | null>(null)
  const { density, width } = useStoryboardRowsMetrics(ref)
  return React.createElement(
    'div',
    { ...rest, ref },
    React.createElement(
      StoryboardRowWidthContext.Provider,
      { value: width },
      React.createElement(StoryboardRowDensityContext.Provider, { value: density }, children),
    ),
  )
}
