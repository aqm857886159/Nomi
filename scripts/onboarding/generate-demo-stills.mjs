#!/usr/bin/env node
// 引导示例片「修好一个小机器人」的成图生成器（可复跑，花费记账、单次硬上限）。
//
// 为什么有它（2026-12-21 根因）：旧的一次性脚本只在 2/8 个镜头提示词里写了机器人长什么样，
// 其余写「the small robot」，参考图压不住 → 每镜各编一个机器人。这里改成结构上做不错：
// 每个镜头只声明出场锚（anchors），提示词里的角色外观与参考图都由锚自动带上，
// 不可能出现「镜头里有机器人、却没带机器人外观和参考图」。
//
// 用法（密钥只从本机受保护环境文件读，不进仓、不打印）：
//   node scripts/onboarding/generate-demo-stills.mjs --dry-run
//   set -a; . ~/.config/nomi/apimart-eval.env; set +a
//   node scripts/onboarding/generate-demo-stills.mjs --out <空目录> --only robot-turnaround,robot
// 产物先落 --out 待评审；选中的再由 --install <id>=<文件> 压成 720px JPEG 写进 resources/onboarding-demo。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { writeFileAtomicSync } from '../lib/atomicFile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MODEL = 'gemini-nano-banana-3'
const CONTRACT_URL = 'https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md'
const PRICE_URL = 'https://apimart.ai/api/marketplace/models?keyword=nano-banana-3&page_size=10'
const CNY_PER_USD_CEILING = 8
/** 单次运行硬上限（人民币）：每次提交前按上限价预留，超了直接拒绝。 */
const MAX_CNY = 40
/** 每张预留（美元）：1K 出图 + ≤4 张 high 参考图的 token 费远低于此，取保守上限。 */
const RESERVE_USD_PER_CALL = 0.15
const SHIPPED = path.join(root, 'resources/onboarding-demo')
const EVIDENCE = path.join(root, 'docs/evidence/2026-12-21-onboarding-robot-consistency')
const LEDGER = path.join(EVIDENCE, 'generation-receipt.json')

const STYLE = 'Stylized 3D animated feature-film still, warm cinematic lighting, cozy and heartwarming, soft depth of field, high detail, widescreen 16:9 cinematic composition. No text, no watermark.'

/** 锚：外观的唯一真源。镜头提示词里的角色描述全部从这里拼，参考图也从这里带。 */
export const ANCHORS = {
  kid: {
    spec: 'THE CHILD: a 10-year-old boy with short black hair, a round friendly face and big curious warm brown eyes, wearing a mustard-yellow hooded sweatshirt, a small grey backpack, dark grey trousers and white sneakers.',
    refs: [path.join(SHIPPED, 'kid.jpg')],
  },
  robot: {
    spec: 'THE LITTLE ROBOT: knee-high to the child and small enough to be carried in his arms, its whole head clearly smaller than the child\'s head; a round matte-silver dome head with ONE short antenna topped by a tiny red ball; two large round black glass lens eyes set wide apart; a boxy matte-silver torso with ONE round chest lamp in the centre and a faded orange stripe around the waist; short stubby arms ending in three-finger clamp hands; short legs with round flat feet; light scuffs and small dents.',
    refs: [path.join(EVIDENCE, 'robot-turnaround.png'), path.join(SHIPPED, 'robot.jpg')],
  },
  rooftop: {
    spec: 'THE ROOFTOP: the flat roof of an old city apartment building with a round metal water tank on legs and a clothesline with a few pieces of laundry, overlooking an orange-gold sunset skyline.',
    refs: [path.join(SHIPPED, 'shot-8.jpg')],
  },
}

const UNLIT = 'The robot is broken: its lens eyes and chest lamp are dark and unlit.'
const LIT = 'The robot is alive: its lens eyes and chest lamp glow warm amber (never blue, never cyan).'

/**
 * 生成顺序即依赖顺序：robot-turnaround → robot → shot-8（它同时是 rooftop 锚图）→ 其余镜头。
 * refsOverride 只给前两张设定图用；镜头一律由 anchors 自动带参考。
 */
