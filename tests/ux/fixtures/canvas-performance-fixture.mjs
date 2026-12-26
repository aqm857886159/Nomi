import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'

const require = createRequire(import.meta.url)
const bundledFfmpegPath = require('ffmpeg-static')
const fixtureDir = path.dirname(fileURLToPath(import.meta.url))
const snapshotPath = path.join(fixtureDir, 'perf-heavy.project.json')
const DEFAULT_ASSET_CACHE = path.join(os.tmpdir(), 'nomi-canvas-performance-assets-v3')

export const CANVAS_PERF_SCALES = Object.freeze({
  empty: { imageCount: 0, videoCount: 0, edgeCount: 0, clipCount: 0 },
  REAL: { imageCount: 4, videoCount: 1, edgeCount: 4, clipCount: 1 },
  REALIMG: { imageCount: 4, videoCount: 0, edgeCount: 0, clipCount: 0 },
  SIMG: { imageCount: 48, videoCount: 0, edgeCount: 0, clipCount: 0 },
  MIMG: { imageCount: 96, videoCount: 0, edgeCount: 0, clipCount: 0 },
  LIMG: { imageCount: 192, videoCount: 0, edgeCount: 0, clipCount: 0 },
  XLIMG: { imageCount: 320, videoCount: 0, edgeCount: 0, clipCount: 0 },
  S: { imageCount: 24, videoCount: 24, edgeCount: 96, clipCount: 12 },
  CLIPS200: { imageCount: 48, videoCount: 48, edgeCount: 192, clipCount: 200 },
  M: { imageCount: 48, videoCount: 48, edgeCount: 192, clipCount: 24 },
  // 节点与 M 一样多，只加时间轴段数：看拖一段的开销随段数怎么涨。
  CLIPS48: { imageCount: 48, videoCount: 48, edgeCount: 192, clipCount: 48 },
  CLIPS400: { imageCount: 48, videoCount: 48, edgeCount: 192, clipCount: 400 },
  // 创作者真实长片：400 段视频 + 每段 1 条字幕 + 1 条全程配乐（#214 双片对照主尺）。
  CLIPS400REAL: { imageCount: 48, videoCount: 48, edgeCount: 192, clipCount: 400, captionsPerClip: 1, bgmTrack: true },
  L: { imageCount: 96, videoCount: 96, edgeCount: 384, clipCount: 48 },
  XL: { imageCount: 160, videoCount: 160, edgeCount: 640, clipCount: 80 },
  // 2026-09-12 规模调查（docs/research/2026-09-12-canvas-perf-at-scale/）：
  // 创始人报的场景是「**图片**多、选中一大批拖动」，不是图/视频各半。视频节点自带
  // <video> 解码与播放态，会把「图片多」这条曲线里的成本盖掉，所以这三档是纯图片档，
  // 节点数就是图片数（60 / 150 / 300），边按 N/2 给一点真实密度，时间轴留空。
  I60: { imageCount: 60, videoCount: 0, edgeCount: 30, clipCount: 0 },
  I150: { imageCount: 150, videoCount: 0, edgeCount: 75, clipCount: 0 },
  I300: { imageCount: 300, videoCount: 0, edgeCount: 150, clipCount: 0 },
  I600: { imageCount: 600, videoCount: 0, edgeCount: 300, clipCount: 0 },
  // 2026-10-15 卡顿场景表（tests/perf/scenarios/）：「选中节点 → 生成框出现」要分三种节点、三档规模量——
  // 空节点（还没生成过，没有结果图）/ 有图 / 视频，各 10 / 100 / 200 个，单一种类，边按 N/2。
  // 空节点是 image 种类、status idle、没有 result：用户刚建出来还没生成的卡就是这样。
  E10: { imageCount: 0, videoCount: 0, emptyCount: 10, edgeCount: 5, clipCount: 0 },
  E100: { imageCount: 0, videoCount: 0, emptyCount: 100, edgeCount: 50, clipCount: 0 },
  E200: { imageCount: 0, videoCount: 0, emptyCount: 200, edgeCount: 100, clipCount: 0 },
  I10: { imageCount: 10, videoCount: 0, edgeCount: 5, clipCount: 0 },
  I100: { imageCount: 100, videoCount: 0, edgeCount: 50, clipCount: 0 },
  I200: { imageCount: 200, videoCount: 0, edgeCount: 100, clipCount: 0 },
  // 200 卡高密度边矩阵：400 条分布边 + 星形高出度（中心卡连 60 张 + 40 条背景边 = 100 条边）。
  I200E400: { imageCount: 200, videoCount: 0, edgeCount: 400, clipCount: 0 },
  I200STAR60: { imageCount: 200, videoCount: 0, edgeCount: 100, starOutDegree: 60, clipCount: 0 },
  V10: { imageCount: 0, videoCount: 10, edgeCount: 5, clipCount: 0 },
  V100: { imageCount: 0, videoCount: 100, edgeCount: 50, clipCount: 0 },
  V200: { imageCount: 0, videoCount: 200, edgeCount: 100, clipCount: 0 },
  // 2026-11-26 样片模式（docs/plan/2026-11-26-sample-mode.md ★7）：200 个视频节点里 50 个是样片——节点下方常驻一行「样片 · 剩 N 天 / 出高清」，
  // 量平移这一行会不会拖慢帧。样片的事实全从结果来历读（sampleFacts.ts），夹具只给结果写上样片那次的来历，不另存节点字段。
  V200S50: { imageCount: 0, videoCount: 200, sampleCount: 50, edgeCount: 100, clipCount: 0 },
  // 2026-10-18 拆解前选模型：「选中一张拆解表 → 上方浮条 + 下方拆解栏出现」。一张 200 镜的拆解表（来源 = 第一个视频节点），
  // 外加 100 张图片卡做真实画布密度。表由生产的 createDeconstructionShotTable 建，行按 schema 逐行填，不手写第二份结构。
  T200: { imageCount: 100, videoCount: 1, edgeCount: 50, clipCount: 0, shotTableRows: 200 },
  // 拆解表走查（tests/ux/shot-table-node.walk.mjs）：一张 12 镜的表（来源 = 第一个视频）+ 第二个视频（还没拆过，走「建表」）+ 4 张图。
  T12: { imageCount: 4, videoCount: 2, edgeCount: 0, clipCount: 0, shotTableRows: 12 },
})

