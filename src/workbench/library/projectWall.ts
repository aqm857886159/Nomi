import React from 'react'
import type { LocalProjectSummary } from './localProjectStore'

/** 比这还扁、还窄的画面从中间裁一点，不然一张就占掉一整排，或者窄到名字放不下。 */
const WIDEST = 2.4
const NARROWEST = 0.5
/** 没画面的卡片是一页竖着的稿纸。 */
const PAGE = 3 / 4
/** 画面到之前先按最常见的横片占位。 */
const UNMEASURED = 16 / 9

/** 项目库的卡片墙：一排拉满、同一排一样高，每张的宽跟着自己的画幅走；最后一排不拉。 */
export const PROJECT_WALL_CLASS = "flex shrink-0 flex-wrap items-start gap-x-5 gap-y-7 after:flex-[999_1_0px] after:content-['']"
/** 墙上的一张：`--r` 是宽高比，200px 是一排的基准高。 */
export const PROJECT_WALL_ITEM_CLASS = 'min-w-0 flex-[var(--r)_1_calc(var(--r)*200px)]'

export type OnCoverMeasured = (width: number, height: number) => void

/** 卡片的宽高比。画面到了就以它真实的为准：记下来的那份可能没有，也可能是换过画面之前的。 */
export function useProjectCoverRatio(project: LocalProjectSummary): { ratio: number; onMeasured: OnCoverMeasured } {
  const source = project.thumbnail || project.coverVideoUrl || ''
  const [measured, setMeasured] = React.useState({ source: '', ratio: 0 })
  const known = measured.source === source && measured.ratio ? measured.ratio : project.coverAspectRatio
  const ratio = source ? Math.min(WIDEST, Math.max(NARROWEST, known ?? UNMEASURED)) : PAGE
  const onMeasured: OnCoverMeasured = (width, height) => {
    const actual = width / height
    if (Number.isFinite(actual) && actual > 0 && Math.abs(actual - (known ?? 0)) > 0.01) setMeasured({ source, ratio: actual })
  }
  return { ratio, onMeasured }
}
