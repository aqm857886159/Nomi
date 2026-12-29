#!/usr/bin/env node
// 真实付费核对 · 模型档案第一批样片（设计卡 docs/plan/2026-11-14-mode-input-check.md §8）。**只写脚本，付费由协调来跑。**
//
//   pnpm build
//   node tests/ux/archetype-batch1-samples.walk.mjs          # 先跑零花费真窗复现（三条反例都在发送前拒、夹具 0 笔才往下）
//   NOMI_SPEND_OK=1 node tests/ux/archetype-batch1-samples.paid.mjs [--packaged <Nomi 可执行文件的绝对路径>]
//     # 真付费缺省从真实资料目录拷凭据进隔离副本（key 不经脚本），需有选中样片的供应商和模型。
//   NOMI_SAMPLES_ONLY=A1,A2,B,C 只跑其中几发（重跑失败那一发用；不给就四发全跑）。
//   NOMI_SAMPLES_ONLY=D NOMI_SAMPLES_EVIDENCE=docs/evidence/2026-11-15-archetype-wrong-today/paid 只跑后加的那一发（D 不在缺省的四发里，必须点名）。
//   NOMI_PAID_REHEARSAL=no-key NOMI_SAMPLES_ONLY=E node tests/ux/archetype-batch1-samples.paid.mjs  # 只演练 Agnes，本机拦截，零花费
//
// 缺省四发视频（价目：内置 APIMart 行没有价，跑前协调看 APIMart 价目页）：
//   A1 可灵 4.0 Flash · 视频编辑 · ffmpeg 造的 4 秒 1:1 源视频 · 不带时长 · 比例不动（档案默认）
//   A2 同上 · 比例 16:9                       → 编辑不带时长上游收；记成片画幅（不动比例时是否跟随源视频 1:1、16:9 时改不改——PR3 的依据，只记不判）
//   B  Seedance 2.5 · 全能参考 · 1 张图 · 1080p · 5 秒 · output_format=mov · watermark=false → 1080p 档与新键上游收、回来是 mov
//   C  MiniMax H3-Max（APIMart）· 多模态参考 · 1 张图 · aspect_ratio=adaptive · 768P · 5 秒 → 新通道行跑通、adaptive 被接受
// 后加的样片只在点名时跑：
//   D  Veo 3.1 Fast（APIMart）· 参考图 · 1 张竖图 · aspect_ratio=9:16 · 720p → 图模式带比例上游收不收、成片是不是竖的（docs/plan/2026-11-15-archetype-wrong-today.md）
//   E  Agnes Video 2.5（agnes）· 文生视频 · 无参考 · 1K · 1:1 · 4 秒 → 1024×1024（$0.040/秒 × 4 秒 = $0.16）
// 每发：花钱前核对节点（模型 / 方式 / 参数 / 连线）→ 点 ↑ → 确认 → 等成片落回 → 闸账本里这一发的视频创建请求恰好 1 次、请求体按判据 → ffprobe 量成片。
// 请求体从走查网络闸的账本读（openPaidWalk 的 recordAllowedBodies：不记请求头，签名查询串与 key 形状的串先打码）。
// 证据摘要写 docs/evidence/2026-11-14-mode-input-check/paid/report.json。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ffmpegPath from 'ffmpeg-static'
import { clickOrFail, expectVisible } from './_assert.mjs'
import { SPEND_DIALOG, openPaidWalk } from './_paidRun.mjs'
import { probeLandedMedia } from './_agentVideoPaid.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { modeName, pickModeByName, readModeCell } from './_modeMenu.mjs'
import { canvasFitView, collapseAgentPanel } from './_shell.mjs'

