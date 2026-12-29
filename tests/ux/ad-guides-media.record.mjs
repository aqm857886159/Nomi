#!/usr/bin/env node
// 官网十页（接单做 AI 广告片五件事 × 中英）的 0.25.2 真实界面截图脚本。
// 照 tests/ux/docs-media.record.mjs 与 tests/ux/preview-export-busy.walk.mjs 的隔离约定编写，
// 能在提交 c1bcf9afdae206c65104268a9d6ccb3499bcf771（0.25.2）编出的窗口里直接跑，不依赖之后才有的能力：
//
//   pnpm run build
//   node tests/ux/ad-guides-media.record.mjs
//
// 可选参数：
//   --locale=zh-CN | en | all     默认 all（中英各拍一套）
//   --only=01-assets-four-angles,05-canvas-refs-and-cost   只重拍指定几张
//
// 约束与安全边界：
//   · 全程假供应商（本地 loopback + 断网闸），不花钱、不发真实外网请求；
//   · 助手模型显示名为「DeepSeek V4」，画面里不出现 Fixture / 演练 / test / take 等字样；
//   · 唯一夹具项目：「牙膏 30 秒广告」/「30s Toothpaste Ad」（6 镜），画面与产品图全部取自仓库自带示例片
//     resources/first-film/{product.jpg,still-1.jpg,still-2.jpg,still-3.jpg,ending.jpg,1.mp4,2.mp4,3.mp4,music.mp3}；
//   · 两阶段推进同一项目以保持状态自洽：
//     - 阶段 A（脚本/素材前期，拍 01–02）：项目素材里只有 4 张产品原图（正面/斜侧/瓶盖细节/上手），无分镜/画布/时间轴；
//     - 阶段 B（分镜/生成/剪辑成片，拍 03–09）：2 张已锁定参考卡 + 6 镜全成片 + 6 段视频时间轴 + 2 条历史版本；
//   · 亮色主题、1280×800 @ 2x（2560×1600）、转 WebP 且每张 ≤ 300 KB，写入 marketing/assets/ad-guides-2026-12-29/；
//   · 拍「去剪映」回执时通过 NOMI_JIANYING_DRAFTS_DIR 指到本次临时目录，绝不碰本机真实剪映草稿目录；
//   · 每张拍前自检三项（无数据反馈卡、无缺/未生成、无 Fixture/演练/test/take），单张失败保存 <名字>-fail-<zh|en>.png 并继续拍其余张，全部跑完后有失败则退出码 1。
//   · 说明：原清单第 7 张「时间轴选中一段，工具条上有重新生成」在 0.25.2 不存在——正常片段选中时工具条不显示重新生成
//     （TimelineToolbar.tsx:88-93 仅故障/缺素材片段才出；正常片段重拍在右侧属性卡「版本 → 再出一版」），故本脚本拍 9 张。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { launchNomiApp, repoRoot } = await import('./_launchApp.mjs')
const { screenshotSettled } = await import('./_assert.mjs')
const { buildWorld } = await import('./_world.mjs')
const { stationTimeout } = await import('./_station-budget.mjs')
const {
  AGENT_PANEL,
  backToLibrary,
  collapseAgentPanel,
  ensureAgentPanelOpen,
} = await import('./_shell.mjs')
const {
  CANVAS_STAGE_SELECTOR,
  findCanvasBlankPoint,
  panCanvasUntilInside,
  waitForCanvasViewportSettled,
} = await import('./_canvasHit.mjs')
const { uiText } = await import('./full-walk/invariants.mjs')
const {
  createAgentRuntimeFixture,
  FIXTURE_APIMART_API_KEY,
  FIXTURE_APIMART_VENDOR,
  FIXTURE_IMAGE_MODEL,
  FIXTURE_TEXT_MODEL,
  FIXTURE_VENDOR,
} = await import('./agent-runtime-fixture.mjs')

const FFMPEG = require('ffmpeg-static')
const FFPROBE = require('@ffprobe-installer/ffprobe').path

const argValue = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const localeArg = argValue('locale') ?? 'all'
const only = argValue('only')?.split(',').filter(Boolean) ?? null
const LOCALES = localeArg === 'all' ? ['zh-CN', 'en'] : [localeArg]
if (!LOCALES.every((locale) => locale === 'zh-CN' || locale === 'en')) {
  throw new Error(`--locale 只认 zh-CN / en / all，收到 ${localeArg}`)
}

const OUT_DIR = path.join(repoRoot, 'marketing', 'assets', 'ad-guides-2026-12-29')
const FIRST_FILM_DIR = path.join(repoRoot, 'resources', 'first-film')
const VIEWPORT = Object.freeze({ width: 1280, height: 800 })
const MAX_WEBP_BYTES = 300 * 1024
const PROJECT_ID = 'ad-toothpaste-30s'
const DOC_ID = 'doc-script-30s'
const SB_ID = 'sb-toothpaste'
const FROZEN_AT = 1735430400000
const SEEDANCE_MODEL_KEY = 'doubao-seedance-2.0'
const SEEDREAM_MODEL_KEY = 'seedream-5-5'

const PHASE_A_SHOTS = ['01-assets-four-angles', '02-script-by-second']
const PHASE_B_SHOTS = [
  '03-storyboard-table',
  '04-consistency-anchors',
  '05-canvas-refs-and-cost',
  '06-canvas-two-takes',
  '07-timeline-history',
  '08-export-card-jianying',
  '09-jianying-receipt',
]

const wanted = (baseName) => !only || only.includes(baseName)
const localUrl = (relative) =>
  `nomi-local://asset/${encodeURIComponent(PROJECT_ID)}/${relative.split('/').map(encodeURIComponent).join('/')}`

function hasCommand(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const USE_CWEBP = hasCommand('cwebp')

/** PNG → WebP，自动下调画质直到体积 ≤ 300 KB。 */
function encodeWebpUnderLimit(pngPath, webpPath) {
  for (const quality of [82, 74, 66, 58, 50, 42, 34]) {
    if (USE_CWEBP) {
      execFileSync('cwebp', ['-quiet', '-q', String(quality), '-m', '6', pngPath, '-o', webpPath])
    } else {
      execFileSync(FFMPEG, [
        '-hide_banner', '-loglevel', 'error', '-y', '-i', pngPath,
        '-c:v', 'libwebp', '-quality', String(quality), '-compression_level', '6', webpPath,
      ])
    }
    const size = fs.statSync(webpPath).size
    if (size <= MAX_WEBP_BYTES) return { size, quality }
  }
  const finalSize = fs.statSync(webpPath).size
  throw new Error(`${path.basename(webpPath)} 体积 ${Math.round(finalSize / 1024)} KB，超过 300 KB 上限`)
}

function probeMedia(file) {
  const out = execFileSync(FFPROBE, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file,
  ], { encoding: 'utf8' })
  const parsed = JSON.parse(out)
  const stream = parsed.streams?.[0]
  return {
    width: Number(stream?.width) || 496,
    height: Number(stream?.height) || 864,
    durationSeconds: Number(parsed.format?.duration) || 5,
  }
}

