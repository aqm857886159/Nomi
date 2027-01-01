import React, { type JSX } from 'react'
import ShotTableNode from '../../../workbench/generationCanvas/nodes/shotTable/ShotTableNode'
import { GENERATION_NODE_PLUGIN_BY_KIND } from '../../../workbench/generationCanvas/nodes/registry'
import { LabCanvasNodeHost } from '../labCanvasViewport'
import { LabLocaleGate } from '../labLocaleGate'
import { holdDesignLabReady } from '../labReadyHold'
import { installPointerCatalog } from '../nodePointer/nodePointerLabKit'
import { seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import type { ModelCatalogModelDto } from '../../../workbench/api/modelCatalogApi'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore, type GenerationQueueEntry } from '../../../workbench/generationCanvas/runner/generationQueueStore'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { shotTableDocumentSchema, type ShotTableFactRow } from '../../../../electron/shared/canvas/shotTable'
import { withShotDropped } from '../../../../electron/shared/canvas/remake'
import { createDeconstructionShotTable } from '../../../workbench/generationCanvas/nodes/shotTable/shotTableFacts'
import { noteDeconstructionReading, registerDeconstructionRun, resetDeconstructionRuns } from '../../../workbench/generationCanvas/nodes/shotTable/deconstructionLifecycle'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { CREDITS_PER_USD } from '../../../../electron/shared/contracts/vendorCharge'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { ART_LIN_WEI, ART_WATCH, shotArt } from '../generationList/generationListArt'

type Locale = 'zh-CN' | 'en'
type Words = readonly [zh: string, en: string]
type Who = 'ding' | 'manny'
type Reference = Who | 'tube'

