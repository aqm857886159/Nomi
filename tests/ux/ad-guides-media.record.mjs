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
//   · 唯一夹具项目：「护手霜 30 秒广告」/「30s Hand Cream Ad」（6 镜），画面与产品图全部取自仓库自带示例片
//     resources/first-film/{product.jpg,still-1.jpg,still-2.jpg,still-3.jpg,ending.jpg,1.mp4,2.mp4,3.mp4,music.mp3}；
//     六镜各自从三段原片按真画面截取并放慢到 5.056 秒（30fps、同尺寸），镜 03 两版分别用冬青窗台与纯阳光窗台，配乐循环补足 30 秒；
//   · 两阶段各开一次软件推进同一项目以保持状态自洽：
//     - 阶段 A（脚本/素材前期，拍 01–02）：项目素材里只有 4 张产品原图（正面/斜侧/瓶盖细节/上手），无分镜/画布/时间轴；
//     - 阶段 B（分镜/生成/剪辑成片，拍 03–09）：2 张已锁定参考卡 + 6 镜全成片 + 6 段视频时间轴（停在 375 帧）+ 2 条历史版本；
//   · 亮色主题、1280×800 @ 2x（2560×1600）、转 WebP 且每张 ≤ 300 KB，写入 NOMI_AD_GUIDES_OUT 或 marketing/assets/ad-guides-2026-12-29/；
//   · 拍「去剪映」回执时通过 NOMI_JIANYING_DRAFTS_DIR 指到本次临时目录，绝不碰本机真实剪映草稿目录；
//   · 每张拍前自检四项（无数据反馈卡、无新版 Nomi 未识别蓝条、无缺/未生成、无 Fixture/演练/test/take），
//     单张失败保存 <名字>-fail-<zh|en>.png 并继续拍其余张，全部跑完后有失败则退出码 1。
//   · 说明：原清单第 7 张「时间轴选中一段，工具条上有重新生成」在 0.25.2 不存在——正常片段选中时工具条不显示重新生成
//     （TimelineToolbar.tsx:88-93 仅故障/缺素材片段才出；正常片段重拍在右侧属性卡「版本 → 再出一版」），故本脚本拍 9 张。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { launchNomiApp, repoRoot } = await import('./_launchApp.mjs')
const { screenshotSettled } = await import('./_assert.mjs')
const { buildWorld } = await import('./_world.mjs')
const { stationTimeout } = await import('./_station-budget.mjs')
const {
  AGENT_PANEL,
  canvasZoomPercent,
  canvasZoomStep,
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

// 图先写到仓外：写进仓里会让第二次开软件时误判「构建比源码旧」。
const OUT_DIR = process.env.NOMI_AD_GUIDES_OUT ?? path.join(repoRoot, 'marketing', 'assets', 'ad-guides-2026-12-29')
const FIRST_FILM_DIR = path.join(repoRoot, 'resources', 'first-film')
const VIEWPORT = Object.freeze({ width: 1280, height: 800 })
const MAX_WEBP_BYTES = 300 * 1024
const PROJECT_ID = 'ad-hand-cream-30s'
const DOC_ID = 'doc-script-30s'
const SB_ID = 'sb-hand-cream'
const FROZEN_AT = 1735430400000
const SEEDANCE_MODEL_KEY = 'doubao-seedance-2.0'
const SEEDREAM_MODEL_KEY = 'seedream-5-5'
const MUSIC_SOURCE_NODE_ID = 'asset:assets/imported/music.mp3'
const TARGET_CLIP_SEC = 5.056
const TIMELINE_FPS = 30
const CLIP_FRAMES = 150 // 每镜 5 秒，6 镜合计 30 秒（900 帧）
const TOTAL_FRAMES = CLIP_FRAMES * 6
const PLAYHEAD_FRAME = 375 // 第 3 镜正中（12.5 秒），07/08/09 预览都停在能看清护手霜的一帧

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
    durationSeconds: Number(parsed.format?.duration) || TARGET_CLIP_SEC,
  }
}

function ensureFirstFilmAssets() {
  const required = ['product.jpg', 'still-1.jpg', 'still-2.jpg', 'still-3.jpg', 'ending.jpg', '1.mp4', '2.mp4', '3.mp4', 'music.mp3']
  for (const name of required) {
    const src = path.join(FIRST_FILM_DIR, name)
    if (!fs.existsSync(src)) throw new Error(`找不到仓库自带示例素材：${path.relative(repoRoot, src)}`)
  }
}

/** 从原视频截取 [startSec, endSec] 并匀速放慢到 5.056 秒（30fps、496×864）。 */
function cutSlowClip(srcFile, startSec, endSec, outFile) {
  const segDur = endSec - startSec
  const ptsFactor = (TARGET_CLIP_SEC / segDur).toFixed(6)
  execFileSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(startSec),
    '-t', segDur.toFixed(3),
    '-i', srcFile,
    '-an',
    '-vf', `setpts=${ptsFactor}*(PTS-STARTPTS),fps=${TIMELINE_FPS},scale=496:864`,
    '-t', TARGET_CLIP_SEC.toFixed(3),
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '20',
    '-movflags', '+faststart',
    outFile,
  ])
}

/** 从一段视频的指定时刻抽一张清晰封面帧。 */
function extractFrame(videoFile, atSec, outJpg) {
  execFileSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', atSec.toFixed(3),
    '-i', videoFile,
    '-frames:v', '1',
    '-q:v', '2',
    outJpg,
  ])
}

/** 把 14.2 秒示例配乐按原音量循环拼接并裁到 30.1 秒，铺满整条 30 秒时间轴。 */
function buildThirtySecondMusic(srcMp3, outMp3) {
  execFileSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-stream_loop', '2',
    '-i', srcMp3,
    '-t', '30.100',
    '-c:a', 'libmp3lame',
    '-q:a', '2',
    outMp3,
  ])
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