const IMAGE_ASSETS = [
  { name: 'image-960.png', width: 960, height: 540, color: '0x31465f' },
  { name: 'image-1920.png', width: 1920, height: 1080, color: '0x8b4d39' },
]
const VIDEO_ASSETS = [
  { name: 'video-720-a.mp4', width: 1280, height: 720, color: 'blue' },
  { name: 'video-720-b.mp4', width: 1280, height: 720, color: 'darkgreen' },
]

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function runFfmpeg(args) {
  const result = spawnSync(process.env.FFMPEG_BIN || bundledFfmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  })
  if (result.error) {
    throw new Error(`画布性能夹具需要 ffmpeg 生成本地视频/图片：${result.error.message}`)
  }
  if (result.status !== 0) throw new Error(`ffmpeg 生成夹具失败（exit ${result.status}）`)
}

function ensureSyntheticAssets(projectRoot) {
  const outputDir = path.join(projectRoot, 'assets', 'generated', 'canvas-performance')
  const realAssetDir = process.env.NOMI_CANVAS_PERF_REAL_ASSET_DIR
  if (realAssetDir) {
    const candidates = fs.readdirSync(realAssetDir)
      .filter((name) => /\.(png|jpe?g|webp|mov|mp4|m4v)$/i.test(name))
      .sort()
    const imageNames = candidates.filter((name) => /\.(png|jpe?g|webp)$/i.test(name))
    const videoNames = candidates.filter((name) => /\.(mov|mp4|m4v)$/i.test(name))
    if (imageNames.length === 0 || (videoNames.length === 0 && process.env.NOMI_CANVAS_PERF_ALLOW_IMAGE_ONLY !== '1')) {
      throw new Error(`真实媒体夹具需要至少一张图片${process.env.NOMI_CANVAS_PERF_ALLOW_IMAGE_ONLY === '1' ? '' : '和一个视频'}：${realAssetDir}`)
    }
    fs.mkdirSync(outputDir, { recursive: true })
    for (const name of [...imageNames, ...videoNames]) {
      const target = path.join(outputDir, name)
      try { fs.unlinkSync(target) } catch (error) { if (error?.code !== 'ENOENT') throw error }
      // The asset resolver intentionally rejects paths escaping the project root.
      // Copy every real asset into the project. The desktop asset inventory
      // intentionally treats linked files conservatively; a real copy keeps
      // the fixture faithful to an imported project and avoids platform-specific
      // symlink/hardlink semantics.
      if (/\.(png|jpe?g|webp)$/i.test(name)) fs.copyFileSync(path.join(realAssetDir, name), target)
      else fs.copyFileSync(fs.realpathSync(path.join(realAssetDir, name)), target)
    }
    const videoPosterUrls = videoNames.map((name, index) => {
      const posterName = `video-poster-${index}.jpg`
      const posterPath = path.join(outputDir, posterName)
      if (!fs.existsSync(posterPath)) {
        runFfmpeg(['-ss', '0', '-i', path.join(realAssetDir, name), '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '5', posterPath])
      }
      return `assets/generated/canvas-performance/${posterName}`
    })
    const imagePreviewUrls = imageNames.map((name, index) => {
      const previewName = `image-preview-${index}.jpg`
      const previewPath = path.join(outputDir, previewName)
      if (!fs.existsSync(previewPath)) {
        runFfmpeg(['-i', path.join(realAssetDir, name), '-vf', 'scale=640:-2', '-frames:v', '1', '-q:v', '6', previewPath])
      }
      return `assets/generated/canvas-performance/${previewName}`
    })
    return {
      imageUrls: imageNames.map((name) => `assets/generated/canvas-performance/${name}`),
      imagePreviewUrls,
      videoUrls: videoNames.map((name) => `assets/generated/canvas-performance/${name}`),
      imageBytes: imageNames.map((name) => fs.statSync(path.join(realAssetDir, name)).size),
      imagePreviewBytes: imagePreviewUrls.map((relative) => fs.statSync(path.join(projectRoot, relative)).size),
      videoBytes: videoNames.map((name) => fs.statSync(path.join(realAssetDir, name)).size),
      videoPosterUrls,
      mediaProfile: 'real-assets',
    }
  }
  const cacheDir = path.resolve(process.env.NOMI_CANVAS_PERF_ASSET_CACHE || DEFAULT_ASSET_CACHE)
  fs.mkdirSync(outputDir, { recursive: true })
  fs.mkdirSync(cacheDir, { recursive: true })
  for (const asset of IMAGE_ASSETS) {
    const cached = path.join(cacheDir, asset.name)
    if (!fs.existsSync(cached)) {
      runFfmpeg([
        '-f', 'lavfi',
        '-i', `testsrc2=size=${asset.width}x${asset.height}:rate=1`,
        '-vf', `drawbox=x=0:y=0:w=iw:h=ih:color=${asset.color}@0.18:t=fill`,
        '-frames:v', '1',
        '-c:v', 'png',
        cached,
      ])
    }
    fs.copyFileSync(cached, path.join(outputDir, asset.name))
  }
  for (const asset of VIDEO_ASSETS) {
    const cached = path.join(cacheDir, asset.name)
    if (!fs.existsSync(cached)) {
      runFfmpeg([
        '-f', 'lavfi',
        '-i', `testsrc2=size=${asset.width}x${asset.height}:rate=24`,
        '-vf', `drawbox=x=0:y=0:w=iw:h=ih:color=${asset.color}@0.20:t=fill`,
        '-t', '3',
        '-an',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '35',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        cached,
      ])
    }
    fs.copyFileSync(cached, path.join(outputDir, asset.name))
  }
  const bgmName = 'real-narration.mp3'
  fs.copyFileSync(path.join(fixtureDir, bgmName), path.join(outputDir, bgmName))
  return {
    imageUrls: IMAGE_ASSETS.map((asset) => `assets/generated/canvas-performance/${asset.name}`),
    videoUrls: VIDEO_ASSETS.map((asset) => `assets/generated/canvas-performance/${asset.name}`),
    bgmUrl: `assets/generated/canvas-performance/${bgmName}`,
    imageBytes: IMAGE_ASSETS.map((asset) => fs.statSync(path.join(outputDir, asset.name)).size),
    imagePreviewBytes: IMAGE_ASSETS.map((asset) => fs.statSync(path.join(outputDir, asset.name)).size),
    videoBytes: VIDEO_ASSETS.map((asset) => fs.statSync(path.join(outputDir, asset.name)).size),
    mediaProfile: 'synthetic-preview',
  }
}

function localAssetUrl(projectId, relativePath) {
  return `nomi-local://asset/${encodeURIComponent(projectId)}/${relativePath.split('/').map(encodeURIComponent).join('/')}`
}

function assertFixtureAssetIntegrity(projectRoot, assets) {
  const root = fs.realpathSync(projectRoot)
  const paths = [...assets.imageUrls, ...(assets.imagePreviewUrls || []), ...assets.videoUrls, ...(assets.videoPosterUrls || [])]
  for (const relativePath of paths) {
    const absolutePath = path.resolve(projectRoot, relativePath)
    if (!fs.existsSync(absolutePath)) throw new Error(`画布性能夹具资产缺失：${absolutePath}`)
    const realPath = fs.realpathSync(absolutePath)
    const relative = path.relative(root, realPath)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`画布性能夹具资产越出项目根目录：${relativePath} -> ${realPath}`)
    }
  }
}

