#!/usr/bin/env node
// 真实用户任务：他自己新建一份分镜、写了三镜，让助手生成。两镜已经交给供应商、第三镜供应商正忙还没收，
// 这时他说「停掉」，再问「出到哪了」。
//
// 停之前这样坏过：助手说「取消了」，两镜照跑照扣，正忙的那一镜过几秒又发出去一次；
// 自己新建的分镜更是一句「没有这份任务」。所以这里核三样，不核助手说得好不好听：
//   ① 助手手里拿到的话：第 1、2 镜撤不回、第 3 镜没发；
//   ② 供应商真收到几笔：停掉以后供应商空出来了，第 3 镜也一次都没再发；
//   ③ 画布：撤不回的两镜照样落回自己那张卡，停住的那一镜还是空卡、能再点生成。
// 「停止任务」那张确认卡只在还有停得住的时候弹：第一次弹、他点确认；两镜都撤不回以后再说停，不弹。
//
// 供应商和助手的大脑都是本机假的，零额度。大脑说的那句话由剧本写，里面的镜号取自宿主真给它的结果。
// 中英各走一遍，各一个新项目。
// Run: pnpm run build && node tests/ux/agent-stop-his-own-storyboard.walk.mjs
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import { writeHisOwnStoryboard } from './_hisOwnStoryboard.mjs'
import { backToLibrary, setAppLanguage } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { APPROVAL_CARD, ASSISTANT_MESSAGE, CANVAS_PANEL, COMPOSER, approvePendingIntervention, createRuntimeWalk, sendCanvas } from './agent-runtime-walk-support.mjs'
import { scriptTurn, toolResultText } from './full-walk/brain.mjs'

