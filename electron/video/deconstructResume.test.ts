// 拆到一半关掉软件，再打开接着拆：上次读回来、付过钱的那几镜不再买一遍，报价也只算还没读的。
// 「关掉软件」= vi.resetModules()（进程里记着的全丢，只剩盘上那份）；项目用真主人建，盘上真有文件。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildWorld, type World } from '../../tests/world'
import type { DeconstructionReading } from '../shared/canvas/shotTable'
import type { DeconstructSpendPlan, DeconstructVideoOptions } from './deconstructVideo'

const h = vi.hoisted(() => ({
  /** 发出去的付费调用：读图记镜号，转写记 transcribe。 */
  sent: [] as string[],
  /** 第几镜开始供应商不再回话（= 软件在这时被关掉）。 */
  stopsAt: Infinity,
}))

// 4 镜（切点 2/4/6 秒，片长 8 秒），有声音。
vi.mock('../export/mediaProbe', async (importOriginal) => ({ ...await importOriginal<typeof import('../export/mediaProbe')>(), probeMediaMetadata: async () => ({ durationSeconds: 8, hasAudio: true }) }))
vi.mock('./detectShotCuts', () => ({
  detectShotCuts: async () => ({
    cuts: [2, 4, 6].map((seconds) => ({ seconds, score: 0.9 })),
    coverage: { detectedCuts: 3, keptCuts: 3, appliedThreshold: 0.1, capped: false, coveredSeconds: 6, durationSeconds: 8 },
  }),
}))
vi.mock('./extractVideoFrame', () => ({
  resolveVideoLocalPath: async () => ({ filePath: '/isolated/video.mp4', cleanup: () => undefined }),
  extractFilmFrame: async ({ seconds }: { seconds: number }) => ({ url: `nomi-local://isolated/frame-${Math.floor(seconds / 2) + 1}.png` }),
}))
vi.mock('./extractAudioTrack', () => ({ extractAudioTrack: async () => ({ url: 'nomi-local://isolated/audio.mp3', hasAudio: true, durationSeconds: 8 }) }))
// 任务、报价、记账、存盘都走真的；只有供应商那一头是假的。
vi.mock('../textTaskRunner', () => ({
  executeTextTask: async (input: { extras?: { referenceImages?: string[] } }) => {
    const shot = Number(/frame-(\d+)/.exec(JSON.stringify(input))?.[1])
    if (shot >= h.stopsAt) return new Promise(() => undefined)
    h.sent.push(`shot-${shot}`)
    return { taskId: `t-${shot}`, vendor: 'eyes', raw: { choices: [{ message: { content: JSON.stringify({ shotSize: '中景', visual: `第 ${shot} 镜的画面` }) } }] } }
  },
}))
vi.mock('../audioTaskRunner', () => ({
  runAudioTask: async () => {
    h.sent.push('transcribe')
    return { taskId: 't-audio', vendor: 'ears', raw: { text: 'hello', segments: [{ start: 0, end: 1, text: 'hello' }] } }
  },
}))
vi.mock('../spendGrant', async (importOriginal) => ({ ...await importOriginal<typeof import('../spendGrant')>(), assertAndConsumeQuotedSpend: () => undefined }))

let world: World
let restore: () => void
let projectId = ''
let videoFile = ''
beforeEach(() => {
  vi.resetModules()
  world = buildWorld({
    builtinSeeds: false, projects: [{ name: 'resume', payload: {} }],
    catalog: {
      vendors: [{ key: 'eyes', name: 'Eyes', enabled: true, authType: 'none' }, { key: 'ears', name: 'Ears', enabled: true, authType: 'none' }],
      models: [
        { vendorKey: 'eyes', modelKey: 'see', labelZh: 'See', kind: 'text', enabled: true, selectable: true, meta: { imageInput: true } },
        { vendorKey: 'ears', modelKey: 'hear', labelZh: 'Hear', kind: 'audio', enabled: true },
      ],
      mappings: [{ id: 'hear', vendorKey: 'ears', modelKey: 'hear', taskKind: 'transcribe', name: 'hear', enabled: true, create: { method: 'POST', path: '/hear', body: {} } }],
    },
  })
  restore = world.activate()
  projectId = (world.projects[0] as { id: string }).id
  videoFile = path.join(world.projectsDir, fs.readdirSync(world.projectsDir)[0], 'assets', 'clip.mp4')
  fs.mkdirSync(path.dirname(videoFile), { recursive: true })
  fs.writeFileSync(videoFile, 'the client film')
  Object.assign(h, { sent: [], stopsAt: Infinity })
})
afterEach(() => { restore(); world.cleanup() })