function gridPosition(index, columns = 12) {
  return {
    x: 80 + (index % columns) * 390,
    y: 80 + Math.floor(index / columns) * 300,
  }
}

function buildNode(template, { id, kind, title, index, projectId, relativePath, thumbnailPath }) {
  const node = clone(template || {})
  const width = 320
  const height = 180
  const url = localAssetUrl(projectId, relativePath)
  // 稳定态项目的结果形状（2026-10-16 画布预览契约）：有小图就带小图 + ready，没有就明确 missing。
  // 不再写 thumbnailUrl = url 的旧形状——那是「旧数据」，打开后会触发一次性补预览，量不出稳定态的打开。
  const result = {
    id: `${id}-result`,
    type: kind,
    url,
    ...(thumbnailPath
      ? { thumbnailUrl: localAssetUrl(projectId, thumbnailPath), previewState: 'ready' }
      : kind === 'image' || kind === 'video' ? { previewState: 'missing' } : {}),
    createdAt: 1,
  }
  return {
    ...node,
    id,
    kind,
    categoryId: 'shots',
    title,
    prompt: `Canvas performance fixture ${kind} ${index + 1}`,
    references: [],
    history: [],
    runs: [],
    status: 'success',
    result,
    position: gridPosition(index),
    exactPosition: true,
    size: { width, height },
    meta: {
      ...(node.meta || {}),
      imageWidth: kind === 'image' ? 960 : undefined,
      imageHeight: kind === 'image' ? 540 : undefined,
      imageAspectRatio: kind === 'image' ? 16 / 9 : undefined,
      videoWidth: kind === 'video' ? 1280 : undefined,
      videoHeight: kind === 'video' ? 720 : undefined,
      videoAspectRatio: kind === 'video' ? 16 / 9 : undefined,
      previewHeight: height,
      userResized: false,
    },
  }
}