/** 一条 161 秒、66 镜的片子，照着拍 9 镜、30 秒的新片：和拍板图同一份剧本，逐张能对着看。 */
type NewShot = { from: readonly [number, number]; at: readonly [number, number]; film: Words; says: readonly (readonly [Who, string, string])[]; look: Words; seconds: number; shoots?: number; with: readonly Reference[] }
const NAMES: Record<Reference, Words> = { ding: ['老叮', 'Ding'], manny: ['阿慢', 'Manny'], tube: ['知时', 'Zhishi'] }
const NEW_SHOTS: readonly NewShot[] = [
  { from: [1, 3], at: [0, 2.5], film: ['一只手从镜子里伸出来，抢走他的牙刷，逼他回想', 'A hand reaches out of the mirror, grabs his toothbrush and makes him think'], says: [['ding', '停。刷了几秒？', 'Stop. How many seconds?']], look: ['第一帧就是「叮！」，老叮跳在半空，阿慢满嘴泡沫愣住', 'Opens on the ding: the timer leaps, Manny freezes mid-brush'], seconds: 2.5, with: ['ding', 'manny'] },
  { from: [7, 11], at: [7.5, 16], film: ['她怀疑是他自己有问题，他不服气，张口就顶回去', 'She says the problem is him; he snaps back'], says: [['manny', '两分钟啊。我天天刷够的。', 'Two minutes. I always do enough.']], look: ['阿慢正面近景，牙刷往台面一指，泡沫跟着往外冒', 'Manny close-up, pointing with the brush, foam spilling'], seconds: 3, with: ['manny'] },
  { from: [13, 13], at: [18.5, 20], film: ['沙漏一扣，把那个数字冷冷地念了一遍', 'The hourglass slams down and the number is read back, cold'], says: [['ding', '二十二秒。', 'Twenty-two seconds.']], look: ['清早，老叮正面特写，红指针抖一下停住，静半秒', 'Early morning, the timer in close-up, the red hand shivers and stops'], seconds: 3, with: ['ding'] },
  { from: [20, 23], at: [32.5, 41.5], film: ['拆第一种坑：磨着刷，越磨越薄', 'First trap taken apart: scrubbing that wears teeth down'], says: [['ding', '昨天，手机动了，牙刷没动。', 'Yesterday your phone moved. The brush did not.'], ['manny', '赶时间嘛。', 'I was in a hurry.']], look: ['阿慢盯着手机傻笑，牙刷含在嘴里不动，老叮从后面冒出来', 'Manny grins at his phone, brush idle; the timer rises behind it'], seconds: 4.5, with: ['ding', 'manny'] },
  { from: [24, 27], at: [41.5, 48.5], film: ['拆第二种坑：染一层色，看着白', 'Second trap taken apart: a tint that only looks white'], says: [['manny', '那我数！一、二、三，九、二十！', 'Then I will count! One, two, three, nine, twenty!'], ['ding', '十几呢？', 'What about the teens?']], look: ['阿慢闭眼狂刷，另一只手掰指头，老叮歪过身子看他', 'Manny brushes wildly, counting on his fingers; the timer leans in'], seconds: 4.5, with: ['ding', 'manny'] },
  { from: [34, 34], at: [63.5, 65.5], film: ['他被绕晕了，自己喊出来：那到底该买哪个', 'Worn out, he asks it himself: so which one do I buy?'], says: [['manny', '谁刷牙还盯着表啊！那到底用什么？', 'Who watches a clock while brushing! So what do I use?']], look: ['漱口杯往台面一墩，水溅出来，两只手一摊', 'He slams the cup down, water splashes, both hands out'], seconds: 3.5, with: ['ding', 'manny'] },
  { from: [38, 38], at: [73.5, 75.5], film: ['产品不出声滑进画面，等他自己看见', 'The product slides in without a word and waits to be seen'], says: [['ding', '知时。', 'Zhishi.']], look: ['静半秒，知时从右边滑进来，停在正中，字正对镜头', 'Half a beat of quiet, the tube slides in and stops dead centre'], seconds: 2.5, with: ['ding', 'tube'] },
  { from: [53, 54], at: [113.5, 121.5], film: ['捏破一颗珠子，泡沫一下胀开，好处看得见', 'A bead is crushed and foam swells up, so the benefit can be seen'], says: [['ding', '泡沫还蓝，接着刷。白了，才算够。', 'Still blue? Keep going. White means enough.']], look: ['牙刷特写，知时立在后面，蓝泡沫从边上一点点褪成雪白', 'Brush close-up, the tube behind it, blue foam fading to white from the edge'], seconds: 3.5, with: ['tube'] },
  { from: [65, 66], at: [156.5, 161], film: ['旧的全扫下台面，只剩这一支', 'Everything else is swept off; one tube stays'], says: [['ding', '没我事了。', 'My job is done.']], look: ['台面只剩知时，阿慢慢慢刷，泡沫全白，老叮又坐下了', 'Only the tube on the counter, Manny brushing slowly, the timer sits back down'], seconds: 3, shoots: 5, with: ['ding', 'manny', 'tube'] },
]
const CUT: readonly { from: readonly [number, number]; at: readonly [number, number]; film: Words }[] = [
  { from: [4, 6], at: [2.5, 7.5], film: ['推倒他换过的七支牙膏，嫌他嘴臭、牙黄', 'Knocks over the seven tubes he has tried; his breath, his yellow teeth'] },
  { from: [12, 12], at: [16, 18.5], film: ['他心虚：最多二十秒吧', 'He guesses: twenty seconds at most'] },
  { from: [14, 19], at: [20, 32.5], film: ['泡沫进不了牙缝，没人看检测报告', 'Foam never gets between the teeth; nobody reads the reports'] },
  { from: [28, 33], at: [48.5, 63.5], film: ['嘴是全身最脏的地方，夜里发酵', 'The mouth is the dirtiest place, worse overnight'] },
  { from: [35, 37], at: [65.5, 73.5], film: ['挑牙膏的两条标准', 'Two rules for picking a toothpaste'] },
  { from: [39, 52], at: [75.5, 113.5], film: ['专利、气泡、检测报告', 'Patents, bubbles, lab reports'] },
  { from: [55, 64], at: [121.5, 156.5], film: ['留香、七天变白、不辣', 'Lasting mint, whiter in seven days, no sting'] },
]
const NOTE: Words = ['多半在讲成分和证书\n问话的她换成了一块秒表', 'mostly ingredients and patents\nThe woman asking is now a timer']