function ensureFirstFilmAssets() {
  const required = ['product.jpg', 'still-1.jpg', 'still-2.jpg', 'still-3.jpg', 'ending.jpg', '1.mp4', '2.mp4', '3.mp4', 'music.mp3']
  for (const name of required) {
    const src = path.join(FIRST_FILM_DIR, name)
    if (!fs.existsSync(src)) throw new Error(`找不到仓库自带示例素材：${path.relative(repoRoot, src)}`)
  }
}

function productAngleNames(locale) {
  return locale === 'zh-CN'
    ? { front: '正面', side: '斜侧', capDetail: '瓶盖细节', inHand: '上手' }
    : { front: 'Front', side: 'Angle-45', capDetail: 'Cap-detail', inHand: 'In-hand' }
}

/** 阶段 A 素材：只放 4 张产品不同角度原图（不混生成图、不混视频），供 Shot 01「项目素材」展示。 */
function materializePreShootMedia(projectRoot, locale) {
  ensureFirstFilmAssets()
  const assetsDir = path.join(projectRoot, 'assets')
  fs.rmSync(assetsDir, { recursive: true, force: true })
  const importedDir = path.join(assetsDir, 'imported')
  fs.mkdirSync(importedDir, { recursive: true })

  const names = productAngleNames(locale)
  const frontFile = path.join(importedDir, `${names.front}.jpg`)
  const sideFile = path.join(importedDir, `${names.side}.jpg`)
  const capDetailFile = path.join(importedDir, `${names.capDetail}.jpg`)
  const inHandFile = path.join(importedDir, `${names.inHand}.jpg`)

  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'product.jpg'), frontFile)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-3.jpg'), sideFile)
  execFileSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', path.join(FIRST_FILM_DIR, 'product.jpg'),
    '-vf', 'crop=iw*0.72:ih*0.58:iw*0.14:ih*0.04',
    '-q:v', '2', capDetailFile,
  ])
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-2.jpg'), inHandFile)

  return {
    names,
    urls: {
      front: localUrl(`assets/imported/${names.front}.jpg`),
      side: localUrl(`assets/imported/${names.side}.jpg`),
      capDetail: localUrl(`assets/imported/${names.capDetail}.jpg`),
      inHand: localUrl(`assets/imported/${names.inHand}.jpg`),
    },
  }
}

/** 阶段 B 素材：在 4 张产品原图基础上补齐 6 镜静帧、第 3 镜新版对比图、3 段示例视频和配乐。 */
function materializeProductionMedia(projectRoot, locale) {
  const pre = materializePreShootMedia(projectRoot, locale)
  const importedDir = path.join(projectRoot, 'assets', 'imported')
  const generatedDir = path.join(projectRoot, 'assets', 'generated')
  fs.mkdirSync(generatedDir, { recursive: true })

  const files = {
    still1: { rel: 'assets/generated/shot-01-still.jpg', file: path.join(generatedDir, 'shot-01-still.jpg') },
    still2: { rel: 'assets/generated/shot-02-still.jpg', file: path.join(generatedDir, 'shot-02-still.jpg') },
    still3: { rel: 'assets/generated/shot-03-still.jpg', file: path.join(generatedDir, 'shot-03-still.jpg') },
    still4: { rel: 'assets/generated/shot-04-still.jpg', file: path.join(generatedDir, 'shot-04-still.jpg') },
    still5: { rel: 'assets/generated/shot-05-still.jpg', file: path.join(generatedDir, 'shot-05-still.jpg') },
    still6: { rel: 'assets/generated/shot-06-still.jpg', file: path.join(generatedDir, 'shot-06-still.jpg') },
    shot3Alt: { rel: 'assets/generated/shot-03-v2.jpg', file: path.join(generatedDir, 'shot-03-v2.jpg') },
    v1: { rel: 'assets/generated/shot-01.mp4', file: path.join(generatedDir, 'shot-01.mp4') },
    v2: { rel: 'assets/generated/shot-02.mp4', file: path.join(generatedDir, 'shot-02.mp4') },
    v3: { rel: 'assets/generated/shot-03.mp4', file: path.join(generatedDir, 'shot-03.mp4') },
    music: { rel: 'assets/imported/bgm.mp3', file: path.join(importedDir, 'bgm.mp3') },
  }

  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-1.jpg'), files.still1.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-2.jpg'), files.still2.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-3.jpg'), files.still3.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'ending.jpg'), files.still6.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, '1.mp4'), files.v1.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, '2.mp4'), files.v2.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, '3.mp4'), files.v3.file)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'music.mp3'), files.music.file)

  // 从示例视频里抽干净的帧做中段镜头与第 3 镜新版对比图
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '1.8', '-i', files.v1.file, '-frames:v', '1', '-q:v', '2', files.still4.file])
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '2.5', '-i', files.v2.file, '-frames:v', '1', '-q:v', '2', files.still5.file])
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '3.4', '-i', files.v3.file, '-frames:v', '1', '-q:v', '2', files.shot3Alt.file])

  const videoInfo = probeMedia(files.v1.file)
  return {
    names: pre.names,
    urls: {
      ...pre.urls,
      ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, localUrl(v.rel)])),
    },
    videoInfo,
    fps: 30,
    clipFrames: 150, // 每镜 5 秒，6 镜合计 30 秒
  }
}

