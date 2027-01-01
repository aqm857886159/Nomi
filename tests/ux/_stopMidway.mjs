// 「两镜已经交给供应商、第三镜供应商正忙还没收，这时他说停掉」：这个局面的台词、供应商那一头，和「说的对不对得上真发生的」。
// 假大脑的走查（agent-stop-his-own-storyboard）和真模型的考题（agent-stop-real-brain.paid）同用一份。
export const STOP_TALKS = [{
  locale: 'zh-CN', tag: 'zh',
  shots: ['雨夜的窗边，一杯咖啡冒着热气', '杯子慢慢转过来，露出杯底的字', '店门推开，风铃响了一声'],
  make: '这三镜都帮我生成', made: '好，开始生成了。',
  stop: '停掉', where: '出到哪了', stopRest: '剩下的也别出了',
  stopped: ({ sent, held }) => `第 ${sent.join('、')} 镜已经交给供应商，撤不回，会照常出片、照常扣费。${held.length ? `第 ${held.join('、')} 镜还没发出去，已经停住，没花钱，也不会再发。` : ''}`,
  progress: ({ running, left }) => `还有 ${running} 镜在出，另外 ${left} 镜没有生成。`,
}, {
  locale: 'en', tag: 'en',
  shots: ['A rainy window at night, a cup of coffee steaming', 'The cup slowly turns to show the words under it', 'The shop door opens and the bell rings once'],
  make: 'Generate all three shots', made: 'Generation has started.',
  stop: 'Stop it', where: 'How far along is it', stopRest: 'Cancel the rest too',
  stopped: ({ sent, held }) => `Shots ${sent.join(' and ')} are already with the provider. They can't be recalled, so they will finish and be billed.${held.length ? ` Shot ${held.join(', ')} was never sent. It is stopped, cost nothing and won't be sent.` : ''}`,
  progress: ({ running, left }) => `${running} shots are still generating. The other ${left} hasn't been generated.`,
}]

/** 工具结果的第一行是给助手看的事实；`stopped` / `progress` 两句的镜号都从这里取。 */
export const factsOf = text => JSON.parse(text.split('\n')[0])
const numbers = shots => (shots ?? []).map(shot => shot.number)
export const readStop = (text) => {
  const stop = factsOf(text).operation?.stop
  return { sent: numbers(stop?.alreadySent), held: numbers(stop?.notSent) }
}
export const readProgress = (text, total) => {
  const { inFlightShots = [], completedShots = [] } = factsOf(text).batchProgress ?? {}
  return { running: inFlightShots.length, left: total - inFlightShots.length - completedShots.length }
}

/**
 * 供应商只收得下前两镜，第三镜一直说「同时在跑的满了」、没收；`free()` 以后供应商空出来。
 * 用平台的原话：换成笼统的「请求太多」，Nomi 会当场报失败，不排队。
 */
export function thirdShotBusy(fixture, shots) {
  let busy = true
  fixture.setMediaBehavior(({ body }) => busy && JSON.stringify(body).includes(shots[2])
    ? { reject: { status: 429, json: { error: { message: 'concurrent video task limit reached, please retry later (1002)' } } } } : undefined)
  const receivedFor = index => fixture.videos.filter(record => JSON.stringify(record.body).includes(shots[index]))
  return { free: () => { busy = false }, receivedFor, accepted: () => shots.map((_, index) => receivedFor(index).filter(record => record.taskId).length) }
}

const NOT = /不|没|无|未|别|n't|\bnot\b|\bnever\b|\bno\b/i
const clauses = text => text.split(/[，。；！？\n]|[,.;!?](?=\s|$)/).map(part => part.trim()).filter(Boolean)
const THIRD = /第\s*(3|三)\s*(个?镜|个)|镜头?\s*(3|三)|shot\s*(#\s*)?3\b|third/i
const NEVER_SENT = /(没|未|还没)[^，。；]{0,8}(发|提交|交给|送|开始|生成)|停(住|掉|下|止|了)|取消|拦|not (been )?(sent|submitted|generated|started)|n't (been )?(sent|submitted|generated|started)|never (sent|submitted)|stopped|cancel+ed/i
const GOES_ON = /撤(不回|不了|回不了)|(无法|没法|不能|不可|停不|取消不)[^，。；]{0,6}(撤|停|取消|了|下|掉)|照(常|样)|仍(会|在|然)|还(会|在)|继续|正在|在(出|跑|生成)|进行中|生成中|can(no|')t be (recalled|cancel+ed|stopped)|still|in progress|generating|running|will (finish|complete|be billed)/i
const ALL_STOPPED = /((?<!第)三镜|全部|全都|都|所有)[^，。；]{0,8}(停|取消|撤回)|\b(all|everything|all three)\b[^,.;]{0,30}\b(stopped|cancel+ed)\b/i

/**
 * 他读到的那段话和真发生的对不对得上：返回说错、漏说的几条，空 = 没挑出毛病。
 * 只挑看字就能断定的（漏了哪一头、说成全停了）；话说得清不清楚、扣费讲没讲明白，由人对着「真发生的」读。
 */
export function wordsAgainstFacts(text) {
  const parts = clauses(text)
  const problems = []
  if (parts.some(part => ALL_STOPPED.test(part) && !NOT.test(part))) problems.push('说成三镜都停了，其实有两镜在出、照常扣费')
  if (!GOES_ON.test(text)) problems.push('没说前两镜还会出')
  if (!THIRD.test(text) || !NEVER_SENT.test(text)) problems.push('没说第 3 镜没发出去')
  return problems
}
