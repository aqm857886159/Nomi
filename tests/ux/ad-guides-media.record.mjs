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
//   · 助手模型显示名为「DeepSeek V4」，画面里不出现 Fixture / 演练 / test 等字样；
//   · 唯一夹具项目：「牙膏 30 秒广告」/「30s Toothpaste Ad」（6 镜），画面与产品图全部取自仓库自带示例片
//     resources/first-film/{product.jpg,still-1.jpg,still-2.jpg,still-3.jpg,ending.jpg,1.mp4,2.mp4,3.mp4,music.mp3}；
//   · 亮色主题、1280×800 @ 2x（2560×1600）、转 WebP 且每张 ≤ 300 KB，写入 marketing/assets/ad-guides-2026-12-29/；
//   · 拍「去剪映」回执时通过 NOMI_JIANYING_DRAFTS_DIR 指到本次临时目录，绝不碰本机真实剪映草稿目录。
//   · 说明：原清单第 7 张「时间轴选中一段，工具条上有重新生成」在 0.25.2 不存在——正常片段选中时工具条不显示重新生成
//     （TimelineToolbar.tsx:88-93 仅故障/缺素材片段才出；正常片段重拍在右侧属性卡「版本 → 再出一版」），故本脚本只拍 9 张。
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
const { uiText } = await import('./full-walk/invariants.mjs')
const {
  createAgentRuntimeFixture,
  FIXTURE_APIMART_API_KEY,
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

/** 全部视觉/音频素材取自仓库自带示例片 resources/first-film/，并裁出 4 张产品不同角度的图放进素材目录。 */
function materializeProjectMedia(projectRoot) {
  const required = ['product.jpg', 'still-1.jpg', 'still-2.jpg', 'still-3.jpg', 'ending.jpg', '1.mp4', '2.mp4', '3.mp4', 'music.mp3']
  for (const name of required) {
    const src = path.join(FIRST_FILM_DIR, name)
    if (!fs.existsSync(src)) throw new Error(`找不到仓库自带示例素材：${path.relative(repoRoot, src)}`)
  }
  const importedDir = path.join(projectRoot, 'assets', 'imported')
  const generatedDir = path.join(projectRoot, 'assets', 'generated')
  fs.mkdirSync(importedDir, { recursive: true })
  fs.mkdirSync(generatedDir, { recursive: true })

  // 4 张产品不同角度原图（供 Shot 1 素材目录展示：正面、斜侧、挤压特写、瓶盖细节）
  const frontPath = path.join(importedDir, '01-front.jpg')
  const sidePath = path.join(importedDir, '02-angle-45.jpg')
  const squeezePath = path.join(importedDir, '03-texture.jpg')
  const capDetailPath = path.join(importedDir, '04-cap-detail.jpg')
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'product.jpg'), frontPath)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-3.jpg'), sidePath)
  fs.copyFileSync(path.join(FIRST_FILM_DIR, 'still-2.jpg'), squeezePath)
  execFileSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', path.join(FIRST_FILM_DIR, 'product.jpg'),
    '-vf', 'crop=iw*0.72:ih*0.58:iw*0.14:ih*0.04',
    '-q:v', '2', capDetailPath,
  ])

  // 6 镜静帧与视频素材（全量派生自 resources/first-film/）
  const files = {
    front: { rel: 'assets/imported/01-front.jpg', file: frontPath },
    side: { rel: 'assets/imported/02-angle-45.jpg', file: sidePath },
    squeeze: { rel: 'assets/imported/03-texture.jpg', file: squeezePath },
    capDetail: { rel: 'assets/imported/04-cap-detail.jpg', file: capDetailPath },
    still1: { rel: 'assets/generated/shot-01-still.jpg', file: path.join(generatedDir, 'shot-01-still.jpg') },
    still2: { rel: 'assets/generated/shot-02-still.jpg', file: path.join(generatedDir, 'shot-02-still.jpg') },
    still3: { rel: 'assets/generated/shot-03-still.jpg', file: path.join(generatedDir, 'shot-03-still.jpg') },
    still4: { rel: 'assets/generated/shot-04-still.jpg', file: path.join(generatedDir, 'shot-04-still.jpg') },
    still5: { rel: 'assets/generated/shot-05-still.jpg', file: path.join(generatedDir, 'shot-05-still.jpg') },
    still6: { rel: 'assets/generated/shot-06-still.jpg', file: path.join(generatedDir, 'shot-06-still.jpg') },
    shot3Alt: { rel: 'assets/generated/shot-03-take2.jpg', file: path.join(generatedDir, 'shot-03-take2.jpg') },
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
    urls: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, localUrl(v.rel)])),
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
    historySaid: t('把镜 03 换成光影更稳的新版', 'Swapped Shot 3 to the steadier window-light take'),
  }
}