function buildLocaleCopy(locale) {
  const zh = locale === 'zh-CN'
  const t = (a, b) => (zh ? a : b)
  return {
    projectName: t('牙膏 30 秒广告', '30s Toothpaste Ad'),
    docTitle: t('30 秒逐秒脚本', '30s Beat Script'),
    sbTitle: t('牙膏 30 秒分镜', '30s Ad Storyboard'),
    scriptLines: [
      t('片长：30 秒（9:16 竖屏） · 6 镜 × 5 秒', 'Runtime: 30s (9:16 vertical) · 6 shots × 5s'),
      t('00–05 秒｜镜 01 晨光台面：清晨柔光落在洗漱台，手拿起哑光白管牙膏。旁白：「早起第一件事，刷出清爽感。」', '00–05s | Shot 1 Morning sink: Soft daylight hits the vanity as a hand picks up the matte white toothpaste tube. VO: "Start every morning fresh."'),
      t('05–10 秒｜镜 02 挤出膏体：近景特写，旋开深绿瓶盖，挤出细腻膏体。旁白：「细腻微泡，入口温和不辣口。」', '05–10s | Shot 2 Squeeze paste: Close-up unscrewing the dark green cap and squeezing smooth paste onto bristles. VO: "Fine micro-foam, gentle on enamel."'),
      t('10–15 秒｜镜 03 窗边光影：牙膏管斜放在浅木窗台，阳光勾出磨砂质感。旁白：「草本清香，留住一整天的好口气。」', '10–15s | Shot 3 Window light: Matte tube resting on a sunlit ledge, highlighting clean surface texture. VO: "Clean herbal finish that lasts."'),
      t('15–20 秒｜镜 04 轻刷特写：柔和侧光下轻刷动作，水珠微反光。旁白：「刷完干净不紧绷，细节经得起近看。」', '15–20s | Shot 4 Brush detail: Soft side-lit macro motion with fresh water droplets. VO: "Polished clean without harshness."'),
      t('20–25 秒｜镜 05 清新水雾：清澈水流滑过陶瓷杯沿，画面明亮通透。旁白：「每天两分钟，清爽不将就。」', '20–25s | Shot 5 Fresh rinse: Clear water glides past the ceramic cup in bright morning light. VO: "Two minutes a day, effortlessly crisp."'),
      t('25–30 秒｜镜 06 结尾定版：牙膏管居中静立柔光桌面，留白放字卡。旁白：「温和护龈，早晚安心。」', '25–30s | Shot 6 Hero end: Toothpaste tube centered on a bright vanity with clean space for copy. VO: "Gentle daily care, morning and night."'),
    ],
    userAsk: t(
      '帮我检查这版 30 秒逐秒脚本，前 10 秒卖点够不够靠前？',
      'Can you review this 30s beat script and check if the main benefit lands early enough?',
    ),
    agentReply: t(
      '6 镜踩满 30 秒节奏很稳。建议把镜 02「细腻微泡、不辣口」提前到第 6 秒说完，这样客户审片时前 10 秒就能直接看到产品和核心卖点，后面 4 镜顺着给足质感与使用画面即可。',
      'The 6-shot pacing fits 30 seconds cleanly. I recommend moving the gentle micro-foam line up to 00:06 in Shot 2 so clients see both the product and core benefit inside the first 10 seconds.',
    ),
    agentReplySnippet: t('前 10 秒', 'first 10 seconds'),
    anchors: [
      {
        id: 'anchor-tube',
        kind: 'prop',
        name: t('哑光牙膏管', 'Matte tube'),
        description: t('纯白哑光软管搭配深绿螺旋盖，管身简约干净，均匀柔和自然光，无强反光。', 'Matte white squeeze tube with a dark green screw cap, clean minimalist body, soft even daylight, no harsh glare.'),
      },
      {
        id: 'anchor-sink',
        kind: 'scene',
        name: t('晨光洗漱台', 'Morning sink'),
        description: t('浅米色台面配柔和清晨侧窗光，背景素净留白，通透暖白影调，贯穿全片。', 'Warm off-white bathroom vanity with soft morning window light and a clean uncluttered background.'),
      },
    ],
    shots: [
      { id: 'shot-1', title: t('镜 01 晨光台面', 'Shot 1 Sink'), prompt: t('清晨柔光洗漱台，手自然拿起哑光白管牙膏，轻微推进，干净通透。', 'Soft morning vanity light, hand picks up matte white toothpaste tube, subtle push-in, clean framing.') },
      { id: 'shot-2', title: t('镜 02 挤出膏体', 'Shot 2 Squeeze'), prompt: t('近景特写，手稳稳挤出一段细腻白色牙膏膏体，柔和侧光，固定机位。', 'Close-up macro shot, hand squeezes smooth white toothpaste cleanly, soft side light, locked camera.') },
      { id: 'shot-3', title: t('镜 03 窗边光影', 'Shot 3 Window'), prompt: t('哑光牙膏管立在明亮窗台，晨光缓慢掠过磨砂管身，镜头轻移。', 'Matte toothpaste tube standing on a bright windowsill, soft sunlight sweeping across the surface, gentle pan.') },
      { id: 'shot-4', title: t('镜 04 轻刷特写', 'Shot 4 Detail'), prompt: t('柔和自然光下的细节特写，干净水珠微反光，画面稳定不晃。', 'Soft natural-light macro detail with crisp water droplets, steady framing.') },
      { id: 'shot-5', title: t('镜 05 清新水雾', 'Shot 5 Rinse'), prompt: t('浅色洗漱台旁清澈水流缓落，晨光通透，轻缓升格。', 'Clear water pouring beside a bright vanity in morning light, subtle slow motion.') },
      { id: 'shot-6', title: t('镜 06 结尾定版', 'Shot 6 Hero'), prompt: t('哑光牙膏管居中静立浅色桌面，柔和漫射光，顶部留出字卡空间。', 'Matte toothpaste tube centered on a bright vanity table, soft diffused light, clean headroom for end card.') },
    ],
    refNodeTitle: t('产品参考', 'Product ref'),
    firstFrameTitle: t('首帧', 'First frame'),
    lastFrameTitle: t('尾帧', 'Last frame'),
    caption1: t('早起第一件事，刷出清爽感，温和泡沫细致洁净不刺激', 'Start every morning fresh with fine gentle micro-foam that cleans softly'),
    caption2: t('温和护龈，早晚安心', 'Gentle daily care, morning and night'),
    historySaid: t('把镜 03 换成光影更稳的新版', 'Swapped Shot 3 to the steadier window-light version'),
  }
}

function buildWorkbenchDocument(c) {
  return {
    id: DOC_ID,
    version: 1,
    title: c.docTitle,
    updatedAt: 100,
    contentJson: {
      type: 'doc',
      content: c.scriptLines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
    },
  }
}

function writeProjectFiles(projectRoot, record) {
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const serialized = JSON.stringify(record, null, 2)
  fs.writeFileSync(path.join(projectRoot, 'project.json'), serialized)
  fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), serialized)
}

/** 阶段 A 项目：脚本已写完 + 仅导入 4 张产品原图，尚未拆镜/出片/上时间轴（状态完全自洽）。 */
function seedPreShootProject({ projectsDir, locale }) {
  const c = buildLocaleCopy(locale)
  const projectRoot = path.join(projectsDir, PROJECT_ID)
  fs.rmSync(projectRoot, { recursive: true, force: true })
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const pre = materializePreShootMedia(projectRoot, locale)

  const workbenchDocument = buildWorkbenchDocument(c)
  const timeline = {
    version: 1,
    fps: 30,
    scale: 1.4,
    playheadFrame: 0,
    aspectRatio: '9:16',
    tracks: [
      { id: 'imageTrack', type: 'image', label: '', clips: [] },
      { id: 'videoTrack', type: 'video', label: '', clips: [] },
      { id: 'audioTrack', type: 'audio', label: '', clips: [] },
    ],
    textClips: [],
    transitions: [],
  }
  const generationCanvas = {
    nodes: [],
    edges: [],
    selectedNodeIds: [],
    groups: [],
    canvasZoom: 0.72,
    canvasPan: { x: 60, y: 30 },
  }
  const payload = {
    workbenchDocuments: [workbenchDocument],
    activeDocumentId: DOC_ID,
    storyboardDesignsByDocumentId: {},
    activeStoryboardId: null,
    timeline,
    generationCanvas,
    storyboardPlan: null,
    storyboardPlanCommitted: false,
  }
  const record = {
    id: PROJECT_ID,
    name: c.projectName,
    version: 2,
    createdAt: 100,
    updatedAt: 110,
    savedAt: 110,
    revision: 1,
    lastKnownRootPath: projectRoot,
    workbenchDocument,
    timeline,
    generationCanvas,
    payload,
  }
  writeProjectFiles(projectRoot, record)
  return { projectRoot, copy: c, productNames: Object.values(pre.names) }
}