export const JOBS = [
  { id: 'robot-turnaround', anchors: [], out: path.join(EVIDENCE, 'robot-turnaround.png'),
    prompt: `Character turnaround model sheet on a plain warm cream background, four views of the same robot in a row: front, three-quarter, side, back. ${ANCHORS.robot.spec} ${UNLIT} Clean even studio lighting, stylized 3D animated feature-film look, no text, no labels.`, size: '16:9' },
  { id: 'robot', anchors: [], refsOverride: () => [path.join(EVIDENCE, 'robot-turnaround.png')], out: path.join(SHIPPED, 'robot.jpg'),
    prompt: `Character portrait of a single robot centred on a plain warm cream background, three-quarter front view, full body. ${ANCHORS.robot.spec} ${UNLIT} Soft studio lighting. ${STYLE}` },
  { id: 'shot-8', anchors: ['kid', 'robot'], out: path.join(SHIPPED, 'shot-8.jpg'),
    prompt: `Extreme wide closing shot from high above and far behind, the camera pulled far back. ${ANCHORS.rooftop.spec} The orange-gold sky and the glowing skyline fill most of the frame; on the rooftop the child and the little robot sit close together side by side as two tiny figures, each less than a tenth of the frame height, the robot now sitting and leaning against the child. From behind the robot shows only its plain back and red-tipped antenna, no lamp on its back. ${LIT}` },
  { id: 'shot-1', anchors: ['robot'], out: path.join(SHIPPED, 'shot-1.jpg'),
    prompt: `Wide shot of a quiet dusk alley with old brick walls and warm side light. The little robot sits slumped against the brick wall, head tilted; its RIGHT clamp hand has fallen off and lies on the ground beside it with a few scattered screws, its right arm ending in a bare stub. The robot fills about a quarter of the frame and is clearly visible. ${UNLIT}` },
  { id: 'shot-2', anchors: ['kid', 'robot'], out: path.join(SHIPPED, 'shot-2.jpg'),
    prompt: `Medium shot in the same dusk brick alley. The child crouches down, hands on his knees, curiously studying the little robot slumped against the wall in front of him. The robot's right hand has fallen off and lies on the ground beside it; its right arm ends in a bare stub. Both are clearly visible. ${UNLIT}` },
  { id: 'shot-3', anchors: ['kid', 'robot'], out: path.join(SHIPPED, 'shot-3.jpg'),
    prompt: `Rear tracking shot on a quiet dusk residential street. The child walks away from the camera carrying the little robot in his arms, holding its fallen-off clamp hand; the robot's dome head and antenna with its red tip peek over the child's shoulder, its dark lens eyes facing the camera. ${UNLIT}` },
  { id: 'shot-4', anchors: ['kid', 'robot'], out: path.join(SHIPPED, 'shot-4.jpg'),
    prompt: `Medium close-up at a wooden desk at night under a warm desk lamp. The little robot sits on the desk with its chest panel open; the child, focused, tightens a screw inside it with a small screwdriver. The robot's head and face are clearly visible. ${UNLIT}` },
  { id: 'shot-5', anchors: ['robot'], out: path.join(SHIPPED, 'shot-5.jpg'),
    prompt: `Close-up of the little robot sitting on the desk under the warm desk lamp: its round chest lamp and both lens eyes flick on, glowing warm amber, a tiny sparkle in the air. ${LIT}` },
  { id: 'shot-6', anchors: ['kid', 'robot'], out: path.join(SHIPPED, 'shot-6.jpg'),
    prompt: `Medium two-shot at the same desk under the warm lamp. The child leans in with his chin on his folded arms, smiling; the little robot stands on the desk facing him and tilts its head. ${LIT}` },
  { id: 'shot-7', anchors: ['kid', 'robot', 'rooftop'], out: path.join(SHIPPED, 'shot-7.jpg'),
    prompt: `Medium-wide shot from behind on the rooftop at sunset. The child sits on the rooftop floor by the low parapet with his back to the camera, looking at the glowing skyline, and the little robot stands beside him. The robot is tiny next to him: even with its antenna, the standing robot reaches only the seated child's shoulder, and its head is about half the size of his head. From behind the robot shows its plain rectangular back panel and red-tipped antenna, NO lamp on its back; its amber glow spills forward. The water tank stands to one side and the clothesline runs above. ${LIT}` },
]

/** 结构保证：镜头提示词 = 出场锚外观 + 镜头描述 + 统一画风；参考图 = 出场锚参考图。 */
export function composeJob(job) {
  const specs = job.anchors.map((id) => ANCHORS[id].spec)
  const lock = job.anchors.length ? 'Every character must match its reference images exactly in shape, proportions, colours and details.' : ''
  const prompt = [job.prompt, ...specs, lock, job.anchors.length ? STYLE : ''].filter(Boolean).join(' ')
  const refs = job.refsOverride ? job.refsOverride() : job.anchors.flatMap((id) => ANCHORS[id].refs)
  return { id: job.id, prompt, refs, out: job.out, size: job.size ?? (job.id.startsWith('shot-') ? '16:9' : '1:1') }
}

const args = process.argv.slice(2)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