/** 还没生成过的卡：image 种类、status idle、没有结果，也没有结果尺寸（用户刚建出来的那张）。 */
function buildEmptyNode(template, { id, title, index }) {
  const { result: _result, ...node } = clone(template || {})
  const meta = { ...(node.meta || {}) }
  for (const key of ['imageWidth', 'imageHeight', 'imageAspectRatio', 'videoWidth', 'videoHeight', 'videoAspectRatio']) delete meta[key]
  return {
    ...node,
    id,
    kind: 'image',
    categoryId: 'shots',
    title,
    prompt: '',
    references: [],
    history: [],
    runs: [],
    status: 'idle',
    position: gridPosition(index),
    exactPosition: true,
    size: { width: 320, height: 180 },
    meta: { ...meta, previewHeight: 180, userResized: false },
  }
}

export function selectStarHubIndex(nodeCount, columns = 12) {
  if (!Number.isInteger(nodeCount) || nodeCount <= 0) return -1
  if (nodeCount === 1) return 0
  const rows = Math.ceil(nodeCount / columns)
  const centerRow = Math.floor(rows / 2)
  const centerCol = Math.min(columns - 1, Math.floor(columns / 2))
  return Math.min(nodeCount - 1, centerRow * columns + centerCol)
}

export function buildCanvasPerfEdges(nodes, requestedCount, { starOutDegree = 0 } = {}) {
  const edges = []
  const seen = new Set()
  let order = 0
  const pushEdge = (source, target) => {
    if (!source || !target || source.id === target.id) return false
    const key = `${source.id}->${target.id}`
    if (seen.has(key)) return false
    seen.add(key)
    const imageToVideo = source.kind === 'image' && target.kind === 'video'
    edges.push({
      id: `canvas-perf-edge-${order}`,
      source: source.id,
      target: target.id,
      mode: imageToVideo ? 'first_frame' : order % 5 === 0 ? 'style_ref' : 'reference',
      order: order % 3,
    })
    order += 1
    return true
  }

  let starHub = null
  const wantStar = Math.min(Math.max(0, Math.floor(starOutDegree || 0)), Math.max(0, nodes.length - 1))
  if (wantStar > 0 && nodes.length > 1) {
    const hubIndex = selectStarHubIndex(nodes.length)
    starHub = nodes[hubIndex]
    const otherIndices = []
    for (let index = 0; index < nodes.length; index += 1) {
      if (index !== hubIndex) otherIndices.push(index)
    }
    const stride = Math.max(1, Math.floor(otherIndices.length / wantStar))
    let pickCursor = 0
    while (edges.length < wantStar && pickCursor < otherIndices.length * 2) {
      const targetIndex = otherIndices[(pickCursor * stride + Math.floor(pickCursor / otherIndices.length)) % otherIndices.length]
      pickCursor += 1
      pushEdge(starHub, nodes[targetIndex])
    }
    for (const targetIndex of otherIndices) {
      if (edges.length >= wantStar) break
      pushEdge(starHub, nodes[targetIndex])
    }
  }

  const targetCount = Math.max(requestedCount, edges.length)
  let cursor = 0
  const maxAttempts = Math.max(targetCount * 4, nodes.length * 2)
  while (edges.length < targetCount && nodes.length > 1 && cursor < maxAttempts) {
    const source = nodes[cursor % nodes.length]
    const target = nodes[(cursor + 1 + (cursor % Math.max(1, nodes.length - 1))) % nodes.length]
    cursor += 1
    // Preserve exact out-degree on the star hub so the topology matches starOutDegree cleanly.
    if (starHub && source?.id === starHub.id) continue
    pushEdge(source, target)
  }
  return {
    edges,
    starHubNodeId: starHub?.id ?? null,
    starOutDegree: starHub ? edges.filter((edge) => edge.source === starHub.id).length : 0,
  }
}

