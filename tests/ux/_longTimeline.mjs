// 长片夹具：48 镜（一次分镜的上限）、约 3 分钟、整条配乐、20 句字幕、2 张叠图。走查和性能量具共用这一份。
// 画面是仓库里那段真拍素材换色相，人声是真旁白循环，配乐是琴键一样一下一下衰减的合成音；每镜一个自己的文件，
// 所以每镜的波形都要真的解一遍。镜号走分镜方案 + 节点元数据，和用户排出来的一样，不拿片段名字冒充。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const CACHE = path.join(os.tmpdir(), 'nomi-long-timeline-assets-v1')
const FPS = 30
const SOURCE_SECONDS = 8

/** 每镜秒数：最长 7.4，最短 0.6（一屏看全片时窄到写不下字）。 */
const SHOT_SECONDS = [
  5.0, 4.2, 3.8, 6.4, 2.4, 4.8, 3.6, 5.2, 4.0, 2.2, 3.4, 6.0, 4.6, 3.8, 2.8, 5.6, 4.0, 3.2, 7.4, 2.6, 3.0, 1.2, 0.6, 1.6,
  4.4, 3.8, 5.0, 2.0, 4.2, 3.6, 4.0, 6.2, 2.6, 4.8, 3.4, 1.4, 1.0, 0.8, 5.2, 4.4, 3.8, 2.8, 4.6, 3.6, 5.4, 4.2, 3.0, 4.4,
]
/** 改过标题的几镜；镜 19 写满 120 字左右（标题的上限）。其余只有镜号。 */
const TITLES = {
  4: ['推门进店', 'Through the door'], 12: ['她数货架', 'Counting shelves'],
  19: [
    '手电往冷柜底下照了照，水迹一路拖到员工间门口，她蹲下来用袖子擦了擦，发现那不是水。镜头从她的手慢慢抬到门缝，门缝里的灯灭了一下又亮，远处传来一声很轻的关门声，她没有回头，只把手电按灭，屏住呼吸听里面的动静，数到第六下，门把手往下转了大半圈。',
    'The torch sweeps under the freezer and the wet trail runs to the staff room door; she kneels, wipes it, and it is not water.',
  ],
  21: ['门缝', 'The gap'], 25: ['谁在里面', 'Who is in there'], 27: ['她退了半步', 'Half a step back'], 39: ['天台', 'Rooftop'],
}
/** 没有声轨的两镜：画面要补满，不留空条。 */
export const SILENT_SHOTS = Object.freeze([5, 14])
/** 有声轨、存盘时就整段静音的一镜。 */
export const MUTED_SHOT = 8
/** 第 15 句还没写字。 */
const CAPTIONS = [
  [0.8, 2.6, '凌晨两点，没有客人', 'Two a.m., no customers'], [9.2, 2.4, '门开着，地是湿的', 'Door open, floor wet'], [17.6, 2.0, '有人吗', 'Anyone here?'],
  [24.6, 3.0, '监控又黑了一格', 'Another camera went dark'], [33.0, 2.2, '别回头', 'Do not look back'], [41.4, 3.2, '货架最底下那一排，昨天还是满的', 'The bottom shelf was full yesterday'],
  [49.0, 2.4, '我只数到六', 'I only counted to six'], [58.2, 2.8, '冷柜的灯自己亮了', 'The freezer light came on'], [66.0, 2.6, '你闻到了吗', 'Do you smell that?'],
  [73.6, 3.4, '这不是水', 'This is not water'], [79.4, 1.4, '嘘', 'Shh'], [82.8, 1.0, '跑', 'Run'], [88.0, 2.8, '门是从里面锁上的', 'Locked from inside'],
  [96.4, 2.2, '谁在里面', 'Who is in there'], [105.0, 3.0, '', ''], [114.2, 2.6, '别出声', 'Quiet'], [124.8, 2.8, '天台的门开着', 'The roof door is open'],
  [139.0, 3.0, '雨停了', 'The rain stopped'], [150.4, 2.6, '六点，天快亮了', 'Six, almost light'], [166.0, 3.2, '第一个客人进来了', 'The first customer'],
]
const STILLS = [[38.2, 2.4, '空街', 'Empty street'], [124.4, 3.0, '灯牌', 'Neon sign']]
const MUSIC = [['雨夜钢琴', 'Rain piano'], ['追', 'The chase']]
const DESIGN_ID = 'long-design'
const DOCUMENT_ID = 'long-document'