/**
 * 阶段 B 素材：六镜各自从随包三段原片截真画面并放慢到 5.056 秒（30fps、496×864），封面全从各自那一段里抽：
 *   · 镜 01 窗边的手：1.mp4 0.0–2.9
 *   · 镜 02 挤在手背：2.mp4 0.9–2.9（首帧/尾帧取该段头一帧和末一帧）
 *   · 镜 03 冬青光影：3.mp4 0.0–2.6（第 2 版用 2.mp4 0.0–0.8，纯阳光窗台、无冬青）
 *   · 镜 04 伸手拿起：1.mp4 3.1–5.0
 *   · 镜 05 轻轻抹开：2.mp4 3.0–3.9
 *   · 镜 06 结尾定版：3.mp4 2.6–5.0
 *   · 配乐循环接足 30 秒（music.mp3）。
 */
function materializeProductionMedia(projectRoot, locale) {
  const pre = materializePreShootMedia(projectRoot, locale)
  const importedDir = path.join(projectRoot, 'assets', 'imported')
  const generatedDir = path.join(projectRoot, 'assets', 'generated')
  fs.mkdirSync(generatedDir, { recursive: true })

  const src1 = path.join(FIRST_FILM_DIR, '1.mp4')
  const src2 = path.join(FIRST_FILM_DIR, '2.mp4')
  const src3 = path.join(FIRST_FILM_DIR, '3.mp4')
  const srcMusic = path.join(FIRST_FILM_DIR, 'music.mp3')

  const files = {
    v1: { rel: 'assets/generated/shot-01.mp4', file: path.join(generatedDir, 'shot-01.mp4') },
    v2: { rel: 'assets/generated/shot-02.mp4', file: path.join(generatedDir, 'shot-02.mp4') },
    v3: { rel: 'assets/generated/shot-03.mp4', file: path.join(generatedDir, 'shot-03.mp4') },
    v3Alt: { rel: 'assets/generated/shot-03-v2.mp4', file: path.join(generatedDir, 'shot-03-v2.mp4') },
    v4: { rel: 'assets/generated/shot-04.mp4', file: path.join(generatedDir, 'shot-04.mp4') },
    v5: { rel: 'assets/generated/shot-05.mp4', file: path.join(generatedDir, 'shot-05.mp4') },
    v6: { rel: 'assets/generated/shot-06.mp4', file: path.join(generatedDir, 'shot-06.mp4') },
    still1: { rel: 'assets/generated/shot-01-still.jpg', file: path.join(generatedDir, 'shot-01-still.jpg') },
    still2: { rel: 'assets/generated/shot-02-still.jpg', file: path.join(generatedDir, 'shot-02-still.jpg') },
    shot2First: { rel: 'assets/generated/shot-02-first.jpg', file: path.join(generatedDir, 'shot-02-first.jpg') },
    shot2Last: { rel: 'assets/generated/shot-02-last.jpg', file: path.join(generatedDir, 'shot-02-last.jpg') },
    still3: { rel: 'assets/generated/shot-03-still.jpg', file: path.join(generatedDir, 'shot-03-still.jpg') },
    shot3Alt: { rel: 'assets/generated/shot-03-v2.jpg', file: path.join(generatedDir, 'shot-03-v2.jpg') },
    still4: { rel: 'assets/generated/shot-04-still.jpg', file: path.join(generatedDir, 'shot-04-still.jpg') },
    still5: { rel: 'assets/generated/shot-05-still.jpg', file: path.join(generatedDir, 'shot-05-still.jpg') },
    still6: { rel: 'assets/generated/shot-06-still.jpg', file: path.join(generatedDir, 'shot-06-still.jpg') },
    music: { rel: 'assets/imported/music.mp3', file: path.join(importedDir, 'music.mp3') },
  }

  cutSlowClip(src1, 0.0, 2.9, files.v1.file)
  cutSlowClip(src2, 0.9, 2.9, files.v2.file)
  cutSlowClip(src3, 0.0, 2.6, files.v3.file)
  cutSlowClip(src2, 0.0, 0.8, files.v3Alt.file)
  cutSlowClip(src1, 3.1, 5.0, files.v4.file)
  cutSlowClip(src2, 3.0, 3.9, files.v5.file)
  cutSlowClip(src3, 2.6, 5.0, files.v6.file)
  buildThirtySecondMusic(srcMusic, files.music.file)

  // 每镜封面取自各自那一段，镜 02 首尾帧直接取镜 02 的头一帧与末一帧。
  extractFrame(files.v1.file, 1.8, files.still1.file)
  extractFrame(files.v2.file, 2.8, files.still2.file)
  extractFrame(files.v2.file, 0.05, files.shot2First.file)
  extractFrame(files.v2.file, 4.85, files.shot2Last.file)
  extractFrame(files.v3.file, 2.2, files.still3.file)
  extractFrame(files.v3Alt.file, 2.2, files.shot3Alt.file)
  extractFrame(files.v4.file, 3.2, files.still4.file)
  extractFrame(files.v5.file, 2.4, files.still5.file)
  extractFrame(files.v6.file, 3.0, files.still6.file)

  const videoInfo = probeMedia(files.v1.file)
  return {
    names: pre.names,
    files,
    urls: {
      ...pre.urls,
      ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, localUrl(v.rel)])),
    },
    videoInfo,
    fps: TIMELINE_FPS,
    clipFrames: CLIP_FRAMES,
  }
}

