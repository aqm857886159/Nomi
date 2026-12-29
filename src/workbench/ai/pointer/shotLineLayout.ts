/** 一行最矮 24（再矮字挨着字）、平常最高 40；一列放得下就一列，放不下分两列。清单全摊开，不折。 */
const ROW_MIN = 24
const ROW_MAX = 40
/** 发出去以后花钱条让出来的地方给行长高，好看清出来的画面：每行够 56 才换成高的排法，最高 72。 */
const BIG_MIN = 56
const BIG_MAX = 72
/** 面板窄到这个宽就先保一列：前面那句话可以滚上去。 */
const NARROW = 340

export type ShotLineLayout = Readonly<{ columns: 1 | 2; rowHeight: number; big: boolean }>

export function shotLineLayout({ count, width, room, roomAlone, sent }: Readonly<{
  count: number
  width: number
  /** 前面那句话也留在屏幕里时，清单能用多高。 */
  room: number
  /** 只留清单时能用多高。 */
  roomAlone: number
  sent: boolean
}>): ShotLineLayout {
  const oneColumn = (width < NARROW ? roomAlone : room) / count >= ROW_MIN
  const rows = oneColumn ? count : Math.ceil(count / 2)
  const height = (room / rows < ROW_MIN ? roomAlone : room) / rows
  const big = sent && oneColumn && height >= BIG_MIN
  return {
    columns: oneColumn ? 1 : 2,
    rowHeight: Math.floor(big ? Math.min(BIG_MAX, height) : Math.max(ROW_MIN, Math.min(ROW_MAX, height))),
    big,
  }
}
