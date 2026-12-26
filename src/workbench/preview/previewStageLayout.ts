// 预览舞台尺寸计算(纯函数,从 TimelinePreview 拆出——巨壳门岗:该组件已达 800 行硬上限)。
// 按容器尺寸 + 画幅比例 contain 适配出舞台像素宽高,带最大宽度上限。
// 播放和画幅那两组按钮放哪也在这里定：竖片两边空着，就放在两个角上，片子不用让高度；放不下才落到片子下面一排，一排也放不下就叠成两排。

const PREVIEW_MAX_STAGE_WIDTH = 1040

export function fitPreviewStageSize(params: {
  containerWidth: number
  containerHeight: number
  ratioWidth: number
  ratioHeight: number
  maxWidth?: number
}): { width: number; height: number } {
  const containerWidth = Math.max(0, Number(params.containerWidth) || 0)
  const containerHeight = Math.max(0, Number(params.containerHeight) || 0)
  const ratioWidth = Math.max(1, Number(params.ratioWidth) || 1)
  const ratioHeight = Math.max(1, Number(params.ratioHeight) || 1)
  const maxWidth = Math.max(1, Number(params.maxWidth) || PREVIEW_MAX_STAGE_WIDTH)
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { width: 0, height: 0 }
  }

  const ratio = ratioWidth / ratioHeight
  let width = Math.min(containerWidth, maxWidth, containerHeight * ratio)
  let height = width / ratio
  if (height > containerHeight) {
    height = containerHeight
    width = height * ratio
  }
  return {
    width: Math.max(1, Math.floor(width)),
    height: Math.max(1, Math.floor(height)),
  }
}

const STAGE_MARGIN = 12
/** 两个角上各要这么宽，按钮才不压画面。 */
const CORNER_WIDTH = 200
/** 按钮落到片子下面那一排，要占的高度。 */
const CONTROLS_BELOW_HEIGHT = 84
/** 叠成两排要占的高度。 */
const CONTROLS_STACKED_HEIGHT = 116
/** 两组按钮站一排要这么宽；右下角站着纸人头时还要让开它。 */
const ONE_ROW_MIN_CARD = 384
const CORNER_HEAD_WIDTH = 48
/** 片子那张卡窄于这个数，两边放不下按钮。 */
const CORNER_MIN_CARD = 692

export type PreviewControlsPlace = 'corner' | 'below' | 'stacked'

/** 这张卡这么大、这种画幅：画面多大，按钮在角上还是在下面。角上的画面矮不过一成就放角上。 */
export function placePreviewStage(card: { width: number; height: number; headInCorner: boolean }, ratio: { width: number; height: number }): { controls: PreviewControlsPlace; stage: { width: number; height: number } } {
  const fit = (containerWidth: number, containerHeight: number) => fitPreviewStageSize({ containerWidth, containerHeight, ratioWidth: ratio.width, ratioHeight: ratio.height })
  const controls = card.width < ONE_ROW_MIN_CARD + (card.headInCorner ? CORNER_HEAD_WIDTH : 0) ? 'stacked' : 'below'
  const below = fit(card.width - STAGE_MARGIN * 2, card.height - STAGE_MARGIN * 2 - (controls === 'stacked' ? CONTROLS_STACKED_HEIGHT : CONTROLS_BELOW_HEIGHT))
  const corner = fit(card.width - CORNER_WIDTH * 2, card.height - STAGE_MARGIN * 2)
  return card.width >= CORNER_MIN_CARD && corner.height >= below.height * 0.9 ? { controls: 'corner', stage: corner } : { controls, stage: below }
}