function buildLocaleCopy(locale) {
  const zh = locale === 'zh-CN'
  const t = (a, b) => (zh ? a : b)
  return {
    projectName: t('护手霜 30 秒广告', '30s Hand Cream Ad'),
    docTitle: t('30 秒逐秒脚本', '30s Beat Script'),
    sbTitle: t('护手霜 30 秒分镜', '30s Ad Storyboard'),
    musicLabel: t('配乐', 'Music'),
    scriptLines: [
      t('片长：30 秒（9:16 竖屏） · 6 镜 × 5 秒', 'Runtime: 30s (9:16 vertical) · 6 shots × 5s'),
      t('00–05 秒｜镜 01 窗边的手：冬日清晨窗边，柔光落在一双轻搓着取暖的手上。旁白：「天冷了，手比天气先起风。」', '00–05s | Shot 1 Hands by window: Winter morning light falls on hands warming gently by the window. VO: "When the air turns cold, your hands feel it right away."'),
      t('05–10 秒｜镜 02 挤在手背：近景特写，旋开深绿瓶盖，挤出一小滴乳白霜体在手背。旁白：「出门前，挤一点在手背。」', '05–10s | Shot 2 Cream on hand: Close-up squeezing a small dollop of white cream onto the back of the hand. VO: "Before heading out, a small drop on the back of your hand."'),
      t('10–15 秒｜镜 03 冬青光影：冬禾护手霜立在暖光窗台，身后冬青红果微晃，镜头轻推。旁白：「细润不黏，留一点淡淡木香。」', '10–15s | Shot 3 Holly light: Hand cream tube standing on a warm sill beside holly berries, gentle push-in. VO: "Smooth without stickiness, with a light woody scent."'),
      t('15–20 秒｜镜 04 伸手拿起：阳光斜照木桌上的护手霜，一只手自然伸过来稳稳拿起。旁白：「顺手放包里，随时拿起来用。」', '15–20s | Shot 4 Reaching for tube: Sunlight slants across the wooden table as a hand reaches in to pick up the tube. VO: "Easy to keep in your bag and reach for anytime."'),
      t('20–25 秒｜镜 05 轻轻抹开：指腹顺着皮肤纹理把手背上的乳霜轻轻抹匀，清爽不油。旁白：「几秒就推开，摸手机也不留印。」', '20–25s | Shot 5 Smoothing in: Fingertips gently smooth the cream across the hand until light and even. VO: "Blends in quickly, leaving a clean dry touch."'),
      t('25–30 秒｜镜 06 结尾定版：冬禾护手霜居中静立窗台暖光中，瓶盖放一旁，留出字卡空间。旁白：「冬禾护手霜，陪你过这一季。」', '25–30s | Shot 6 Hero end: Hand cream tube centered on the sunlit sill beside its cap with clean space for copy. VO: "Donghe Hand Cream, made for the season."'),
    ],
    userAsk: t(
      '帮我看看这版 30 秒逐秒脚本，前 10 秒进产品够不够快？',
      'Can you check this 30s beat script and see if the product enters early enough?',
    ),
    agentReply: t(
      '6 镜刚好踩满 30 秒。镜 01 用窗边双手带出冬日场景，镜 02 第 6 秒就给到挤在手背的近景，产品和质地在前 10 秒内已经亮出来；后面 4 镜顺着给冬青光影、伸手拿起、轻轻抹开和结尾定版，节奏很顺。',
      'The 6-shot pacing fits 30 seconds smoothly. Shot 1 sets the winter window mood and Shot 2 lands the close-up cream dollop at 00:06, so both product and texture appear within 10 seconds before moving into holly light, pickup, smoothing, and hero end.',
    ),
    agentReplySnippet: t('前 10 秒', '10 seconds'),
    anchors: [
      {
        id: 'anchor-tube',
        kind: 'prop',
        name: t('冬禾护手霜', 'Donghe hand cream'),
        description: t('米白哑光软管搭配深绿螺旋盖，管身印「冬禾」二字，暖木桌面与柔和窗光，无强反光。', 'Matte off-white squeeze tube with a dark green screw cap on warm wood in soft window light, no harsh glare.'),
      },
      {
        id: 'anchor-window',
        kind: 'scene',
        name: t('窗边晨光', 'Morning window'),
        description: t('冬日浅木窗台配白色薄纱帘，清晨自然侧光洒在桌面与双手上，暖白柔和影调贯穿全片。', 'Pale wooden sill with sheer white curtains, soft winter morning side light across hands and table throughout the film.'),
      },
    ],
    // 软件会自动拼「镜 01 · 」/「Shot 1 · 」，标题本身只留干净的镜头名（不重复带镜号）。
    shots: [
      { id: 'shot-1', title: t('窗边的手', 'Hands by window'), prompt: t('冬日清晨窗边柔光，一双手轻搓着迎向暖光，浅色针织袖口，画面干净柔和。', 'Soft winter morning window light, hands warming gently in pale knit sleeves, calm clean framing.') },
      { id: 'shot-2', title: t('挤在手背', 'Cream on hand'), prompt: t('近景特写，旋开深绿瓶盖，将一小滴乳白护手霜挤在手背上，柔和自然光，固定机位。', 'Close-up squeezing a small dollop of white hand cream onto the back of a hand in soft daylight, locked camera.') },
      { id: 'shot-3', title: t('冬青光影', 'Holly light'), prompt: t('冬禾护手霜立在暖光木窗台，背景垂着冬青红果与针织毯，镜头轻缓靠近。', 'Matte hand cream tube standing on a sunlit wooden sill beside holly berries and a knit throw, slow push-in.') },
      { id: 'shot-4', title: t('伸手拿起', 'Reaching for tube'), prompt: t('阳光斜照木桌上的冬禾护手霜，一只手自然伸过来稳稳拿起管身，光影清晰。', 'Sunlight slanting across the hand cream tube on a wooden table as a hand reaches in and picks it up.') },
      { id: 'shot-5', title: t('轻轻抹开', 'Smoothing in'), prompt: t('手背特写，指腹顺着皮肤纹理将乳霜轻轻抹匀，自然柔光下显出清爽光泽。', 'Close-up of fingertips gently smoothing the cream across the back of the hand in soft morning light.') },
      { id: 'shot-6', title: t('结尾定版', 'Hero end'), prompt: t('冬禾护手霜居中静立窗台暖光中，瓶盖放一旁，镜头缓缓推至近景定格留白。', 'Hand cream tube centered on the sunlit sill beside its dark green cap, gentle push-in with clean space for copy.') },
    ],
    refNodeTitle: t('产品参考', 'Product ref'),
    firstFrameTitle: t('首帧', 'First frame'),
    lastFrameTitle: t('尾帧', 'Last frame'),
    caption1: t('天冷了，出门前挤一点在手背，细润不黏、几秒就推开', 'When the air turns cold, a small drop blends in quickly with a clean dry touch'),
    caption2: t('冬禾护手霜，陪你过这一季', 'Donghe Hand Cream, made for the season'),
    historySaid: t('把镜 03 换成冬青光影版', 'Swapped Shot 3 to the holly-light version'),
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
export function seedPreShootProject({ projectsDir, locale }) {
  const c = buildLocaleCopy(locale)
  const projectRoot = path.join(projectsDir, PROJECT_ID)
  fs.rmSync(projectRoot, { recursive: true, force: true })
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const pre = materializePreShootMedia(projectRoot, locale)

  const workbenchDocument = buildWorkbenchDocument(c)
  const timeline = {
    version: 1,
    fps: TIMELINE_FPS,
    aspect: '9:16',
    aspectAuthority: 'explicit',
    resolution: '1080p',
    quality: 'standard',
    scale: 1.4,
    playheadFrame: 0,
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
      { id: 'videoTrack', type: 'video', label: '视频轨', clips: [] },
      { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
    ],
    textClips: [],
  }
  const generationCanvas = {
    nodes: [],
    edges: [],
    selectedNodeIds: [],
    groups: [],
  }
  const categoryViewports = {
    shots: { zoom: 0.72, offset: { x: 20, y: 20 } },
  }
  const payload = {
    workbenchDocuments: [workbenchDocument],
    activeDocumentId: DOC_ID,
    storyboardDesignsByDocumentId: {},
    activeStoryboardId: null,
    categoryViewports,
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

/** 阶段 B 项目：2 张已定妆锁定参考卡 + 6 镜全部已绑定且出片 + 6 段真画面视频时间轴 + 30 秒配乐 + 2 条历史版本。 */
export function seedProductionProject({ projectsDir, locale }) {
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

  // 第一排（y=60）横向排开，互不压（卡片实际画出来约 245×425，72% 缩放下一屏宽约 1660）：
  //   · 冬禾护手霜参考卡 x=40，首帧 x=330，尾帧 x=620，镜 02 x=910，镜 03 x=1250；
  //   · 镜 02 下方弹出约价输入框不盖任何卡片；其余卡（窗边晨光参考卡 + 镜 01/04/05/06）排在 y=1260。
  const anchorNodes = [
    {
      id: 'anchor-tube',
      kind: 'image',
      categoryId: 'shots',
      title: c.anchors[0].name,
      prompt: c.anchors[0].description,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 40, y: 60 },
      size: { width: 245, height: 330 },
      result: { id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 },
      history: [{ id: 'anchor-tube-r1', type: 'image', url: u.front, thumbnailUrl: u.front, createdAt: 10 }],
      meta: {
        imageWidth: 1045,
        imageHeight: 1400,
        imageAspectRatio: 1045 / 1400,
        previewHeight: 330,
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
      id: 'anchor-window',
      kind: 'image',
      categoryId: 'shots',
      title: c.anchors[1].name,
      prompt: c.anchors[1].description,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 40, y: 1260 },
      size: { width: 245, height: 425 },
      result: { id: 'anchor-window-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 },
      history: [{ id: 'anchor-window-r1', type: 'image', url: u.still1, thumbnailUrl: u.still1, createdAt: 11 }],
      meta: {
        imageWidth: media.videoInfo.width,
        imageHeight: media.videoInfo.height,
        imageAspectRatio: media.videoInfo.width / media.videoInfo.height,
        previewHeight: 425,
        storyboardDesignId: SB_ID,
        anchorId: 'anchor-window',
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
      position: { x: 330, y: 60 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-2-first-r1', type: 'image', url: u.shot2First, thumbnailUrl: u.shot2First, createdAt: 13 },
      history: [{ id: 'shot-2-first-r1', type: 'image', url: u.shot2First, thumbnailUrl: u.shot2First, createdAt: 13 }],
      meta: {
        imageWidth: media.videoInfo.width,
        imageHeight: media.videoInfo.height,
        imageAspectRatio: media.videoInfo.width / media.videoInfo.height,
        previewHeight: 425,
        storyboardKeyframe: true,
      },
    },
    {
      id: 'shot-2-last',
      kind: 'image',
      categoryId: 'shots',
      title: c.lastFrameTitle,
      prompt: c.shots[1].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 620, y: 60 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-2-last-r1', type: 'image', url: u.shot2Last, thumbnailUrl: u.shot2Last, createdAt: 14 },
      history: [{ id: 'shot-2-last-r1', type: 'image', url: u.shot2Last, thumbnailUrl: u.shot2Last, createdAt: 14 }],
      meta: {
        imageWidth: media.videoInfo.width,
        imageHeight: media.videoInfo.height,
        imageAspectRatio: media.videoInfo.width / media.videoInfo.height,
        previewHeight: 425,
        storyboardKeyframe: true,
      },
    },
    {
      id: 'shot-2',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 2,
      title: c.shots[1].title,
      prompt: c.shots[1].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 910, y: 60 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 },
      history: [{ id: 'shot-2-v1', type: 'video', url: u.v2, thumbnailUrl: u.still2, createdAt: 15, versionNo: 1 }],
      meta: videoMetaBase('shot-2', 'firstlast', 425),
    },
    // Shot 06：单镜两版并排对比（v1=冬青窗台 3.mp4 0-2.6，v2=纯阳光窗台 2.mp4 0-0.8，画面明显不同）
    {
      id: 'shot-3',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 3,
      title: c.shots[2].title,
      prompt: c.shots[2].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 1250, y: 60 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
      history: [
        { id: 'shot-3-v1', type: 'video', url: u.v3, thumbnailUrl: u.still3, createdAt: 20, versionNo: 1 },
        { id: 'shot-3-v2', type: 'video', url: u.v3Alt, thumbnailUrl: u.shot3Alt, createdAt: 21, versionNo: 2 },
      ],
      meta: videoMetaBase('shot-3', 'i2v', 425),
    },
    {
      id: 'shot-1',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 1,
      title: c.shots[0].title,
      prompt: c.shots[0].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 330, y: 1260 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 },
      history: [{ id: 'shot-1-v1', type: 'video', url: u.v1, thumbnailUrl: u.still1, createdAt: 16, versionNo: 1 }],
      meta: videoMetaBase('shot-1', 'i2v', 425),
    },
    {
      id: 'shot-4',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 4,
      title: c.shots[3].title,
      prompt: c.shots[3].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 620, y: 1260 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-4-v1', type: 'video', url: u.v4, thumbnailUrl: u.still4, createdAt: 17, versionNo: 1 },
      history: [{ id: 'shot-4-v1', type: 'video', url: u.v4, thumbnailUrl: u.still4, createdAt: 17, versionNo: 1 }],
      meta: videoMetaBase('shot-4', 'i2v', 425),
    },
    {
      id: 'shot-5',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 5,
      title: c.shots[4].title,
      prompt: c.shots[4].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 910, y: 1260 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-5-v1', type: 'video', url: u.v5, thumbnailUrl: u.still5, createdAt: 18, versionNo: 1 },
      history: [{ id: 'shot-5-v1', type: 'video', url: u.v5, thumbnailUrl: u.still5, createdAt: 18, versionNo: 1 }],
      meta: videoMetaBase('shot-5', 'i2v', 425),
    },
    {
      id: 'shot-6',
      kind: 'video',
      categoryId: 'shots',
      shotIndex: 6,
      title: c.shots[5].title,
      prompt: c.shots[5].prompt,
      status: 'success',
      references: [],
      runs: [],
      position: { x: 1200, y: 1260 },
      size: { width: 245, height: 425 },
      result: { id: 'shot-6-v1', type: 'video', url: u.v6, thumbnailUrl: u.still6, createdAt: 19, versionNo: 1 },
      history: [{ id: 'shot-6-v1', type: 'video', url: u.v6, thumbnailUrl: u.still6, createdAt: 19, versionNo: 1 }],
      meta: videoMetaBase('shot-6', 'i2v', 425),
    },
  ]

  const canvasEdges = [
    { id: 'edge-ref-first', source: 'anchor-tube', target: 'shot-2-first', mode: 'reference', order: 0 },
    { id: 'edge-first-shot2', source: 'shot-2-first', target: 'shot-2', mode: 'first_frame', order: 0 },
    { id: 'edge-last-shot2', source: 'shot-2-last', target: 'shot-2', mode: 'last_frame', order: 1 },
  ]

  const tubeRef = { url: u.front, name: c.anchors[0].name, sourceNodeId: 'anchor-tube', anchorId: 'anchor-tube' }
  const windowRef = { url: u.still1, name: c.anchors[1].name, sourceNodeId: 'anchor-window', anchorId: 'anchor-window' }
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
        id: 'anchor-window',
        kind: 'scene',
        name: c.anchors[1].name,
        description: c.anchors[1].description,
        carrier: 'visual',
        modelKey: SEEDREAM_MODEL_KEY,
        modelVendor: FIXTURE_APIMART_VENDOR,
        referenceUrl: u.still1,
        referenceKind: 'image',
        referenceSourceNodeId: 'anchor-window',
      },
    ],
    shots: [
      {
        index: 1, shotId: 'shot-1', title: c.shots[0].title, prompt: c.shots[0].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-window'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [windowRef] },
      },
      {
        index: 2, shotId: 'shot-2', title: c.shots[1].title, prompt: c.shots[1].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'firstlast', variantId: 'standard',
        params: shotParams,
        referenceBindings: {
          first_frame: [{ url: u.shot2First, name: c.firstFrameTitle, sourceNodeId: 'shot-2-first' }],
          last_frame: [{ url: u.shot2Last, name: c.lastFrameTitle, sourceNodeId: 'shot-2-last' }],
        },
      },
      {
        index: 3, shotId: 'shot-3', title: c.shots[2].title, prompt: c.shots[2].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-window'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, windowRef] },
      },
      {
        index: 4, shotId: 'shot-4', title: c.shots[3].title, prompt: c.shots[3].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-window'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, windowRef] },
      },
      {
        index: 5, shotId: 'shot-5', title: c.shots[4].title, prompt: c.shots[4].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-window'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [windowRef] },
      },
      {
        index: 6, shotId: 'shot-6', title: c.shots[5].title, prompt: c.shots[5].prompt, durationSec: 5, shotKind: 'video',
        anchorIds: ['anchor-tube', 'anchor-window'], modelKey: SEEDANCE_MODEL_KEY, modelVendor: FIXTURE_APIMART_VENDOR, modeId: 'i2v', variantId: 'standard',
        params: shotParams, referenceBindings: { image_ref: [tubeRef, windowRef] },
      },
    ],
  }

  // 严格对照 0.25.2 timelineSavedForm.ts（loadTimeline）正式结构：
  // · 主画幅键为 `aspect`（非 `aspectRatio`），并显式带 `aspectAuthority` / `resolution` / `quality`；
  // · `playheadFrame = 375`（第 3 镜正中），07/08/09 预览画面都停在护手霜清晰可见的一帧；
  // · `audioTrack` 片段名为「配乐 / Music」，循环补足 30 秒（900 帧），带正式 `sourceNodeId`；
  // · `textClips` 用 `style: 'caption'`；`transitions` 只写 `{ fromClipId, toClipId, type, durationFrames }`。
  const clipDur = media.clipFrames
  const timeline = {
    version: 1,
    fps: media.fps,
    aspect: '9:16',
    aspectAuthority: 'explicit',
    resolution: '1080p',
    quality: 'standard',
    scale: 1.4,
    playheadFrame: PLAYHEAD_FRAME,
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
      {
        id: 'videoTrack',
        type: 'video',
        label: '视频轨',
        clips: [
          { id: 'clip-1', type: 'video', sourceNodeId: 'shot-1', label: c.shots[0].title, startFrame: 0, endFrame: clipDur, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v1, thumbnailUrl: u.still1 },
          { id: 'clip-2', type: 'video', sourceNodeId: 'shot-2', label: c.shots[1].title, startFrame: clipDur, endFrame: clipDur * 2, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v2, thumbnailUrl: u.still2 },
          { id: 'clip-3', type: 'video', sourceNodeId: 'shot-3', label: c.shots[2].title, startFrame: clipDur * 2, endFrame: clipDur * 3, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v3, thumbnailUrl: u.still3 },
          { id: 'clip-4', type: 'video', sourceNodeId: 'shot-4', label: c.shots[3].title, startFrame: clipDur * 3, endFrame: clipDur * 4, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v4, thumbnailUrl: u.still4 },
          { id: 'clip-5', type: 'video', sourceNodeId: 'shot-5', label: c.shots[4].title, startFrame: clipDur * 4, endFrame: clipDur * 5, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v5, thumbnailUrl: u.still5 },
          { id: 'clip-6', type: 'video', sourceNodeId: 'shot-6', label: c.shots[5].title, startFrame: clipDur * 5, endFrame: clipDur * 6, frameCount: clipDur, offsetStartFrame: 0, offsetEndFrame: clipDur, url: u.v6, thumbnailUrl: u.still6 },
        ],
      },
      {
        id: 'audioTrack',
        type: 'audio',
        label: '音频轨',
        clips: [
          {
            id: 'music-1',
            type: 'audio',
            sourceNodeId: MUSIC_SOURCE_NODE_ID,
            label: c.musicLabel,
            startFrame: 0,
            endFrame: TOTAL_FRAMES,
            frameCount: TOTAL_FRAMES,
            offsetStartFrame: 0,
            offsetEndFrame: TOTAL_FRAMES,
            url: u.music,
            audio: { gainDb: -8, muted: false, fadeInFrames: 15, fadeOutFrames: 30 },
          },
        ],
      },
    ],
    textClips: [
      { id: 'txt-1', text: c.caption1, style: 'caption', startFrame: 15, endFrame: 135 },
      { id: 'txt-2', text: c.caption2, style: 'caption', startFrame: clipDur * 5 + 15, endFrame: clipDur * 6 - 10 },
    ],
    transitions: [
      { fromClipId: 'clip-1', toClipId: 'clip-2', type: 'dissolve', durationFrames: 12 },
    ],
  }

  const generationCanvas = {
    nodes: canvasNodes,
    edges: canvasEdges,
    selectedNodeIds: [],
    groups: [],
  }

  // 持久化 shots 分类视口（0.72 缩放、第一排 5 张卡全部落在 1280×800 首屏内、互不遮挡）。
  const categoryViewports = {
    shots: { zoom: 0.72, offset: { x: 20, y: 20 } },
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
    categoryViewports,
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

  // 种两条真实的历史版本文件（.nomi/timeline-versions/*.json.gz）：
  // · 较早一版：镜 03 用纯阳光窗台版（shot-03-v2.mp4 / shot-03-v2.jpg），无转场，停在 375 帧；
  // · 当前一版：镜 03 换成冬青光影版（shot-03.mp4 / shot-03-still.jpg），带叠化转场，停在 375 帧；
  // 两版都带 `aspect: '9:16'`，07 切回旧版时画面肉眼可见从冬青版换成纯阳光版且维持 9:16。
  const earlierTimeline = structuredClone(timeline)
  earlierTimeline.tracks[1].clips[2].url = u.v3Alt
  earlierTimeline.tracks[1].clips[2].thumbnailUrl = u.shot3Alt
  delete earlierTimeline.transitions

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
    files: [u.v1, u.v2, u.v3Alt, u.v4, u.v5, u.v6, u.music],
    timeline: earlierTimeline,
  })
  writeTimelineVersion(stampOf(twoMinAgo), '5555666677778888', {
    at: twoMinAgo.toISOString(),
    content: '5555666677778888',
    by: 'you',
    said: c.historySaid,
    done: [{ what: 'swapped', clip: { number: '3', title: c.shots[2].title } }],
    seconds: 30,
    files: [u.v1, u.v2, u.v3, u.v4, u.v5, u.v6, u.music],
    timeline,
  })

  return { projectRoot, copy: c, timeline, earlierTimeline, files: media.files }
}

