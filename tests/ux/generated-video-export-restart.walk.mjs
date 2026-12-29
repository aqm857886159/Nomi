import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 独立真实视频闭环：loopback provider 返回可播放 MP4，真实 UI 生成→时间轴→预览→导出→冷重启。
// loopback 只替代外部 HTTP 传输；所有项目写入、媒体探针、时间轴、导出和持久化均走生产路径。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import ffprobe from '@ffprobe-installer/ffprobe'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { newProjectEntry, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = process.cwd()
const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
const tempRoot = makeTempDir('nomi-generated-video-export-')
const userDataDir = path.join(tempRoot, 'user-data')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const fixtureVideo = path.join(tempRoot, 'loopback-result.mp4')
// 以前开过「自动另存」的人：设置文件里早就写着开着、存到哪。升级之后打开 Nomi，生成完副本要接着进这个文件夹。
const autoSaveDir = path.join(tempRoot, 'auto-save')
for (const dir of [userDataDir, settingsDir, projectsDir, autoSaveDir]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(settingsDir, 'download-prefs.json'), JSON.stringify({ autoSaveEnabled: true, autoSaveDir }))

// Deterministic, valid H.264 MP4 returned by the loopback endpoint. It is not a fake URL:
// ffprobe and Chromium must both decode these bytes.
execFileSync(ffmpegPath, [
  '-y', '-f', 'lavfi', '-i', 'color=c=0x274060:s=640x360:r=24', '-t', '2',
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', fixtureVideo,
], { stdio: 'ignore' })
const videoBytes = fs.readFileSync(fixtureVideo)
const videoDataUrl = `data:video/mp4;base64,${videoBytes.toString('base64')}`
const NOW = '2026-09-05T00:00:00.000Z'
const VENDOR = 'video-export-loopback'
const MODEL = 'loopback-video-model'
const wireCalls = []

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { resolve({}) }
    })
  })
}

const vendorServer = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/videos/generations') {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: `No route ${req.method} ${req.url}` } }))
    return
  }
  const body = await readJsonBody(req)
  wireCalls.push({ model: String(body.model || ''), prompt: String(body.prompt || ''), body })
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ data: [{ url: videoDataUrl }] }))
})
await new Promise((resolve) => vendorServer.listen(0, '127.0.0.1', resolve))
const port = vendorServer.address().port

const mapping = {
  id: `${MODEL}-text_to_video`, vendorKey: VENDOR, taskKind: 'text_to_video', modelKey: MODEL,
  name: 'Loopback video', enabled: true,
  create: {
    method: 'POST', path: '/v1/videos/generations', headers: { 'Content-Type': 'application/json' },
    body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}' },
    response_mapping: { video_url: 'data.0.url' },
  },
  createdAt: NOW, updatedAt: NOW,
}
fs.writeFileSync(path.join(settingsDir, 'model-catalog.json'), JSON.stringify({
  version: 12,
  vendors: [{ key: VENDOR, name: 'Video Export Loopback', enabled: true, baseUrlHint: `http://127.0.0.1:${port}`, authType: 'none', providerKind: 'openai-compatible', createdAt: NOW, updatedAt: NOW }],
  models: [{ modelKey: MODEL, vendorKey: VENDOR, labelZh: '真实视频片段 fixture', kind: 'video', enabled: true, published: true, createdAt: NOW, updatedAt: NOW }],
  mappings: [mapping], apiKeysByVendor: {},
}, null, 2))

let shot = 0
async function snap(win, name) {
  shot += 1
  const file = path.join(shotsDir, `${String(shot).padStart(2, '0')}-${name}.png`)
  await screenshotSettled(win, { path: file })
  console.log(`  screenshot: ${file}`)
  return file
}
function check(ok, message, detail = '') {
  if (!ok) throw new Error(`${message}${detail ? `: ${detail}` : ''}`)
  console.log(`  ✓ ${message}${detail ? ` — ${detail}` : ''}`)
}
function findProjectJson(root) {
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name === 'project.json' && full.includes(`${path.sep}.nomi${path.sep}`)) return full
    }
  }
  return null
}
async function dismissFirstRun(win) {
  await win.evaluate(() => {
    window.localStorage.setItem('__nomiE2E', '1')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1', 'nomi-onboarding-checklist:v1']) window.localStorage.setItem(key, 'seen')
  })
  await win.reload(); await win.waitForTimeout(1200)
  for (let i = 0; i < 6; i += 1) {
    const skip = win.locator('button,[role="button"],a', { hasText: /跳过|开始创作|进入|完成|先逛逛/ }).first()
    if (await skip.count()) await skip.click({ timeout: 800 }).catch(() => {})
    await win.keyboard.press('Escape').catch(() => {})
    await win.waitForTimeout(180)
  }
}

