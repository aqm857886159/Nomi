/**
 * 引导旅途的 beat 定义（纯数据，单一编排真相源）。
 *
 * 旅途 = 首页主动点「60 秒看 Nomi 怎么出片」后，用**预置数据回放**整条流水线：
 *   创作打字 → AI 拆分镜 → 落画布 → 画布工具(定妆/3D站位/运镜) → 预览字幕 → 导出。
 *
 * 节奏 = 半自动：`cinematic` beat 自动播（看的环节），`spotlight` beat 停下等用户点「下一步」
 * （讲工具的环节）。控制器（JourneyTourController）按这张表逐 beat 驱动，把 beat id 映射到
 * 具体副作用（切模式 / 打字 / 灌画布 / 聚光）。
 */
import type { WorkspaceMode } from '../workbenchStore'

export type TourBeatId =
  | 'write'
  | 'split'
  | 'canvas'
  | 'character'
  | 'staging'
  | 'trajectory'
  | 'generate'
  | 'captions'
  | 'export'

type TourBeatKind = 'cinematic' | 'spotlight'

export type TourBeat = {
  id: TourBeatId
  /** 这一步落在哪个工作区；控制器在跑该 beat 前确保切到此模式。 */
  mode: WorkspaceMode
  kind: TourBeatKind
  /**
   * spotlight 目标选择器（按序取第一个命中且可见的）；cinematic 不需要。
   * 目标用 `[data-tour-target="…"]`：画布节点在 demoProject 建节点时打，按钮写在按钮上。别认叫法，改个字就指空了。
   */
  selectors?: string[]
}

export const TOUR_BEATS: TourBeat[] = [
  {
    id: 'write',
    mode: 'creation',
    kind: 'cinematic',
  },
  {
    id: 'split',
    mode: 'creation',
    kind: 'cinematic',
  },
  {
    id: 'canvas',
    mode: 'generation',
    kind: 'cinematic',
  },
  {
    id: 'character',
    mode: 'generation',
    kind: 'spotlight',
    selectors: ['[data-tour-target="character"]', '.generation-canvas-v2-node'],
  },
  {
    id: 'staging',
    mode: 'generation',
    kind: 'spotlight',
    selectors: ['[data-tour-target~="staging"]', '.generation-canvas-v2-node'],
  },
  {
    id: 'trajectory',
    mode: 'generation',
    kind: 'spotlight',
    selectors: ['[data-tour-target~="trajectory"]', '.generation-canvas-v2-node'],
  },
  {
    id: 'generate',
    mode: 'generation',
    kind: 'spotlight',
    selectors: [
      '[data-tour-target="character"] [aria-label="生成素材"]',
      '[data-tour-target="character"] [aria-label="Generate asset"]',
      '.generation-canvas-v2-node [aria-label="生成素材"]',
      '.generation-canvas-v2-node [aria-label="Generate asset"]',
      '[data-tour-target="character"]',
    ],
  },
  {
    id: 'captions',
    mode: 'preview',
    kind: 'spotlight',
    selectors: ['[data-tour-target="captions"]', '[data-preview-controls] [data-overflow-trigger]'],
  },
  {
    id: 'export',
    mode: 'preview',
    kind: 'spotlight',
    selectors: ['.workbench-preview-player__export-button', '[data-shell-export]'],
  },
]

/** spotlight（讲解）步数，用于气泡进度标「讲解 n/N」。 */
export const TOUR_TEACH_TOTAL = TOUR_BEATS.filter((b) => b.kind === 'spotlight').length
