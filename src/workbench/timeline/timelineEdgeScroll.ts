import { visibleLanes } from './timelineViewport'

// 手里按着东西靠近时间轴的边，自己往那边滚：越近越快。拖片段、裁边、拖播放头、框选，和从别处拿进来的，都从这里走。
// 滚了多少也由这里算进「一共走了多远」，手势只管照它摆东西，不用各自补滚动。

/** 离左右边这么近开始滚；离上下边近得多，免得一拖就上下跑。 */
const REACH = { x: 100, y: 24 } as const
/** 贴着边、或拖出了边，每秒滚多少像素。 */
const FASTEST = 900
/** 挪了这么多才认得出他往哪边走。按下时手就在边上的，往回拖不能反着滚。 */
const HEADING = 3

/** 在 at 这个位置每秒往哪边滚多少。窄的时候两边各让出一半给中间。 */
export function edgeSpeed(at: number, start: number, end: number, reach: number): number {
  const near = Math.min(reach, (end - start) / 4)
  if (near <= 0) return 0
  const over = at < start + near ? at - (start + near) : at > end - near ? at - (end - near) : 0
  return Math.max(-1, Math.min(1, over / near)) * FASTEST
}

type Point = { clientX: number; clientY: number }
export type EdgeScroll = {
  /** 指针到了哪。 */
  move: (point: Point) => void
  /** 从按下到现在，手底下那一点在时间轴上走了多远：指针走的，加上滚过去的。 */
  travelled: () => { x: number; y: number }
  stop: () => void
}

/** 滚过以后叫一声 onScroll，手里的东西照新位置再摆一次。滚轮滚的也算。 */
export function followEdges(scroller: HTMLElement | null, from: Point, onScroll: () => void): EdgeScroll {
  const pressed = { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 }
  // 滚动位置只收整像素：不满一个像素的先攒着，慢慢滚的时候才滚得动。
  const rest = { x: 0, y: 0 }
  let at = from, frame = 0, last = 0
  const speed = () => {
    if (!scroller) return { x: 0, y: 0 }
    const lanes = visibleLanes(scroller)
    const towards = (moved: number, value: number) => Math.abs(moved) > HEADING && Math.sign(moved) === Math.sign(value) ? value : 0
    return {
      x: towards(at.clientX - from.clientX, edgeSpeed(at.clientX, lanes.left, lanes.right, REACH.x)),
      y: scroller.scrollHeight > scroller.clientHeight ? towards(at.clientY - from.clientY, edgeSpeed(at.clientY, lanes.top, lanes.bottom, REACH.y)) : 0,
    }
  }
  // 一直转到手离开边上为止：到头了也不停，他拖出来的那一截会让时间轴接着变长。
  const step = (now: number) => {
    const { x, y } = speed()
    frame = x || y ? requestAnimationFrame(step) : 0
    const seconds = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60)
    last = frame ? now : 0
    const pixels = (axis: 'x' | 'y', by: number) => { rest[axis] += by * seconds; const whole = Math.trunc(rest[axis]); rest[axis] -= whole; return whole }
    if (x) scroller!.scrollLeft += pixels('x', x)
    if (y) scroller!.scrollTop += pixels('y', y)
  }
  scroller?.addEventListener('scroll', onScroll)
  return {
    move(point) {
      at = point
      const { x, y } = speed()
      if ((x || y) && !frame) { last = 0; frame = requestAnimationFrame(step) }
    },
    travelled: () => ({ x: at.clientX - from.clientX + (scroller?.scrollLeft ?? 0) - pressed.left, y: at.clientY - from.clientY + (scroller?.scrollTop ?? 0) - pressed.top }),
    stop() {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      scroller?.removeEventListener('scroll', onScroll)
    },
  }
}
