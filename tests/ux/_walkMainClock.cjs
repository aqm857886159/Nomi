// 主进程走查时钟：只由要越过 5 分钟计时的免费走查（generation-away-and-back）经 mainRequire 在 App 主入口前注入；
// 不进产品构建，付费入口不装。
// 为什么有它：「生成到一半离开 5 分钟再回来」要让主进程和渲染进程都真的过完 5 分钟；真等 301 秒会把走查推到时限边上。
// 假时钟平时跟真实时间一起走，离开那一段由走查一秒一秒往前拨，主进程里的 Date 和定时器看到的时间流逝和真等一样。
// 只假 Date 和四个定时器函数：nextTick、queueMicrotask、setImmediate、performance、hrtime 保持原生，IPC 与 Playwright 自己的计时不受影响。
const FakeTimers = module.require('@sinonjs/fake-timers')

const RealDate = Date
const realSetInterval = setInterval

const clock = FakeTimers.install({
  now: RealDate.now(),
  toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
})
// 跟着真实时间走：每次按真实流逝的毫秒数拨。库自带的 shouldAdvanceTime 每次固定拨 20ms，
// 主进程忙时回调晚到就少拨，试跑里一分多钟落后真实时间 8 秒（主进程的 2 秒重试等成更久，Date 也和文件时间对不上）。
let lastRealNow = RealDate.now()
realSetInterval(() => {
  const realNow = RealDate.now()
  clock.tick(realNow - lastRealNow)
  lastRealNow = realNow
}, 20).unref()

globalThis.__nomiWalkClock = {
  /** 往前拨 ms，期间到点的定时器按先后触发。 */
  async advance(ms) {
    await clock.tickAsync(ms)
  },
  /** 此刻还挂着的定时器：还差多久到点、周期（一次性为 null）、回调开头一段源码。离开那一刻主进程挂着什么计时，写进走查报告。 */
  pendingTimers: () => [...clock.timers?.values() ?? []]
    .map((timer) => ({ remainingMs: timer.callAt - clock.now, intervalMs: timer.interval ?? null, source: String(timer.func).replace(/\s+/g, ' ').slice(0, 160) }))
    .sort((a, b) => (b.intervalMs ?? b.remainingMs) - (a.intervalMs ?? a.remainingMs)),
}