export const LONG_SHOT_COUNT = SHOT_SECONDS.length
/** 同一份长片的冷开准备上限，沿用拖动和缩放量具的 120 次、每次 250 毫秒。 */
export const LONG_MEDIA_SETTLE = Object.freeze({ attempts: 120, intervalMs: 250 })
export const EMPTY_CAPTION = 'line-15'
/** 太长、不会把声音整个解开的那种素材（界限是 20 分钟）。 */
export const ENDLESS_SECONDS = 21 * 60
export const shotClipId = (number) => `shot-${String(number).padStart(2, '0')}`

// 这两份长片都有与视频重叠的旧图，打开后从上往下看。新放的静帧和视频共用主行。
export function longRowOrderIssues(rows) {
  const order = rows.map((row) => row.kind).join(' ')
  return order === 'text video image audio' ? [] : [order || '没有画出任何一行']
}

function run(args) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`长片夹具的素材没做出来：${result.stderr || result.error}`)
}

/** 八种画面 × 声音，外加一份没有声轨的、两段配乐。做一次存在系统临时区，之后直接拷。 */
function media() {
  fs.mkdirSync(CACHE, { recursive: true })
  const cached = (name, args) => {
    const target = path.join(CACHE, name)
    if (!fs.existsSync(target)) {
      const partial = path.join(CACHE, `partial-${process.pid}-${name}`)
      run([...args, partial])
      fs.renameSync(partial, target)
    }
    return target
  }
  const picture = path.join(FIXTURES, 'real-shot-640x360.mp4')
  const voice = path.join(FIXTURES, 'real-narration.mp3')
  const encode = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-g', '15', '-movflags', '+faststart']
  const shots = Array.from({ length: 8 }, (_, index) => cached(`shot-${index}.mp4`, [
    '-stream_loop', '-1', '-i', picture, '-stream_loop', '-1', '-ss', String(index * 0.37), '-i', voice,
    '-t', String(SOURCE_SECONDS), '-map', '0:v', '-map', '1:a', '-vf', `hue=h=${index * 41}:s=0.8`,
    '-af', `atempo=${(0.8 + index * 0.06).toFixed(2)},tremolo=f=${(0.2 + index * 0.1).toFixed(1)}:d=0.7`, ...encode, '-c:a', 'aac', '-b:a', '96k',
  ]))
  const silent = cached('shot-silent.mp4', ['-stream_loop', '-1', '-i', picture, '-t', String(SOURCE_SECONDS), '-map', '0:v', '-an', ...encode])
  const still = cached('still.jpg', ['-i', picture, '-frames:v', '1', '-q:v', '4'])
  const tone = (beat, low) => `aevalsrc='0.8*(0.35+0.3*sin(2*PI*t/23)+0.25*sin(2*PI*t/7))*exp(-3*mod(t\\,${beat}))*(sin(2*PI*${low}*t)+0.5*sin(2*PI*${low * 1.5}*t))':s=22050`
  const music = [
    cached('music-0.mp3', ['-f', 'lavfi', '-i', tone(0.9, 196), '-t', '110', '-b:a', '64k']),
    cached('music-1.mp3', ['-f', 'lavfi', '-i', tone(0.35, 110), '-t', '110', '-b:a', '64k']),
  ]
  const endless = () => cached('endless.mp4', [
    '-loop', '1', '-framerate', '1', '-i', still, '-stream_loop', '-1', '-i', voice, '-t', String(ENDLESS_SECONDS), '-map', '0:v', '-map', '1:a',
    '-vf', 'scale=160:90', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-ac', '1', '-b:a', '24k',
  ])
  return { shots, silent, still, music, endless }
}

/**
 * 把素材拷进项目，返回要并进项目内容的几样：时间轴、文稿、分镜方案，和画布节点（nodes 归画布那一格）。
 * `shotCount` 少于 48 就只拍前几镜；`onTimeline: false` 时镜头都在画布上、时间轴还空着，最后一镜换成 21 分钟的素材。
 * @param {{ projectId: string, projectRoot: string, locale?: 'zh-CN' | 'en', shotCount?: number, onTimeline?: boolean }} input
 */
