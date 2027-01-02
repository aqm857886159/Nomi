// 从贴剧本到导出 MP4 免费演练专用本机替身（只在 NOMI_PAID_REHEARSAL=no-key 时启用）：
// 只听 127.0.0.1，永不转发外网；用仓内登记的真实夹具素材应答拆镜头、首帧图、参考卡、视频生成、上传与任务轮询。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

import { repoRoot } from './_launchApp.mjs'
import { describeStandInBody } from './_paidNetwork.mjs'
import { BRAIN, IMAGE_MODEL, VIDEO_MODEL } from './_scriptToFilmPricing.mjs'
import { answerRehearsalChat } from './agent-runtime-fixture.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')

const REHEARSAL_SHOT_PROMPTS = [
  '梅雨午后的青石老街，挂着「晴雨伞铺」木牌的小店门前水花四溅，暖黄灯光从玻璃窗透出来，中景缓推。',
  '固定机位特写，墨绿折伞在店内木架上缓缓撑开，细密水珠顺着防水伞面滑落。',
  '镜头在身后平行跟拍，年轻顾客撑着墨绿折伞推开店门走进细雨街巷，背影轻快，雨水落在伞面。',
]

export const REHEARSAL_ANCHOR = Object.freeze({
  kind: 'prop',
  title: '墨绿折伞',
  prompt: '墨绿色竹柄折伞，防水细密伞面，黄铜伞骨，干净产品展示',
})

/** 默认演练两种形态（带参考卡 + 不带参考卡），确保夜间免费演练两路都走到；显式指定一种时只跑那一种。 */
export const REHEARSAL_VARIANTS = Object.freeze(['with-anchor', 'no-anchor'])

export function resolveRehearsalVariants(env = process.env) {
  const raw = String(env.NOMI_REHEARSAL_VARIANT ?? '').trim()
  if (!raw || raw === 'all') return [...REHEARSAL_VARIANTS]
  if (raw === 'with-anchor' || raw === 'no-anchor') return [raw]
  throw new Error(`NOMI_REHEARSAL_VARIANT 只认 with-anchor / no-anchor / all，收到 ${JSON.stringify(raw)}`)
}

/** 准备演练用的 3 张仓内夹具图 + 3 段视觉互异的仓内夹具视频（两段经 realMedia 登记表取，一段复用 fixture-video）。 */
function prepareRehearsalMedia(fixtureDir) {
  fs.mkdirSync(fixtureDir, { recursive: true })
  const images = [
    path.join(repoRoot, 'tests/ux/fixtures/ad-exam/first-frame.png'),
    path.join(repoRoot, 'tests/ux/fixtures/ad-exam/presenter.png'),
    path.join(repoRoot, 'tests/ux/fixtures/ad-exam/tube-front.png'),
  ]
  for (const file of images) {
    if (!fs.existsSync(file)) throw new Error(`演练夹具图片不存在：${file}`)
  }
  const { assets } = requireRealMediaAssets(['video-ai-shot-640x360', 'video-canvas-follow-hand-1080p15'])
  const thirdVideo = path.join(fixtureDir, 'shot-3-clip.mp4')
  execFileSync(ffmpeg, [
    '-v', 'error', '-y', '-ss', '6', '-t', '3', '-i', assets.get('video-canvas-follow-hand-1080p15').file,
    '-vf', 'scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:color=black',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an', thirdVideo,
  ])
  const videos = [
    path.join(repoRoot, 'tests/ux/fixtures/fixture-video.mp4'),
    assets.get('video-ai-shot-640x360').file,
    thirdVideo,
  ]
  for (const file of videos) {
    if (!fs.existsSync(file)) throw new Error(`演练夹具视频不存在：${file}`)
  }
  return { images, videos }
}

function nestedAnswer(fieldPath, value) {
  const body = {}
  let node = body
  const keys = String(fieldPath).split('.')
  keys.forEach((key, index) => { node[key] = index === keys.length - 1 ? value : {}; node = node[key] })
  return body
}

function toolMessageText(message) {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((part) => part?.text ?? '').join('\n')
  return JSON.stringify(message?.content ?? '')
}

async function uploadedFileBytes(body, contentType) {
  if (/multipart\/form-data/i.test(String(contentType ?? ''))) {
    try {
      const form = await new Response(body, { headers: { 'content-type': contentType } }).formData()
      for (const value of form.values()) {
        if (value && typeof value === 'object' && typeof value.size === 'number') return value.size
      }
    } catch { /* fall back to raw payload length */ }
  }
  return body.length
}