/** 阶段 B 项目：2 张已定妆锁定参考卡 + 6 镜全部已绑定且出片 + 6 段视频时间轴 + 2 条历史版本。 */
function seedProductionProject({ projectsDir, locale }) {
  const c = buildLocaleCopy(locale)
  const projectRoot = path.join(projectsDir, PROJECT_ID)
  fs.mkdirSync(path.join(projectRoot, '.nomi', 'timeline-versions'), { recursive: true })
  const media = materializeProductionMedia(projectRoot, locale)
  const u = media.urls

  const videoMetaBase = (shotId, modeId, previewHeight) => ({
    videoWidth: media.videoInfo.width,
    videoHeight: media.videoInfo.height,
    videoAspectRatio: media.videoInfo.width / media.videoInfo.height,
    previewHeight,
    modelVendor: FIXTURE_APIMART_VENDOR,
    vendor: FIXTURE_APIMART_VENDOR,
    modelKey: SEEDANCE_MODEL_KEY,
    modelLabel: 'Seedance 2.0',
    archetype: { id: 'seedance-2-apimart', modeId, variantId: 'standard' },
    archetypeParams: { size: '9:16', resolution: '720p', duration: 5, generate_audio: true },
    storyboardDesignId: SB_ID,
    shotId,
  })

  const anchorNodes = [
    {
      id: 'anchor-tube',
      kind: 'image',
      categoryId: 'anchors',
      title: c.anchors[0].name,
      prompt: c.anchors[0].description,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 60, y: 170 },
      size: { width: 190, height: 256 },
      result: { id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 },
      history: [{ id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 }],
      meta: {
        imageWidth: 1045,
        imageHeight: 1400,
        imageAspectRatio: 1045 / 1400,
        previewHeight: 256,
        storyboardDesignId: SB_ID,
        anchorId: 'anchor-tube',
        anchorKind: 'prop',
        referenceSheet: true,
        frozen: { at: FROZEN_AT, by: 'user' },
        modelVendor: FIXTURE_APIMART_VENDOR,
        vendor: FIXTURE_APIMART_VENDOR,
        modelKey: SEEDREAM_MODEL_KEY,
        modelLabel: 'Seedream 5.5',
      },
    },
    {
      id: 'anchor-sink',
      kind: 'image',
      categoryId: 'anchors',
      title: c.anchors[1].name,
      prompt: c.anchors[1].description,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 3200, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'anchor-sink-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 },
      history: [{ id: 'anchor-sink-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 }],
      meta: {
        imageWidth: 258,
        imageHeight: 448,
        imageAspectRatio: 258 / 448,
        previewHeight: 364,
        storyboardDesignId: SB_ID,
        anchorId: 'anchor-sink',
        anchorKind: 'scene',
        referenceSheet: true,
        frozen: { at: FROZEN_AT, by: 'user' },
        modelVendor: FIXTURE_APIMART_VENDOR,
        vendor: FIXTURE_APIMART_VENDOR,
        modelKey: SEEDREAM_MODEL_KEY,
        modelLabel: 'Seedream 5.5',
      },
    },
  ]

  // 画布分区布局（1280×800 @ zoom=0.72）：
  // · 区域 1（x: 60..820）：Shot 05 参考图 → 首帧 + 尾帧 → shot-2（选中后下方弹出约价发送栏，整组无遮挡）
  // · 区域 2（x: 1850）：Shot 06 shot-3 两版并排对比（Shot 05 时完全在视口外，拍 Shot 06 时平移居中展开宫格）
  // · 区域 3（x: 3200+）：其余 4 镜与场景参考卡（保证分镜表 6 镜全已绑定且已生成，同时不挤占 05/06 画面）
  const canvasNodes = [
    ...anchorNodes,
    {
      id: 'shot-2-first',
      kind: 'image',
      categoryId: 'shots',
      title: c.firstFrameTitle,
      prompt: c.shots[1].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 320, y: 30 },
      size: { width: 170, height: 296 },
      result: { id: 'shot-2-first-r1', type: 'image', url: u.still2, thumbnailUrl: u.still2, createdAt: 13 },
      history: [{ id: 'shot-2-first-r1', type: 'image', url: u.still2, thumbnailUrl: u.still2, createdAt: 13 }],
      meta: { imageWidth: 258, imageHeight: 448, imageAspectRatio: 258 / 448, previewHeight: 296 },
    },
    {
      id: 'shot-2-last',
      kind: 'image',
      categoryId: 'shots',
      title: c.lastFrameTitle,
      prompt: c.shots[2].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 320, y: 356 },
      size: { width: 170, height: 296 },
      result: { id: 'shot-2-last-r1', type: 'image', url: u.still3, thumbnailUrl: u.still3, createdAt: 14 },
      history: [{ id: 'shot-2-last-r1', type: 'image', url: u.still3, thumbnailUrl: u.still3, createdAt: 14 }],
      meta: { imageWidth: 258, imageHeight: 448, imageAspectRatio: 258 / 448, previewHeight: 296 },
    },
    {
      id: 'shot-2',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[1].title,
      prompt: c.shots[1].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 590, y: 90 },
      size: { width: 230, height: 400 },
      result: { id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 },
      history: [{ id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 }],
      meta: videoMetaBase('shot-2', 'firstlast', 400),
    },
    // Shot 06：单镜两版并排对比（当前主图为第 1 版，展开第 2 版供悬停「设为主图」条）
    {
      id: 'shot-3',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[2].title,
      prompt: c.shots[2].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 1850, y: 110 },
      size: { width: 230, height: 400 },
      result: { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
      history: [
        { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
        { id: 'shot-3-v2', type: 'video', url: u.v3, thumbnailUrl: u.shot3Alt, createdAt: 21, versionNo: 2 },
      ],
      meta: videoMetaBase('shot-3', 'i2v', 400),
    },
    {
      id: 'shot-1',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[0].title,
      prompt: c.shots[0].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 3480, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 },
      history: [{ id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 }],
      meta: videoMetaBase('shot-1', 'i2v', 364),
    },
    {
      id: 'shot-4',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[3].title,
      prompt: c.shots[3].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 3740, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'shot-4-v1', type: 'video', url: u.v1, thumbnailUrl: u.still4, createdAt: 17, versionNo: 1 },
      history: [{ id: 'shot-4-v1', type: 'video', url: u.v1, thumbnailUrl: u.still4, createdAt: 17, versionNo: 1 }],
      meta: videoMetaBase('shot-4', 'i2v', 364),
    },
    {
      id: 'shot-5',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[4].title,
      prompt: c.shots[4].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 4000, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'shot-5-v1', type: 'video', url: u.v2, thumbnailUrl: u.still5, createdAt: 18, versionNo: 1 },
      history: [{ id: 'shot-5-v1', type: 'video', url: u.v2, thumbnailUrl: u.still5, createdAt: 18, versionNo: 1 }],
      meta: videoMetaBase('shot-5', 'i2v', 364),
    },
    {
      id: 'shot-6',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[5].title,
      prompt: c.shots[5].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 4260, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'shot-6-v1', type: 'video', url: u.v3, thumbnailUrl: u.still6, createdAt: 19, versionNo: 1 },
      history: [{ id: 'shot-6-v1', type: 'video', url: u.v3, thumbnailUrl: u.still6, createdAt: 19, versionNo: 1 }],
      meta: videoMetaBase('shot-6', 'i2v', 364),
    },
  ]

  const canvasEdges = [
    { id: 'edge-ref-first', source: 'anchor-tube', target: 'shot-2-first', mode: 'reference', order: 0 },
    { id: 'edge-first-shot2', source: 'shot-2-first', target: 'shot-2', mode: 'first_frame', order: 0 },
    { id: 'edge-last-shot2', source: 'shot-2-last', target: 'shot-2', mode: 'last_frame', order: 1 },
  ]

  const tubeRef = { url: u.front, name: c.anchors[0].name, sourceNodeId: 'anchor-tube', anchorId: 'anchor-tube' }
  const sinkRef = { url: u.still1, name: c.anchors[1].name, sourceNodeId: 'anchor-sink', anchorId: 'anchor-sink' }
  const shotParams = { size: '9:16', resolution: '720p', duration: 5, generate_audio: true }

  const storyboardPlan = {
    title: c.sbTitle,
    aspectRatio: '9:16',
    anchors: [
      {
        id: 'anchor-tube',
        kind: 'prop',
        name: c.anchors[0].name,
        description: c.anchors[0].description,
        carrier: 'visual',
        modelKey: SEEDREAM_MODEL_KEY,
        modelVendor: FIXTURE_APIMART_VENDOR,
        referenceUrl: u.front,
        referenceKind: 'image',
        referenceSourceNodeId: 'anchor-tube',
      },
      {
        id: 'anchor-sink',
        kind: 'scene',
        name: c.anchors[1].name,
        description: c.anchors[1].description,
        carrier: 'visual',
        modelKey: SEEDREAM_MODEL_KEY,
        modelVendor: FIXTURE_APIMART_VENDOR,
        referenceUrl: u.still1,
        referenceKind: 'image',
        referenceSourceNodeId: 'anchor-sink',
      },
    ],
    shots: [
      {
        index: 1, shotId: 'shot-1', title: c.shots[0].title, prompt: c.shots[0].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, sinkRef] },
      },
      {
        index: 2, shotId: 'shot-2', title: c.shots[1].title, prompt: c.shots[1].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'firstlast', variantId: 'standard',
        params: shotParams,
        referenceBindings: {
          first_frame: [{ url: u.still2, name: c.firstFrameTitle, sourceNodeId: 'shot-2-first' }],
          last_frame: [{ url: u.still3, name: c.lastFrameTitle, sourceNodeId: 'shot-2-last' }],
        },
      },
      {
        index: 3, shotId: 'shot-3', title: c.shots[2].title, prompt: c.shots[2].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, sinkRef] },
      },
      {
        index: 4, shotId: 'shot-4', title: c.shots[3].title, prompt: c.shots[3].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-sink'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [sinkRef] },
      },
      {
        index: 5, shotId: 'shot-5', title: c.shots[4].title, prompt: c.shots[4].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-sink'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [sinkRef] },
      },
      {
        index: 6, shotId: 'shot-6', title: c.shots[5].title, prompt: c.shots[5].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, sinkRef] },
      },
    ],
  }

  const clipDur = media.clipFrames // 150 frames = 5s（示例 mp4 实长 5.056s，不会触发缺帧定格）
  const timeline = {
    version: 1,
    fps: media.fps,
    scale: 1.4,
    playheadFrame: 150,
    aspectRatio: '9:16',
    tracks: [
      { id: 'imageTrack', type: 'image', label: '', clips: [] },
      {
        id: 'videoTrack',
        type: 'video',
        label: '',
        clips: [
          { id: 'clip-1', type: 'video', sourceNodeId: 'shot-1', label: c.shots[0].title, startFrame: 0, endFrame: clipDur, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v1, thumbnailUrl: u.still1 },
          { id: 'clip-2', type: 'video', sourceNodeId: 'shot-2', label: c.shots[1].title, startFrame: clipDur, endFrame: clipDur * 2, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v2, thumbnailUrl: u.still2 },
          { id: 'clip-3', type: 'video', sourceNodeId: 'shot-3', label: c.shots[2].title, startFrame: clipDur * 2, endFrame: clipDur * 3, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v3, thumbnailUrl: u.shot3Alt },
          { id: 'clip-4', type: 'video', sourceNodeId: 'shot-4', label: c.shots[3].title, startFrame: clipDur * 3, endFrame: clipDur * 4, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v1, thumbnailUrl: u.still4 },
          { id: 'clip-5', type: 'video', sourceNodeId: 'shot-5', label: c.shots[4].title, startFrame: clipDur * 4, endFrame: clipDur * 5, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v2, thumbnailUrl: u.still5 },
          { id: 'clip-6', type: 'video', sourceNodeId: 'shot-6', label: c.shots[5].title, startFrame: clipDur * 5, endFrame: clipDur * 6, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v3, thumbnailUrl: u.still6 },
        ],
      },
      {
        id: 'audioTrack',
        type: 'audio',
        label: '',
        clips: [
          { id: 'bgm-1', type: 'audio', label: 'BGM', startFrame: 0, endFrame: 420, frameCount: 420, offsetStartFrame: 0, offsetEndFrame: 420, url: u.music, audio: { gainDb: -8, muted: false, fadeInFrames: 15, fadeOutFrames: 30 } },
        ],
      },
    ],
    textClips: [
      { id: 'txt-1', text: c.caption1, startFrame: 15, endFrame: 135, row: 0 },
      { id: 'txt-2', text: c.caption2, startFrame: clipDur * 5 + 15, endFrame: clipDur * 6 - 10, row: 0 },
    ],
    transitions: [
      { id: 'tr-1-2', fromClipId: 'clip-1', toClipId: 'clip-2', type: 'dissolve', durationFrames: 12 },
    ],
  }

  const generationCanvas = {
    nodes: canvasNodes,
    edges: canvasEdges,
    selectedNodeIds: [],
    groups: [],
    canvasZoom: 0.72,
    canvasPan: { x: 60, y: 30 },
  }

  const workbenchDocument = buildWorkbenchDocument(c)

  const storyboardDesign = {
    id: SB_ID,
    documentId: DOC_ID,
    title: c.sbTitle,
    plan: storyboardPlan,
    committed: true,
    status: 'committed',
    sourceDocumentUpdatedAt: 100,
    createdAt: 100,
    updatedAt: 120,
  }

  const payload = {
    workbenchDocuments: [workbenchDocument],
    activeDocumentId: DOC_ID,
    storyboardDesignsByDocumentId: { [DOC_ID]: [storyboardDesign] },
    activeStoryboardId: null,
    timeline,
    generationCanvas,
    storyboardPlan,
    storyboardPlanCommitted: true,
  }

  const record = {
    id: PROJECT_ID,
    name: c.projectName,
    version: 2,
    createdAt: 100,
    updatedAt: 120,
    savedAt: 120,
    revision: 2,
    lastKnownRootPath: projectRoot,
    workbenchDocument,
    timeline,
    generationCanvas,
    payload,
  }

  writeProjectFiles(projectRoot, record)

  // 种两条真实的历史版本文件（.nomi/timeline-versions/*.json.gz），让 Shot 07 历史版本面板列出改前与改后两版剪辑
  const earlierTimeline = structuredClone(timeline)
  earlierTimeline.tracks[1].clips[2].thumbnailUrl = u.still3
  earlierTimeline.transitions = []
  const versionFiles = [u.v1, u.v2, u.v3, u.music]
  const writeTimelineVersion = (stamp, contentHex, payloadObj) => {
    const gz = zlib.gzipSync(JSON.stringify(payloadObj))
    fs.writeFileSync(path.join(projectRoot, '.nomi', 'timeline-versions', `${stamp}-${contentHex}.json.gz`), gz)
  }
  const now = new Date()
  const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000)
  const twoMinAgo = new Date(now.getTime() - 2 * 60 * 1000)
  const stampOf = (d) => `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`

  writeTimelineVersion(stampOf(tenMinAgo), '1111222233334444', {
    at: tenMinAgo.toISOString(),
    content: '1111222233334444',
    by: 'you',
    done: [{ what: 'opened', count: 6 }],
    seconds: 30,
    files: versionFiles,
    timeline: earlierTimeline,
  })
  writeTimelineVersion(stampOf(twoMinAgo), '5555666677778888', {
    at: twoMinAgo.toISOString(),
    content: '5555666677778888',
    by: 'you',
    said: c.historySaid,
    done: [{ what: 'swapped', clip: { number: '3', title: c.shots[2].title } }],
    seconds: 30,
    files: versionFiles,
    timeline,
  })

  return { projectRoot, copy: c }
}