export type RemadeLabScene = Readonly<{
  locale?: Locale
  width?: number
  height?: number
  /** 拍好了几镜：不写 = 剧本刚写完；1 = 先拍了最难的那一镜；再多就是都拍好了。 */
  filmed?: number
  /** 其余的正在拍。 */
  making?: boolean
  /** 其余的还没发就按了停。 */
  stopped?: boolean
  /** 改了第 3 镜，还没重拍。 */
  revised?: boolean
  /** 参考图出好了没有：没出的人只有名字。 */
  painted?: boolean
  /** 划掉第几镜。 */
  dropped?: number
  /** 第几镜漏带了参考。 */
  bare?: number
  /** 原片第几镜没读出来。 */
  unread?: number
  /** 第几镜又重拍了一条（两条都在）。 */
  retaken?: number
  /** 新片写了几镜：60 = 几乎一镜没砍。 */
  shots?: number
  /** 还在拆：读完了前几镜（`lost` = 第几镜没读出来）。 */
  reading?: Readonly<{ to: number; lost?: number }>
  /** 助手没写砍了什么、改了什么。 */
  silent?: boolean
  /** 截图前替他点一下（合成点击和真点击走同一个 onClick）。 */
  click?: string
  far?: boolean
}>

/** 「其余八镜在出」那一刻各走到百分之几；没有数的还在排队。 */
const MAKING = [70, 57, 44, 31, 18, 5]
const FIRST = 8

const filmRows = (locale: Locale, unread?: number): ShotTableFactRow[] => [...NEW_SHOTS, ...CUT].flatMap(({ from, at, film }) => {
  const each = (at[1] - at[0]) / (from[1] - from[0] + 1)
  return Array.from({ length: from[1] - from[0] + 1 }, (_, i): ShotTableFactRow => {
    const lost = from[0] + i === unread
    return {
      rowId: `film-${from[0] + i}`, order: from[0] + i, startSeconds: at[0] + each * i, endSeconds: at[0] + each * (i + 1), durationSeconds: each,
      carriedOver: false, visionFailed: lost, ...(lost ? { failureReason: '读图服务超时' } : {}),
      cells: lost ? {} : { visual: film[locale === 'en' ? 1 : 0], dialogue: '', onScreenText: '', shotSize: '近景', motion: '定机位', mood: '' },
    }
  })
}).sort((left, right) => left.order - right.order)

/** 正在拆的那一刻：切出来的全摆着，读完的填上了。读完的几镜和拍板图同一份字。 */
const READ_SO_FAR: readonly (readonly [size: Words, visual: Words, words: Words])[] = [
  [['中景', 'Medium'], ['对着镜子刷牙，镜面荡开一圈波纹，伸出一只手', 'He brushes at the mirror; it ripples and a hand reaches out'], ['厉声叫停', 'Told to stop']],
  [['特写', 'Close-up'], ['牙刷被甩进水槽，滴出一滩紫水', 'The brush lands in the sink and drips purple'], ['不满地反问', 'He protests']],
  [['中景', 'Medium'], ['她整个人走出来，把他逼到镜子前', 'She steps all the way out and backs him up to the mirror'], ['叫他回想一下', 'Told to think back']],
  [['近景', 'Close'], ['七支牙膏排成一排，一推全倒', 'Seven tubes in a row, all pushed over'], ['说他换过七八管', 'He has tried seven or eight']],
  [['近景', 'Close'], ['捏着鼻子扇风，他捂嘴闻了一口', 'She fans the air; he checks his breath'], ['早上还是有味', 'Still smells in the morning']],
  [['大特写', 'Extreme close-up'], ['手指扒开下唇，牙是黄的', 'A finger pulls his lip down: yellow teeth'], ['牙也没白', 'Not any whiter either']],
  [['全景', 'Wide'], ['她一脚踩上浴缸，指着地上的牙膏，再指他', 'One foot on the tub, she points at the tubes, then at him'], ['是它不行还是你不行', 'Is it them, or is it you']],
  [['俯拍', 'Overhead'], ['他扯着浴帘摔进水里，水花四溅', 'He pulls the curtain down with him into the water'], ['', '']],
]
function seedReading(tableId: string, rows: readonly ShotTableFactRow[], { to, lost }: NonNullable<RemadeLabScene['reading']>, say: (words: Words) => string): void {
  registerDeconstructionRun(tableId, 'lab')
  noteDeconstructionReading(tableId, 'lab', { cut: rows.map((row) => ({ index: row.order, startSeconds: row.startSeconds, endSeconds: row.endSeconds })) })
  for (const row of rows.slice(0, to)) {
    const [size, visual] = READ_SO_FAR[(row.order - 1) % READ_SO_FAR.length]!
    const failed = row.order === lost
    noteDeconstructionReading(tableId, 'lab', { shot: {
      index: row.order, startSeconds: row.startSeconds, endSeconds: row.endSeconds, durationSeconds: row.durationSeconds, sourceFrameUrl: '',
      shotSize: failed ? '' : say(size), visual: failed ? '' : say(visual), mood: '', onScreenText: '', dialogue: '', carriedOver: false, imagePrompt: '', motionPrompt: '', custom: {},
      ...(failed ? { visionFailed: true, failureReason: '429 Too Many Requests' } : {}),
    } })
  }
  if (to >= READ_SO_FAR.length) noteDeconstructionReading(tableId, 'lab', { lines: rows.map((row) => ({ index: row.order, text: say(READ_SO_FAR[(row.order - 1) % READ_SO_FAR.length]![2]) })) })
}