/** 演练专用本机替身：`state.variant` 可在同一次窗口里切换，让夜跑一次跑完带参考卡与不带参考卡两路。 */
export async function startScriptToFilmStandIn({
  origin, netLog, role = 'vendor', freeAnswers = {}, uploadAnswers = {}, fixtureDir, state,
}) {
  const media = prepareRehearsalMedia(fixtureDir)
  const host = new URL(origin).hostname
  const via = role === 'relay' ? 'rehearsal-relay' : 'rehearsal-vendor'
  const append = (row) => fs.appendFileSync(netLog, `${JSON.stringify({ ...row, via, role, host, pid: process.pid, at: new Date().toISOString() })}\n`)
  const tasks = new Map()
  let taskCounter = 0
  let uploadSeq = 0
  let standIn = ''

  const answerChat = answerRehearsalChat('script-to-film', BRAIN.modelKey, (chatBody) => {
    const messages = Array.isArray(chatBody?.messages) ? chatBody.messages : []
    const lastUserIdx = messages.findLastIndex((message) => message?.role === 'user')
    const toolMessages = lastUserIdx >= 0
      ? messages.slice(lastUserIdx + 1).filter((message) => message?.role === 'tool')
      : []

    if (state.variant === 'no-anchor') {
      if (toolMessages.length === 0) {
        return {
          type: 'tool',
          id: 'rehearsal-split-add-shots',
          name: 'add_shots',
          args: {
            media: 'video',
            model: `${VIDEO_MODEL.modelKey}@${VIDEO_MODEL.vendorKey}`,
            aspectRatio: '16:9',
            durationSec: 5,
            shots: REHEARSAL_SHOT_PROMPTS.map((prompt, index) => ({ title: `镜头 ${index + 1}`, prompt })),
          },
        }
      }
      return { type: 'text', text: '已按剧本拆成 3 个镜头，可以在左侧分镜表里逐镜配置首帧和视频模型。' }
    }

    // with-anchor：照真模型实测的样子——1 张参考卡「墨绿折伞」+ 3 镜（第 1 镜文生，第 2、3 镜绑参考卡「墨绿折伞」）。
    if (toolMessages.length === 0) {
      return {
        type: 'tool',
        id: 'rehearsal-split-add-anchors',
        name: 'add_anchors',
        args: {
          model: `${IMAGE_MODEL.modelKey}@${IMAGE_MODEL.vendorKey}`,
          anchors: [REHEARSAL_ANCHOR],
        },
      }
    }
    const allToolText = toolMessages.map(toolMessageText).join('\n')
    const operationId = /operationId=(op-[\w-]+)/.exec(allToolText)?.[1]
    const anchorId = /shotId=(anchor-[\w-]+)/.exec(allToolText)?.[1] ?? 'anchor-1'
    if (toolMessages.length === 1) {
      return {
        type: 'tool',
        id: 'rehearsal-split-add-shots-with-anchor',
        name: 'add_shots',
        args: {
          ...(operationId ? { operationId } : {}),
          media: 'video',
          model: `${VIDEO_MODEL.modelKey}@${VIDEO_MODEL.vendorKey}`,
          aspectRatio: '16:9',
          durationSec: 5,
          shots: [
            { title: '镜头 1', prompt: REHEARSAL_SHOT_PROMPTS[0] },
            { title: '镜头 2', prompt: REHEARSAL_SHOT_PROMPTS[1], anchorIds: [anchorId] },
            { title: '镜头 3', prompt: REHEARSAL_SHOT_PROMPTS[2], anchorIds: [anchorId] },
          ],
        },
      }
    }
    return { type: 'text', text: '已按剧本拆成 3 个镜头，并创建参考卡「墨绿折伞」供第 2、3 镜保持道具一致。' }
  })

  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const method = String(req.method ?? 'GET').toUpperCase()
    const pathname = new URL(req.url ?? '/', 'http://stand-in').pathname
    const url = `${origin}${pathname}`
    const replyJson = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

    if (method === 'GET' && pathname.startsWith('/fixture/')) {
      const name = pathname.slice('/fixture/'.length)
      const imgMatch = /^img-(\d+)\.png$/.exec(name)
      const vidMatch = /^vid-(\d+)\.mp4$/.exec(name)
      const file = imgMatch ? media.images[Number(imgMatch[1]) % media.images.length]
        : vidMatch ? media.videos[Number(vidMatch[1]) % media.videos.length]
          : null
      if (!file) { res.writeHead(404).end(); return }
      const data = fs.readFileSync(file)
      append({ kind: 'rehearsal-answered', answer: 'fixture-media', method, url, bytes: data.length })
      res.writeHead(200, { 'content-type': imgMatch ? 'image/png' : 'video/mp4', 'content-length': data.length }).end(data)
      return
    }
    if (method === 'GET' && pathname.startsWith('/rehearsal-asset/')) {
      const data = fs.readFileSync(media.images[0])
      append({ kind: 'rehearsal-answered', answer: 'fixture-media', method, url, bytes: data.length })
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': data.length }).end(data)
      return
    }

    const free = freeAnswers[`${method} ${pathname}`]
    if (free !== undefined) {
      append({ kind: 'rehearsal-answered', answer: 'free-probe', method, url })
      replyJson(200, free)
      return
    }

    const upload = uploadAnswers[`${method} ${pathname}`]
    if (upload !== undefined) {
      uploadSeq += 1
      const bodyBytes = Buffer.concat(chunks)
      const fileBytes = await uploadedFileBytes(bodyBytes, req.headers['content-type'])
      const fakeUrl = `${standIn}/rehearsal-asset/${uploadSeq}`
      state.mediaBytesByUrl?.set(fakeUrl, fileBytes)
      append({ kind: 'rehearsal-answered', answer: 'upload', method, url, bytes: bodyBytes.length, fileBytes, fakeUrl })
      replyJson(200, nestedAnswer(upload, fakeUrl))
      return
    }

    if (method === 'GET' && pathname.startsWith('/v1/tasks/')) {
      const taskId = decodeURIComponent(pathname.slice('/v1/tasks/'.length))
      const task = tasks.get(taskId)
      append({ kind: 'rehearsal-answered', answer: 'task-poll', method, url })
      if (!task) { replyJson(404, { error: { message: `unknown rehearsal task ${taskId}` } }); return }
      const result = task.kind === 'image'
        ? { images: [{ url: [task.mediaUrl] }] }
        : { videos: [{ url: [task.mediaUrl] }] }
      replyJson(200, { code: 200, data: { id: taskId, status: 'completed', progress: 100, result } })
      return
    }

    const bytes = Buffer.concat(chunks)
    append({ kind: 'blocked', method, url, body: describeStandInBody(bytes, req.headers['content-type']) })

    if (method === 'POST' && pathname === '/v1/chat/completions' && role !== 'relay') {
      try { answerChat(JSON.parse(bytes.toString('utf8')), res, null) }
      catch (error) { replyJson(400, { error: { message: error.message } }) }
      return
    }
    if (method === 'POST' && pathname === '/v1/images/generations' && role !== 'relay') {
      const idx = state.imgSeq
      state.imgSeq += 1
      taskCounter += 1
      const taskId = `rehearsal-img-${taskCounter}`
      const mediaUrl = `${standIn}/fixture/img-${idx}.png`
      const file = media.images[idx % media.images.length]
      state.mediaBytesByUrl?.set(mediaUrl, fs.statSync(file).size)
      tasks.set(taskId, { kind: 'image', mediaUrl })
      replyJson(200, { code: 200, data: [{ status: 'submitted', task_id: taskId }] })
      return
    }
    if (method === 'POST' && pathname === '/v1/videos/generations' && role !== 'relay') {
      const idx = state.vidSeq
      state.vidSeq += 1
      taskCounter += 1
      const taskId = `rehearsal-vid-${taskCounter}`
      tasks.set(taskId, { kind: 'video', mediaUrl: `${standIn}/fixture/vid-${idx}.mp4` })
      replyJson(200, { code: 200, data: [{ status: 'submitted', task_id: taskId }] })
      return
    }

    replyJson(method === 'GET' || method === 'HEAD' ? 503 : 400, {
      error: { message: 'Nomi paid-walk rehearsal: request stopped before reaching the vendor' },
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  standIn = `http://127.0.0.1:${server.address().port}`
  return {
    origin: standIn,
    redirect: { from: origin, to: standIn },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()) }),
  }
}