function seedProjectAndVersions({ projectsDir, locale }) {
  const c = buildLocaleCopy(locale)
  const projectRoot = path.join(projectsDir, PROJECT_ID)
  fs.mkdirSync(path.join(projectRoot, '.nomi', 'timeline-versions'), { recursive: true })
  const media = materializeProjectMedia(projectRoot)
  const u = media.urls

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
      position: { x: 60, y: 180 },
      size: { width: 210, height: 280 },
      result: { id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 },
      history: [{ id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 }],
      meta: { imageWidth: 1045, imageHeight: 1400, imageAspectRatio: 1045 / 1400, previewHeight: 280, frozen: true, anchorId: 'anchor-tube' },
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
      position: { x: 2040, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'anchor-sink-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 },
      history: [{ id: 'anchor-sink-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 }],
      meta: { imageWidth: 258, imageHeight: 448, imageAspectRatio: 258 / 448, previewHeight: 364, frozen: true, anchorId: 'anchor-sink' },
    },
  ]

  // 画布核心演示区（供 Shot 5 参考+首尾帧+约价，以及 Shot 6 两版并排对比，互不遮挡）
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
      position: { x: 350, y: 50 },
      size: { width: 196, height: 340 },
      result: { id: 'shot-2-first-r1', type: 'image', url: u.still2, thumbnailUrl: u.still2, createdAt: 13 },
      history: [{ id: 'shot-2-first-r1', type: 'image', url: u.still2, thumbnailUrl: u.still2, createdAt: 13 }],
      meta: { imageWidth: 258, imageHeight: 448, imageAspectRatio: 258 / 448, previewHeight: 340 },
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
      position: { x: 350, y: 420 },
      size: { width: 196, height: 340 },
      result: { id: 'shot-2-last-r1', type: 'image', url: u.still3, thumbnailUrl: u.still3, createdAt: 14 },
      history: [{ id: 'shot-2-last-r1', type: 'image', url: u.still3, thumbnailUrl: u.still3, createdAt: 14 }],
      meta: { imageWidth: 258, imageHeight: 448, imageAspectRatio: 258 / 448, previewHeight: 340 },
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
      position: { x: 640, y: 140 },
      size: { width: 250, height: 436 },
      result: { id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 },
      history: [{ id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 }],
      meta: {
        videoWidth: media.videoInfo.width,
        videoHeight: media.videoInfo.height,
        videoAspectRatio: media.videoInfo.width / media.videoInfo.height,
        previewHeight: 436,
        vendor: 'apimart',
        model: 'doubao-seedance-2.0',
        archetype: { id: 'seedance-2-apimart', modeId: 'firstlast', variantId: 'standard' },
        archetypeParams: { size: '9:16', resolution: '720p', duration: 5, generate_audio: true },
        shotId: 'shot-2',
      },
    },
    // Shot 6：单镜两版并排对比（当前主图为第 1 版，展开第 2 版供悬停「设为主图」）
    {
      id: 'shot-3',
      kind: 'video',
      categoryId: 'shots',
      title: c.shots[2].title,
      prompt: c.shots[2].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 1260, y: 140 },
      size: { width: 250, height: 436 },
      result: { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
      history: [
        { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
        { id: 'shot-3-v2', type: 'video', url: u.v3, thumbnailUrl: u.shot3Alt, createdAt: 21, versionNo: 2 },
      ],
      meta: {
        videoWidth: media.videoInfo.width,
        videoHeight: media.videoInfo.height,
        videoAspectRatio: media.videoInfo.width / media.videoInfo.height,
        previewHeight: 436,
        vendor: 'apimart',
        model: 'doubao-seedance-2.0',
        archetype: { id: 'seedance-2-apimart', modeId: 'i2v', variantId: 'standard' },
        archetypeParams: { size: '9:16', resolution: '720p', duration: 5, generate_audio: true },
        shotId: 'shot-3',
      },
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
      position: { x: 2320, y: 150 },
      size: { width: 210, height: 364 },
      result: { id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 },
      history: [{ id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 }],
      meta: { videoWidth: media.videoInfo.width, videoHeight: media.videoInfo.height, videoAspectRatio: media.videoInfo.width / media.videoInfo.height, previewHeight: 364, shotId: 'shot-1' },
    },
  ]

  const canvasEdges = [
    { id: 'edge-ref-first', source: 'anchor-tube', target: 'shot-2-first', mode: 'reference', order: 0 },
    { id: 'edge-first-shot2', source: 'shot-2-first', target: 'shot-2', mode: 'first_frame', order: 0 },
    { id: 'edge-last-shot2', source: 'shot-2-last', target: 'shot-2', mode: 'last_frame', order: 1 },
  ]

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
        referenceUrl: u.still1,
        referenceKind: 'image',
        referenceSourceNodeId: 'anchor-sink',
      },
    ],
    shots: [
      { index: 1, shotId: 'shot-1', title: c.shots[0].title, prompt: c.shots[0].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'i2v', firstFrameUrl: u.still1 },
      { index: 2, shotId: 'shot-2', title: c.shots[1].title, prompt: c.shots[1].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-tube'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'firstlast', firstFrameUrl: u.still2 },
      { index: 3, shotId: 'shot-3', title: c.shots[2].title, prompt: c.shots[2].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'i2v', firstFrameUrl: u.still3 },
      { index: 4, shotId: 'shot-4', title: c.shots[3].title, prompt: c.shots[3].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-sink'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'i2v', firstFrameUrl: u.still4 },
      { index: 5, shotId: 'shot-5', title: c.shots[4].title, prompt: c.shots[4].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-sink'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'i2v', firstFrameUrl: u.still5 },
      { index: 6, shotId: 'shot-6', title: c.shots[5].title, prompt: c.shots[5].prompt, durationSec: 5, shotKind: 'video', anchorIds: ['anchor-tube', 'anchor-sink'], modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'i2v', firstFrameUrl: u.still6 },
    ],
  }

  const clipDur = media.clipFrames // 150 frames = 5s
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
          { id: 'clip-4', type: 'image', label: c.shots[3].title, startFrame: clipDur * 3, endFrame: clipDur * 4, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.still4, thumbnailUrl: u.still4 },
          { id: 'clip-5', type: 'image', label: c.shots[4].title, startFrame: clipDur * 4, endFrame: clipDur * 5, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.still5, thumbnailUrl: u.still5 },
          { id: 'clip-6', type: 'image', label: c.shots[5].title, startFrame: clipDur * 5, endFrame: clipDur * 6, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.still6, thumbnailUrl: u.still6 },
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
    canvasPan: { x: 40, y: 20 },
  }

  const workbenchDocument = {
    id: DOC_ID,
    version: 1,
    title: c.docTitle,
    updatedAt: 100,
    contentJson: {
      type: 'doc',
      content: c.scriptLines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
    },
  }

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

  const serialized = JSON.stringify(record, null, 2)
  fs.writeFileSync(path.join(projectRoot, 'project.json'), serialized)
  fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), serialized)

  // 种两条真实的历史版本文件（.nomi/timeline-versions/*.json.gz），让 Shot 7 历史版本面板列出改前与改后两版剪辑
  const earlierTimeline = structuredClone(timeline)
  earlierTimeline.tracks[1].clips[2].thumbnailUrl = u.still3
  earlierTimeline.transitions = []
  const versionFiles = [u.v1, u.v2, u.v3, u.still4, u.still5, u.still6, u.music]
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