function buildTimeline(baseTimeline, nodes, clipCount, options = {}) {
  const { captionsPerClip = 0, bgmUrl } = options
  const videoNodes = nodes.filter((node) => node.kind === 'video')
  const clips = []
  for (let index = 0; index < clipCount; index += 1) {
    const node = videoNodes[index % Math.max(1, videoNodes.length)] || nodes[index % Math.max(1, nodes.length)]
    clips.push({
      id: `canvas-perf-clip-${index}`,
      type: 'video',
      sourceNodeId: node?.id || '',
      label: `性能镜头 ${index + 1}`,
      startFrame: index * 60,
      endFrame: index * 60 + 60,
      frameCount: 60,
      offsetStartFrame: 0,
      offsetEndFrame: 0,
      url: node?.result?.url,
      thumbnailUrl: node?.result?.thumbnailUrl || node?.result?.url,
    })
  }
  const textClips = []
  if (captionsPerClip > 0) {
    for (let index = 0; index < clipCount; index += 1) {
      textClips.push({
        id: `canvas-perf-caption-${index}`,
        text: `第 ${index + 1} 句台词`,
        style: 'caption',
        startFrame: index * 60 + 6,
        endFrame: index * 60 + 54,
      })
    }
  }
  const tracks = [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips },
  ]
  if (bgmUrl && clipCount > 0) {
    const totalFrames = clipCount * 60
    tracks.push({
      id: 'audioTrack',
      type: 'audio',
      label: '音频轨',
      clips: [{
        id: 'canvas-perf-bgm-0',
        type: 'audio',
        sourceNodeId: 'canvas-perf-bgm-source',
        label: 'BGM',
        startFrame: 0,
        endFrame: totalFrames,
        frameCount: totalFrames,
        offsetStartFrame: 0,
        offsetEndFrame: 0,
        url: bgmUrl,
      }],
    })
  }
  return {
    ...(baseTimeline || {}),
    version: 1,
    fps: 24,
    playheadFrame: 0,
    tracks,
    ...(textClips.length > 0 ? { textClips } : {}),
  }
}