/**
 * 改写目录显示名与价目：
 * · 助手模型显示「DeepSeek V4」，全界面不出现 Fixture / Loopback；
 * · 照 tests/ux/agent-spend-priced-card.walk.mjs 的 APIMART_FIXTURE_PRICING 给 APIMart Seedance 2.0
 *   和 Seedream 5.5 配上真实快照同量级的目录价（Seedance 2.0 720p×5s = 7.1 积分，Seedream 5.5 2K = 0.28 积分），
 *   确保选中 shot-2 时发送键稳定印出「约 N 积分」。
 */
function configureCatalogForGuides(settingsDir) {
  const catalogPath = path.join(settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  for (const vendor of catalog.vendors ?? []) {
    if (vendor.key === FIXTURE_VENDOR) vendor.name = 'DeepSeek'
  }
  for (const model of catalog.models ?? []) {
    if (model.vendorKey === FIXTURE_VENDOR && model.modelKey === FIXTURE_TEXT_MODEL) {
      model.labelZh = 'DeepSeek V4'
    }
    if (model.vendorKey === FIXTURE_VENDOR && model.modelKey === FIXTURE_IMAGE_MODEL) {
      model.labelZh = 'Seedream 5.5'
    }
    if (model.vendorKey === FIXTURE_APIMART_VENDOR && model.modelKey === SEEDANCE_MODEL_KEY) {
      model.pricing = { cost: 7.1, enabled: true }
    }
    if (model.vendorKey === FIXTURE_APIMART_VENDOR && model.modelKey === SEEDREAM_MODEL_KEY) {
      model.pricing = { cost: 0.28, enabled: true }
    }
  }
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2))
}