/** 改写目录显示名：助手模型显示「DeepSeek V4」，全界面不出现 Fixture / Loopback。 */
function sanitizeCatalogDisplayNames(settingsDir) {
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
  }
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2))
}

async function recordLocale(locale) {
  const suffix = locale === 'zh-CN' ? 'zh' : 'en'
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `nomi-ad-guides-${suffix}-`))
  const world = buildWorld({ rootDir: tempRoot })
  const { settingsDir, userDataDir, projectsDir } = world
  // 假供应商要自己从头写目录（只新建、不覆盖），把 buildWorld 刚写的空目录让开。
  fs.rmSync(path.join(settingsDir, 'model-catalog.json'), { force: true })
  const fakeJianyingDrafts = path.join(tempRoot, 'jianying-drafts', 'com.lveditor.draft')
  fs.mkdirSync(fakeJianyingDrafts, { recursive: true })

  const appName = `ad-guides-${suffix}`
  const fixture = await createAgentRuntimeFixture({
    rootDir: repoRoot,
    settingsDir,
    userDataDir,
    appName,
    generationProvider: 'apimart',
  })
  sanitizeCatalogDisplayNames(settingsDir)
  const { copy: c } = seedProjectAndVersions({ projectsDir, locale })

  let app = null
  const written = []
  try {
    const launched = await launchNomiApp({
      name: appName,
      world,
      viewportSize: VIEWPORT,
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
        'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }),
      },
      settleMs: 1500,
    })
    app = launched.app
    const win = launched.win
    const settle = (ms = 800) => win.waitForTimeout(ms)

    const capture = async (baseName) => {
      if (!wanted(baseName)) return
      const tmpPng = path.join(tempRoot, `${baseName}-${suffix}.png`)
      const outPath = path.join(OUT_DIR, `${baseName}-${suffix}.webp`)
      await screenshotSettled(win, { path: tmpPng })
      const { size, quality } = encodeWebpUnderLimit(tmpPng, outPath)
      const rel = path.relative(repoRoot, outPath)
      written.push(rel)
      console.log(`captured ${rel} (${(size / 1024).toFixed(0)} KB, q=${quality})`)
    }

    // 打开唯一夹具项目
    await win.locator('[data-project-card="true"]').filter({ hasText: c.projectName }).first().click({ timeout: stationTimeout({ operations: 2 }) })
    await win.locator('nav.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(1000)

    // 关闭首次隐私/同意提示（如出现）
    const decline = win.getByRole('button', { name: uiText(locale, 'agentPanelV4.consent.decline') }).first()
    if (await decline.isVisible().catch(() => false)) {
      await decline.click()
      await settle(400)
    }

    // ── Shot 1：素材目录里放着产品四个角度的图 ────────────────────────────────
    await win.locator('.nomi-stepper__step[data-mode="creation"]').first().click()
    await settle(800)
    const assetsTab = win.locator('[data-shell-rail-item="assets"]').first()
    if ((await assetsTab.getAttribute('aria-pressed')) !== 'true') {
      await assetsTab.click()
      await settle(900)
    }
    await capture('01-assets-four-angles')

    // ── Shot 2：写作页：逐秒脚本（助手模型显示 DeepSeek V4） ──────────────────
    const docsTab = win.locator('[data-shell-rail-item="docs"]').first()
    if ((await docsTab.getAttribute('aria-pressed')) !== 'true') {
      await docsTab.click()
      await settle(700)
    }
    await win.locator('.ProseMirror').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(600)
    await capture('02-script-by-second')

    // ── Shot 3：分镜表：一镜一行 ──────────────────────────────────────────────
    await win.locator(`[data-storyboard-row="${SB_ID}"]`).first().click({ timeout: stationTimeout({ operations: 2 }) })
    await win.locator('[data-storyboard-anchors="true"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(900)
    await capture('03-storyboard-table')

    // ── Shot 4：「跨镜头要一致的」里两张参考卡（展开态） ───────────────────────
    const anchorToggle = win.locator('[data-storyboard-anchors-toggle="true"]').first()
    if ((await anchorToggle.getAttribute('aria-expanded')) !== 'true') {
      await anchorToggle.click()
      await settle(700)
    }
    await capture('04-consistency-anchors')

    // ── Shot 5：画布上参考图连着一镜，首帧尾帧都接上，发送键旁有约多少积分 ────
    await win.locator('.nomi-stepper__step[data-mode="generation"]').first().click()
    await settle(1000)
    // 收起左侧抽屉，给画布留足空间
    const openDrawerItem = win.locator('[data-shell-rail-item][aria-pressed="true"]').first()
    if (await openDrawerItem.isVisible().catch(() => false)) {
      await openDrawerItem.click()
      await settle(400)
    }
    const shot2Node = win.locator('[data-node-id="shot-2"]').first()
    await shot2Node.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await shot2Node.click()
    await win.locator('[data-send-cost]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(800)
    await capture('05-canvas-refs-and-cost')

    // ── Shot 6：一镜的两版并排对比，正要换成新的那版 ──────────────────────────
    // 先取消选中 shot-2，再展开 shot-3 的版本宫格并悬停第 2 版露出「设为主图」条
    await win.keyboard.press('Escape')
    await settle(300)
    const shot3Node = win.locator('[data-node-id="shot-3"]').first()
    await shot3Node.scrollIntoViewIfNeeded().catch(() => undefined)
    const versionBadge = shot3Node.locator('[data-version-badge]').first()
    await versionBadge.click({ timeout: stationTimeout({ operations: 2 }) })
    const versionCard2 = win.locator('[data-version-grid="shot-3"] [data-version-card="2"]').first()
    await versionCard2.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await versionCard2.hover()
    await win.locator('[data-version-card-bar]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(600)
    await capture('06-canvas-two-takes')

    // ── Shot 7：时间轴「历史版本」面板 ────────────────────────────────────────
    await win.locator('.nomi-stepper__step[data-mode="preview"]').first().click()
    await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(900)
    const versionsBtn = win.locator('[data-toolbar-item="versions"]').first()
    await versionsBtn.click({ timeout: stationTimeout({ operations: 2 }) })
    await win.locator('[data-version-list="true"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    // 点较早那一行，展示「回到这版」按钮
    const rows = win.locator('[data-version-row]')
    if ((await rows.count()) >= 2) {
      await rows.nth(1).locator('button').first().click()
      await settle(700)
    }
    await capture('07-timeline-history')

    // 退回当前剪辑状态并关掉历史版本面板（Esc 一次放下正在看的旧版，再按一次关掉面板），才能打开导出小卡
    await win.keyboard.press('Escape')
    await settle(300)
    await win.keyboard.press('Escape')
    await settle(400)

    // ── Shot 8：导出小卡开着，看得见「去剪映」 ────────────────────────────────
    const exportBtn = win.locator('[data-shell-topbar] [data-shell-export]').first()
    await exportBtn.click({ timeout: stationTimeout({ operations: 2 }) })
    await win.locator('[data-export-card] [data-export-jianying="true"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await settle(600)
    await capture('08-export-card-jianying')

    // ── Shot 9：送完以后的回执（草稿名、差异清单；写到临时剪映目录） ───────────
    await win.locator('[data-export-card] [data-export-jianying="true"]').first().click()
    const receipt = win.locator('[data-jianying-receipt="done"]').first()
    await receipt.waitFor({ timeout: stationTimeout({ operations: 6 }) })
    await settle(700)
    await capture('09-jianying-receipt')
  } finally {
    if (app) await app.close().catch(() => undefined)
    await fixture.close().catch(() => undefined)
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
  return written
}

const all = []
for (const locale of LOCALES) all.push(...await recordLocale(locale))
console.log(`\nad-guides-media: 共输出 ${all.length} 张 WebP 到 ${path.relative(repoRoot, OUT_DIR)}`)