/** 一张拆好的拆解表（ready，N 镜，每镜六格事实都有字），摆在画布左上、来源是 sourceVideo。 */
function buildShotTableNode(sourceVideo, rowCount) {
  if (!sourceVideo) throw new Error('拆解表夹具需要至少一个视频节点作来源')
  const { createDeconstructionShotTable } = tsxRequire('../../../src/workbench/generationCanvas/nodes/shotTable/shotTableFacts.ts', import.meta.url)
  const { deconstructionShotTableSchema } = tsxRequire('../../../electron/shared/canvas/shotTable.ts', import.meta.url)
  const base = createDeconstructionShotTable(sourceVideo.id, sourceVideo.title)
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    rowId: `fact-${index + 1}`, order: index + 1, startSeconds: index * 2, endSeconds: index * 2 + 2, durationSeconds: 2, carriedOver: false,
    cells: { shotSize: index % 3 ? '全景' : '特写', motion: '定机位', visual: `第 ${index + 1} 镜：雨夜街口，灯光映在积水中`, dialogue: index % 4 ? '—' : '我一直在等你。', onScreenText: '—', mood: '悬念' },
  }))
  const table = deconstructionShotTableSchema.parse({ ...base, source: { ...base.source, status: 'ready', durationSeconds: rowCount * 2 }, rows })
  return {
    id: 'canvas-perf-shot-table', kind: 'shot_table', title: sourceVideo.title, categoryId: sourceVideo.categoryId,
    position: { x: -1040, y: 0 }, size: { width: 920, height: 372 }, status: 'idle', meta: { shotTable: table },
  }
}