const SEEDANCE = 'doubao-seedance-2.0'
const REMADE_READER = { vendorKey: 'apimart', modelKey: 'gemini-3.8-flash' }

/** 只替价目主人回数（同一个取数口）：拍一秒、画一张、读一镜各多少美元，1 积分 = 0.1 美元。 */
const PER_SECOND: Record<string, Record<string, number>> = { mini: { '480p': 0.0182, '720p': 0.039 }, fast: { '480p': 0.0398, '720p': 0.0856 }, standard: { '480p': 0.066, '720p': 0.142, '1080p': 0.354, '4k': 1.4 } }
export function installRemadePrices(): void {
  installPointerCatalog()
  // 真目录里 APIMart 的 Seedance 2.0 是一行、三档（标准 / Fast / Mini）：四档的名字和价钱从这一行认出来。
  const catalog = (window as unknown as { nomiDesktop: { modelCatalog: { listModels: (params?: { kind?: string }) => Array<Record<string, unknown>> } } }).nomiDesktop.modelCatalog
  const rows = catalog.listModels
  const seedance = { ...rows({ kind: 'video' })[0], modelKey: SEEDANCE, modelAlias: undefined, labelZh: 'Seedance 2.0', meta: { archetypeId: 'seedance-2-apimart' } }
  catalog.listModels = (params) => [...rows(params), ...(params?.kind && params.kind !== 'video' ? [] : [seedance])]
  // 离线目录先种了一份选项缓存：同一行也种进去，花钱条和大卡上的型号名才认得出来。
  const options = toCatalogModelOptions([...rows({ kind: 'video' }), seedance] as unknown as ModelCatalogModelDto[])
  seedModelCatalogForTests({ ok: true, counts: { vendors: 1, enabledVendors: 1, models: 3, enabledModels: 3, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] },
    (['text_to_video', 'image_to_video'] as const).map((requiredMode) => ({ kind: 'video', requiredMode, options })))
  const vendorPricePreview = async ({ request, vendorKey }: VendorPriceRequest): Promise<VendorPricePreview | null> => {
    const extras = request.extras ?? {}
    const variant = String((extras.archetype as { variantId?: unknown } | undefined)?.variantId ?? 'fast')
    const usd = request.kind.includes('image') && !request.kind.includes('video') ? 0.04
        : (PER_SECOND[variant]?.[String(extras.resolution ?? '480p')] ?? 0) * Number(extras.duration ?? 4)
    return usd ? { kind: 'estimate', origin: 'catalog', unit: 'usd', usd, credits: usd * CREDITS_PER_USD.apimart.rate, creditsConversionAsOf: CREDITS_PER_USD.apimart.asOf, source: `catalog:${vendorKey}` } : null
  }
  const bridge = (window as unknown as { nomiDesktop: Record<string, unknown> }).nomiDesktop
  bridge.onboarding = { vendorPricePreview }
}