/** 关掉「数据反馈已开启」/ "Usage data is on" 同意卡并等它消失。 */
async function dismissConsentCard(win, locale) {
  const candidates = [
    win.getByRole('button', { name: uiText(locale, 'agentPanelV4.consent.gotIt') }).first(),
    win.getByRole('button', { name: uiText(locale, 'agentPanelV4.consent.decline') }).first(),
  ]
  for (const button of candidates) {
    if (await button.isVisible().catch(() => false)) {
      await button.click()
      await button.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
      await win.waitForTimeout(300)
    }
  }
}

/** 收起右侧常驻 Agent 面板（只有 02 需要开着）。 */
async function ensureAgentCollapsed(win) {
  const panel = win.locator(AGENT_PANEL).first()
  if (await panel.isVisible().catch(() => false)) {
    await collapseAgentPanel(win, '收起右侧 Agent 面板')
    await win.waitForTimeout(300)
  }
}

/** 收起左侧任何开着的抽屉（文稿/素材等），避免盖住主工作区。 */
async function closeAnyLeftDrawer(win) {
  for (let i = 0; i < 3; i += 1) {
    const active = win.locator('[data-shell-rail-item][aria-pressed="true"]').first()
    if (!(await active.isVisible().catch(() => false))) return
    await active.click()
    await win.waitForTimeout(350)
  }
}

/** 拍前强制三项画面自检：不过就算这张失败（不写 WebP，落 fail PNG 继续下一张）。 */
async function assertCleanShotFrame(win, baseName) {
  const text = await win.evaluate(() => document.body.innerText || '')
  const rules = [
    {
      label: '出现数据反馈提示卡',
      pattern: /数据反馈已开启|要不要开启数据反馈|Data feedback|Usage data is on|Share usage data/i,
    },
    {
      label: '出现「缺」或「未生成」',
      pattern: /缺|未生成|\bMissing\b|\bNot generated\b/i,
    },
    {
      label: '出现内部/夹具词（Fixture/演练/test/take）',
      pattern: /\bFixture\b|演练|\btest\b|\btake\b|take\d+/i,
    },
  ]
  for (const rule of rules) {
    const match = rule.pattern.exec(text)
    if (match) {
      const start = Math.max(0, match.index - 24)
      const end = Math.min(text.length, match.index + match[0].length + 24)
      const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim()
      throw new Error(`${baseName} 自检未过：${rule.label}（命中「${match[0]}」，上下文：「${snippet}」）`)
    }
  }
}

