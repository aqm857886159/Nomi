#!/usr/bin/env node
// 真付费核对：放在镜头上的图，真发出去的是不是那几张、谁是首帧谁是尾帧；按下去前印的价、随单存的报价、真扣的，三个数并排。
//
//   pnpm build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/reference-pictures-real.paid.mjs   # 免费演练，一分钱不花
//   NOMI_SPEND_OK=1 node tests/ux/reference-pictures-real.paid.mjs [--packaged <Nomi 可执行文件的绝对路径>]
//   NOMI_SAMPLES_ONLY=relay                                                     # 只跑这几幕（逗号隔开）
//
// 一幕 = SCENES 里的一项：几镜按顺序拍，每镜写明放哪几张、期望发出去哪几张。要加一种摆法，加一项，不另写脚本。
//   relay：第一镜放一张产品图拍出来；第二镜首帧接上一镜的视频、自己再放一张尾帧（首帧要是上一镜停住的那一帧）。
//   flip：尾帧先放、首帧后放，发到只有一格参考图的型号（第一张要是首帧那张）。
//
// 花钱的边界写死：每一镜按下去之前，键上印的价读不出、或高过这一镜的 capUsd，就不按；各幕 capUsd 加起来超过 1 美元，开跑前就停。
//
// 认图不靠文件名：上传的字节数对回项目里的文件，再把画面缩成小格和每一张候选比，最像的那张就是它。
// 所以「上一镜的最后一帧」是真从那段视频里抽一帧来比的，不看 App 自己怎么说。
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
import { canvasFitView, collapseAgentPanel } from './_shell.mjs'