export function seedRemade({ locale = 'zh-CN', width = 718, height = 694, filmed = 0, making, stopped, revised, painted = filmed > 0, dropped, bare, unread, retaken, shots = NEW_SHOTS.length, silent, far, reading }: RemadeLabScene): void {
  const say = (words: Words): string => words[locale === 'en' ? 1 : 0]
  const table = createDeconstructionShotTable('film', locale === 'en' ? 'Client film' : '客户给的片子')
  table.updatedAt = '2026-12-27T00:00:00.000Z'
  table.view.density = far ? 'card' : 'full'
  table.source.status = reading ? 'running' : 'ready'
  table.source.visionModel = REMADE_READER
  resetDeconstructionRuns()
  table.rows = reading ? [] : filmRows(locale, unread)
  if (reading) seedReading('table-specimen', filmRows(locale), reading, say)
  const tableMeta = { shotTable: shotTableDocumentSchema.parse(table) }

  const person = (id: Who, url: string): GenerationCanvasNode => ({
    id, kind: 'image', title: say(NAMES[id]), prompt: say(NAMES[id]), position: { x: -400, y: 0 }, status: painted ? 'success' : 'idle',
    meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart' }, ...(painted ? { result: { id: `${id}-r`, type: 'image', url, createdAt: 1, settledCredits: 0.4 } } : {}),
  })
  const references: GenerationCanvasNode[] = [
    person('ding', ART_WATCH), person('manny', ART_LIN_WEI),
    { id: 'tube', kind: 'asset', title: say(NAMES.tube), position: { x: -400, y: 300 }, status: 'success', result: { id: 'tube-r', type: 'image', url: shotArt(5, '1:1', '#e8f0f8|#9cc4ea'), createdAt: 1 } },
  ]
  const promptOf = (shot: NewShot): string => locale === 'en'
    ? `${shot.look[1]}. ${shot.says.map(([who, , words]) => `${NAMES[who][1]} says: “${words}”`).join(' ')}`
    : `${shot.look[0]}。${shot.says.map(([who, words]) => `${NAMES[who][0]}说：「${words}」`).join('')}`
  const film = (n: number): GenerationNodeResult => ({ settledCredits: 0.73, id: `shot-${n}-r`, type: 'video', url: '/fixtures/node-label-video.mp4', thumbnailUrl: shotArt(n, '9:16', ['#c9d6dc|#93a9b8', '#3d4f5c|#c7a46a', '#a8b9a0|#5d7a63', '#e7c9a1|#c47e5a'][n % 4]!), createdAt: n })
  const nodes = Array.from({ length: reading ? 0 : shots }, (_, i): GenerationCanvasNode => {
    const shot = NEW_SHOTS[i % NEW_SHOTS.length]!
    const n = i + 1
    const shooting = making && n !== FIRST ? MAKING[i] : undefined
    const hasTake = filmed > 1 || (filmed === 1 && n === FIRST)
    const sent = promptOf(shot)
    const rewritten = revised && n === 3
    return {
      id: `shot-${n}`, kind: 'video', title: shot.look[locale === 'en' ? 1 : 0].slice(0, 12), position: { x: i * 320, y: 900 }, shotIndex: n, categoryId: 'shots',
      prompt: rewritten ? sent.replace('清早', '夜里').replace('Early morning', 'At night') : sent,
      status: hasTake ? 'success' : shooting === undefined ? 'idle' : 'running',
      ...(shooting === undefined ? {} : { progress: { report: { phase: 'generating', percent: shooting, updatedAt: Date.now() }, updatedAt: Date.now() } }),
      ...(hasTake ? { result: { ...film(n), ...(rewritten ? { provenance: { prompt: sent } } : {}) } as GenerationNodeResult } : {}),
      ...(n === retaken ? retakenTakes(film(n)) : {}),
      meta: {
        modelKey: SEEDANCE, modelVendor: 'apimart', archetype: { id: 'seedance-2-apimart', variantId: 'mini', modeId: 'omni' }, aspect_ratio: '9:16', resolution: '480p', duration: shot.shoots ?? Math.max(4, Math.ceil(shot.seconds)),
        learnedFrom: { tableNodeId: 'table-specimen', rowIds: shots > NEW_SHOTS.length ? [`film-${n}`] : Array.from({ length: shot.from[1] - shot.from[0] + 1 }, (_row, k) => `film-${shot.from[0] + k}`), seconds: shot.seconds, ...(i || silent || shots > NEW_SHOTS.length ? {} : { note: say(NOTE) }) },
      },
    }
  })
  const edges = nodes.flatMap((node, i): GenerationCanvasEdge[] => i + 1 === bare ? [] : NEW_SHOTS[i % NEW_SHOTS.length]!.with.map((source) => ({ id: `${source}-${node.id}`, source, target: node.id, mode: 'reference' })))
  const source: GenerationCanvasNode = { id: 'film', kind: 'asset', title: locale === 'en' ? 'Client film' : '客户给的片子', position: { x: -800, y: 0 }, size: { width: 320, height: 180 }, status: 'success', meta: { aspect_ratio: '16:9' }, result: { id: 'film-r', type: 'video', url: '/fixtures/node-label-video.mp4', createdAt: 1 } }
  const tableNode: GenerationCanvasNode = {
    id: 'table-specimen', kind: 'shot_table', title: locale === 'en' ? 'Shot table' : '拆解表', position: { x: 0, y: 0 }, size: { width, height }, status: 'idle',
    meta: dropped ? withShotDropped(tableMeta, `shot-${dropped}`, true) : tableMeta,
  }
  useGenerationCanvasStore.setState({ nodes: [tableNode, source, ...references, ...nodes], edges, isReady: true })
  const waiting = making ? 'queued' : stopped ? 'cancelled' : null
  useGenerationQueueStore.setState({ entries: waiting ? nodes.flatMap((node, i): GenerationQueueEntry[] => node.status === 'idle' ? [{ id: `q-${i}`, batchId: 'lab', nodeId: node.id, waveIndex: 0, state: waiting, enqueuedAt: i } as GenerationQueueEntry] : []) : [] })
  // 「重拍」菜单在助手在场时才点得动。
  useWorkbenchStore.setState({ remakeLauncher: () => undefined })
}