/** 中键平移画布直到指定节点进入视野并停在期望 X 附近（给右侧版本宫格留出空间）。 */
async function panCanvasToNode(win, nodeId, { targetScreenX = 320 } = {}) {
  const node = win.locator(`[data-node-id="${nodeId}"]`).first()
  const stage = await win.locator(CANVAS_STAGE_SELECTOR).first().boundingBox()
  if (!stage) throw new Error('找不到画布舞台，无法平移到目标镜头')

  const dragBy = async (dx, dy = 0) => {
    const start = await findCanvasBlankPoint(win, { inset: 80 })
      ?? { x: Math.round(stage.x + stage.width / 2), y: Math.round(stage.y + stage.height / 2) }
    await win.mouse.move(start.x, start.y)
    await win.mouse.down({ button: 'middle' })
    await win.mouse.move(start.x + 2, start.y + 1)
    await win.mouse.move(start.x + dx, start.y + dy, { steps: 8 })
    await win.mouse.up({ button: 'middle' })
    await waitForCanvasViewportSettled(win)
  }

  for (let step = 0; step < 6; step += 1) {
    if (await node.isVisible().catch(() => false)) break
    await dragBy(-340, 0)
  }
  await node.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })

  for (let step = 0; step < 5; step += 1) {
    const box = await node.boundingBox()
    if (!box) break
    const dx = Math.round(targetScreenX - box.x)
    if (Math.abs(dx) <= 40) break
    const clamped = Math.max(-340, Math.min(340, dx))
    await dragBy(clamped, 0)
  }
  return node
}