let app
let win
try {
  ({ app, win } = await launchNomiApp({
    name: 'generated-video-export-restart', userDataDir, settingsDir, projectsDir, settleMs: 1200,
    env: { NOMI_RENDERER_URL: `file://${path.join(repoRoot, 'dist/index.html')}`, NODE_ENV: 'production' },
  }))
  await dismissFirstRun(win)
  await newProjectEntry(win).click({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(2200)
  const projectId = decodeURIComponent((/projectId=([^&]+)/.exec(win.url()) || [])[1] || '')
  check(Boolean(projectId), '通过项目库创建真实项目')
  await switchWorkspace(win, 'generation', '切到生成区')
  await win.waitForTimeout(1200)

  // Add one video node through the visible canvas toolbar and fill its prompt.
  await win.locator('[aria-label="添加视频节点"]').first().click({ timeout: stationTimeout() })
  await win.waitForTimeout(800)
  const node = win.locator('[data-kind="video"][data-node-id]').last()
  await node.waitFor({ timeout: stationTimeout() })
  const nodeId = await node.getAttribute('data-node-id')
  await node.locator('div[contenteditable="true"]').last().fill('一个蓝色方块在深色背景上平稳移动的两秒视频')
  await win.waitForTimeout(500)
  const modelSelect = node.locator('button[aria-label="模型"]').first()
  await modelSelect.waitFor({ state: 'visible', timeout: stationTimeout() })
  await modelSelect.click()
  const modelOption = win.getByRole('option').filter({ hasText: '真实视频片段 fixture' }).first()
  await modelOption.waitFor({ state: 'visible', timeout: stationTimeout() })
  await modelOption.click()
  await win.waitForTimeout(600)

  // The selected node composer is the production single-shot entry. It still uses
  // the same generation controller, spend gate, catalog mapping and persistence path.
  const generateAsset = node.locator('button[aria-label="生成素材"]').first()
  await generateAsset.waitFor({ state: 'visible', timeout: stationTimeout() })
  // 点之前的请求数先记下，与点之后的「恰好 1 次」放进同一条判据：同一个计数器既证明「点之前没发」，
  // 也证明它确实会涨（阳性对照），不是一条没有基线的「不存在」断言。
  const callsBeforeClick = wireCalls.length
  await generateAsset.click()
  // 用户自己点的单份生成不弹付费确认卡（2026-09-25 拍板，判据按份数不按入口）；若中间弹卡而不点，
  // 请求永远发不出去——下面节点 data-status 到 success 且 loopback 恰好收到 1 次请求（wireCalls）就是证据。
  try {
    await win.waitForFunction((id) => document.querySelector(`[data-node-id="${id}"]`)?.getAttribute('data-status') === 'success', nodeId, { timeout: stationTimeout({ operations: 3 }) })
  } catch (error) {
    const diagnostic = await win.evaluate((id) => {
      const el = document.querySelector(`[data-node-id="${id}"]`)
      return { status: el?.getAttribute('data-status'), text: el?.textContent?.slice(-500), html: el?.outerHTML.slice(-1200) }
    }, nodeId).catch(() => ({}))
    throw new Error(`${error.message}; wireCalls=${JSON.stringify(wireCalls)} node=${JSON.stringify(diagnostic)}`, { cause: error })
  }
  check(callsBeforeClick === 0 && wireCalls.length === 1 && wireCalls[0].model === MODEL, '点之前零请求、点之后恰好 1 次，且通过真实 catalog mapping 发出', JSON.stringify({ callsBeforeClick, calls: wireCalls.length, model: wireCalls[0]?.model, prompt: wireCalls[0]?.prompt }))
  const projectFileAfterGeneration = findProjectJson(projectsDir)
  check(Boolean(projectFileAfterGeneration), '生成结果写入项目 .nomi/project.json')
  const generatedPayload = JSON.parse(fs.readFileSync(projectFileAfterGeneration, 'utf8')).payload
  const generatedNode = generatedPayload.generationCanvas.nodes.find((candidate) => candidate.id === nodeId)
  check(generatedNode?.result?.type === 'video' && typeof generatedNode?.result?.url === 'string', '项目 payload 保存视频 result URL')
  check(generatedNode.result.url.startsWith('nomi-local://'), '远端视频已落成本地 nomi-local 资产')
  check(Math.abs(generatedNode.result.durationSeconds - 2) < 0.1, '存下来那一刻就记了多长（2 秒），放进剪辑节点不用猜', String(generatedNode.result.durationSeconds))
  await expect.poll(() => fs.readdirSync(autoSaveDir).map((name) => fs.readFileSync(path.join(autoSaveDir, name)).equals(videoBytes)), {
    message: '自动另存：文件夹里正好一份副本，字节与生成的视频一致', timeout: stationTimeout(),
  }).toEqual([true])
  await snap(win, 'generated-video-node')

  // The generated-node affordance appends the real node result to the video track and probes duration.
  const videoNode = win.locator(`article.generation-canvas-v2-node[data-node-id="${nodeId}"]`)
  if (await videoNode.getAttribute('data-selected') !== 'true') {
    const box = await videoNode.boundingBox()
    check(box, '生成的视频节点可见')
    await videoNode.click({ position: { x: box.width / 2, y: box.height / 5 } })
  }
  await expect(videoNode).toHaveAttribute('data-selected', 'true')
  const timelineHandle = videoNode.locator('[data-node-floating-toolbar] [data-toolbar-action="add-to-timeline"]')
  await timelineHandle.waitFor({ state: 'visible', timeout: stationTimeout() })
  const timelineLabel = uiText('zh-CN', 'agentResident.toolTimelineAdd')
  await expect(timelineHandle).toHaveAccessibleName(timelineLabel)
  await expect(timelineHandle).toHaveAttribute('title', timelineLabel)
  await timelineHandle.click()
  const videoClip = win.locator('[data-track-type="video"] .workbench-timeline-clip').first()
  // Adding a video probes its real duration asynchronously; wait for the clip
  // itself instead of sleeping, so the evidence follows the production state.
  await videoClip.waitFor({ state: 'visible', timeout: stationTimeout() })
  const clipMeta = await videoClip.evaluate((el) => ({ text: el.textContent?.trim() || '', width: el.getBoundingClientRect().width }))
  check(clipMeta.width > 0, '生成视频通过可见入口进入视频时间轴', JSON.stringify(clipMeta))
  await snap(win, 'video-clip-on-timeline')

  // M3 editing proof: select the real clip at its midpoint and split at the
  // midpoint. The clip count and persisted frame windows are the product truth;
  // no store mutation or fixed delay is used by the walk.
  const clipBox = await videoClip.boundingBox()
  check(Boolean(clipBox && clipBox.width > 8), '视频片段有可点击的中点')
  await videoClip.click({ position: { x: Math.max(4, Math.floor((clipBox?.width || 20) / 2)), y: Math.max(4, Math.floor((clipBox?.height || 20) / 2)) } })
  // 按钮的名字随它要切哪一段变（「分割镜 01」），所以按位置找。
  const splitButton = win.locator('[data-toolbar-item="split"]:visible').first()
  await expect(splitButton).toBeEnabled()
  await splitButton.click()
  const splitClips = win.locator('[data-track-type="video"] .workbench-timeline-clip')
  await win.waitForFunction(() => document.querySelectorAll('[data-track-type="video"] .workbench-timeline-clip').length === 2, undefined, { timeout: stationTimeout() })
  check(await splitClips.count() === 2, '真实剪辑操作把视频片段分成两段')
  await expect.poll(() => {
    const projectFile = findProjectJson(projectsDir)
    if (!projectFile) return 0
    const payload = JSON.parse(fs.readFileSync(projectFile, 'utf8')).payload
    return payload?.timeline?.tracks?.flatMap((track) => track.clips || []).filter((clip) => clip.type === 'video').length || 0
  }, { timeout: stationTimeout() }).toBe(2)
  const splitProjectFile = findProjectJson(projectsDir)
  const splitPayload = splitProjectFile ? JSON.parse(fs.readFileSync(splitProjectFile, 'utf8')).payload : null
  const persistedSplitClips = splitPayload?.timeline?.tracks?.flatMap((track) => track.clips || []).filter((clip) => clip.type === 'video') || []
  check(persistedSplitClips.length === 2, '剪辑后的两段视频已持久化到项目 payload', `count=${persistedSplitClips.length}`)
  await snap(win, 'video-clips-split')

  await switchWorkspace(win, 'preview', '切到预览区')
  await win.waitForTimeout(1200)
  const previewVideo = win.locator('.workbench-preview-player__video').first()
  await previewVideo.waitFor({ state: 'visible', timeout: stationTimeout() })
  await win.locator('[aria-label="播放"]:visible').first().click({ timeout: stationTimeout() })
  await win.waitForTimeout(900)
  const playback = await previewVideo.evaluate((el) => ({ duration: el.duration, currentTime: el.currentTime, readyState: el.readyState, src: el.currentSrc }))
  check(playback.duration > 0 && playback.currentTime > 0 && playback.readyState >= 2, '预览 video 真实加载并播放推进', JSON.stringify(playback))
  await snap(win, 'preview-video-playing')

  await startPreviewExport(win)
  let exportPath = null
  for (let i = 0; i < 40 && !exportPath; i += 1) {
    await win.waitForTimeout(1000)
    const candidates = []
    const scan = (dir, depth = 0) => {
      if (depth > 5) return
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) scan(full, depth + 1)
        else if (entry.name.endsWith('.mp4') && full.includes(`${path.sep}exports${path.sep}`)) candidates.push(full)
      }
    }
    scan(projectsDir)
    exportPath = candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null
  }
  check(Boolean(exportPath), '导出入口产生真实 MP4 文件')
  const exportProbe = execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_entries', 'format=duration', '-of', 'json', exportPath], { encoding: 'utf8' })
  const exportJson = JSON.parse(exportProbe)
  check(exportJson.streams?.some((stream) => stream.codec_type === 'video'), '导出 MP4 含视频流', exportPath)
  check(Number(exportJson.format?.duration) > 0 && fs.statSync(exportPath).size > 0, '导出 MP4 有正时长和非零字节', JSON.stringify({ bytes: fs.statSync(exportPath).size, duration: exportJson.format?.duration }))
  fs.copyFileSync(exportPath, path.join(shotsDir, 'export.mp4'))
  await snap(win, 'export-complete')

  const beforeRestart = await win.evaluate((id) => window.nomiDesktop?.projects?.readAsync(id), projectId)
  const beforePayload = beforeRestart?.payload || beforeRestart
  check(Boolean(beforePayload), '通过 public project bridge 读取导出前持久化 payload')
  const beforeRevision = beforePayload?.revision || beforePayload?.meta?.revision || beforePayload?.project?.revision
  await app.close()
  ;({ app, win } = await launchNomiApp({ name: 'generated-video-export-restart-restart', userDataDir, settingsDir, projectsDir, settleMs: 1200, env: { NOMI_RENDERER_URL: `file://${path.join(repoRoot, 'dist/index.html')}`, NODE_ENV: 'production' } }))
  await win.locator(`[data-project-card][data-project-id="${projectId}"]`).click()
  await switchWorkspace(win, 'preview', '重启后重新打开项目的剪辑页')
  await expect(win.locator('[data-track-type="video"] .workbench-timeline-clip:visible')).toHaveCount(persistedSplitClips.length)
  const afterRestart = await win.evaluate((id) => window.nomiDesktop?.projects?.readAsync(id), projectId)
  const afterPayload = afterRestart?.payload || afterRestart
  check(Boolean(afterPayload), '关闭并重启后仍可读回项目 payload')
  const restoredNode = afterPayload?.generationCanvas?.nodes?.find((candidate) => candidate.id === nodeId)
  const restoredClips = afterPayload?.timeline?.tracks?.flatMap((track) => track.clips || []).filter((clip) => clip.type === 'video') || []
  check(restoredNode?.result?.type === 'video' && restoredNode.result.url.startsWith('nomi-local://'), '重启恢复生成视频本地资产')
  check(restoredClips.length === persistedSplitClips.length, '重启恢复全部视频时间轴 clip', `count=${restoredClips.length}`)
  const afterRevision = afterPayload?.revision || afterPayload?.meta?.revision || afterPayload?.project?.revision
  check(beforeRevision === undefined || afterRevision === beforeRevision, '重启前后 revision 保持一致', JSON.stringify({ beforeRevision, afterRevision }))
  await snap(win, 'restart-restored-video')
  console.log(JSON.stringify({ result: 'passed', evidenceState: 'loopback', paidCalls: 0, projectId, nodeId, wireCalls, exportPath, screenshots: shotsDir }, null, 2))
} catch (error) {
  console.error(`VIDEO EXPORT WALK FAILED: ${error.stack || error.message}`)
  if (win && !win.isClosed()) await snap(win, 'failure').catch(() => {})
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  await new Promise((resolve) => vendorServer.close(resolve))
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