function loadLedger() {
  return fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : { model: MODEL, contractUrl: CONTRACT_URL, maxCnyPerRun: MAX_CNY, runs: [] }
}
function saveLedger(ledger) {
  fs.mkdirSync(EVIDENCE, { recursive: true })
  writeFileAtomicSync(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`)
}
function dataUri(file) {
  const ext = path.extname(file).slice(1).toLowerCase()
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png'
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`
}

async function generate(outDir, ids, take) {
  const key = process.env.APIMART_API_KEY
  if (!key) throw new Error('APIMART_API_KEY 不在环境里：先 source 本机受保护环境文件')
  const api = async (route, body) => {
    const res = await fetch(`https://api.apimart.ai/v1/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(90000),
    })
    // 不打印上游响应体：供应商可能回显请求凭据。
    if (!res.ok) throw new Error(`APIMart HTTP ${res.status} on ${route.split('/')[0]}`)
    return res.json()
  }
  const ledger = loadLedger()
  const run = { startedAt: new Date().toISOString(), take, reserveUsdPerCall: RESERVE_USD_PER_CALL, jobs: [] }
  ledger.runs.push(run)
  saveLedger(ledger)
  const reserveCny = RESERVE_USD_PER_CALL * CNY_PER_USD_CEILING
  fs.mkdirSync(outDir, { recursive: true })
  for (const job of JOBS.filter((j) => ids.includes(j.id)).map(composeJob)) {
    const reserved = run.jobs.reduce((sum, j) => sum + j.reservedCny, 0)
    if (reserved + reserveCny > MAX_CNY) throw new Error(`本次硬上限 ¥${MAX_CNY} 用尽，拒绝提交 ${job.id}`)
    const missing = job.refs.filter((f) => !fs.existsSync(f))
    if (missing.length) throw new Error(`${job.id} 缺参考图：${missing.map((f) => path.relative(root, f)).join(', ')}`)
    const receipt = { id: job.id, prompt: job.prompt, refs: job.refs.map((f) => path.relative(root, f)), reservedCny: reserveCny, state: 'reserved' }
    run.jobs.push(receipt)
    saveLedger(ledger)
    const body = { model: MODEL, prompt: job.prompt, size: job.size, resolution: '1K', n: 1 }
    if (job.refs.length) Object.assign(body, { image_urls: job.refs.map(dataUri), media_resolution: 'high' })
    const submitted = await api('images/generations', body)
    const taskId = submitted.data?.[0]?.task_id
    if (!taskId) throw new Error(`${job.id} 提交没拿到 task_id；先对账，别重提`)
    Object.assign(receipt, { taskId, state: 'submitted' })
    saveLedger(ledger)
    let url
    for (let i = 0; i < 90 && !url; i += 1) {
      await new Promise((r) => setTimeout(r, 4000))
      const result = (await api(`tasks/${encodeURIComponent(taskId)}`)).data
      if (result?.status === 'failed') { receipt.state = 'failed'; saveLedger(ledger); throw new Error(`${job.id} 生成失败；不自动重试`) }
      if (result?.status === 'completed') {
        Object.assign(receipt, { providerCost: result.cost ?? null, providerCreditsCost: result.credits_cost ?? null })
        const u = result.result?.images?.[0]?.url
        url = Array.isArray(u) ? u[0] : u
      }
    }
    if (!url?.startsWith('https://')) throw new Error(`${job.id} 没有在时限内拿到 HTTPS 成图`)
    const img = await fetch(url, { signal: AbortSignal.timeout(90000) })
    if (!img.ok) throw new Error(`${job.id} 下载失败 HTTP ${img.status}`)
    const file = path.join(outDir, `${job.id}-t${take}.png`)
    fs.writeFileSync(file, Buffer.from(await img.arrayBuffer()))
    Object.assign(receipt, { state: 'completed', take: path.basename(file) })
    saveLedger(ledger)
    console.log('SAVED', job.id, path.basename(file), 'cost', receipt.providerCost)
  }
  run.endedAt = new Date().toISOString()
  saveLedger(ledger)
}

/** 评审选中后落位：设定图原样存证据目录；其余压成 720×720 JPEG 进随包目录（文件名不变）。 */
function install(pairs) {
  for (const pair of pairs) {
    const [id, file] = pair.split('=')
    const job = JOBS.find((j) => j.id === id)
    if (!job || !fs.existsSync(file)) throw new Error(`install 参数不对：${pair}`)
    if (job.out.endsWith('.png')) { fs.copyFileSync(file, job.out); continue }
    // 镜头是 16:9 视频卡（画布按 16:9 排行距），720×405；角色卡 720×720。尺寸跟着比例走，方图塞进镜头卡会撑高、压住下一排。
    const [h, w] = composeJob(job).size === '16:9' ? ['405', '720'] : ['720', '720']
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '70', '-z', h, w, file, '--out', job.out], { stdio: 'ignore' })
    const ledger = loadLedger()
    ;(ledger.installed ??= {})[id] = { from: path.basename(file), at: new Date().toISOString() }
    saveLedger(ledger)
    console.log('INSTALLED', id, '→', path.relative(root, job.out))
  }
}

async function main() {
  if (args.includes('--dry-run')) {
    for (const job of JOBS.map(composeJob)) console.log(`\n# ${job.id} (${job.size}) refs=[${job.refs.map((f) => path.relative(root, f)).join(', ')}]\n${job.prompt}`)
    return
  }
  if (flag('--install')) return install(flag('--install').split(','))
  const outDir = flag('--out')
  const ids = (flag('--only') ?? '').split(',').filter(Boolean)
  if (!outDir || !ids.length) throw new Error('需要 --out <目录> 和 --only <id,...>（或 --dry-run / --install）')
  const unknown = ids.filter((id) => !JOBS.some((j) => j.id === id))
  if (unknown.length) throw new Error(`未知 id：${unknown.join(', ')}`)
  await generate(path.resolve(outDir), ids, Number(flag('--take') ?? 1))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error('✖', error.message); process.exit(1) })
}