export function longTimeline({ projectId, projectRoot, locale = 'zh-CN', shotCount = LONG_SHOT_COUNT, onTimeline = true }) {
  const word = ([zh, en]) => (locale === 'en' ? en : zh)
  const source = media()
  const directory = path.join(projectRoot, 'assets', 'generated')
  fs.mkdirSync(directory, { recursive: true })
  const place = (from, name) => {
    fs.copyFileSync(from, path.join(directory, name))
    return `nomi-local://asset/${encodeURIComponent(projectId)}/assets/generated/${name}`
  }
  const frames = (seconds) => Math.round(seconds * FPS)
  const clip = (type, id, sourceNodeId, label, startFrame, length, sourceFrames, url, rest = {}) => ({
    id, type, sourceNodeId, label, url, startFrame, endFrame: startFrame + length,
    frameCount: sourceFrames, offsetStartFrame: 0, offsetEndFrame: sourceFrames - length, ...rest,
  })
  let cursor = 0
  const shots = SHOT_SECONDS.slice(0, shotCount).map((seconds, index) => {
    const number = index + 1
    const endless = !onTimeline && number === shotCount
    const url = place(endless ? source.endless() : SILENT_SHOTS.includes(number) ? source.silent : source.shots[index % source.shots.length], `${shotClipId(number)}.mp4`)
    const startFrame = cursor
    cursor += frames(seconds)
    const title = TITLES[number] ? word(TITLES[number]) : locale === 'en' ? `Shot ${number}` : `镜头 ${number}`
    return {
      clip: clip('video', shotClipId(number), `node-${number}`, title, startFrame, frames(seconds), SOURCE_SECONDS * FPS, url, number === MUTED_SHOT ? { audio: { muted: true } } : {}),
      node: {
        id: `node-${number}`, kind: 'video', categoryId: 'shots', title, prompt: title, references: [], history: [], runs: [], status: 'success',
        position: { x: 80 + (index % 8) * 390, y: 80 + Math.floor(index / 8) * 300 }, exactPosition: true, size: { width: 320, height: 180 },
        result: { id: `result-${number}`, type: 'video', url, previewState: 'missing', durationSeconds: endless ? ENDLESS_SECONDS : SOURCE_SECONDS, createdAt: 1 },
        meta: { storyboardDesignId: DESIGN_ID, shotId: `shot-${number}`, videoWidth: 640, videoHeight: 360, videoAspectRatio: 16 / 9 },
      },
      plan: { index: number, shotId: `shot-${number}`, shotKind: 'video', durationSec: Math.max(1, Math.round(seconds)), anchorIds: [], prompt: title },
    }
  })
  const inside = ([start, length]) => frames(start + length) <= cursor
  const half = shots[24]?.clip.startFrame
  const songs = half ? [[0, half], [half, cursor]] : [[0, cursor]]
  const stillUrl = place(source.still, 'still.jpg')
  const title = locale === 'en' ? 'Night shift' : '夜班便利店'
  const track = (type, clips) => ({ id: `${type}Track`, type, label: type, clips: onTimeline ? clips : [] })
  return {
    timeline: {
      version: 1, fps: FPS, scale: 1, playheadFrame: 0, transitions: [],
      textClips: (onTimeline ? CAPTIONS.filter(inside) : []).map(([start, length, ...text], index) => ({ id: `line-${index + 1}`, style: 'caption', text: word(text), startFrame: frames(start), endFrame: frames(start + length) })),
      tracks: [
        track('image', STILLS.filter(inside).map(([start, length, ...name], index) => clip('image', `still-${index + 1}`, `asset:still-${index + 1}`, word(name), frames(start), frames(length), frames(length), stillUrl))),
        track('video', shots.map((shot) => shot.clip)),
        track('audio', songs.map(([start, end], index) => clip(
          'audio', `music-${index + 1}`, `asset:music-${index + 1}`, word(MUSIC[index]), start, end - start, 110 * FPS, place(source.music[index], `music-${index + 1}.mp3`),
        ))),
      ],
    },
    nodes: shots.map((shot) => shot.node),
    workbenchDocuments: [{ id: DOCUMENT_ID, version: 1, title, updatedAt: 1, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] } }],
    activeDocumentId: DOCUMENT_ID,
    storyboardDesignsByDocumentId: { [DOCUMENT_ID]: [{
      id: DESIGN_ID, documentId: DOCUMENT_ID, title, committed: true, status: 'committed', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
      plan: { title, anchors: [], shots: shots.map((shot) => shot.plan) },
    }] },
  }
}
