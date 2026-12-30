// 走查仪表：把取停用名单的那个十分钟定时（update/autoCheck 排的）压成两秒，别的定时一概不动（发给服务商的请求也正好是等十分钟，压了它就成了没等到结果）。
// 只由走查经 launchNomiApp 的 mainRequire 装进主进程，不进产品构建。真等十分钟的那一遍不装它（paused-feature.walk.mjs --real-clock）。
const TEN_MINUTES = 10 * 60 * 1000
const original = globalThis.setTimeout
const fromList = () => new Error().stack.includes('autoCheck')
globalThis.setTimeout = Object.assign((fn, ms, ...rest) => original(fn, ms === TEN_MINUTES && fromList() ? 2_000 : ms, ...rest), original)