/** 开一次软件、点一次「拆解」。交回报价和（跑得完的话）那张表。 */
async function openAndDeconstruct(extra: { shotIndexes?: number[] } = {}, onReading?: DeconstructVideoOptions['onReading']) {
  vi.resetModules()
  h.sent.length = 0
  const { deconstructVideo } = await import('./deconstructVideo')
  const { mintSpendGrant } = await import('../spendGrant')
  const plans: DeconstructSpendPlan[] = []
  const done = deconstructVideo(
    { videoUrl: `nomi-local://asset/${projectId}/assets/clip.mp4`, projectId, nodeId: 'table-1', framesPerShot: 1, concurrency: 1, ...extra },
    { authorizeSpend: async (plan) => { plans.push(plan); return mintSpendGrant({ nodeIds: ['table-1'] }) }, signal: new AbortController().signal, onReading },
  )
  return { done, plans }
}
const quoted = (plans: DeconstructSpendPlan[]) => plans.map((plan) => plan.lines.map((line) => line.request.kind))

it('读完两镜时关掉：再开只买剩下两镜，四镜都在表里', async () => {
  h.stopsAt = 3
  const first = await openAndDeconstruct()
  await vi.waitFor(() => expect(h.sent).toEqual(expect.arrayContaining(['shot-1', 'shot-2', 'transcribe'])))
  // 第三镜的钱还没回来，软件就没了：first.done 永远不落定。
  void first.done.catch(() => undefined)
  await vi.waitFor(() => expect(fs.readdirSync(path.join(path.dirname(videoFile), '..', '.nomi', 'cache', 'shot-readings'))).toHaveLength(2))

  h.stopsAt = Infinity
  const told: DeconstructionReading[] = []
  const again = await openAndDeconstruct({}, (reading) => told.push(reading))
  const table = await again.done
  // 界面边读边填：先摆出四行，读完一镜报一镜（存着的两镜也报），听完了报台词——报的和最后那张表是同一份。
  expect(told[0]).toEqual({ cut: [1, 2, 3, 4].map((index) => ({ index, startSeconds: index * 2 - 2, endSeconds: index * 2 })) })
  const reported = told.flatMap((reading) => 'shot' in reading ? [reading.shot] : [])
  expect(reported.map((shot) => shot.index)).toEqual([1, 2, 3, 4])
  expect(reported.map(({ visual, shotSize, sourceFrameUrl }) => ({ visual, shotSize, sourceFrameUrl }))).toEqual(table.shots.map(({ visual, shotSize, sourceFrameUrl }) => ({ visual, shotSize, sourceFrameUrl })))
  expect(told.flatMap((reading) => 'lines' in reading ? reading.lines : [])).toContainEqual({ index: 1, text: 'hello' })
  expect(quoted(again.plans)).toEqual([['image_to_prompt', 'image_to_prompt']])
  expect(h.sent).toEqual(['shot-3', 'shot-4'])
  expect(table.shots.map((shot) => shot.visual)).toEqual([1, 2, 3, 4].map((shot) => `第 ${shot} 镜的画面`))
  expect(table.shots[0].dialogue).toBe('hello')
})

it('上次其实都读回来了：一分钱不用再花，也不来问', async () => {
  await (await openAndDeconstruct()).done
  const again = await openAndDeconstruct()
  expect((await again.done).failedShotIndexes).toEqual([])
  expect(again.plans).toEqual([])
  expect(h.sent).toEqual([])
})

it('换了片子内容、或点名重读某一镜：不拿旧的顶，照实报价照实读', async () => {
  await (await openAndDeconstruct()).done
  const retry = await openAndDeconstruct({ shotIndexes: [2] })
  await retry.done
  expect(quoted(retry.plans)).toEqual([['image_to_prompt']])
  expect(h.sent).toEqual(['shot-2'])

  fs.writeFileSync(videoFile, 'a different, longer film')
  const other = await openAndDeconstruct()
  await other.done
  expect(quoted(other.plans)[0]).toHaveLength(5)
  expect(h.sent).toHaveLength(5)
})