const SCRIPT = 'archetype-batch1-samples.paid.mjs'
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const EVIDENCE_DIR = path.join(REPO_ROOT, process.env.NOMI_SAMPLES_EVIDENCE || 'docs/evidence/2026-11-14-mode-input-check/paid')
const VIDEO_CREATE = {
  apimart: 'https://api.apimart.ai/v1/videos/generations',
  agnes: 'https://apihub.agnes-ai.com/v1/videos',
}
const CREATE_PATHS = new Set(Object.values(VIDEO_CREATE).map((url) => new URL(url).pathname))
const LANDS_MS = stationTimeout({ turns: 6 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const KLING = { vendorKey: 'apimart', modelKey: 'kling-v4-flash' }
const SEEDANCE = { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5' }
const H3MAX = { vendorKey: 'apimart', modelKey: 'MiniMax-H3-Max' }
const VEO = { vendorKey: 'apimart', modelKey: 'veo3.1-fast' }
const AGNES = { vendorKey: 'agnes', modelKey: 'agnes-video-2.5' }
// 样片写了比例 = 创作者在比例控件上手选过它：产品手选时同时写「明确选过」标记（NodeParameterControls.tsx 的比例控件，
// 键名在 electron/shared/canvas/aspectExplicit.ts），连线 / 切方式时 videoAspectSeed 才不重铺。这里照产品的手势一并写上，不靠每一发各自记得：
// 以前只有 C、D 手写了标记，A2 漏了——#1621（视频编辑未明确选过比例时跟随源视频）之后，连线那一刻 16:9 被清掉，花钱前核对拦下。
const metaOf = (model, archetypeId, modeId, params) => ({
  modelKey: model.modelKey, modelVendor: model.vendorKey, vendor: model.vendorKey, archetype: { id: archetypeId, modeId }, ...params,
  ...(Object.hasOwn(params, 'aspect_ratio') ? { aspect_ratio_user_set: true } : {}),
})

/** 输入（null 表示不连参考素材）、节点参数、花钱前核对、请求体与成片判据。 */
const SAMPLES = [
  {
    id: 'A1', label: '可灵 4.0 Flash · 视频编辑 · 比例不动', model: KLING, modeKind: null, modeId: 'edit', input: 'video',
    meta: metaOf(KLING, 'kling-v4-flash', 'edit', {}),
    judge: (body) => [
      ...(Object.hasOwn(body, 'duration') ? [`编辑请求体带着 duration=${JSON.stringify(body.duration)}（编辑不带时长）`] : []),
      ...(body.omni_reference_task_type === 'edit' ? [] : [`omni_reference_task_type 是 ${JSON.stringify(body.omni_reference_task_type)}，应是 edit`]),
      ...(Array.isArray(body.video_urls) && body.video_urls.length === 1 ? [] : [`video_urls 不是一段：${JSON.stringify(body.video_urls)}`]),
    ],
  },
  {
    id: 'A2', label: '可灵 4.0 Flash · 视频编辑 · 16:9', model: KLING, modeKind: null, modeId: 'edit', input: 'video',
    meta: metaOf(KLING, 'kling-v4-flash', 'edit', { aspect_ratio: '16:9' }),
    judge: (body) => [
      ...(Object.hasOwn(body, 'duration') ? [`编辑请求体带着 duration=${JSON.stringify(body.duration)}（编辑不带时长）`] : []),
      ...(body.aspect_ratio === '16:9' ? [] : [`aspect_ratio 是 ${JSON.stringify(body.aspect_ratio)}，这一发要 16:9`]),
    ],
  },
  {
    id: 'B', label: 'Seedance 2.5 · 全能参考 · 1080p · mov', model: SEEDANCE, modeKind: 'reference', modeId: 'omni', input: 'image',
    meta: metaOf(SEEDANCE, 'seedance-2.5-apimart', 'omni', { resolution: '1080p', duration: 5, output_format: 'mov', watermark: false }),
    judge: (body) => [
      ...(body.resolution === '1080p' ? [] : [`resolution 是 ${JSON.stringify(body.resolution)}，应是 1080p`]),
      ...(body.output_format === 'mov' ? [] : [`output_format 是 ${JSON.stringify(body.output_format)}，应是 mov`]),
      ...(body.watermark === false ? [] : [`watermark 是 ${JSON.stringify(body.watermark)}，应是 false`]),
    ],
    // 认容器看文件头：QuickTime 的 ftyp 品牌是「qt  」（mp4 是 isom / mp42 …），不信扩展名。
    landed: (media) => {
      const brand = fs.readFileSync(media.filePath).subarray(8, 12).toString('latin1')
      return brand === 'qt  ' ? [] : [`成片不是 mov（ftyp 品牌「${brand}」 · ${path.basename(media.filePath)}）`]
    },
  },
  {
    id: 'C', label: 'MiniMax H3-Max · 多模态参考 · adaptive · 768P', model: H3MAX, modeKind: 'reference', modeId: 'ref', input: 'image',
    // 「明确选过」标记由 metaOf 带上：不带的话连线那一刻比例按产品默认重铺成 16:9，花钱前核对拦下（11-15 演练走全 4 发时第一次跑到这发才暴露）。
    meta: metaOf(H3MAX, 'minimax-h3-max', 'ref', { aspect_ratio: 'adaptive', resolution: '768P', duration: 5 }),
    judge: (body) => [
      ...(body.aspect_ratio === 'adaptive' ? [] : [`aspect_ratio 是 ${JSON.stringify(body.aspect_ratio)}，应是 adaptive`]),
      ...(body.resolution === '768P' ? [] : [`resolution 是 ${JSON.stringify(body.resolution)}，应是 768P`]),
      ...(Array.isArray(body.image_urls) && body.image_urls.length === 1 ? [] : [`image_urls 不是一张：${JSON.stringify(body.image_urls)}`]),
    ],
  },
  {
    id: 'D', label: 'Veo 3.1 Fast · 参考图 · 9:16 · 720p', model: VEO, modeKind: 'reference', modeId: 'reference', input: 'imageTall', optIn: true,
    // 创作者在比例控件上明确选过 9:16（标记由 metaOf 带上）。不带标记，连线那一刻会按「视频比例的产品默认」
    // 重铺（nodes/videoAspectSeed），这一发要核的 9:16 就被换掉了——花钱前核对会拦下（2026-11-15 第一次跑就拦在这）。
    meta: metaOf(VEO, 'veo-3.1', 'reference', { aspect_ratio: '9:16', resolution: '720p' }),
    judge: (body) => [
      ...(body.aspect_ratio === '9:16' ? [] : [`aspect_ratio 是 ${JSON.stringify(body.aspect_ratio)}，这一发要 9:16`]),
      ...(body.resolution === '720p' ? [] : [`resolution 是 ${JSON.stringify(body.resolution)}，应是 720p`]),
      ...(Array.isArray(body.image_urls) && body.image_urls.length === 1 ? [] : [`image_urls 不是一张：${JSON.stringify(body.image_urls)}`]),
    ],
    // 上游收了比例还不够：成片得真是竖的，不然就是「收了但没认」。
    landed: (media) => ((media.probe.height ?? 0) > (media.probe.width ?? 0) ? [] : [`成片不是竖的（${media.probe.width}×${media.probe.height}）：上游在图模式下没认 9:16`]),
  },
  {
    id: 'E', label: 'Agnes Video 2.5 · 文生视频 · 1K · 1:1 · 4 秒', model: AGNES, modeKind: 'text', modeId: 'text', input: null, optIn: true,
    prompt: '雨后的城市街道，霓虹灯在水面倒映，镜头缓慢推近，写实',
    // Agnes 清晰度控件是 size，时长控件 duration 出站为字符串 seconds。
    meta: metaOf(AGNES, AGNES.modelKey, 'text', { size: '1K', aspect_ratio: '1:1', duration: '4' }),
    judge: (body) => [
      ...(body.model === AGNES.modelKey ? [] : [`model 是 ${JSON.stringify(body.model)}，应是 ${AGNES.modelKey}`]),
      ...(body.mode === 'text' ? [] : [`mode 是 ${JSON.stringify(body.mode)}，应是 text`]),
      ...(body.n === 1 ? [] : [`n 是 ${JSON.stringify(body.n)}，应只生成一个视频`]),
      ...['first_frame', 'last_frame', 'images', 'audios', 'videos'].filter((key) => Object.hasOwn(body, key)).map((key) => `文生视频请求带了 ${key}`),
      ...(body.size === '1K' ? [] : [`size 是 ${JSON.stringify(body.size)}，应是 1K`]),
      ...(body.aspect_ratio === '1:1' ? [] : [`aspect_ratio 是 ${JSON.stringify(body.aspect_ratio)}，应是 1:1`]),
      ...(body.seconds === '4' ? [] : [`seconds 是 ${JSON.stringify(body.seconds)}，应是 "4"`]),
    ],
    landed: ({ probe }) => (probe.width === 1024 && probe.height === 1024 ? [] : [`成片是 ${probe.width}×${probe.height}，应是 1024×1024`]),
  },
]
const only = (process.env.NOMI_SAMPLES_ONLY ?? '').split(',').map((item) => item.trim()).filter(Boolean)
// optIn 的样片只在点名时跑：缺省还是原来那四发，后加的不会被「全跑」顺手带上、多花一笔。
const chosen = SAMPLES.filter((sample) => (only.length ? only.includes(sample.id) : !sample.optIn))
const models = [...new Map(chosen.map((sample) => [sample.model.modelKey, sample.model])).values()]

// 主进程产物（dist-electron）不压缩：本修复的拒收机读码原样进产物，修前的构建里没有。
// 演练：这一场要走几发就声明几发（rehearsalShots），每一发都要走到视频创建请求、请求体判据都过才算过。
const needsSources = chosen.some((sample) => sample.input !== null)
const paid = await openPaidWalk(SCRIPT, 'archetype-batch1-samples', models, { hostedUploads: needsSources, recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: chosen.length, buildMarkers: ['mode_input_missing'] })
const { walk } = paid
const evidence = { script: SCRIPT, startedAt: new Date().toISOString(), samples: [] }

async function addSources(win, projectRoot, projectId) {
  const assetDir = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(assetDir, { recursive: true })
  const run = (args) => execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args], { stdio: 'pipe' })
  run(['-f', 'lavfi', '-i', 'testsrc=s=1024x1024:r=1', '-frames:v', '1', '-y', path.join(assetDir, 'ref.png')])
  run(['-f', 'lavfi', '-i', 'testsrc=s=720x720:r=24:d=4', '-pix_fmt', 'yuv420p', '-y', path.join(assetDir, 'source-1x1.mp4')])
  run(['-f', 'lavfi', '-i', 'testsrc=s=720x1280:r=1', '-frames:v', '1', '-y', path.join(assetDir, 'ref-9x16.png')])
  return win.evaluate(({ imageUrl, tallUrl, videoUrl }) => {
    const state = window.__nomiCanvasStore.getState()
    const add = (kind, title, url, y, meta) => {
      const id = state.addNode({ kind, title, prompt: '', position: { x: -560, y }, meta }).id
      const result = { id: `${id}-r`, type: kind, url, createdAt: 1 }
      state.updateNode(id, { status: 'success', result, history: [result] })
      return id
    }
    return {
      image: add('image', 'ref.png', imageUrl, -200, { imageWidth: 1024, imageHeight: 1024 }),
      imageTall: add('image', 'ref-9x16.png', tallUrl, -700, { imageWidth: 720, imageHeight: 1280 }),
      video: add('video', 'source-1x1.mp4', videoUrl, 200, {}),
    }
  }, { imageUrl: `nomi-local://asset/${projectId}/assets/imported/ref.png`, tallUrl: `nomi-local://asset/${projectId}/assets/imported/ref-9x16.png`, videoUrl: `nomi-local://asset/${projectId}/assets/imported/source-1x1.mp4` })
}

let failure
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })

  const sources = needsSources ? await addSources(win, projectRoot, projectId) : {}

  for (const [index, sample] of chosen.entries()) {
    const record = { id: sample.id, label: sample.label, model: `${sample.model.vendorKey}/${sample.model.modelKey}` }
    evidence.samples.push(record)
    const sampleStarted = Date.now()
    try {
      await runSample(win, projectRoot, projectId, sources, sample, index, record)
      record.result = 'passed'
    } catch (error) {
      record.result = 'failed'
      record.error = String(error?.message ?? error).slice(0, 600)
      await walk.snap(`${sample.id}-failed`).catch(() => {})
    }
    // 每个样各自的用时：夜间演练的时限按它声明（见 _paidRehearsalList.mjs 的 REHEARSAL_TIMEOUTS），量不到就定不了。
    record.seconds = Math.round((Date.now() - sampleStarted) / 1000)
    console.log(`[archetype-batch1] 样 ${sample.id} 用时 ${record.seconds} 秒（${record.result}）`)
  }
  const red = evidence.samples.filter((item) => item.result !== 'passed')
  if (red.length) throw new Error(`样片没过：${red.map((item) => `${item.id}：${item.error}`).join(' | ')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
  const report = { ...evidence, finishedAt: new Date().toISOString(), paidCalls: walk.report.paidCalls ?? null, spend: (walk.report.spend?.media ?? []).map(({ taskId, status, model, vendor }) => ({ taskId, status, model, vendor })), result: failure ? 'failed' : 'passed', error: failure ? String(failure.message ?? failure).slice(0, 600) : null }
  fs.writeFileSync(path.join(walk.report.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  // 演练只写演练目录：真付费的证据只由真付费写，免费演练不许盖掉它（12-05 演练曾覆盖仓库里的真证据）。
  if (!paid.rehearsal) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
}

async function runSample(win, projectRoot, projectId, sources, sample, index, record) {
  const shot = await win.evaluate(({ meta, title, prompt, source, y }) => {
    const state = window.__nomiCanvasStore.getState()
    const id = state.addNode({ kind: 'video', title, prompt, position: { x: 0, y }, meta }).id
    if (source) state.connectNodes(source, id, 'reference')
    state.selectNode(id)
    return id
  }, {
    meta: sample.meta, title: `${sample.id} ${sample.label}`, prompt: sample.prompt ?? '把画面改成夜景，霓虹灯亮起，镜头缓慢推近，写实',
    source: sources[sample.input], y: -760 - index * 360,
  })
  // 每一发的新镜头摞在最上面：适应视图后它在画面上沿、生成框在它下面的空处。原来往下排，第 3 发起生成框压到画布底栏下面，
  // 缩小之后生成框又收起，↑ 点不到（演练走全 4 发时才暴露：以前演练第 1 发就收尾）。
  // 画布只渲染视口里的节点：新镜头可能落在视口外，先像创作者那样点「适应视图」把它带到眼前。
  await canvasFitView(win, `${sample.id}：适应视图，把新镜头带进视口`)
  const composer = win.locator(`[data-node-id="${shot}"] .generation-canvas-v2-node__composer`).first()
  await expectVisible(composer, `${sample.id}：选中镜头后它的生成框出现`, stationTimeout({ operations: 2 }))
  if (sample.modeKind) {
    const want = modeName('zh', sample.modeKind)
    if ((await readModeCell(composer, 'zh')) !== want) await pickModeByName(win, composer, 'zh', want)
  }
  await sleep(800)
  const nodeNow = () => win.evaluate((id) => {
    const state = window.__nomiCanvasStore.getState()
    return { node: state.nodes.find((node) => node.id === id) ?? null, edges: state.edges.filter((edge) => edge.target === id).length }
  }, shot)

  // ── 花钱之前的核对：任何一项不成立就停（这一发一分钱没花）──
  const before = await nodeNow()
  const meta = before.node?.meta ?? {}
  const problems = []
  if (meta.modelKey !== sample.model.modelKey || meta.modelVendor !== sample.model.vendorKey) problems.push(`模型是 ${meta.modelVendor}/${meta.modelKey}`)
  if (meta.archetype?.modeId !== sample.modeId) problems.push(`方式是 ${JSON.stringify(meta.archetype?.modeId)}，这一发要 ${sample.modeId}`)
  for (const [key, value] of Object.entries(sample.meta)) {
    if (['modelKey', 'modelVendor', 'vendor', 'archetype'].includes(key)) continue
    if (meta[key] !== value) problems.push(`${key} 是 ${JSON.stringify(meta[key])}，这一发要 ${JSON.stringify(value)}`)
  }
  const expectedEdges = sample.input === null ? 0 : 1
  if (before.edges !== expectedEdges) problems.push(`连进来的边有 ${before.edges} 条，这一发要 ${expectedEdges} 条`)
  const button = composer.locator('button[data-bar-segment="generate"]').first()
  if (await button.isDisabled()) problems.push(`↑ 是灰的：${await button.locator('xpath=..').getAttribute('title').catch(() => '—')}`)
  await walk.snap(`${sample.id}-before-spend`)
  if (problems.length) throw new Error(`花钱前核对没过（这一发一分钱没花）：${problems.join('；')}`)

  const ledgerBefore = paid.readAllowedRequests().length
  await bringButtonIntoReach(win, button, `${sample.id} 节点底栏的 ↑`)
  await clickOrFail(button, `${sample.id} 节点底栏的 ↑（生成）`, { noWaitAfter: true })
  const dialog = win.locator(SPEND_DIALOG)
  if (await dialog.first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)) {
    await walk.snap(`${sample.id}-confirm-dialog`)
    await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), `${sample.id} 确认框「生成」`, { noWaitAfter: true })
  }
  const landed = (node) => /^nomi-local:\/\//.test(String(node?.result?.url ?? ''))
  const deadline = Date.now() + LANDS_MS
  let done = (await nodeNow()).node
  while (!(landed(done) || done?.status === 'error' || done?.status === 'recoverable') && Date.now() < deadline) {
    await sleep(2000)
    done = (await nodeNow()).node
  }
  record.request = judgeLedger(paid.readAllowedRequests().slice(ledgerBefore), sample)
  // 演练（替身记下了创建请求、没有真回包）：请求体判据在这里真的判，判完这一发就结束；真付费路径不变。
  if (paid.rehearsal) { if (record.request.problems.length) throw new Error(`请求体判据没过：${record.request.problems.join('；')}`); return }
  record.providerTaskIds = (done?.runs ?? []).map((item) => item?.taskId).filter(Boolean)
  if (!landed(done)) throw new Error(`成片没落到这个镜头上（最多等 ${Math.round(LANDS_MS / 1000)} 秒）：状态 ${done?.status ?? '（读不到节点）'}，${String(done?.error ?? '').slice(0, 300)}`)
  const media = await probeLandedMedia(projectRoot, projectId, done.result.url)
  const keptAt = path.join(walk.report.outputDir, `${sample.id}-result${path.extname(media.filePath) || '.mp4'}`)
  fs.copyFileSync(media.filePath, keptAt)
  record.landed = { durationSeconds: media.probe.durationSeconds ?? null, width: media.probe.width ?? null, height: media.probe.height ?? null, bytes: media.bytes, keptAt: path.relative(walk.report.outputDir, keptAt) }
  await walk.snap(`${sample.id}-result-landed`)
  const after = [
    ...record.request.problems,
    ...((done.runs?.length ?? 0) === 1 ? [] : [`镜头提交了 ${done.runs?.length ?? 0} 次（应恰好 1 次）`]),
    ...(done.result?.taskId ? [] : ['结果没带供应商任务号']),
    ...((media.probe.durationSeconds ?? 0) > 1 ? [] : ['成片量不出时长']),
    ...(sample.landed ? sample.landed(media) : []),
  ]
  if (after.length) throw new Error(`核对没过：${after.join('；')}`)
}

/** 先跨供应商数视频创建请求，再核对唯一一发的去向和请求体。 */
function judgeLedger(entries, sample) {
  const creates = entries.filter((entry) => entry.kind === 'allowed-request' && entry.method === 'POST' && CREATE_PATHS.has(new URL(entry.url).pathname))
  const expected = VIDEO_CREATE[sample.model.vendorKey]
  let body
  try { body = JSON.parse(String(creates[0]?.body?.text ?? '')) } catch { body = null }
  const problems = []
  if (creates.length !== 1) problems.push(`视频创建请求有 ${creates.length} 次（应恰好 1 次）`)
  else {
    const url = new URL(creates[0].url)
    if (url.origin + url.pathname !== expected) problems.push(`视频创建请求发往 ${url.origin}${url.pathname}，应是 ${expected}`)
  }
  if (!body) problems.push('没读到视频创建请求的请求体')
  else problems.push(...sample.judge(body))
  return {
    problems, createRequests: creates.length, keys: body ? Object.keys(body).sort() : null,
    model: body?.model ?? null, aspect_ratio: body?.aspect_ratio ?? null, size: body?.size, seconds: body?.seconds,
  }
}