export function createCanvasPerformanceFixture({ projectsDir, scale = 'M', projectId, projectName, projectDirName, withProjectIdentity = false } = {}) {
  const config = CANVAS_PERF_SCALES[scale]
  if (!config) throw new Error(`未知画布性能规模「${scale}」，可选：${Object.keys(CANVAS_PERF_SCALES).join(', ')}`)
  if (!projectsDir) throw new Error('projectsDir is required')
  const rootProjectsDir = path.resolve(projectsDir)
  const id = projectId || `project-canvas-perf-${scale.toLowerCase()}`
  const name = projectName || `ZZ Canvas 性能 ${scale}`
  // 同一个 projectsDir 里放多个同规模项目（项目库列表场景）时，各自给一个目录名，否则会写进同一个目录互相覆盖。
  const projectRoot = path.join(rootProjectsDir, projectDirName || `ZZ-canvas-performance-${scale.toLowerCase()}`)
  const projectManifestDir = path.join(projectRoot, '.nomi')
  fs.mkdirSync(projectManifestDir, { recursive: true })
  fs.mkdirSync(path.join(projectRoot, 'assets', 'imported'), { recursive: true })
  fs.mkdirSync(path.join(projectRoot, 'exports'), { recursive: true })
  const assets = ensureSyntheticAssets(projectRoot)
  assertFixtureAssetIntegrity(projectRoot, assets)
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'))
  const templates = snapshot.payload?.generationCanvas?.nodes || []
  const imageTemplate = templates.find((node) => node.kind === 'image')
  const videoTemplate = templates.find((node) => node.kind === 'video')
  const nodes = []
  // Interleave media kinds so every viewport slice exercises both image and
  // video rendering instead of putting all videos below the initial viewport.
  for (let index = 0; index < Math.max(config.imageCount, config.videoCount); index += 1) {
    if (index < config.imageCount) {
      nodes.push(buildNode(imageTemplate, {
        id: `canvas-perf-image-${index}`,
        kind: 'image',
        title: `性能图片 ${index + 1}`,
        index: nodes.length,
        projectId: id,
        relativePath: assets.imageUrls[index % assets.imageUrls.length],
        thumbnailPath: (assets.imagePreviewUrls || assets.imageUrls)[index % (assets.imagePreviewUrls || assets.imageUrls).length],
      }))
    }
    if (index < config.videoCount) {
      nodes.push(buildNode(videoTemplate, {
        id: `canvas-perf-video-${index}`,
        kind: 'video',
        title: `性能视频 ${index + 1}`,
        index: nodes.length,
        projectId: id,
        relativePath: assets.videoUrls[index % assets.videoUrls.length],
        thumbnailPath: assets.videoPosterUrls?.[index % assets.videoPosterUrls.length],
      }))
    }
  }
  // 样片节点：结果带样片那次的任务号和来历（档案 = Seedance 2.5 样片模式），出样片 1 小时前 → 下方那一行写「剩 2 天」。
  // 均匀撒在视频节点里（每 N 个取一个），不挤在开头：放大到整卡线时视口里不论落在哪一片，都有一样比例的样片行（实测挤在开头时同屏只画出 1 行）。
  const sampleCreatedAt = Date.now() - 60 * 60 * 1000
  const videoNodes = nodes.filter((candidate) => candidate.kind === 'video')
  const sampleStride = config.sampleCount ? Math.max(1, Math.floor(videoNodes.length / config.sampleCount)) : 1
  for (const [index, node] of videoNodes.filter((_, position) => position % sampleStride === 0).slice(0, config.sampleCount || 0).entries()) {
    node.result = {
      ...node.result,
      taskId: `perf-sample-${index}`,
      model: 'doubao-seedance-2.5-sample',
      createdAt: sampleCreatedAt,
      provenance: {
        provider: 'apimart',
        timestamp: sampleCreatedAt,
        params: { extras: { archetype: { id: 'seedance-2.5-apimart-sample', modeId: 't2v' }, modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart', resolution: '480p', duration: 5 } },
      },
    }
  }
  for (let index = 0; index < (config.emptyCount || 0); index += 1) {
    nodes.push(buildEmptyNode(imageTemplate, { id: `canvas-perf-empty-${index}`, title: `性能空节点 ${index + 1}`, index: nodes.length }))
  }
  if (config.shotTableRows) nodes.push(buildShotTableNode(nodes.find((node) => node.kind === 'video'), config.shotTableRows))
  // 版本卡片铺开（NOMI_CANVAS_PERF_VERSION_STACKS=N）：前 N 张图片节点各攒 4 版、宫格铺开着（2×2 盖在邻居上）。
  // 用来量「铺开着几组版本卡时拖 300 节点画布还顺不顺」（版本卡片 V2）；不设就和以前一模一样。
  const versionStacks = Math.max(0, Number(process.env.NOMI_CANVAS_PERF_VERSION_STACKS || 0))
  for (const node of nodes.filter((candidate) => candidate.kind === 'image').slice(0, versionStacks)) {
    const versions = [4, 3, 2, 1].map((versionNo) => ({ ...node.result, id: `${node.id}-v${versionNo}`, createdAt: versionNo, versionNo }))
    node.result = versions[0]
    node.history = versions
    node.resultVersionMax = 4
    node.resultStackOpen = true
  }
  const edgePlan = buildCanvasPerfEdges(nodes, config.edgeCount, { starOutDegree: config.starOutDegree || 0 })
  const payload = {
    ...clone(snapshot.payload),
    generationCanvas: {
      ...(snapshot.payload?.generationCanvas || {}),
      nodes,
      edges: edgePlan.edges,
      groups: [],
      selectedNodeIds: [],
    },
    // 画布专项（NOMI_CANVAS_PERF_CANVAS_ONLY=1）：时间轴不放任何 clip。直接克隆快照时间轴会带上快照里
    // 根本没拷进夹具项目的素材引用 → 项目库判「缺少 20 个素材」弹同步对话框，项目根本打不开。
    timeline: buildTimeline(
      snapshot.payload?.timeline,
      nodes,
      process.env.NOMI_CANVAS_PERF_CANVAS_ONLY === '1' ? 0 : config.clipCount,
      {
        captionsPerClip: config.captionsPerClip || 0,
        bgmUrl: config.bgmTrack && assets.bgmUrl ? localAssetUrl(id, assets.bgmUrl) : undefined,
      },
    ),
  }
  const now = Date.now()
  const record = {
    ...clone(snapshot),
    id,
    name,
    createdAt: now,
    updatedAt: now,
    savedAt: now,
    revision: 1,
    lastKnownRootPath: path.resolve(projectRoot),
    payload,
    // 项目身份（主清单 + 备份）：App 建出来的项目生来就有。夹具不带的话，启动后后台补身份会改写清单、和项目库首次核对
    // 同步基线撞车（卡片报「另一台电脑的项目更新」、点了可能不打开；见 project-open-stages）。量「用户的老项目」的量具传 withProjectIdentity: true。
    ...(withProjectIdentity ? { immutableProjectUuid: crypto.randomUUID(), projectGeneration: 1 } : {}),
  }
  fs.writeFileSync(path.join(projectManifestDir, 'project.json'), JSON.stringify(record, null, 1))
  if (withProjectIdentity) fs.writeFileSync(path.join(projectManifestDir, 'project.backup.json'), JSON.stringify(record, null, 1))
  fs.mkdirSync(rootProjectsDir, { recursive: true })
  fs.writeFileSync(
    path.join(rootProjectsDir, 'recent-workspaces.json'),
    JSON.stringify([{ id, name, rootPath: path.resolve(projectRoot), lastOpenedAt: now, missing: false }], null, 2),
  )
  return {
    record,
    projectRoot,
    projectsDir: rootProjectsDir,
    summary: {
      scale,
      imageNodes: config.imageCount,
      videoNodes: config.videoCount,
      emptyNodes: config.emptyCount || 0,
      nodes: nodes.length,
      edges: record.payload.generationCanvas.edges.length,
      starHubNodeId: edgePlan.starHubNodeId,
      starOutDegree: edgePlan.starOutDegree,
      clips: config.clipCount + (config.bgmTrack && config.clipCount > 0 ? 1 : 0),
      textClips: config.clipCount * (config.captionsPerClip || 0),
      imageBytes: assets.imageBytes,
      imagePreviewBytes: assets.imagePreviewBytes,
      videoBytes: assets.videoBytes,
      mediaProfile: assets.mediaProfile,
    },
  }
}

export function defaultPerfTempRoot(label = 'run') {
  return path.join(os.tmpdir(), `nomi-canvas-performance-${label}-${process.pid}`)
}