const SCRIPT = 'reference-pictures-real.paid.mjs'
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MEDIA = path.join(REPO_ROOT, 'resources/first-film')
const APIMART_HOST = 'api.apimart.ai'
const TOTAL_CAP_USD = 1
/** 演练记的是整个上传表单，比图多出来的表单头最多这么多字节。 */
const FORM_OVERHEAD = 2048
/** 两张图的小格平均差在这以内（0 到 255）算同一张画面：重新编码差 1 左右，换一张图差几十。 */
const SAME_PICTURE = 6
const LANDS_MS = stationTimeout({ turns: 6 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Seedance 2.0 Mini · 480p · 4 秒 · 无音频：这个模型最便宜的一档。 */
const seedanceMini = (modeId) => ({
  modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', vendor: 'apimart',
  archetype: { id: 'seedance-2-apimart', modeId, variantId: 'mini' },
  // 竖版是人手选的：没有这个标记，连上参考图时画幅会按默认重算成 16:9。
  size: '9:16', aspect_ratio: '9:16', aspect_ratio_user_set: true,
  resolution: '480p', duration: 4, generate_audio: false,
})

/**
 * pictures：这一幕要用的图（名字 → 仓里的文件）。shots 按顺序拍：
 *   placedOn：可选，先按这个型号摆图，摆完换成 meta（创作者换型号那一步）。
 *   place：放上去的东西，`picture` 是上面的名字，`shot` 是前面某一镜的视频；`as` 是连到哪一格。
 *   sends：请求里应该有的图，一张不多一张不少。`frame: { of, at }` = 前面那一镜视频的最后一帧。
 *   key：这几张图应该放在请求的哪个键下，别的图键不许出现。
 *   standIn：演练时上一镜没有真片，用这段顶上。
 */
const SCENES = {
  relay: {
    pictures: { product: 'product.jpg', tail: 'ending.jpg' },
    shots: [
      {
        id: 'first', title: '第一镜', prompt: '白色护手霜立在浅灰台面上，镜头从远处一直推近到绿色瓶盖的大特写，光线柔和', meta: seedanceMini('i2v'), capUsd: 0.2,
        place: [{ picture: 'product', as: 'reference' }],
        sends: [{ picture: 'product' }], key: 'image_urls', standIn: '1.mp4',
      },
      {
        id: 'second', title: '第二镜', prompt: '接着上一镜的画面，平稳过渡到最后的画面', meta: seedanceMini('firstlast'), capUsd: 0.2,
        place: [{ shot: 'first', as: 'first_frame' }, { picture: 'tail', as: 'last_frame' }],
        sends: [{ frame: { of: 'first', at: 'last' }, role: 'first_frame' }, { picture: 'tail', role: 'last_frame' }], key: 'image_with_roles',
      },
    ],
  },
  // 换过首帧：尾帧先连、首帧后放（卡上摘掉旧首帧再放新图就是这个顺序），型号只有一格参考图。发出去第一张得是首帧那张。
  flip: {
    pictures: { head: 'product.jpg', tail: 'ending.jpg' },
    shots: [{
      id: 'one', title: '换过首帧', prompt: '镜头缓慢推近，光线柔和', capUsd: 0.15,
      // 图是在认首尾帧的型号上摆的（这一步不发），摆好再换成只有一格参考图的型号。
      placedOn: seedanceMini('firstlast'),
      meta: { modelKey: 'grok-imagine-1.5-video-apimart', modelVendor: 'apimart', vendor: 'apimart', archetype: { id: 'grok-imagine-1.5-video', modeId: 'i2v' }, quality: '480p', duration: 6 },
      place: [{ picture: 'tail', as: 'last_frame' }, { picture: 'head', as: 'first_frame' }],
      sends: [{ picture: 'head' }, { picture: 'tail' }], key: 'image_urls',
    }],
  },
}
const IMAGE_KEYS = ['image_urls', 'image_with_roles', 'image_url', 'first_frame_image', 'last_frame_image']

const only = String(process.env.NOMI_SAMPLES_ONLY ?? '').split(',').map((name) => name.trim()).filter(Boolean)
const unknown = only.filter((name) => !SCENES[name])
if (unknown.length) throw new Error(`没有这一幕：${unknown.join('、')}。有的是 ${Object.keys(SCENES).join('、')}（一分钱没花）`)
const scenes = Object.entries(SCENES).filter(([name]) => !only.length || only.includes(name))
const shots = scenes.flatMap(([, scene]) => scene.shots)
const capTotal = shots.reduce((sum, shot) => sum + shot.capUsd, 0)
if (capTotal > TOTAL_CAP_USD) throw new Error(`各镜上限加起来 ${capTotal} 美元，超过 ${TOTAL_CAP_USD}（一分钱没花）`)

const models = [...new Map(shots.map(({ meta }) => [meta.modelKey, { vendorKey: meta.modelVendor, modelKey: meta.modelKey }])).values()]
const paid = await openPaidWalk(SCRIPT, 'reference-pictures-real', models, {
  hostedUploads: true, recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: shots.length,
})
const { walk } = paid
const evidence = { script: SCRIPT, startedAt: new Date().toISOString(), shots: [] }

const ffmpeg = (args) => execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'pipe', maxBuffer: 1 << 24 })
/** 一张图缩成 16×16 的彩色小格。同一张画面换了编码、尺寸，小格几乎不变。 */
const look = (file) => ffmpeg(['-i', file, '-frames:v', '1', '-vf', 'scale=16:16:flags=area,format=rgb24', '-f', 'rawvideo', '-'])
const lookFrame = (video, at) => {
  const file = path.join(walk.outputDir, `frame-${path.basename(video)}-${at}.png`)
  ffmpeg([...(at === 'last' ? ['-sseof', '-0.5'] : []), '-i', video, ...(at === 'last' ? ['-update', '1'] : ['-frames:v', '1']), file])
  return look(file)
}
/** 键上那个数是主进程报的。在它回话的地方抄一份（请求和回答原样过），按镜头记最后一次，不自己另拼一份去问。 */
const listenToQuotes = (app) => app.evaluate(({ ipcMain }) => {
  const channel = 'nomi:onboarding:vendor-price-preview'
  const original = ipcMain._invokeHandlers.get(channel)
  globalThis.__quotes = {}
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, async (event, payload) => {
    const quote = await original(event, payload)
    const nodeId = payload?.request?.extras?.nodeId
    if (nodeId) globalThis.__quotes[nodeId] = quote
    return quote
  })
})
/** 键上写「至少」的，扣得比它少就是写错了；写「约」的，差一分以上就是写错了。 */
const chargedAsQuoted = ({ quoteKind, quotedCredits, chargedCredits }) => quoteKind === 'lower-bound'
  ? chargedCredits >= quotedCredits - 0.01
  : Math.abs(chargedCredits - quotedCredits) <= 0.01
