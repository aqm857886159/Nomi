// 走查仪表：把产品里「十分钟」的定时压成两秒，别的定时一概不动。只由走查经 launchNomiApp 的 mainRequire 装进主进程，不进产品构建。
// 真等十分钟的那一遍不装它（paused-feature.walk.mjs --real-clock）。
const TEN_MINUTES = 10 * 60 * 1000
const original = globalThis.setTimeout
globalThis.setTimeout = Object.assign((fn, ms, ...rest) => original(fn, ms === TEN_MINUTES ? 2_000 : ms, ...rest), original)
