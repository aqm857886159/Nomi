// 预览舞台尺寸计算(纯函数,从 TimelinePreview 拆出——巨壳门岗:该组件已达 800 行硬上限)。
// 按容器尺寸 + 画幅比例 contain 适配出舞台像素宽高,带最大宽度上限。
// 播放和画幅那两组按钮放哪也在这里定：竖片两边空着，就放在两个角上，片子不用让高度；放不下才落到片子下面，一排站不开自己换行。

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

/** 两个角上各要这么宽，按钮才不压画面；右下角站着纸人头时再宽一点。 */
const CORNER_WIDTH = 200
const CORNER_HEAD_WIDTH = 48
/** 片子那张卡窄于这个数，按钮里的字收成图标，也不上角。 */
export const PREVIEW_ROOMY_CARD = 692
/** 按钮落到下面一排大约要让出的高，只拿来比哪种摆法画面大；真让多少由那一排自己多高决定。 */
const ROW_HEIGHT = 72

type Size = { width: number; height: number }

/** 按钮站两个角，还是落到片子下面。画面在哪一块里摆（`room`）由页面量，按钮在下面时那一块已经不含按钮。 */
export function placePreviewStage(params: { card: Size; room: Size; headInCorner: boolean; ratio: Size }): { controls: 'corner' | 'below'; stage: Size } {
  const { card, room, headInCorner, ratio } = params
  const fit = (width: number, height: number) => fitPreviewStageSize({ containerWidth: width, containerHeight: height, ratioWidth: ratio.width, ratioHeight: ratio.height })
  const sides = (CORNER_WIDTH + (headInCorner ? CORNER_HEAD_WIDTH : 0)) * 2
  // 角上的画面矮不过一成就放角上。
  const corner = card.width >= PREVIEW_ROOMY_CARD && fit(card.width - sides, card.height).height >= fit(card.width, card.height - ROW_HEIGHT).height * 0.9
  return corner ? { controls: 'corner', stage: fit(card.width - sides, room.height) } : { controls: 'below', stage: fit(room.width, room.height) }
}