const distance = (a, b) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length

let failure
try {
  const { win, app } = await walk.start({ first: true })
  await listenToQuotes(app)
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })
  const netLog = await app.evaluate(() => process.env.NOMI_WALK_NET_LOG)
  const imported = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  const localUrl = (file) => `nomi-local://asset/${projectId}/assets/imported/${file}`

  for (const [sceneIndex, [sceneName, scene]] of scenes.entries()) {
    const pictures = {}
    for (const [name, source] of Object.entries(scene.pictures)) {
      const file = `${sceneName}-${name}${path.extname(source)}`
      fs.copyFileSync(path.join(MEDIA, source), path.join(imported, file))
      pictures[name] = { path: path.join(imported, file), node: await addPicture(win, name, localUrl(file), { x: -620, y: sceneIndex * 1400 + Object.keys(pictures).length * 420 }) }
    }
    const videos = {}
    for (const [shotIndex, shot] of scene.shots.entries()) {
      const label = `${sceneName}/${shot.id}`
      const nodeId = await win.evaluate(({ shot: input, sources, position }) => {
        const state = window.__nomiCanvasStore.getState()
        const { id } = state.addNode({ kind: 'video', title: input.title, prompt: input.prompt, position, meta: input.meta })
        for (const { source, as } of sources) state.connectNodes(source, id, as)
        if (input.switchTo) window.__nomiCanvasStore.getState().updateNode(id, { meta: input.switchTo })
        state.selectNode(id)
        return id
      }, {
        shot: { title: shot.title, prompt: shot.prompt, meta: shot.placedOn ?? shot.meta, switchTo: shot.placedOn ? shot.meta : null },
        sources: shot.place.map(({ picture, shot: from, as }) => ({ source: picture ? pictures[picture].node : videos[from].node, as })),
        position: { x: shotIndex * 620, y: sceneIndex * 1400 },
      })
      const edges = await win.evaluate((id) => window.__nomiCanvasStore.getState().edges.filter((edge) => edge.target === id).map((edge) => edge.mode ?? 'reference'), nodeId)
      const wanted = shot.place.map(({ as }) => as)
      if (JSON.stringify([...edges].sort()) !== JSON.stringify([...wanted].sort())) throw new Error(`${label}：连上的是 [${edges}]，应是 [${wanted}]（这一镜没花钱）`)

      await canvasFitView(win, `适应视图露出 ${label}`)
      const composer = win.locator(`[data-node-id="${nodeId}"] .generation-canvas-v2-node__composer`).first()
      await expectVisible(composer, `${label} 选中后生成框出现`, stationTimeout({ operations: 2 }))
      const button = composer.locator('button[data-bar-segment="generate"]').first()
      const priceLabel = composer.locator('[data-send-cost]').first()
      await expectVisible(priceLabel, `${label} 键上印着价`, stationTimeout({ operations: 1 }))
      const quote = await app.evaluate((_, id) => globalThis.__quotes[id] ?? null, nodeId)
      const row = { shot: label, printed: (await priceLabel.innerText()).trim(), quotedUsd: quote?.usd ?? null, quotedCredits: quote?.credits ?? null, quoteKind: quote?.kind ?? null }
      evidence.shots.push(row)
      await walk.snap(`${sceneName}-${shot.id}-before`)
      if (!(row.quotedUsd > 0) || row.quotedUsd > shot.capUsd) throw new Error(`${label}：报价 ${row.quotedUsd ?? '读不出'} 美元，这一镜最多 ${shot.capUsd}，没按下去`)
      if (await button.isDisabled()) throw new Error(`${label}：生成键是灰的，没按下去`)

      const before = paid.readAllowedRequests().length
      await bringButtonIntoReach(win, button, `${label} 的生成`)
      await clickOrFail(button, `${label} 的生成`, { noWaitAfter: true })
      const dialog = win.locator(SPEND_DIALOG).first()
      if (await dialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
        await walk.snap(`${sceneName}-${shot.id}-confirm`)
        await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), '确认框的生成', { noWaitAfter: true })
      }
      const sentNow = () => creates(paid.readAllowedRequests().slice(before))
      const node = await waitForShot(win, nodeId, () => paid.rehearsal && sentNow().length > 0)

      // 先判发出去的内容：片子拍没拍成，这笔都已经发了，内容对不对都要记下来。
      const candidates = Object.fromEntries(Object.entries(pictures).map(([name, picture]) => [name, look(picture.path)]))
      for (const [id, video] of Object.entries(videos)) for (const at of ['first', 'last']) candidates[`${id} 的${at === 'last' ? '最后' : '第一'}帧`] = lookFrame(video.path, at)
      row.request = judgeRequest({ sent: sentNow(), shot, uploads: uploadsIn(netLog), projectRoot, candidates })
      if (row.request.problems.length) throw new Error(`${label}：${row.request.problems.join('；')}`)

      if (paid.rehearsal) {
        if (shot.standIn) {
          const file = `${sceneName}-${shot.id}.mp4`
          fs.copyFileSync(path.join(MEDIA, shot.standIn), path.join(imported, file))
          await win.evaluate(({ id, url }) => {
            const result = { id: `${id}-r`, type: 'video', url, createdAt: Date.now() }
            window.__nomiCanvasStore.getState().updateNode(id, { status: 'success', error: undefined, result, history: [result] })
          }, { id: nodeId, url: localUrl(file) })
          videos[shot.id] = { node: nodeId, path: path.join(imported, file) }
        }
        continue
      }
      if (!landed(node)) throw new Error(`${label}：片子没落到镜头上，状态 ${node?.status ?? '读不到'}，${String(node?.error ?? '').slice(0, 300)}`)
      const media = await probeLandedMedia(projectRoot, projectId, node.result.url)
      const kept = path.join(walk.outputDir, `${sceneName}-${shot.id}${path.extname(media.filePath) || '.mp4'}`)
      fs.copyFileSync(media.filePath, kept)
      videos[shot.id] = { node: nodeId, path: media.filePath }
      row.landed = { seconds: media.probe.durationSeconds ?? null, width: media.probe.width ?? null, height: media.probe.height ?? null, file: path.basename(kept) }
      row.chargedCredits = node.result?.provenance?.cost?.amount ?? null
      row.submissions = node.runs?.length ?? 0
      await walk.snap(`${sceneName}-${shot.id}-landed`)
      const wrong = [
        ...(row.submissions === 1 ? [] : [`提交了 ${row.submissions} 次，应恰好 1 次`]),
        ...(node.result?.taskId ? [] : ['结果没带供应商任务号']),
        ...((row.landed.seconds ?? 0) > 1 ? [] : ['量不出时长']),
        ...(row.chargedCredits === null ? ['供应商没说扣了多少，要去它后台看'] : []),
        ...(row.chargedCredits !== null && !chargedAsQuoted(row) ? [`键上印「${row.printed}」（报价 ${row.quotedCredits} 点），真扣 ${row.chargedCredits} 点`] : []),
      ]
      if (wrong.length) throw new Error(`${label}：${wrong.join('；')}`)
    }
  }
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
  const report = { ...evidence, finishedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', error: failure ? String(failure.message ?? failure).slice(0, 600) : null }
  fs.writeFileSync(path.join(walk.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.table(evidence.shots.map(({ shot, printed, quotedCredits, chargedCredits, request }) => ({ 镜头: shot, 键上印的: printed, 报价点数: quotedCredits, 真扣点数: chargedCredits ?? '没出片', 发出去的图: request?.pictures.join(' → ') ?? '没发' })))
}

function landed(node) { return /^nomi-local:\/\//.test(String(node?.result?.url ?? '')) }

async function addPicture(win, title, url, position) {
  return win.evaluate((input) => {
    const state = window.__nomiCanvasStore.getState()
    const { id } = state.addNode({ kind: 'image', title: input.title, prompt: '', position: input.position })
    const result = { id: `${id}-r`, type: 'image', url: input.url, createdAt: 1 }
    state.updateNode(id, { status: 'success', result, history: [result] })
    return id
  }, { title, url, position })
}

/** 等这一镜有结论：片子落下、报错，或演练里请求已经被替身记下。 */
async function waitForShot(win, nodeId, stopEarly) {
  const read = () => win.evaluate((id) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === id) ?? null, nodeId)
  const deadline = Date.now() + LANDS_MS
  let node = await read()
  while (!(landed(node) || node?.status === 'error' || node?.status === 'recoverable') && Date.now() < deadline) {
    if (stopEarly()) break
    await sleep(1000)
    node = await read()
  }
  return node
}

function creates(entries) {
  return entries.filter((entry) => entry.kind === 'allowed-request' && entry.host === APIMART_HOST && entry.method === 'POST' && /\/videos\/generations$/.test(new URL(entry.url).pathname))
}

/** 账本里的每次上传 → 公网地址和字节数。演练记的是整个表单的字节数，比文件多一点表单头（FORM_OVERHEAD 以内）。 */
function uploadsIn(netLog) {
  const rows = fs.readFileSync(netLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return rows.flatMap((row) => {
    if (row.kind === 'rehearsal-answered' && row.answer === 'upload') return [{ url: row.fakeUrl, bytes: row.bytes, overhead: FORM_OVERHEAD }]
    if (row.kind !== 'allowed-request' || !Array.isArray(row.body?.form)) return []
    const bytes = row.body.form.find((part) => part.fileName)?.size
    const reply = String(rows.find((other) => other.kind === 'allowed-response' && other.seq === row.seq)?.text ?? '')
    return (reply.match(/https?:\/\/[^"\\\s]+/g) ?? []).map((url) => ({ url, bytes, overhead: 0 }))
  })
}

function judgeRequest({ sent, shot, uploads, projectRoot, candidates }) {
  const problems = []
  if (sent.length !== 1) problems.push(`创建请求发了 ${sent.length} 次，应恰好 1 次`)
  let body = null
  try { body = JSON.parse(String(sent[0]?.body?.text ?? '')) } catch { return { problems: [...problems, '读不到请求的内容'], pictures: [], key: null } }
  const used = IMAGE_KEYS.filter((key) => body[key] !== undefined && body[key] !== null)
  if (JSON.stringify(used) !== JSON.stringify([shot.key])) problems.push(`图放在 [${used}]，应只在 ${shot.key}`)
  const items = used.flatMap((key) => [body[key]].flat()).map((item) => (typeof item === 'string' ? { url: item } : { url: item?.url, role: item?.role }))
  const files = projectFiles(projectRoot)
  const bare = (url) => String(url ?? '').replace(/\?.*$/, '')
  const seen = items.map(({ url, role }) => {
    const upload = uploads.findLast((entry) => bare(entry.url) === bare(url))
    const matches = upload ? files.filter(({ size }) => size <= upload.bytes && upload.bytes - size <= upload.overhead) : []
    if (!matches.length) return { role, who: null, why: upload ? `上传的 ${upload.bytes} 字节对不回项目里的文件` : '这个地址不是这次上传的' }
    const found = matches.map(({ file }) => {
      const cells = look(file)
      return Object.entries(candidates).map(([who, other]) => ({ who, off: distance(cells, other) })).sort((a, b) => a.off - b.off)
    }).sort((a, b) => a[0].off - b[0].off)[0]
    return { role, who: found[0].off <= SAME_PICTURE ? found[0].who : null, off: found[0].off, next: found[1] ?? null, why: '和哪一张都不像' }
  })
  const expected = shot.sends.map(({ picture, frame, role }) => ({ who: picture ?? `${frame.of} 的${frame.at === 'last' ? '最后' : '第一'}帧`, role }))
  const say = ({ role, who, why }) => `${role ? `${role}=` : ''}${who ?? `认不出（${why}）`}`
  if (JSON.stringify(seen.map(say)) !== JSON.stringify(expected.map(say))) problems.push(`发出去的是 ${seen.map(say).join('、') || '一张都没有'}，应是 ${expected.map(say).join('、')}`)
  const asked = ['resolution', 'duration', 'size', 'generate_audio'].filter((name) => body[name] !== shot.meta[name])
  if (asked.length) problems.push(`参数和镜头上的不一样：${asked.map((name) => `${name}=${JSON.stringify(body[name])}`).join('、')}`)
  return { problems, model: body.model ?? null, key: used.join('、'), pictures: seen.map(say), match: seen.map(({ off, next }) => ({ off, next })), keys: Object.keys(body).sort() }
}

function projectFiles(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name))
    .map((entry) => { const file = path.join(entry.parentPath, entry.name); return { file, size: fs.statSync(file).size } })
}
