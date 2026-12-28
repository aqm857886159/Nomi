import { runQuotedTask } from './_runQuotedTask.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'
import { clickOrFail } from './_assert.mjs'
import { probeLandedMedia } from './_agentVideoPaid.mjs'
import { stationTimeout } from './_station-budget.mjs'

const { BUILTIN_VOICE_SUCCESSORS, spokenLinePrompt } = tsxRequire('../../electron/shared/audioCapabilities/seedAudio15WireFacts.ts', import.meta.url)
const { actualChargeOf, settleSampleTask, taskResultOf } = tsxRequire('./catalogLatestSamples.ts', import.meta.url)

export const DUBBING_MODEL = { vendorKey: 'apimart', modelKey: 'seed-audio-1.5' }
/** 旧配音的六个音色各换成谁（产品里那张表），每个念一句中文、一句英文。`sent` = 真发出去的那一句（主进程拼的，这里只用来对）。 */
const LINES = { zh: '海风轻拂，她终于回到了这座小城。', en: 'The harbor was quiet that night.' }
export const DUBBING_LINES = Object.entries(BUILTIN_VOICE_SUCCESSORS).flatMap(([from, voice]) => (
  Object.entries(LINES).map(([language, line]) => ({ name: `${from}-${language}`, presetVoice: voice.presetVoice, prompt: line, sent: spokenLinePrompt(line, voice.presetVoice) }))
))

async function runOneLine(walk, project, { name, presetVoice, prompt }) {
  const { app, win, projectId, projectRoot } = project
  const request = {
    kind: 'text_to_audio', prompt,
    extras: {
      modelKey: DUBBING_MODEL.modelKey, modeId: 'generate', archetype: { id: DUBBING_MODEL.modelKey, modeId: 'generate' },
      archetypeInput: { preset_voice: presetVoice }, projectId, nodeId: `tts-save-expected-kind-${name}`, maxRetries: 0,
    },
  }
  const quote = await win.evaluate((input) => window.nomiDesktop.onboarding.vendorPricePreview(input), { vendorKey: DUBBING_MODEL.vendorKey, request })
  const [submitted] = await Promise.all([
    runQuotedTask({ app, win }, DUBBING_MODEL.vendorKey, request),
    clickOrFail(win.locator('[data-spend-confirm-action="confirm"]'), `批准这一句（${name}）`, { timeout: stationTimeout({ operations: 2 }) }),
  ])
  // 这个模型是异步的：受理只给任务号，等它出完。任务号写进报错里，断了去后台查，不重发。
  const taskId = taskResultOf(submitted).id ?? null
  const result = await settleSampleTask(submitted, (id) => win.evaluate((input) => window.nomiDesktop.tasks.result(input), {
    vendor: DUBBING_MODEL.vendorKey, taskId: id, taskKind: request.kind, modelKey: DUBBING_MODEL.modelKey, prompt,
  }), { timeoutMs: stationTimeout({ operations: 8 }), intervalMs: 1500 }).catch((error) => { throw new Error(`${name}：任务 ${taskId}：${error.message}`, { cause: error }) })
  if (result.status !== 'succeeded') throw new Error(`${name}：配音没有成功：${JSON.stringify(result).slice(0, 400)}`)
  const audio = (result.assets ?? []).filter((asset) => asset?.type === 'audio')
  if (audio.length !== 1) throw new Error(`${name}：应当正好一个音频结果，实际 ${audio.length}：${JSON.stringify(result.assets).slice(0, 400)}`)
  const landed = await probeLandedMedia(projectRoot, projectId, audio[0].url)
  if (!(landed.bytes > 0) || !fs.existsSync(landed.filePath)) throw new Error(`${name}：项目里没有这份配音文件：${landed.filePath}`)
  const durationSeconds = Number(landed.probe?.durationSeconds)
  if (!(durationSeconds > 0)) throw new Error(`${name}：落盘的文件解码不出时长：${JSON.stringify(landed.probe).slice(0, 300)}`)
  // 留一份给人听：文件名就是旧音色和语言。
  const copy = path.join(walk.report.outputDir, `${name}${path.extname(landed.filePath)}`)
  fs.copyFileSync(landed.filePath, copy)
  // 约价和真扣摆一起（都是积分）：没拿到真扣就写 null，不当 0。
  const quoted = quote?.credits ?? null
  const charged = actualChargeOf(result.raw)?.amount ?? null
  return { name, presetVoice, taskId, bytes: landed.bytes, durationSeconds, quoted, charged, quoteOverCharge: quoted && charged ? Number((quoted / charged).toFixed(2)) : null, file: copy }
}

/** 一句一个请求，都不重试；某个音色供应商不认，记下来接着念下一句，最后一起报。 */
export async function runDubbingSample(walk) {
  const { app, win } = await walk.start({ first: true })
  const project = { app, win, ...(await walk.newProject()) }
  walk.report.dubbing = []
  const failed = []
  for (const line of DUBBING_LINES) {
    try { walk.report.dubbing.push(await runOneLine(walk, project, line)) } catch (error) { failed.push(error) }
  }
  await walk.snap('dubbing-landed')
  if (failed.length) throw new AggregateError(failed, `${failed.length} 句没出来：\n${failed.map((error) => error.message).join('\n')}`)
}