/** 重拍过的一镜：旧的那条还在，新的一条是现在这一版。 */
function retakenTakes(old: GenerationNodeResult): Pick<GenerationCanvasNode, 'result' | 'history'> {
  const fresh: GenerationNodeResult = { ...old, id: `${old.id}-new`, url: `${old.url}?new`, thumbnailUrl: shotArt(6, '9:16', '#2f3b57|#8a9bd0'), createdAt: old.createdAt + 100, settledCredits: 1.59 }
  return { result: fresh, history: [fresh, old] }
}

const FAR_ZOOM = 0.3
const FAR = GENERATION_NODE_PLUGIN_BY_KIND.shot_table.defaultSize

/** 照一条片子拍自己的：现役拆解表节点 + 画布库里一份真节点，拍到哪一步由 `filmed` 几格定。 */
export function RemadeStage({ scene }: { scene: RemadeLabScene }): JSX.Element {
  const [ready, setReady] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)
  const node = useGenerationCanvasStore((store) => store.nodes.find((candidate) => candidate.id === 'table-specimen'))
  const { width, height } = scene.far ? FAR : { width: scene.width ?? 718, height: scene.height ?? 694 }
  React.useMemo(() => installRemadePrices(), [])
  React.useLayoutEffect(() => { seedRemade(scene); setReady(true) }, [scene])
  // 表底总价问齐了才拍；要点一下的，点完再拍。
  React.useEffect(() => {
    if (!ready) return undefined
    const release = holdDesignLabReady('remade:settled')
    let frames = 0
    let clicked = !scene.click
    let live = true
    const tick = (): void => {
      if (!live) return
      frames += 1
      const settled = scene.far || scene.reading || root.current?.querySelector('[data-testid="remade-cost"] strong')
      const target = settled && !clicked ? root.current?.querySelector<HTMLElement>(scene.click!) : null
      if (target) {
        clicked = true
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
        target.click()
        frames = 560
      }
      if ((settled && clicked && !target) && frames > 20 || frames > 600) release()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return () => { live = false; release() }
  }, [ready, scene])
  const table = <LabCanvasNodeHost width={width} height={height}>{ready && node ? <ShotTableNode node={node} selected={false} /> : null}</LabCanvasNodeHost>
  return <LabLocaleGate locale={scene.locale ?? 'zh-CN'}>
    <div ref={root} className="bg-nomi-bg p-4" style={scene.far ? { width: width * FAR_ZOOM + 32, height: height * FAR_ZOOM + 32 } : { width: width + 32, height: height + 32 }}>
      {scene.far ? <div style={{ transform: `scale(${FAR_ZOOM})`, transformOrigin: 'top left' }}>{table}</div> : table}
    </div>
  </LabLocaleGate>
}