async function openProjectFromLibrary(win, projectName, locale) {
  const card = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await card.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  await card.click({ timeout: stationTimeout({ operations: 2 }) })
  await win.locator('nav.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(900)
  await dismissConsentCard(win, locale)
}

async function recordLocale(locale) {
  const suffix = locale === 'zh-CN' ? 'zh' : 'en'
  const needPhaseA = PHASE_A_SHOTS.some(wanted)
  const needPhaseB = PHASE_B_SHOTS.some(wanted)
  if (!needPhaseA && !needPhaseB) return { succeeded: [], failed: [] }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `nomi-ad-guides-${suffix}-`))
  const world = buildWorld({ rootDir: tempRoot })
  const { settingsDir, userDataDir, projectsDir } = world
  // 假供应商要自己从头写目录（只新建、不覆盖），把 buildWorld 刚写的空目录让开。
  fs.rmSync(path.join(settingsDir, 'model-catalog.json'), { force: true })
  const fakeJianyingDrafts = path.join(tempRoot, 'jianying-drafts', 'com.lveditor.draft')
  fs.mkdirSync(fakeJianyingDrafts, { recursive: true })

  // safeStorage 加密身份必须与开发态 Electron 的 package.json name 一致（'nomi'），
  // 否则 apimart 密钥解出 'locked'，所有 apimart 模型不可用，[data-send-cost] 永远不出现。
  const fixture = await createAgentRuntimeFixture({
    rootDir: repoRoot,
    settingsDir,
    userDataDir,
    appName: 'nomi',
    generationProvider: 'apimart',
  })
  configureCatalogForGuides(settingsDir)

  const initialSeed = needPhaseA
    ? seedPreShootProject({ projectsDir, locale })
    : seedProductionProject({ projectsDir, locale })
  const c = initialSeed.copy
  const productNames = Object.values(productAngleNames(locale))

  let app = null
  const succeeded = []
  const failed = []

  try {
    const launched = await launchNomiApp({
      name: `ad-guides-${suffix}`,
      world,
      viewportSize: VIEWPORT,
      mainRequire: path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs'),
      args: ['--force-device-scale-factor=2', '--disable-gpu', '--no-proxy-server'],
      env: {
        NOMI_JIANYING_DRAFTS_DIR: fakeJianyingDrafts,
        NOMI_TEST_NETWORK_GUARD: '1',
        NOMI_E2E_PRODUCTION_FIXTURE: '1',
        NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL,
        NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fixture.baseURL }]),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL,
      },
      initialLocalStorage: {
        'nomi:locale:v1': locale,
        'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
        'nomi.sendCostUnit': 'credits',
        'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }),
      },
      settleMs: 1500,
    })
    app = launched.app
    const win = launched.win
    const settle = (ms = 700) => win.waitForTimeout(ms)

    const runShot = async (baseName, fn) => {
      if (!wanted(baseName)) return
      try {
        await fn()
        await dismissConsentCard(win, locale)
        await assertCleanShotFrame(win, baseName)
        const tmpPng = path.join(tempRoot, `${baseName}-${suffix}.png`)
        const outPath = path.join(OUT_DIR, `${baseName}-${suffix}.webp`)
        await screenshotSettled(win, { path: tmpPng })
        const { size, quality } = encodeWebpUnderLimit(tmpPng, outPath)
        const rel = path.relative(repoRoot, outPath)
        succeeded.push(rel)
        console.log(`captured ${rel} (${(size / 1024).toFixed(0)} KB, q=${quality})`)
      } catch (err) {
        const failPath = path.join(OUT_DIR, `${baseName}-fail-${suffix}.png`)
        await win.screenshot({ path: failPath }).catch(() => undefined)
        const reason = err instanceof Error ? err.message : String(err)
        const relFail = path.relative(repoRoot, failPath)
        failed.push({ locale, shot: `${baseName}-${suffix}`, reason, failPath: relFail })
        console.error(`FAILED ${baseName}-${suffix}: ${reason}\n  saved failure frame: ${relFail}`)
      }
    }

    await openProjectFromLibrary(win, c.projectName, locale)

    // ── 阶段 A（脚本/素材前期）：01–02 ────────────────────────────────────────
    if (needPhaseA) {
      await runShot('01-assets-four-angles', async () => {
        await win.locator('.nomi-stepper__step[data-mode="creation"]').first().click()
        await settle(600)
        await ensureAgentCollapsed(win)
        const assetsTab = win.locator('[data-shell-rail-item="assets"]').first()
        if ((await assetsTab.getAttribute('aria-pressed')) !== 'true') {
          await assetsTab.click()
          await settle(700)
        }
        const projectAssetsTab = win.getByRole('tab', { name: uiText(locale, 'assetLibrary.projectAssets') }).first()
        await projectAssetsTab.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await projectAssetsTab.click()
        await settle(700)
        for (const name of productNames) {
          await win.getByText(name, { exact: false }).first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        }
      })

      await runShot('02-script-by-second', async () => {
        await win.locator('.nomi-stepper__step[data-mode="creation"]').first().click()
        await settle(400)
        // 先收起左侧抽屉，让整段逐秒脚本从第一个字完整露出来
        await closeAnyLeftDrawer(win)
        await win.locator('.ProseMirror').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await ensureAgentPanelOpen(win, '展开右侧助手面板', { form: 'dock' })
        await dismissConsentCard(win, locale)

        const turn = fixture.expectText({
          label: `shot-02-script-qa-${suffix}`,
          reply: { type: 'text', text: c.agentReply },
        })
        const composerInput = win.locator('[data-v4-block="composer"] [data-v4-control="input"]').first()
        await composerInput.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await composerInput.click()
        await composerInput.fill(c.userAsk)
        await win.locator('[data-v4-block="composer"] [data-v4-control="send"]').first().click()
        await turn.received
        await win.locator('[data-v4-block="assistant"]').filter({ hasText: c.agentReplySnippet }).first()
          .waitFor({ state: 'visible', timeout: stationTimeout({ operations: 3 }) })
        await settle(800)
      })
    }

    // ── 切到阶段 B（成片项目）：03–09 ─────────────────────────────────────────
    if (needPhaseA && needPhaseB) {
      await backToLibrary(win, { label: '回到项目库升级项目到成片阶段' })
      seedProductionProject({ projectsDir, locale })
      await win.reload({ waitUntil: 'domcontentloaded' })
      await settle(1000)
      await openProjectFromLibrary(win, c.projectName, locale)
    }

    if (needPhaseB) {
      let storyboardOpened = false
      const ensureStoryboardOpen = async () => {
        await win.locator('.nomi-stepper__step[data-mode="creation"]').first().click()
        await settle(500)
        await ensureAgentCollapsed(win)
        if (!storyboardOpened) {
          const docsTab = win.locator('[data-shell-rail-item="docs"]').first()
          if ((await docsTab.getAttribute('aria-pressed')) !== 'true') {
            await docsTab.click()
            await settle(600)
          }
          await win.locator(`[data-storyboard-row="${SB_ID}"]`).first().click({ timeout: stationTimeout({ operations: 2 }) })
          await win.locator('[data-storyboard-anchors="true"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
          storyboardOpened = true
        }
        await closeAnyLeftDrawer(win)
        await settle(500)
      }

      await runShot('03-storyboard-table', async () => {
        await ensureStoryboardOpen()
        const anchorToggle = win.locator('[data-storyboard-anchors-toggle="true"]').first()
        if ((await anchorToggle.getAttribute('aria-expanded')) === 'true') {
          await anchorToggle.click()
          await settle(400)
        }
        await settle(600)
      })

      await runShot('04-consistency-anchors', async () => {
        await ensureStoryboardOpen()
        const anchorToggle = win.locator('[data-storyboard-anchors-toggle="true"]').first()
        if ((await anchorToggle.getAttribute('aria-expanded')) !== 'true') {
          await anchorToggle.click()
          await settle(700)
        }
        await win.locator('[data-storyboard-anchor-row="anchor-tube"]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await win.locator('[data-storyboard-anchor-row="anchor-sink"]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        const anchorZoneText = await win.locator('[data-storyboard-anchors="true"]').first().innerText()
        if (/默认模型|Default model/i.test(anchorZoneText)) {
          throw new Error(`04-consistency-anchors 参考卡仍显示默认模型：${anchorZoneText.replace(/\s+/g, ' ').slice(0, 120)}`)
        }
        await settle(500)
      })

      await runShot('05-canvas-refs-and-cost', async () => {
        await win.locator('.nomi-stepper__step[data-mode="generation"]').first().click()
        await settle(900)
        await closeAnyLeftDrawer(win)
        await ensureAgentCollapsed(win)
        for (const nodeId of ['anchor-tube', 'shot-2-first', 'shot-2-last', 'shot-2']) {
          await win.locator(`[data-node-id="${nodeId}"]`).first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        }
        const shot2Node = win.locator('[data-node-id="shot-2"]').first()
        await shot2Node.click()
        const costBadge = win.locator('[data-send-cost="credits"]').first()
        await costBadge.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        const costText = (await costBadge.innerText()).trim()
        if (!/积分|credits/i.test(costText)) {
          throw new Error(`05-canvas-refs-and-cost 发送键未显示约多少积分，实际为：「${costText}」`)
        }
        await panCanvasUntilInside(win, costBadge).catch(() => undefined)
        await settle(700)
      })

      await runShot('06-canvas-two-takes', async () => {
        await win.locator('.nomi-stepper__step[data-mode="generation"]').first().click()
        await settle(500)
        await closeAnyLeftDrawer(win)
        await ensureAgentCollapsed(win)
        await win.keyboard.press('Escape')
        await settle(300)

        const shot3Node = await panCanvasToNode(win, 'shot-3', { targetScreenX: 300 })
        const versionBadge = shot3Node.locator('[data-version-badge]').first()
        await versionBadge.click({ timeout: stationTimeout({ operations: 2 }) })
        const versionGrid = win.locator('[data-version-grid="shot-3"]').first()
        await versionGrid.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await panCanvasUntilInside(win, versionGrid).catch(() => undefined)
        const versionCard2 = win.locator('[data-version-grid="shot-3"] [data-version-card="2"]').first()
        await versionCard2.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await versionCard2.hover()
        await win.locator('[data-version-card-bar]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await settle(600)
      })

      await runShot('07-timeline-history', async () => {
        await win.locator('.nomi-stepper__step[data-mode="preview"]').first().click()
        await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
        await ensureAgentCollapsed(win)
        await settle(800)
        const versionsBtn = win.locator('[data-toolbar-item="versions"]').first()
        await versionsBtn.click({ timeout: stationTimeout({ operations: 2 }) })
        await win.locator('[data-version-list="true"]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        const rows = win.locator('[data-version-row]')
        if ((await rows.count()) >= 2) {
          await rows.nth(1).locator('button').first().click()
          await settle(700)
        }
      })

      const ensureExportCardOpen = async () => {
        await win.locator('.nomi-stepper__step[data-mode="preview"]').first().click()
        await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
        await ensureAgentCollapsed(win)
        if (await win.locator('[data-version-list="true"]').first().isVisible().catch(() => false)) {
          await win.keyboard.press('Escape')
          await settle(250)
          await win.keyboard.press('Escape')
          await settle(350)
        }
        const jianyingBtn = win.locator('[data-export-card] [data-export-jianying="true"]').first()
        if (!(await jianyingBtn.isVisible().catch(() => false))) {
          await win.locator('[data-shell-topbar] [data-shell-export]').first().click({ timeout: stationTimeout({ operations: 2 }) })
          await jianyingBtn.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        }
        await settle(500)
        return jianyingBtn
      }

      await runShot('08-export-card-jianying', async () => {
        await ensureExportCardOpen()
      })

      await runShot('09-jianying-receipt', async () => {
        const jianyingBtn = await ensureExportCardOpen()
        await jianyingBtn.click()
        const receipt = win.locator('[data-jianying-receipt="done"]').first()
        await receipt.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 6 }) })
        await settle(700)
      })
    }
  } finally {
    if (app) await app.close().catch(() => undefined)
    await fixture.close().catch(() => undefined)
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
  return { succeeded, failed }
}

const totalSucceeded = []
const totalFailed = []
for (const locale of LOCALES) {
  const { succeeded, failed } = await recordLocale(locale)
  totalSucceeded.push(...succeeded)
  totalFailed.push(...failed)
}

console.log(`\nad-guides-media 汇总：成功 ${totalSucceeded.length} 张，失败 ${totalFailed.length} 张（目录：${path.relative(repoRoot, OUT_DIR)}）`)
for (const file of totalSucceeded) console.log(`  [OK]   ${file}`)
for (const item of totalFailed) console.error(`  [FAIL] ${item.shot} (${item.locale}): ${item.reason} -> ${item.failPath}`)
if (totalFailed.length > 0) process.exitCode = 1