/**
 * 改写目录显示名与价目：
 * · 助手模型显示「DeepSeek V4」，全界面不出现 Fixture / Loopback；
 * · 照 tests/ux/agent-spend-priced-card.walk.mjs 的 APIMART_FIXTURE_PRICING 给 APIMart Seedance 2.0
 *   和 Seedream 5.5 配上真实快照同量级的目录价（Seedance 2.0 720p×5s = 7.1 点，Seedream 5.5 2K = 0.28 点），
 *   确保选中 shot-2 时发送键稳定印出约价。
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

/**
 * 只关闭「数据反馈」同意卡（严格限定在 `[data-v4-block="consent"]` 内部），
 * 绝不误点去剪映回执等其他弹层里的「知道了 / Got it」按钮。
 */
async function dismissConsentCard(win) {
  const consent = win.locator('[data-v4-block="consent"]').first()
  if (!(await consent.isVisible().catch(() => false))) return
  const button = consent.locator('[data-v4-consent-accept], [data-v4-consent-decline]').first()
  if (await button.isVisible().catch(() => false)) {
    await button.click()
    await consent.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
    await win.waitForTimeout(300)
  }
}

/** 收起右侧常驻 Agent 面板（只有 02 需要开着）。 */
async function ensureAgentCollapsed(win) {
  const panel = win.locator(AGENT_PANEL).first()
  if (await panel.isVisible().catch(() => false)) {
    await collapseAgentPanel(win, '收起右侧 Agent 面板')
    await panel.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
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

/** 拍前强制画面自检：不过就算这张失败（不写 WebP，落 fail PNG 继续下一张）。 */
async function assertCleanShotFrame(win, baseName) {
  const newerBannerVisible = await win.locator('[data-testid="timeline-newer-content"]').first().isVisible().catch(() => false)
  if (newerBannerVisible) {
    throw new Error(`${baseName} 自检未过：页面顶部出现未识别时间轴蓝条 [data-testid="timeline-newer-content"]`)
  }
  const text = await win.evaluate(() => document.body.innerText || '')
  const rules = [
    {
      label: '出现数据反馈提示卡',
      pattern: /数据反馈已开启|要不要开启数据反馈|Data feedback|Usage data is on|Share usage data/i,
    },
    {
      label: '出现「新版 Nomi 加的内容」蓝条',
      pattern: /新版 Nomi 加的内容|newer version of Nomi/i,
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

/** 用画布自带的放大按钮把缩放拉回清晰档（≥ minPercent，确保卡片文字和版本角标都渲染出来）。 */
async function ensureCanvasReadableZoom(win, minPercent = 65) {
  for (let step = 0; step < 8; step += 1) {
    const current = await canvasZoomPercent(win).catch(() => null)
    if (current === null || current >= minPercent) return current
    await canvasZoomStep(win, 'in', `放大画布到清晰档（当前 ${current}%）`)
    await waitForCanvasViewportSettled(win)
  }
  return canvasZoomPercent(win).catch(() => null)
}

/** 中键平移画布直到指定节点进入视野并停在期望 X 附近（给右侧版本宫格留出空间）。 */
async function panCanvasToNode(win, nodeId, { targetScreenX = 300, searchDx = -320 } = {}) {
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

  // 若目标卡此刻不在屏内，先往指定方向找，再往反方向找回来。
  if (!(await node.isVisible().catch(() => false))) {
    for (let step = 0; step < 4; step += 1) {
      await dragBy(searchDx, 0)
      if (await node.isVisible().catch(() => false)) break
    }
  }
  if (!(await node.isVisible().catch(() => false))) {
    for (let step = 0; step < 8; step += 1) {
      await dragBy(-searchDx, 0)
      if (await node.isVisible().catch(() => false)) break
    }
  }
  await node.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })

  for (let step = 0; step < 5; step += 1) {
    const box = await node.boundingBox()
    if (!box) break
    const dx = Math.round(targetScreenX - box.x)
    if (Math.abs(dx) <= 45) break
    const clamped = Math.max(-320, Math.min(320, dx))
    await dragBy(clamped, 0)
  }
  return node
}

async function openProjectFromLibrary(win, projectName) {
  const card = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await card.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  await card.click({ timeout: stationTimeout({ operations: 2 }) })
  await win.locator('nav.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(900)
  await dismissConsentCard(win)
}

async function recordLocale(locale, phaseShots) {
  const wanted = (baseName) => phaseShots.includes(baseName) && (!only || only.includes(baseName))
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

    const runShot = async (baseName, fn, { beforeScreenshot } = {}) => {
      if (!wanted(baseName)) return
      try {
        await fn()
        await dismissConsentCard(win)
        await assertCleanShotFrame(win, baseName)
        if (beforeScreenshot) await beforeScreenshot()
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

    await openProjectFromLibrary(win, c.projectName)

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
        await dismissConsentCard(win)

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

    if (needPhaseB) {
      // 先看分镜表此刻看不看得见：看得见就什么都不点（绝不再点 data-mode="creation" 把分镜表切回文稿）。
      const ensureStoryboardOpen = async () => {
        const anchorsZone = win.locator('[data-storyboard-anchors="true"]').first()
        if (!(await anchorsZone.isVisible().catch(() => false))) {
          const docsTab = win.locator('[data-shell-rail-item="docs"]').first()
          if (!(await docsTab.isVisible().catch(() => false))) {
            await win.locator('.nomi-stepper__step[data-mode="creation"]').first().click()
            await settle(500)
          }
          if ((await docsTab.getAttribute('aria-pressed')) !== 'true') {
            await docsTab.click()
            await settle(600)
          }
          await win.locator(`[data-storyboard-row="${SB_ID}"]`).first().click({ timeout: stationTimeout({ operations: 2 }) })
        }
        await anchorsZone.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await closeAnyLeftDrawer(win)
        await ensureAgentCollapsed(win)
        await settle(500)
      }

      await runShot('03-storyboard-table', async () => {
        await ensureStoryboardOpen()
        const anchorToggle = win.locator('[data-storyboard-anchors-toggle="true"]').first()
        await anchorToggle.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        if ((await anchorToggle.getAttribute('aria-expanded')) === 'true') {
          await anchorToggle.click()
          await settle(400)
        }
        await settle(600)
      })

      await runShot('04-consistency-anchors', async () => {
        await ensureStoryboardOpen()
        const anchorToggle = win.locator('[data-storyboard-anchors-toggle="true"]').first()
        await anchorToggle.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        if ((await anchorToggle.getAttribute('aria-expanded')) !== 'true') {
          await anchorToggle.click()
          await settle(700)
        }
        await win.locator('[data-storyboard-anchor-row="anchor-tube"]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await win.locator('[data-storyboard-anchor-row="anchor-window"]').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        const anchorZoneText = await win.locator('[data-storyboard-anchors="true"]').first().innerText()
        if (/默认模型|Default model/i.test(anchorZoneText)) {
          throw new Error(`04-consistency-anchors 参考卡仍显示默认模型：${anchorZoneText.replace(/\s+/g, ' ').slice(0, 120)}`)
        }
        await settle(500)
      })

      const ensureGenerationReady = async () => {
        const stage = win.locator(CANVAS_STAGE_SELECTOR).first()
        if (!(await stage.isVisible().catch(() => false))) {
          await win.locator('.nomi-stepper__step[data-mode="generation"]').first().click()
          await stage.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
          await settle(800)
        }
        await closeAnyLeftDrawer(win)
        await ensureAgentCollapsed(win)
        await ensureCanvasReadableZoom(win, 65)
      }

      await runShot('05-canvas-refs-and-cost', async () => {
        await ensureGenerationReady()
        // 第一排五张卡（参考卡、首帧、尾帧、镜 02、镜 03）同屏排开，互不压；先把参考卡靠左对齐。
        await panCanvasToNode(win, 'anchor-tube', { targetScreenX: 50, searchDx: 320 })
        for (const nodeId of ['anchor-tube', 'shot-2-first', 'shot-2-last', 'shot-2']) {
          await win.locator(`[data-node-id="${nodeId}"]`).first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        }
        const shot2Node = win.locator('[data-node-id="shot-2"]').first()
        await shot2Node.click()
        const costBadge = win.locator('[data-send-cost="credits"]').first()
        await costBadge.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        const costText = (await costBadge.innerText()).trim()
        if (!/\d.*(点|积分|credits)/i.test(costText)) {
          throw new Error(`05-canvas-refs-and-cost 发送键未显示约多少点数，实际为：「${costText}」`)
        }
        await panCanvasUntilInside(win, costBadge).catch(() => undefined)
        await settle(700)
      })

      await runShot('06-canvas-two-takes', async () => {
        await ensureGenerationReady()
        await win.keyboard.press('Escape')
        await settle(300)

        const shot3Node = await panCanvasToNode(win, 'shot-3', { targetScreenX: 300, searchDx: -320 })
        await ensureCanvasReadableZoom(win, 65)
        const versionBadge = shot3Node.locator('[data-version-badge]').first()
        await versionBadge.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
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
        const jianyingBtn = win.locator('[data-export-card] [data-export-jianying="true"]').first()
        if (await jianyingBtn.isVisible().catch(() => false)) return jianyingBtn

        const previewStage = win.locator('.workbench-preview-player__stage').first()
        if (!(await previewStage.isVisible().catch(() => false))) {
          await win.locator('.nomi-stepper__step[data-mode="preview"]').first().click()
          await previewStage.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
          await settle(600)
        }
        await ensureAgentCollapsed(win)
        if (await win.locator('[data-version-list="true"]').first().isVisible().catch(() => false)) {
          await win.keyboard.press('Escape')
          await settle(250)
          await win.keyboard.press('Escape')
          await settle(350)
        }
        await win.locator('[data-shell-topbar] [data-shell-export]').first().click({ timeout: stationTimeout({ operations: 2 }) })
        await jianyingBtn.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
        await settle(500)
        return jianyingBtn
      }

      await runShot('08-export-card-jianying', async () => {
        await ensureExportCardOpen()
      })

      const receiptLocator = () => win.locator('[data-jianying-receipt="done"]').first()
      await runShot('09-jianying-receipt', async () => {
        const jianyingBtn = await ensureExportCardOpen()
        await jianyingBtn.click()
        const receipt = receiptLocator()
        await receipt.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 6 }) })
        await settle(700)
      }, {
        beforeScreenshot: async () => {
          const receipt = receiptLocator()
          if (!(await receipt.isVisible().catch(() => false))) {
            throw new Error('09-jianying-receipt 截图前确认失败：[data-jianying-receipt="done"] 已不在画面中')
          }
          const box = await receipt.boundingBox()
          if (!box || box.width < 100 || box.height < 60 || box.x < 0 || box.y < 0) {
            throw new Error(`09-jianying-receipt 截图前确认失败：回执位置异常 ${JSON.stringify(box)}`)
          }
        },
      })
    }
  } finally {
    if (app) await app.close().catch(() => undefined)
    await fixture.close().catch(() => undefined)
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
  return { succeeded, failed }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const totalSucceeded = []
  const totalFailed = []
  for (const locale of LOCALES) {
    // 脚本阶段和成片阶段各开一次软件：软件开着时改它磁盘上的项目，它打不开。
    for (const phaseShots of [PHASE_A_SHOTS, PHASE_B_SHOTS]) {
      const { succeeded, failed } = await recordLocale(locale, phaseShots)
      totalSucceeded.push(...succeeded)
      totalFailed.push(...failed)
    }
  }

  console.log(`\nad-guides-media 汇总：成功 ${totalSucceeded.length} 张，失败 ${totalFailed.length} 张（目录：${path.relative(repoRoot, OUT_DIR)}）`)
  for (const file of totalSucceeded) console.log(`  [OK]   ${file}`)
  for (const item of totalFailed) console.error(`  [FAIL] ${item.shot} (${item.locale}): ${item.reason} -> ${item.failPath}`)
  if (totalFailed.length > 0) process.exitCode = 1
}