const LANGUAGES = [{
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
const factsOf = text => JSON.parse(text.split('\n')[0])
const numbers = shots => (shots ?? []).map(shot => shot.number)

const walk = await createRuntimeWalk('agent-stop-his-own-storyboard', { generationProvider: 'apimart' })
let failure

async function stopMidway(win, words) {
  const { tag, shots } = words
  const { projectId } = await walk.newProject()
  const { cardOf } = await writeHisOwnStoryboard(win, projectId, shots)
  const cards = await Promise.all(shots.map((_, index) => cardOf(index)))

  const answered = async (text, message) => {
    await expect(win.locator(`${CANVAS_PANEL} ${ASSISTANT_MESSAGE}`).last(), `${tag}：${message}`).toContainText(text)
    await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER}`), `${tag}：这一轮说完了`).not.toHaveAttribute('data-mode', 'running')
  }

  // 供应商只收得下前两镜，第三镜一直说「同时在跑的满了」、没收。用平台的原话：换成笼统的「请求太多」，Nomi 会当场报失败，不排队。
  let busy = true
  walk.fixture.setMediaBehavior(({ body }) => busy && JSON.stringify(body).includes(shots[2])
    ? { reject: { status: 429, json: { error: { message: 'concurrent video task limit reached, please retry later (1002)' } } } } : undefined)
  const receivedFor = index => walk.fixture.videos.filter(record => JSON.stringify(record.body).includes(shots[index]))

  // ── 点头生成 ──
  const made = scriptTurn(walk.fixture, { label: `${tag}-make`, marker: words.make, steps: [
    { name: 'generate', args: { shotIds: cards.map(card => card.id) } }, { text: words.made },
  ] })
  await sendCanvas(win, words.make)
  await clickOrFail(win.locator('[data-spend-confirm-dialog] [data-spend-confirm-action="confirm"]').first(), `${tag}：报价卡上点生成`)
  const { previous: approved } = await made.done
  const task = factsOf(approved).taskRef
  expect(task?.domain, `${tag}：生成的结果里有任务号`).toBe('generation')
  await expect.poll(() => shots.map((_, index) => receivedFor(index).filter(record => record.taskId).length),
    { timeout: stationTimeout({ operations: 6 }), message: `${tag}：供应商收下第 1、2 镜` }).toEqual([1, 1, 0])
  await expect.poll(() => receivedFor(2).length,
    { timeout: stationTimeout({ operations: 6 }), message: `${tag}：第 3 镜供应商说忙，在自己重试` }).toBeGreaterThan(1)
  await answered(words.made, '生成那一句的回话')
  await walk.snap(`${tag}-1-two-running-one-waiting`)

  // ── 停掉 ──
  const readStop = text => { const stop = factsOf(text).operation?.stop; return { sent: numbers(stop?.alreadySent), held: numbers(stop?.notSent) } }
  const stopped = scriptTurn(walk.fixture, { label: `${tag}-stop`, marker: words.stop, steps: [
    { name: 'cancel_job', args: task }, { text: ({ previous }) => words.stopped(readStop(previous)) },
  ] })
  await sendCanvas(win, words.stop)
  await expect(win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`), `${tag}：第 3 镜还停得住，先问他一声`).toBeVisible()
  await walk.snap(`${tag}-2-asks-before-stopping`)
  await approvePendingIntervention(win, CANVAS_PANEL)
  const { record, previous: said } = await stopped.done
  const triesWhenStopped = receivedFor(2).length
  expect(toolResultText(record.body, stopped.callIds[0]), `${tag}：助手拿到的话照实说`)
    .toContain('Not stopped: shot 1, 2 already sent to the provider, cannot be recalled and will still be billed. Shot 3 was never sent and will not be.')
  expect(readStop(said), `${tag}：哪几镜撤不回、哪几镜没发`).toEqual({ sent: [1, 2], held: [3] })
  await answered(words.stopped({ sent: [1, 2], held: [3] }), '停完他看到的回话')
  await walk.snap(`${tag}-3-stopped`)

  // ── 供应商空出来了，再问「出到哪了」 ──
  busy = false
  const asked = scriptTurn(walk.fixture, { label: `${tag}-where`, marker: words.where, steps: [
    { name: 'check_job', args: task },
    { text: ({ previous }) => {
      const { inFlightShots = [], completedShots = [] } = factsOf(previous).batchProgress ?? {}
      return words.progress({ running: inFlightShots.length, left: shots.length - inFlightShots.length - completedShots.length })
    } },
  ] })
  await sendCanvas(win, words.where)
  await asked.done
  await answered(words.progress({ running: 2, left: 1 }), '和停的时候说的对得上')
  await walk.snap(`${tag}-4-asked-again`)

  // ── 剩下两镜都撤不回，再说停：不弹确认卡（弹了没人点，这一轮就说不完），只说这两镜；早停住的第 3 镜不再报一遍 ──
  const again = scriptTurn(walk.fixture, { label: `${tag}-stop-rest`, marker: words.stopRest, steps: [
    { name: 'cancel_job', args: task }, { text: ({ previous }) => words.stopped(readStop(previous)) },
  ] })
  await sendCanvas(win, words.stopRest)
  const { previous: saidAgain } = await again.done
  expect(readStop(saidAgain), `${tag}：第二次停，只剩撤不回的两镜`).toEqual({ sent: [1, 2], held: [] })
  await answered(words.stopped({ sent: [1, 2], held: [] }), '没有停得住的，直接照实说')

  // ── 撤不回的两镜照常出，落回自己那张卡；停住的那镜一次都没再发 ──
  for (const index of [0, 1]) walk.fixture.releaseVideo(receivedFor(index)[0].taskId)
  await expect.poll(async () => Promise.all([0, 1].map(async index => Boolean((await cardOf(index)).result))),
    { timeout: stationTimeout({ operations: 12 }), message: `${tag}：两镜的片子落回原来那两张卡` }).toEqual([true, true])
  expect(receivedFor(2), `${tag}：停掉以后，第 3 镜一次都没再发`).toHaveLength(triesWhenStopped)
  expect(shots.map((_, index) => receivedFor(index).filter(entry => entry.taskId).length), `${tag}：供应商一共收下两笔`).toEqual([1, 1, 0])
  const third = await cardOf(2)
  expect({ result: third.result ?? null, status: third.status ?? 'idle' }, `${tag}：第 3 镜还是空卡，能再点生成`).toEqual({ result: null, status: 'idle' })
  await walk.snap(`${tag}-5-two-landed`)
}

try {
  const { win } = await walk.start({ first: true })
  for (const [index, words] of LANGUAGES.entries()) {
    if (index) {
      await setAppLanguage(win, words.locale)
      await backToLibrary(win, { timeout: DEFAULT_TIMEOUT_MS })
    }
    await stopMidway(win, words)
  }
  walk.report.verified = ['sent-shots-said-unrecallable', 'busy-shot-never-resent', 'progress-agrees-with-stop', 'no-confirmation-when-nothing-can-be-stopped', 'sent-shots-land-on-their-own-cards']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
