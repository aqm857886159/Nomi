#!/usr/bin/env node
// 全量体检探查器：当常驻驱动 `tests/ux/ui.mjs` 的客户端，不另写驱动。
//
//   explore 模式：对每个功能名 `goto` → `snap` 拿当前屏真实可点清单 → 逐项「停指针 → 点前拍两张 → 点 → 点后取证」，
//                 点开了弹层就再往里点一层（--depth 2），每项一行 jsonl。
//   popups 模式： 同 explore，但只点会开弹层的（aria-haspopup，或 --known-popups 给的上一轮记过会开弹层的），量弹层、按 Esc 关掉；不往里点。
//   scan 模式：   每屏只做 goto → snap → 版面检测 → axe → 截图，一个都不点。
//   steps 模式：  按功能清单（features.v2.json）每个新手必会功能的步骤一步一张截图，像用户一样一步步点下去，记走没走通。
//
//   node tests/ux/fullcheck/explore.mjs --world new-user|old-user|connected --out <证据目录> --inventory-dir <清点目录>
//        [--mode explore|popups|scan|steps|both] [--locale zh|en] [--theme light|dark] [--size 1100x720]
//        [--features library,canvas-node:video] [--ids <清单 id,…>] [--depth 2] [--budget-ms 480000]
//        [--drifters <文件>] [--known-popups <explore.jsonl,…>] [--steps-out <步骤图目录>] [--fresh] [--down]
//   驱动没起就按 --world / --locale / --theme / --size 自己 up（证据目录 = --out）；--down 跑完收掉。整条命令套 gates 锁跑。
//   --budget-ms：到点就在行边界停（退出码 3 = 还没跑完，下一段接着跑；0 = 跑完），配合断点续跑把一个世界切成 ≤10 分钟的几段。
//
// 规矩（任务书 §2–§4）：
//   · 只点 snap 列出来、且点在它自己身上的东西（中心点最顶层是它）；不按清单文字推定位器去硬点。
//   · 读页面只用 `read` 只读探针（probes.mjs）；不用 read 改状态、不调 store、不灌 localStorage。
//     网络失败和 axe 走 App 自带的调试口旁路（cdp.mjs），也只听、只读。
//   · 三个世界都用驱动自己的开关起（WORLDS）；connected 世界里的「已出图」等状态只能经 goto（_shell.mjs 出口像用户一样点）造出来。
//   · risk=external 不点只记目标；risk=spend 只在 connected 点；risk=destructive 点完按撤销、记能不能恢复。
//     清单风险标错的在 <清点目录>/risk-overrides.json 里改正（M12），先读它。
//   · 有真弹层开着时只点最上层弹层里的；底下那页的记「背后有弹层」（M2），不算没到达。
//   · 断点续跑：结果按 key 追加进 <out>/explore.jsonl / steps.jsonl，重跑跳过已有的 key 和跑完的屏（--fresh 从头来）。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { FEATURES } from '../verifyFeatures.mjs'
import { LOCALES } from '../uiDriverOptions.mjs'
import { uiText } from '../full-walk/invariants.mjs'
import { createUiClient, DriverDesync, reapDriver } from './uiClient.mjs'
import { pidAlive } from '../uiDriverOptions.mjs'
import { DIGEST_EXPR, ENRICH_EXPR, controlAtExpr, feelExpr } from './probes.mjs'
import { findBrowserEndpoint, runAxe } from './cdp.mjs'
import {
  applyRiskOverrides, borrowedInventoryRisks, buildInventoryIndex, classifyRisk, confirmDialogOpened, diffDigest, escClosed, iconOnlyWithoutName,
  judgeClick, matchInventory, popupOpened, queueRank, riskPolicy, scopeOf, selectedLike, undoRestored, unreachedReason,
} from './judge.mjs'
import { shotDelta } from './shotDiff.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 三个世界 = 驱动自己的开关（任务书 §2）。新用户 / 老用户世界驱动不挂网络守卫，这里给 App 进程补上产品自带的测试网络守卫和关自动更新。 */
export const WORLDS = Object.freeze({
  'new-user': { up: [], env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' } },
  'old-user': { up: ['--data', 'v0.24.0-library'], env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' } },
  connected: { up: ['--vendor', 'fake-apimart', '--vendor-pending', '1'], env: {} },
})

export const MODES = Object.freeze(['explore', 'popups', 'scan', 'steps', 'both'])

const GENERIC_HOOKS = new Set(['data-state', 'data-testid', 'data-active', 'data-disabled', 'data-selected', 'data-position', 'data-size', 'data-variant', 'data-orientation', 'data-expanded', 'data-side', 'data-align', 'data-highlighted', 'data-radix-collection-item'])
const SHELL_TOP = 46
const SHELL_RAIL = 52
// 一屏里重置到第 2 次就不再点剩下的（每次重置要 up + 走回这一屏，共享锁下约 3 分钟；任务书「卡住 3 次就停」）。
const MAX_RESETS_PER_SCREEN = 2
// 一屏里「回来就不见」的还原梯子最多试几次（每次最贵是换新项目，约 20 秒）。
const MAX_DRIFT_LADDERS_PER_SCREEN = 4
/** 还原梯子第 ③ 级「换新世界」（重起一个一次性资料）每段最多几次：一次 30–60 秒，只给换新项目也回不来的（建了项目、空库首屏就没了）。 */
const MAX_FRESH_WORLDS = 3
export const EXIT_BUDGET = 3

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const label = (item) => (item.aria || item.text || item.ph || '').replace(/\s+/g, ' ').trim().slice(0, 48)
const hookSig = (data = {}) => Object.entries(data).filter(([name]) => !GENERIC_HOOKS.has(name)).map(([name, value]) => (value ? `${name}=${value}` : name)).sort().slice(0, 2).join('&')
const inside = (point, rect) => point.x >= rect[0] && point.x <= rect[2] && point.y >= rect[1] && point.y <= rect[3]
const fileSize = (file) => { try { return fs.statSync(file).size } catch { return 0 } }
const readFrom = (file, offset) => {
  try {
    const fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const buffer = Buffer.alloc(Math.max(0, size - offset))
    fs.readSync(fd, buffer, 0, buffer.length, offset)
    fs.closeSync(fd)
    return buffer.toString('utf8').split('\n').filter(Boolean)
  } catch { return [] }
}
const readJsonl = (file) => {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) } catch { return [] }
}
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback } }
const safeName = (text) => String(text).replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-+/g, '-').slice(0, 60)
// 点了会建项目、改掉整个资料的入口（词典键，在当前语言下取名、按前缀认）：空库首屏的卡点了都会建项目，首屏从此不再画；
// 「重看一遍引导 / 看 Nomi 怎么出片 / 新手引导」还会开一个示例项目、放起新手引导。排到这一屏最后点，放起的引导由 endTour 收掉
// （2026-12-05 试跑：先点了「重看一遍引导」，后面创作页整屏是在示例项目里、引导开着量的）。
const LEAVE_KEYS = ['library.newBlankProject', 'library.replayGuide', 'library.watchHow', 'appShell.library.tour']

// 新项目默认名里的建项目时刻（projectRepository.formatDefaultProjectName：zh「12/05 10:05」、en「12/05, 10:05 AM」，撞名再加「(2)」）。
// 换一个新项目它就变，key 里留着它，同一颗「项目菜单」换项目后就对不上（2026-12-05 试跑：为它白跑一整架还原梯子）。
const PROJECT_TIME = /\d{2}\/\d{2},? \d{1,2}:\d{2}(?:\s?[AP]M)?(?: \(\d+\))?/g
// 先换时刻再截 48 字：en「Project menu: Untitled project 12/05, 09:05 AM (2)」50 字，先截会把「(2)」截成半个，key 又对不上。
const keyLabel = (item) => (item.aria || item.text || item.ph || '').replace(/\s+/g, ' ').trim().replace(PROJECT_TIME, '<时刻>').slice(0, 48)

/** 屏上一项的稳定身份：标签 + 角色 + 名字（没名字用 data-* 钩子；名字里的建项目时刻换成占位），同名的按出现顺序编号。 */
export function keyItems(items, prefix) {
  const seen = new Map()
  return items.map((item) => {
    const base = `${item.tag}${item.role ? `[${item.role}]` : ''}:${keyLabel(item) || hookSig(item.data) || '?'}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...item, key: `${prefix}${base}#${n}` }
  })
}

/** snap 的一项和补全探针的一项对上（同一口径算的中心点）。 */
function joinSnap(snap, enriched) {
  const pool = enriched.filter((item) => item.inSnapSelector)
  return snap.map((s) => {
    const hit = pool.find((e) => e.tag === s.tag && e.x === s.x && e.y === s.y && (e.aria || '') === (s.aria || ''))
    return hit ? { ...hit, text: s.text, aria: s.aria, ph: s.ph } : { ...s, rect: [s.x - 4, s.y - 4, s.x + 4, s.y + 4], data: {}, unmatched: true }
  })
}

/** 一项在这一屏归谁（M2）。对不上补全探针的 snap 项没有层信息，按「该点」算。 */
const withScope = (items, topLayer) => items.map((item) => ({ ...item, scope: item.unmatched ? 'in-scope' : scopeOf(item, topLayer?.id ?? null) }))

/** popups 档点哪些：这一屏该点的里，自己声明会开弹层（aria-haspopup）或上一轮记过它开出了弹层的。纯函数，单测喂第一段数据。 */
export function popupQueue(items, knownPopupKeys = new Set()) {
  return items.filter((item) => item.scope !== 'behind-layer' && ((item.hasPopup && item.hasPopup !== 'false') || knownPopupKeys.has(item.key)))
}

/** 上一轮的 explore.jsonl 里真开出了新弹层的行（M4 之后的口径：弹层类数变多，不算 aria-expanded）。 */
export function knownPopupKeysFrom(rows) {
  return new Set(rows.filter((row) => row.clicked && row.popup && (row.popup.layers?.length ?? 0) > 0).map((row) => row.key))
}

export function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' }, out: { type: 'string' }, 'inventory-dir': { type: 'string' },
      mode: { type: 'string', default: 'explore' }, features: { type: 'string' }, ids: { type: 'string' },
      locale: { type: 'string', default: 'zh' }, theme: { type: 'string', default: 'light' },
      depth: { type: 'string', default: '2' }, size: { type: 'string', default: '1100x720' }, fresh: { type: 'boolean', default: false },
      'max-children': { type: 'string', default: '24' }, 'no-restart': { type: 'boolean', default: false }, down: { type: 'boolean', default: false },
      'budget-ms': { type: 'string', default: '0' }, drifters: { type: 'string' }, 'known-popups': { type: 'string' }, 'steps-out': { type: 'string' },
      'features-file': { type: 'string' },
    },
  })
  if (!WORLDS[values.world]) throw new Error(`--world 只能是 ${Object.keys(WORLDS).join(' / ')}`)
  if (!MODES.includes(values.mode)) throw new Error(`--mode 只能是 ${MODES.join(' / ')}`)
  if (!LOCALES[values.locale]) throw new Error(`--locale 只能是 ${Object.keys(LOCALES).join(' / ')}`)
  // --fresh 清的是整个 --out 里的结果，不是 --features 点名的那几屏：两个一起给，「只想补两屏」会清掉整个世界。补跑要另起 --out。
  if (values.fresh && values.features) throw new Error('--fresh 会清掉整个 --out 的结果，不能和 --features 一起用；只补几屏请用另起的 --out')
  if (!values.out) throw new Error('要 --out <证据目录>（和 up --out 同一个）')
  if (!values['inventory-dir']) throw new Error('要 --inventory-dir <清点目录>（含 inventory.json / features.v2.json / risk-overrides.json）')
  return values
}

/**
 * 默认的屏序：全部非实验室 goto，按「用户走一遍」的先后排。顺序有讲究（假供应商世界里状态是累积的）：
 * 花钱确认卡（⌘A 全选两个没出图的节点编组）排在画布被各种加节点钮点乱之前；时间轴有片段以后生成框底栏会被盖住，
 * 所以选节点底栏的几屏都排在时间轴之前；新手引导会把人带进示例项目，排最后（不然后面各屏都落在示例项目里）。
 * 不在这张表里的新 goto 追加在最后。
 */
const DEFAULT_ORDER = ['library', 'model-settings', 'apimart-connect', 'creation', 'storyboard', 'agent-panel', 'agent-collapsed', 'spend-confirm', 'canvas-result', 'canvas', 'view-options', 'assets', 'canvas-node', 'model-menu', 'params', 'mode-menu', 'timeline', 'timeline:menu', 'preview', 'tour']

/** 试跑范围：默认全部非实验室 goto（见 DEFAULT_ORDER）；--features 可点名，`名:参数` 传给 goto。 */
export function screensFor(spec) {
  const known = Object.entries(FEATURES).filter(([, f]) => !f.lab).map(([name]) => name)
  const names = spec ? spec.split(',').map((s) => s.trim()).filter(Boolean) : [...DEFAULT_ORDER, ...known.filter((name) => !DEFAULT_ORDER.some((entry) => entry.split(':')[0] === name))]
  return names.map((entry) => {
    const [name, ...args] = entry.split(':')
    if (!FEATURES[name]) throw new Error(`没有这个功能名「${name}」`)
    return { name, args, id: [name, ...args].join(':') }
  })
}

/** 功能清单：优先 features.v2.json（第二段按现在的界面改过的步骤），没有才用原件。 */
export function loadFeatures(inventoryDir, explicit) {
  const file = explicit ?? [path.join(inventoryDir, 'features.v2.json'), path.join(inventoryDir, 'features.json')].find((f) => fs.existsSync(f))
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  return { file, list: Array.isArray(json) ? json : json.features }
}

export class Explorer {
  constructor(options, deps = {}) {
    this.o = options
    this.world = options.world
    this.out = path.resolve(options.out)
    this.itemsDir = path.join(this.out, 'items')
    fs.mkdirSync(this.itemsDir, { recursive: true })
    this.env = { ...process.env, ...WORLDS[this.world].env }
    this.ui = deps.ui ?? createUiClient({ env: this.env, journal: (entry) => fs.appendFileSync(path.join(this.out, 'explore-client.jsonl'), `${JSON.stringify(entry)}\n`) })
    this.feel = deps.feelExpr ?? feelExprCache
    this.sleep = deps.sleep ?? sleep
    this.locale = LOCALES[options.locale ?? 'zh']
    this.text = (key) => uiText(this.locale, key)
    const inventoryDir = options['inventory-dir']
    const inventory = readJson(path.join(inventoryDir, 'inventory.json'), [])
    this.inventory = Array.isArray(inventory) ? inventory : inventory.items
    this.index = buildInventoryIndex(this.inventory)
    this.byId = new Map(this.inventory.map((entry) => [entry.id, entry]))
    // 风险改正表（M12）：先读它，按 id 的覆盖清单风险，按词典键的在当前语言下按名字覆盖。
    this.overridesFile = path.join(inventoryDir, 'risk-overrides.json')
    const overrides = applyRiskOverrides(readJson(this.overridesFile, null), (id) => this.byId.get(id)?.risk, this.text)
    this.riskOf = overrides.riskOf
    this.nameOverrides = overrides.nameOverrides
    this.leaveNames = LEAVE_KEYS.map((key) => this.text(key).replace(/\s+/g, ' ').trim())
    // 回来就不见的控件（M1）：这一格里量出来的，按 key 记在格子目录的 drifters.json，各世界共用，下次排到这一屏靠后。
    this.driftersFile = options.drifters ? path.resolve(options.drifters) : path.join(path.dirname(this.out), 'drifters.json')
    this.drifters = new Map(Object.entries(readJson(this.driftersFile, {}).keys ?? {}))
    this.knownPopups = new Set()
    for (const file of String(options['known-popups'] ?? '').split(',').filter(Boolean)) for (const key of knownPopupKeysFrom(readJsonl(file))) this.knownPopups.add(key)
    this.ids = options.ids ? new Set(options.ids.split(',')) : null
    this.depth = Number(options.depth ?? 2)
    this.maxChildren = Number(options['max-children'] ?? 24)
    this.deadline = Number(options['budget-ms'] ?? 0) > 0 ? Date.now() + Number(options['budget-ms']) : Infinity
    this.stoppedForBudget = false
    this.restarts = 0
    this.freshWorlds = 0
    this.toursEnded = 0
    this.tourEnded = false
    this.stuck = []
    this.resets = []
    this.freshProjects = []
    this.ladders = []
    this.netFile = path.join(this.out, 'net-failures.jsonl')
    this.netWatcher = null
    this.watchedPid = null
  }

  outOfTime() {
    if (Date.now() < this.deadline) return false
    this.stoppedForBudget = true
    return true
  }

  upArgs() {
    return [...WORLDS[this.world].up, '--locale', this.o.locale ?? 'zh', '--theme', this.o.theme ?? 'light', '--size', this.o.size, '--out', this.out]
  }

  /** 驱动在不在、是不是隔离资料、尺寸 / 语言 / 主题对不对；不在就按这个世界的开关起一个。 */
  ensureDriver() {
    let doctor = null
    try { doctor = this.ui.doctor() } catch (error) { if (!(error instanceof DriverDesync)) throw error }
    if (doctor?.ok && doctor.out && path.resolve(doctor.out) === this.out) return this.adopt(doctor)
    if (doctor?.ours) this.ui.down()
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`up 失败：${up.text.slice(0, 400)}`)
    return this.adopt(this.ui.doctor())
  }

  adopt(doctor) {
    if (!/^isolated/.test(doctor.profile ?? '')) throw new Error(`拒跑：驱动不是隔离资料（${doctor.profile}）。探查器只在一次性资料里点。`)
    if (doctor.size !== this.o.size) throw new Error(`驱动尺寸 ${doctor.size} ≠ ${this.o.size}`)
    if (doctor.locale && doctor.locale !== this.locale) throw new Error(`驱动语言 ${doctor.locale} ≠ ${this.locale}`)
    if (doctor.theme && doctor.theme !== (this.o.theme ?? 'light')) throw new Error(`驱动主题 ${doctor.theme} ≠ ${this.o.theme}`)
    this.doctor = doctor
    this.errorsLog = path.join(doctor.out ?? this.out, 'errors.log')
    this.networkLog = path.join(doctor.out ?? this.out, 'network.jsonl')
    this.startNetWatch(doctor.ours?.appPid)
    return doctor
  }

  /** M9：App 换了进程（up / 重启 / 重置）就重挂网络旁路（cdp.mjs watch 子进程，只听不发）。 */
  startNetWatch(pid) {
    if (!pid || pid === this.watchedPid) return
    this.stopNetWatch()
    this.watchedPid = pid
    this.netWatcher = spawn(process.execPath, [path.join(HERE, 'cdp.mjs'), 'watch', String(pid), this.netFile], { stdio: 'ignore' })
  }

  stopNetWatch() {
    try { this.netWatcher?.kill('SIGTERM') } catch { /* 已经没了 */ }
    this.netWatcher = null
  }

  /** down；驱动卡在一条命令里 down 关不掉时，把我们记下的那个旧驱动 pid 收掉，不然紧接着的 up 会被拒。 */
  downAndReap() {
    const pid = this.doctor?.ours?.driverPid
    try { this.ui.down() } catch { /* 已经没了 */ }
    const how = reapDriver(pid, {
      alive: pidAlive,
      kill: (target, signal) => { try { process.kill(target, signal) } catch { /* 已经没了 */ } },
      sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
    })
    if (how !== 'dead') fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [reap] 旧驱动 pid ${pid} down 没关掉，收尸：${how}\n`)
  }

  /** 驱动失步 / 卡死：down → up（同一世界开关）。第 3 次就停（任务书停点：卡住 3 次）。 */
  restart(reason) {
    this.restarts += 1
    this.stuck.push({ at: new Date().toISOString(), reason })
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} ${reason}\n`)
    if (this.restarts >= 3 || this.o['no-restart']) throw new Error(`驱动第 ${this.restarts} 次卡住，按停点停下：${reason}`)
    this.downAndReap()
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`重启 up 失败：${up.text.slice(0, 400)}`)
    this.adopt(this.ui.doctor())
  }

  /** M1 还原梯子第 ③ 级：down → up 一个新的一次性资料（同一世界、同一格）。不是卡住，不计进 restarts（3 次停点只数卡住）。 */
  freshWorld(reason) {
    this.freshWorlds += 1
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [fresh-world] ${String(reason).slice(0, 200)}\n`)
    this.downAndReap()
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`换新世界 up 失败：${up.text.slice(0, 400)}`)
    this.adopt(this.ui.doctor())
  }

  read(expr) {
    const reply = this.ui.read(expr)
    if (reply.error) throw new Error(`read 报错：${String(reply.error).slice(0, 200)}`)
    return reply.value
  }

  digest() { return this.read(DIGEST_EXPR) }

  /** 拍一张并挪进 items/<屏>/（驱动只会把图放在证据目录顶层）。 */
  shotTo(dir, name) {
    const tmp = `fc-${process.pid}-${Date.now()}`
    const file = this.ui.shot(tmp)
    return this.moveShot(file, dir, name)
  }

  moveShot(file, dir, name) {
    if (!file || !fs.existsSync(file)) return null
    fs.mkdirSync(dir, { recursive: true })
    const target = path.join(dir, `${name}.png`)
    fs.copyFileSync(file, target)
    if (path.basename(file).startsWith('fc-')) fs.rmSync(file, { force: true })
    return target
  }

  goto(screen) {
    const reply = this.ui.goto(screen.name, screen.args)
    if (reply.error) return { ok: false, error: reply.error, shot: reply.shot }
    return { ok: true, at: reply.at, shot: reply.shot }
  }

  /** 当前屏：snap（真实可点清单）+ 补全探针，对齐成一张表；每项带 scope（M2）。 */
  scan(prefix) {
    const snap = this.ui.snap()
    const enriched = this.read(ENRICH_EXPR)
    const topLayer = enriched.topLayer ?? null
    const joined = withScope(keyItems(joinSnap(snap, enriched.items), prefix), topLayer)
    const snapKeys = new Set(joined.map((item) => `${item.tag}@${item.x},${item.y}`))
    const outsideSnap = withScope(enriched.items.filter((item) => !snapKeys.has(`${item.tag}@${item.x},${item.y}`)), topLayer)
    return { snap, items: joined, outsideSnap, pointerOnly: enriched.pointerOnly ?? [], viewport: { width: enriched.vw, height: enriched.vh }, truncated: snap.length >= 140, topLayer }
  }

  // ── explore / popups / scan 三档共用的进屏和记行 ─────────────────────────────────────

  async explore(screens, mode = 'explore') {
    const file = path.join(this.out, 'explore.jsonl')
    const screenFile = path.join(this.out, 'screens.jsonl')
    const axeFile = path.join(this.out, 'axe', 'axe.jsonl')
    if (this.o.fresh) for (const f of [file, screenFile, axeFile]) fs.rmSync(f, { force: true })
    const writeAxe = (row) => {
      if (mode !== 'scan') return
      fs.mkdirSync(path.dirname(axeFile), { recursive: true })
      fs.appendFileSync(axeFile, `${JSON.stringify(row)}\n`)
    }
    const done = new Set(readJsonl(file).map((row) => row.key))
    const finishedScreens = new Set(readJsonl(screenFile).filter((row) => row.finished || row.reached === false).map((row) => row.screen))
    this.clickedSig = new Map(readJsonl(file).filter((row) => row.clicked && row.sig).map((row) => [row.sig, row.key]))
    const write = (row) => {
      fs.appendFileSync(file, `${JSON.stringify({ ...row, mode })}\n`)
      done.add(row.key)
    }
    for (const screen of screens) {
      if (finishedScreens.has(screen.id)) continue
      if (this.outOfTime()) return
      const prefix = `${screen.id} | `
      const started = Date.now()
      let base
      try {
        base = await this.enterClean(screen)
      } catch (error) {
        const errText = String(error.message).slice(0, 400)
        fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, reached: false, error: errText })}\n`)
        writeAxe({ world: this.world, screen: screen.id, reached: false, error: errText })
        if (/按停点停下/.test(error.message)) throw error
        continue
      }
      if (!base.goto.ok) {
        const firstError = base.goto.error
        try { base = await this.enterInFreshProject(screen, firstError) } catch (error) { base = { goto: { ok: false, error: error.message } } }
        if (!base.goto.ok) {
          fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, reached: false, error: base.goto.error, firstError, shot: base.goto.shot })}\n`)
          writeAxe({ world: this.world, screen: screen.id, reached: false, error: base.goto.error, shot: base.goto.shot })
          continue
        }
        base.freshProject = firstError
      }
      const feel = this.safeFeel(`${screen.id}`)
      const axe = mode === 'scan' ? await this.safeAxe() : undefined
      if (axe !== undefined) writeAxe({ world: this.world, screen: screen.id, reached: true, at: base.goto.at, shot: base.shot, ...axe })
      const inScope = base.scan.items.filter((item) => item.scope === 'in-scope')
      const behind = base.scan.items.filter((item) => item.scope === 'behind-layer')
      fs.appendFileSync(screenFile, `${JSON.stringify({
        world: this.world, screen: screen.id, reached: true, at: base.goto.at, shot: base.shot, freshProjectAfter: base.freshProject ?? null, snapCount: base.scan.snap.length, snapTruncated: base.scan.truncated,
        topLayer: base.scan.topLayer, inScope: inScope.length, behindLayer: behind.length,
        outsideSnap: base.scan.outsideSnap.map((item) => ({ tag: item.tag, role: item.role, label: label(item), x: item.x, y: item.y, inSnapSelector: item.inSnapSelector, scope: item.scope })),
        pointerOnly: base.scan.pointerOnly, feel: feel?.findings ?? null, axe,
      })}\n`)
      // 背后有弹层的（M2）：单记一类，不算没到达，也不点。
      for (const item of behind) {
        if (done.has(item.key)) continue
        write(this.baseRow(screen, item, { reached: null, scope: 'behind-layer', behind: item.coverLayerDesc ?? base.scan.topLayer?.desc ?? null }))
      }
      // 截断 / 口径外的也各记一行（没到达），覆盖率才算得清。
      for (const item of keyItems(base.scan.outsideSnap, `${prefix}(snap外) `)) {
        if (done.has(item.key)) continue
        if (item.scope === 'behind-layer') write(this.baseRow(screen, item, { reached: null, scope: 'behind-layer', behind: item.coverLayerDesc ?? base.scan.topLayer?.desc ?? null }))
        else write(this.baseRow(screen, item, { reached: false, unreached: item.inSnapSelector ? 'snap 里没有（snap 截断到 140 项）' : 'snap 里没有（snap 口径外的角色：switch / checkbox / combobox…）' }))
      }
      for (const item of base.scan.pointerOnly.map((p, i) => ({ ...p, key: `${prefix}(只有指针手势) ${p.tag}:${label(p) || hookSig(p.data) || '?'}#${i + 1}` }))) {
        if (done.has(item.key)) continue
        write(this.baseRow(screen, item, { reached: false, unreached: 'snap 里没有（只有 cursor:pointer，没有可交互角色）' }))
      }
      const clickable = mode === 'scan' ? [] : mode === 'popups' ? popupQueue(inScope, this.knownPopups) : inScope
      const clickableKeys = new Set(clickable.map((item) => item.key))
      // scan / popups 不点的那些：到达与否照记（按点前的样子判），不点。
      for (const item of inScope.filter((candidate) => !clickableKeys.has(candidate.key))) {
        if (done.has(item.key)) continue
        write(this.unclickedRow(screen, item, mode === 'scan' ? 'scan 档：只扫不点' : 'popups 档：只点会开弹层的'))
      }
      const queue = this.orderQueue(clickable)
      let current = base
      this.screenResets = 0
      this.screenLadders = 0
      this.lastRow = null
      let complete = true
      for (const key of queue) {
        if (done.has(key)) continue
        if (this.outOfTime()) { complete = false; break }
        if (this.screenResets >= MAX_RESETS_PER_SCREEN) {
          for (const rest of queue.filter((k) => !done.has(k))) write(this.baseRow(screen, { key: rest }, { reached: false, unreached: `被挡住（这一屏已重置 ${MAX_RESETS_PER_SCREEN} 次，剩下的不再点）` }))
          break
        }
        current = await this.ensureBaseline(screen, current)
        if (!current) {
          for (const rest of queue.filter((k) => !done.has(k))) write(this.baseRow(screen, { key: rest }, { reached: false, unreached: '被挡住（goto 回不到这一屏）' }))
          break
        }
        let item = current.scan.items.find((candidate) => candidate.key === key)
        if (!item) {
          const restored = await this.restoreDrift(screen, key)
          if (restored) {
            current = restored
            item = current.scan.items.find((candidate) => candidate.key === key)
          }
        }
        if (!item) {
          write(this.baseRow(screen, { key }, { reached: false, unreached: 'snap 里没有（回到这一屏后它不见了）', drifter: this.lastRow?.key ?? null }))
          continue
        }
        if (item.scope === 'behind-layer') {
          write(this.baseRow(screen, item, { reached: false, unreached: `回到这一屏后它在弹层后面（${item.coverLayerDesc ?? current.scan.topLayer?.desc ?? '?'}）`, drifter: this.lastRow?.key ?? null }))
          continue
        }
        const row = await this.probe(screen, item, current, null)
        write(row)
        if (row.clicked) this.lastRow = row
        current.stale = row.stale
        if (mode === 'explore' && row.children?.length && this.depth >= 2) {
          for (const child of row.children.slice(0, this.maxChildren)) {
            if (done.has(child.key)) continue
            if (this.outOfTime()) { complete = false; break }
            current = await this.ensureBaseline(screen, current)
            if (!current) break
            write(await this.probeChild(screen, item, child, current))
            current.stale = false
          }
        }
        if (!complete) break
      }
      if (!complete || this.stoppedForBudget) return
      fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, finished: true, ms: Date.now() - started, mode })}\n`)
    }
  }

  /** scan / popups 档里不点的项：按点前的样子记到达与否。 */
  unclickedRow(screen, item, why) {
    const row = this.baseRow(screen, item, { reached: true, clicked: false, skip: why, noName: iconOnlyWithoutName(item), disabled: Boolean(item.disabled) })
    if (item.offscreenX) return { ...row, reached: false, unreached: '被挡住（中心点在窗口外）' }
    if (!item.topmost) return { ...row, reached: false, unreached: item.scrollClipped ? '在滚动区外（要滚动才看得见）' : '被挡住', coveredBy: item.coveredBy }
    if (item.hidden) return { ...row, reached: false, unreached: 'snap 列出但看不见（悬停才显形，这一档不悬停）' }
    return row
  }

  /**
   * 先点普通的；已知回来就不见的（drifters）、destructive、会离开本项目的依次往后（judge.queueRank）。
   * drifters 是这一格前面的世界 / 前一段量出来的（restoreDrift 记的），按 key 认。
   */
  orderQueue(items) {
    const rank = (item) => queueRank(item, classifyRisk(item, [], this.nameOverrides).risk, this.drifters, this.leaveNames)
    return [...items].map((item, i) => ({ item, i, r: rank(item) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ item }) => item.key)
  }

  /** 换下一屏之前按两下 Esc：上一屏点开的弹层 / 确认卡留着会盖住下一屏的 goto（2026-12-05 冒烟：花钱确认卡没关，后三屏全超时）。 */
  clearLeftovers({ keepTour = false } = {}) {
    if (!this.doctor) return
    this.ui.press('Escape')
    this.ui.press('Escape')
    // 预览「全屏」是 HTML 全屏（requestFullscreen）：合成的 Esc 退不出来（真 Esc 由浏览器层处理），留着它后面的 goto 全点不到
    // （2026-12-05 正式试跑 connected：点了「全屏」，tour 屏 goto 失败）。像用户按 Esc 一样退出全屏。
    try { this.read('document.fullscreenElement ? (document.exitFullscreen(), true) : false') } catch { /* 读不到就算了 */ }
    // 前面点出来的新手引导：像用户一样「跳过」→ 收尾卡「先逛逛」收掉；收掉过就记下，下一次进屏换新项目（引导把人放在示例项目里）。
    if (!keepTour && this.endTour() > 0) this.tourEnded = true
  }

  /**
   * 收掉开着的新手引导（JourneyTourController）：自动播放气泡点「跳过」、聚光灯气泡按 Esc（onDismiss = skip），
   * 两者都落到收尾卡，收尾卡点「先逛逛」（finish，不另建项目）。返回动了几下；没有引导 = 0。只读找位置，动作走真点击 / 真按键。
   */
  endTour() {
    if (!this.doctor) return 0
    const want = JSON.stringify({ skip: this.text('onboardingProviders.journey.skip'), browse: this.text('onboardingProviders.journey.browseFirst') })
    const expr = `(() => { const want = ${want}; const at = (root, name) => { const b = root && [...root.querySelectorAll('button')].find((el) => el.textContent.trim() === name); if (!b) return null; const r = b.getBoundingClientRect(); return r.width && r.height ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null }; const finale = document.querySelector('[data-journey-tour="finale"]'); if (finale) { const p = at(finale, want.browse); return p ? { kind: 'finale', ...p } : null } const cine = document.querySelector('[data-journey-tour="cinematic"]'); if (cine) { const p = at(cine, want.skip); return p ? { kind: 'cinematic', ...p } : null } return document.querySelector('[data-onboarding-spotlight-callout="true"]') ? { kind: 'spotlight' } : null })()`
    let moves = 0
    for (let i = 0; i < 4; i += 1) {
      let tour
      try { tour = this.read(expr) } catch { break }
      if (!tour?.kind) break
      if (tour.kind === 'spotlight') this.ui.press('Escape')
      else this.ui.click(`xy:${tour.x},${tour.y}`)
      moves += 1
      fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [tour-ended] ${tour.kind}（上一个点的是「${this.lastRow?.key ?? '—'}」）\n`)
    }
    if (moves) this.toursEnded += 1
    return moves
  }

  /** 清掉上一屏留下的再进屏；收掉过新手引导就换新项目进（不在示例项目里量）。 */
  async enterClean(screen) {
    // 这一屏的 goto 自己就放引导（verifyFeatures tour：离开项目 → startJourneyTour），量的就是引导开着的样子：不收它，goto 会重放
    // （2026-12-05 试跑：引导屏每行都先收引导、换新项目再 goto，13 行收了 13 次）。
    this.clearLeftovers({ keepTour: (FEATURES[screen.name]?.exits ?? []).includes('_shell.mjs#startJourneyTour') })
    if (!this.tourEnded) return this.enterScreen(screen)
    this.tourEnded = false
    return this.enterInFreshProject(screen, '收掉了前面点出来的新手引导（示例项目），换新项目进')
  }

  async enterScreen(screen) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (!this.doctor) this.ensureDriver()
        const goto = this.goto(screen)
        if (!goto.ok) return { goto }
        if (this.closeStrayDocsDrawer()) await this.sleep(300)
        const shot = this.moveShot(goto.shot, path.join(this.itemsDir, safeName(screen.id)), '00-screen')
        const scan = this.scan(`${screen.id} | `)
        return { goto, shot, scan, digest: this.digest(), stale: false }
      } catch (error) {
        if (!(error instanceof DriverDesync) || attempt >= 1) throw error
        this.restart(`${screen.id} 进屏时：${error.message}`)
      }
    }
  }

  /**
   * goto 自己留下的文稿抽屉：goto storyboard 经 openStoryboardEditor 点左栏「文稿」再点方案行，本意是选中后抽屉自己收
   * （_creationResourceTree.mjs）；但已经在这份方案上时再点一次，当前文稿 / 方案 / 模式都没变，抽屉不收（ShellRail.tsx 的收起判据），
   * 回到这一屏后左边一片都在抽屉后面（2026-12-05 试跑：分镜屏 13 行记成「在弹层后面（panel:dialog@z4000）」）。
   * 没有哪个 goto 以开着文稿抽屉为终点，所以开着就像用户一样按一下 Esc 收掉（ShellRail 的 Esc 只在上面没别的弹层时收）。
   */
  closeStrayDocsDrawer() {
    let open
    try { open = this.read(`Boolean(document.querySelector('[data-shell-drawer="docs"]'))`) === true } catch { return false }
    if (!open) return false
    this.ui.press('Escape')
    this.drawersClosed = (this.drawersClosed ?? 0) + 1
    return true
  }

  /**
   * 进屏失败时回项目库、换一个新空白项目再进一次：项目里的画布被前面点乱 / 堆满了（2026-12-05：加了 4 个节点后，
   * 下排节点的生成框底栏落到窗口外，goto canvas-node 缩小 6 档也露不出来），goto 会在新项目里重建自己要的前置状态。比重起整个世界便宜。
   */
  async enterInFreshProject(screen, why) {
    this.clearLeftovers()
    // 生成页时间轴的展开 / 收起是整窗的状态（workbenchStoreLifetime：timelinePanelCollapsed = 'window'），换新项目也还开着；
    // 开着时 1100×720 下生成框底栏落在时间轴下面（2026-12-05：点了「展开生成时间轴」之后花钱确认卡 / 出图两屏在新项目里也进不去）。
    // 回项目库之前先收起（还在生成页上才有这颗钮）。
    const collapsedTimeline = this.collapseGenerationTimeline()
    const home = this.goto({ name: 'library', args: [] })
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [fresh-project] ${screen.id}（上一个点的是「${this.lastRow?.key ?? '—'}」${collapsedTimeline ? '；先收起了生成页时间轴' : ''}）：${String(why).slice(0, 200)}\n`)
    if (!home.ok) return { goto: home }
    const next = await this.enterScreen(screen)
    if (next.goto.ok) this.freshProjects.push({ at: new Date().toISOString(), screen: screen.id, why: String(why).slice(0, 200), lastKey: this.lastRow?.key ?? null })
    return next
  }

  /**
   * M1「回到这一屏后它不见了」的还原梯子：上一个点的控件改了这一屏（整窗开关、内容变了），goto 回来要点的东西不在了。
   * 像用户一样依次试：① 原处那颗控件还在（同标签同角色）就再点一次（开关点回去）→ 重进这一屏；② 换一个新项目重进；
   * ③ 还不行（改的是整个资料，比如空库里建了项目）就换一个新的一次性资料重进（每段最多 MAX_FRESH_WORLDS 次）。
   * 还原得回来就接着点；回不来的按 key 记进格子的 drifters.json，这一格后面的世界和下一段把它排到这一屏靠后。
   * 同一个肇事者只试一次，一屏最多试 MAX_DRIFT_LADDERS_PER_SCREEN 次。返回新的 current，或 null。
   */
  async restoreDrift(screen, key) {
    const culprit = this.lastRow
    if (!culprit || this.screenLadders >= MAX_DRIFT_LADDERS_PER_SCREEN || this.ladders.some((entry) => entry.culprit === culprit.key)) return null
    this.screenLadders += 1
    const ladder = { at: new Date().toISOString(), screen: screen.id, culprit: culprit.key, missing: key, tried: [], restoredBy: null }
    this.ladders.push(ladder)
    const has = (state) => state?.goto?.ok && state.scan.items.some((candidate) => candidate.key === key)
    let state = null
    try {
      const leaves = queueRank({ text: culprit.label }, 'none', null, this.leaveNames) === 3
      if (culprit.verdict === 'alive' && !culprit.popup?.layers?.length && culprit.risk !== 'destructive' && !leaves) {
        const again = this.read(controlAtExpr(culprit.x, culprit.y, culprit.tag, culprit.role))
        if (again?.found) {
          ladder.tried.push('re-click')
          this.ui.click(`xy:${again.x},${again.y}`)
          await this.sleep(300)
          this.clearLeftovers()
          state = await this.enterScreen(screen)
          if (has(state)) ladder.restoredBy = 're-click'
        }
      }
      if (!ladder.restoredBy) {
        ladder.tried.push('fresh-project')
        state = await this.enterInFreshProject(screen, `M1：点了「${culprit.key}」之后「${key}」不见了`)
        if (has(state)) ladder.restoredBy = 'fresh-project'
      }
      // ③ 换新项目也回不来：改的是整个资料（空库首屏点「新建空白项目」，库里从此有项目，首屏三张卡不再画）。重起一个一次性资料再进。
      if (!ladder.restoredBy && this.freshWorlds < MAX_FRESH_WORLDS && !this.o['no-restart']) {
        ladder.tried.push('fresh-world')
        this.freshWorld(`M1：点了「${culprit.key}」之后「${key}」不见了，换新项目也回不来`)
        state = await this.enterScreen(screen)
        if (has(state)) ladder.restoredBy = 'fresh-world'
      }
    } catch (error) {
      if (/按停点停下/.test(error.message)) throw error
      ladder.error = String(error.message).slice(0, 200)
    }
    this.recordDrifter(culprit, ladder)
    fs.appendFileSync(path.join(this.out, 'drift-ladders.jsonl'), `${JSON.stringify(ladder)}\n`)
    return state?.goto?.ok ? state : null
  }

  recordDrifter(culprit, ladder) {
    const file = readJson(this.driftersFile, { keys: {} })
    file.keys ??= {}
    file.keys[culprit.key] = { world: this.world, screen: ladder.screen, restoredBy: ladder.restoredBy, missing: ladder.missing, at: ladder.at }
    fs.mkdirSync(path.dirname(this.driftersFile), { recursive: true })
    fs.writeFileSync(this.driftersFile, `${JSON.stringify(file, null, 2)}\n`)
    this.drifters.set(culprit.key, file.keys[culprit.key])
  }

  /** 上一次点击改了这一屏（换了页、开着弹层、状态变了）→ 重新 goto + snap。 */
  async ensureBaseline(screen, current) {
    if (current && !current.stale) {
      const now = this.digest()
      const drift = diffDigest(current.digest, now).filter((field) => field !== 'visibleCount' || Math.abs(now.visibleCount - current.digest.visibleCount) > 8)
      if (!drift.length) return current
    }
    try {
      // 先按两下 Esc 收掉上一次点出来的模式再 goto：goto 看到「已经在这一屏」就不动，留着的模式会让后面的点击全落空
      // （2026-12-05：点了生成框里的「加参考」进了「选择要引用的节点」模式，goto canvas-node 照样算到达，后面 8 颗底栏芯片全判成疑似死按钮）。
      let next = await this.enterClean(screen)
      if (next.goto.ok) return next
      // 回不去：再走一次；还不行就换新项目、再不行重起这个世界（一次性资料，状态归零），记一笔。
      next = await this.enterScreen(screen)
      if (next.goto.ok) return next
      next = await this.enterInFreshProject(screen, next.goto.error)
      if (next.goto.ok) return next
      this.screenResets = (this.screenResets ?? 0) + 1
      this.reset(`goto ${screen.id} 回不到这一屏（上一个点的是「${this.lastRow?.key ?? '—'}」）：${String(next.goto.error).slice(0, 200)}`)
      next = await this.enterScreen(screen)
      return next.goto.ok ? next : null
    } catch (error) {
      if (/按停点停下/.test(error.message)) throw error
      return null
    }
  }

  /** 不是驱动卡死、只是点乱了回不去：重起同一个世界，不算「卡住」，另记 resets。 */
  reset(reason) {
    this.resets.push({ at: new Date().toISOString(), reason, lastKey: this.lastRow?.key ?? null })
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [reset] ${reason}\n`)
    try { this.ui.down() } catch { /* 已经没了 */ }
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`重置 up 失败：${up.text.slice(0, 400)}`)
    this.adopt(this.ui.doctor())
  }

  /** _feel.mjs 的版面检测（整页一次）。量具自己出错不算产品问题，记 null。 */
  safeFeel(name) {
    if (!this.feel) return null
    try { return this.read(this.feel.replace('"label":"fullcheck"', `"label":${JSON.stringify(name)}`)) } catch { return null }
  }

  /** scan 档的 axe：经调试口旁路在隔离世界里跑（cdp.mjs）。没找到调试口 / 跑错了记原因，不算产品问题。 */
  async safeAxe() {
    const pid = this.doctor?.ours?.appPid
    if (!pid) return { error: '没有 App 进程号' }
    try {
      this.endpoint ??= await findBrowserEndpoint(pid)
      if (!this.endpoint || this.endpointPid !== pid) { this.endpoint = await findBrowserEndpoint(pid); this.endpointPid = pid }
      if (!this.endpoint) return { error: '没找到浏览器调试口' }
      const result = await runAxe(this.endpoint.ws, {})
      return { violations: result.violations }
    } catch (error) {
      return { error: String(error.message).slice(0, 200) }
    }
  }

  baseRow(screen, item, extra = {}) {
    const inventory = item.tag ? matchInventory(item, this.index) : []
    return {
      world: this.world, screen: screen.id, key: item.key, depth: item.key.includes(' > ') ? 2 : 1,
      label: label(item), tag: item.tag, role: item.role || '', x: item.x, y: item.y, rect: item.rect,
      hooks: hookSig(item.data), inventory, expected: inventory.map(({ id }) => this.byId.get(id)?.expected).filter(Boolean).slice(0, 3),
      t: new Date().toISOString(), ...extra,
    }
  }

  /** 点一项并取证。parent 不为空时，这一项在父项点开的弹层里。 */
  async probe(screen, item, current, parent) {
    const t0 = Date.now()
    const inventory = matchInventory(item, this.index)
    if (this.ids && !inventory.some(({ id }) => this.ids.has(id))) return this.baseRow(screen, item, { reached: true, clicked: false, skip: '不在 --ids 范围' })
    const risk = classifyRisk(item, borrowedInventoryRisks(inventory, this.riskOf), this.nameOverrides)
    const policy = riskPolicy(risk.risk, this.world, item)
    const sig = `${item.tag}|${item.role}|${label(item)}|${hookSig(item.data)}|${Math.round(item.x / 8)}|${Math.round(item.y / 8)}`
    const row = this.baseRow(screen, item, {
      reached: true, sig, risk: risk.risk, riskWhy: risk.why, disabled: Boolean(item.disabled), noName: iconOnlyWithoutName(item), title: item.title || '',
      parent: parent?.key ?? null, shellArea: item.y <= SHELL_TOP ? 'topbar' : item.x <= SHELL_RAIL ? 'rail' : null,
    })
    if (item.offscreenX) return { ...row, reached: false, unreached: '被挡住（中心点在窗口外）' }
    if (item.hidden) {
      // M3：悬停才显形的（项目卡、片段上的操作）先把指针停上去再看；还是看不见才记没到达。
      try {
        this.ui.move(item.x, item.y)
        await this.sleep(350)
        const now = this.read(controlAtExpr(item.x, item.y, item.tag, item.role))
        if (!now?.found || !now.visible) return { ...row, reached: false, unreached: 'snap 列出但看不见（悬停以后也没显形）' }
        row.hoveredFirst = true
        item = { ...item, topmost: true }
      } catch (error) {
        if (error instanceof DriverDesync) throw error
        return { ...row, reached: false, unreached: 'snap 列出但看不见（悬停时出错）', error: String(error.message).slice(0, 200) }
      }
    }
    if (!item.topmost) return { ...row, reached: false, unreached: item.scrollClipped ? '在滚动区外（要滚动才看得见）' : '被挡住', coveredBy: item.coveredBy }
    if (!policy.click) return { ...row, clicked: false, skip: policy.reason, target: item.href || null }
    const dupOf = this.clickedSig.get(sig)
    if (dupOf && !parent) return { ...row, clicked: false, dupOf, skip: '同一控件已在别的屏点过' }

    const dir = path.join(this.itemsDir, safeName(screen.id))
    const stem = `${String(Date.now()).slice(-7)}-${safeName(label(item) || hookSig(item.data) || item.tag)}`
    const errOffset = fileSize(this.errorsLog)
    const netOffset = fileSize(this.networkLog)
    const failOffset = fileSize(this.netFile)
    const timelineCollapsedBefore = this.generationTimelineCollapsed()
    try {
      this.ui.move(item.x, item.y)
      await this.sleep(450)
      const idleA = this.digest()
      const idle = this.shotTo(dir, `${stem}.idle`)
      const before = this.shotTo(dir, `${stem}.before`)
      const idleB = this.digest()
      const click = this.ui.click(`xy:${item.x},${item.y}`)
      if (click.error) return { ...row, clicked: false, error: click.error }
      const after = this.moveShot(click.shot, dir, `${stem}.after`)
      const afterDigest = this.digest()
      const changed = diffDigest(idleB, afterDigest)
      const idleChanged = diffDigest(idleA, idleB)
      const focusOnTarget = Boolean(afterDigest.active && focusOn(afterDigest.active, item))
      const shot = shotDelta({ before, after, idle, targetRect: item.rect, excludeRects: [...(idleB.tips ?? []), ...(afterDigest.tips ?? [])], viewport: current.scan.viewport })
      const verdict = judgeClick({
        target: { disabled: item.disabled, editable: item.editable || item.tag === 'select', selectedLike: selectedLike(item) },
        dom: { changed, idleChanged }, shot, focusOnTarget,
      })
      Object.assign(row, {
        clicked: true, verdict: verdict.verdict, why: verdict.why, domChanged: changed, idleChanged,
        shotDiff: { outsidePx: shot.outsidePx, thresholdPx: shot.thresholdPx, noisePx: shot.noisePx, unusable: shot.unusable },
        whereBefore: idleB.where, whereAfter: afterDigest.where, shots: { idle, before, after },
      })
      if (verdict.verdict === 'suspect-dead') row.deadExpected = row.expected
      this.clickedSig.set(sig, row.key)
      // 弹层：真开出了新弹层（M4：只认弹层类数变多）才量它（出窗 / 版面检测）、收集里面的一层子项、按 Esc 看关不关。
      if (popupOpened(idleB, afterDigest)) {
        const prior = new Set((idleB.layers ?? []).map((layer) => `${layer.role}:${layer.label}`))
        const fresh = (afterDigest.layers ?? []).filter((layer) => !prior.has(`${layer.role}:${layer.label}`))
        row.popup = { layers: fresh, outOfWindow: fresh.filter((layer) => layer.outOfWindow).map((layer) => `${layer.role}:${layer.label}`) }
        const feel = this.safeFeel(`${screen.id} > ${label(item)}`)
        if (feel?.findings) row.popup.feel = feel.findings.filter((finding) => fresh.some((layer) => finding.rects?.some((rect) => inside({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, layer.rect)))).map((finding) => ({ rule: finding.rule, text: finding.text?.map((t) => t.slice(0, 40)), detail: finding.detail ?? null }))
        if (!parent && fresh.length) {
          const inner = this.scan(`${item.key} > `)
          row.children = inner.items.filter((child) => child.topmost && child.scope === 'in-scope' && (inner.topLayer ? true : fresh.some((layer) => inside(child, layer.rect)))).map((child) => ({ key: child.key, label: label(child), tag: child.tag, role: child.role }))
        }
        this.ui.press('Escape')
        // 关闭动画走完再判（第一段「添加文字」菜单 Esc 后量到还在，疑是动画没走完）：最多再看 3 次、每次隔 200ms。
        let afterEsc = this.digest()
        for (let i = 0; i < 3 && !escClosed(idleB, afterEsc); i += 1) {
          await this.sleep(200)
          afterEsc = this.digest()
        }
        row.popup.escClosed = escClosed(idleB, afterEsc)
        // M6：指针打开的弹层按设计 Esc 后不还焦点（src/design/menu.tsx：只有键盘打开 + 键盘关闭才还）——不量，不记成问题。
        row.popup.focusReturned = null
        row.popup.focusMeasured = '没量：指针打开的（只有键盘打开才该还焦点）'
        row.popup.focusAfterEsc = afterEsc.active ? `${afterEsc.active.tag}:${afterEsc.active.aria || afterEsc.active.text}`.slice(0, 60) : 'body'
        row.stale = diffDigest(current.digest, afterEsc).some((field) => field !== 'visibleCount')
      } else {
        row.stale = verdict.verdict === 'alive'
      }
      // 删除 / 覆盖类：点完按撤销，看能不能回到点前。先弹确认框、Esc 已经关掉的 = 取消了，没真删，不按撤销。
      if (risk.risk === 'destructive' && verdict.verdict === 'alive' && confirmDialogOpened(idleB, afterDigest) && row.popup?.escClosed) {
        row.undo = { skipped: '点了先弹确认框，Esc 关掉 = 取消，没真删' }
      } else if (risk.risk === 'destructive' && verdict.verdict === 'alive') {
        // 产品给了撤销提示（showUndoToast：「已删除…」加一颗撤销钮，5 秒）就走它——那是这类删除的撤销路径，⌘Z 不管它；没给才按 ⌘Z。
        const toastUndo = this.toastUndoAt()
        if (toastUndo) this.ui.click(`xy:${toastUndo.x},${toastUndo.y}`)
        else this.ui.press('Meta+z')
        await this.sleep(300)
        const undo = this.digest()
        const contentChanged = Boolean(idleB.contentHash && afterDigest.contentHash && idleB.contentHash !== afterDigest.contentHash)
        row.undo = { pressed: toastUndo ? 'toast:undo' : 'Meta+z', restored: undoRestored(idleB, afterDigest, undo), by: contentChanged ? '内容指纹' : '浮层以外的字', whereAfterUndo: undo.where }
        row.stale = true
      }
    } catch (error) {
      if (error instanceof DriverDesync) {
        this.restart(`${row.key}：${error.message}`)
        return { ...row, clicked: false, error: `驱动失步，已重启：${error.message}`, stale: true }
      }
      Object.assign(row, { error: String(error.message).slice(0, 300), stale: true })
    }
    if (row.clicked) row.restoredCategory = this.restoreShotsCategory()
    if (row.clicked && item.role === 'tab' && row.verdict === 'alive') row.restoredTab = this.restoreTab(item, current.scan.items)
    if (row.clicked && timelineCollapsedBefore) row.restoredTimeline = this.collapseGenerationTimeline() || undefined
    row.errors = readFrom(this.errorsLog, errOffset).map((line) => line.slice(0, 400))
    row.network = readFrom(this.networkLog, netOffset).map((line) => line.slice(0, 400))
    // M9：调试口旁路听到的请求失败（方法 + 地址 + 状态），按时间落在这一次点击里的。
    row.netFailures = readFrom(this.netFile, failOffset).map((line) => { try { return JSON.parse(line) } catch { return null } }).filter((entry) => entry && entry.kind !== 'watcher')
    row.ms = Date.now() - t0
    return row
  }

  /**
   * 点了一个页签、页面换了内容：点回进屏时同一排里选中的那个页签（2026-12-05：项目库切到「Skill / 提示词」页签后
   * goto library 认不出项目库——它只找「新建项目」，不会切回「项目」页签——连着两次重置）。返回点回去的页签名，没找到 = null。
   */
  restoreTab(item, baseItems) {
    const original = baseItems.find((candidate) => candidate.role === 'tab' && candidate.key !== item.key && selectedLike(candidate) && Math.abs(candidate.y - item.y) <= 12)
    if (!original) return null
    try {
      this.ui.click(`xy:${original.x},${original.y}`)
      return label(original)
    } catch {
      return null
    }
  }

  /**
   * 目录里点了别的分类 / 新建分组：画布从此只显示那一类，后面各屏的画布 goto 都落空（2026-12-05 冒烟：连着 5 次重置）。
   * 每点完一项看一眼：目录开着（页里有「分镜」行）且分镜不是当前分类，就趁目录还开着切回分镜；
   * 展开着的分类行点一下只收起、不切，所以最多点两下。返回切回去没有（不用切 = undefined）。
   */
  restoreShotsCategory() {
    const active = () => this.read(`document.querySelector('[data-category-id="shots"]')?.dataset.active ?? 'none'`)
    try {
      if (active() !== 'false') return undefined
      for (let attempt = 0; attempt < 2 && active() === 'false'; attempt += 1) this.ui.click('css:[data-category-id="shots"]')
      return active() === 'true'
    } catch {
      return false
    }
  }

  /** 生成页时间轴此刻是收起态（壳底窄条 `data-timeline-strip` 在、面板内「收起」钮不在）。不在生成页 = false。 */
  generationTimelineCollapsed() {
    try {
      return this.read(`Boolean(document.querySelector('[data-timeline-strip]')) && !document.querySelector('[data-timeline-collapse="true"]')`) === true
    } catch {
      return false
    }
  }

  /**
   * 生成页时间轴开着就点面板里的「收起」（整窗状态，见 enterInFreshProject）。点了一项把它展开了（「展开生成时间轴」、
   * 「加到时间轴」都会展开）也用它还原，不然后面各屏选节点的生成框底栏被盖住。返回点了没有。
   */
  collapseGenerationTimeline() {
    try {
      if (!this.read(`Boolean(document.querySelector('[data-timeline-collapse="true"]'))`)) return false
      this.ui.click('css:[data-timeline-collapse="true"]')
      return this.generationTimelineCollapsed()
    } catch {
      return false
    }
  }

  async probeChild(screen, parent, child, current) {
    try {
      const click = this.ui.click(`xy:${parent.x},${parent.y}`)
      if (click.error) return this.baseRow(screen, child, { reached: false, unreached: `父项点不开：${click.error}`, parent: parent.key })
      const inner = this.scan(`${parent.key} > `)
      const item = inner.items.find((candidate) => candidate.key === child.key)
      if (!item) return this.baseRow(screen, child, { reached: false, unreached: 'snap 里没有（重开父项后它不见了）', parent: parent.key })
      const row = await this.probe(screen, item, { ...current, digest: this.digest(), scan: inner }, parent)
      return row
    } catch (error) {
      if (error instanceof DriverDesync) this.restart(`${child.key}：${error.message}`)
      return this.baseRow(screen, child, { reached: false, unreached: `父项重开出错：${String(error.message).slice(0, 200)}`, parent: parent.key })
    }
  }

  // ── steps 模式：一步一张图 ──────────────────────────────────────────────────────────

  /** 一步要找的东西：清单 id（按钩子 / 名字对上）、或 v2 里写的 find（钩子 / 词典键 + 角色）。 */
  stepMatcher(step) {
    const find = step.find ?? null
    const names = find?.uiKey ? [].concat(find.uiKey).map((key) => this.text(key).replace(/\s+/g, ' ').trim()) : null
    return (item) => {
      if (find?.hook) {
        const [attr, value] = find.hook.split('=')
        const own = item.data?.[attr]
        if (own === undefined || (value !== undefined && own !== value.replace(/^"|"$/g, ''))) return false
        return !find.role || item.role === find.role || item.tag === find.role
      }
      if (names) {
        const own = [item.aria, item.text].map((text) => String(text ?? '').replace(/\s+/g, ' ').trim())
        const hit = find.prefix ? own.some((text) => names.some((name) => text.startsWith(name))) : own.some((text) => names.includes(text))
        return hit && (!find.role || item.role === find.role || item.tag === find.role)
      }
      return step.id ? matchInventory(item, this.index).some(({ id }) => id === step.id) : false
    }
  }

  /** 某个选择器在屏上（有大小）的元素有几个：一屏状态类的步骤用。只读。 */
  selectorCount(selector) {
    try {
      return Number(this.read(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }).length`)) || 0
    } catch {
      return 0
    }
  }

  /** 撤销提示上的「撤销」钮（toast 的 data-toast-action、字是词典 common.undo）中心点；没有 = null。只读。 */
  toastUndoAt() {
    try {
      const at = this.read(`(() => { const want = ${JSON.stringify(this.text('common.undo'))}; const b = [...document.querySelectorAll('[data-toast-action]')].find((el) => el.textContent.trim() === want); if (!b) return null; const r = b.getBoundingClientRect(); return r.width && r.height ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null })()`)
      return at?.x ? at : null
    } catch {
      return null
    }
  }

  /** 新手引导的「下一步 / 完成」（词典取名，中英都认）：等自动播放的步骤时一路点它（M11）。 */
  tourAdvance(items) {
    const names = new Set(['onboardingProviders.journey.next', 'onboardingProviders.journey.complete'].map((key) => this.text(key)))
    return items.find((item) => item.tag === 'button' && item.topmost && names.has(String(item.text ?? '').replace(/\s+/g, ' ').trim()))
  }

  async steps(featureList) {
    const file = path.join(this.out, 'steps.jsonl')
    if (this.o.fresh) fs.rmSync(file, { force: true })
    const done = new Set(readJsonl(file).map((row) => row.feature))
    const guideToScreen = new Map()
    for (const [name, feature] of Object.entries(FEATURES)) for (const id of feature.guide ?? []) if (!guideToScreen.has(id)) guideToScreen.set(id, { name, args: feature.guideArgs ?? [], id: [name, ...(feature.guideArgs ?? [])].join(':') })
    const wanted = featureList.filter((feature) => feature.level === '新手必会' && (!feature.world || feature.world === this.world))
    for (const feature of wanted) {
      if (done.has(feature.id)) continue
      if (this.outOfTime()) return
      const screen = feature.screen ? screensFor(feature.screen)[0] : guideToScreen.get(feature.id)
      // 步骤器只走清单标给这个世界的功能（上面 wanted 的过滤）：世界以功能为准，清单项自己的 world（盘点时在哪看见它）不再冒充「前置状态」（见失败原因那一行）。
      const row = { world: this.world, feature: feature.id, name: feature.name?.zh, prerequisites: feature.prerequisites, screen: screen?.id ?? null, steps: [], clicks: 0, t: new Date().toISOString() }
      if (!screen) {
        fs.appendFileSync(file, `${JSON.stringify({ ...row, walked: false, stuck: 0, why: '没有对到 goto 名字' })}\n`)
        continue
      }
      const dir = path.join(this.out, 'steps', safeName(feature.id))
      fs.rmSync(dir, { recursive: true, force: true })
      let base
      try { base = await this.enterClean(screen) } catch (error) { base = { goto: { ok: false, error: error.message } } }
      if (!base.goto.ok) {
        row.freshProjectAfter = base.goto.error
        try { base = await this.enterInFreshProject(screen, base.goto.error) } catch (error) { base = { goto: { ok: false, error: error.message } } }
      }
      if (!base.goto.ok) {
        fs.appendFileSync(file, `${JSON.stringify({ ...row, walked: false, stuck: 0, why: `goto ${screen.id} 没走到：${base.goto.error}`, shot: base.goto.shot })}\n`)
        continue
      }
      this.moveShot(base.goto.shot, dir, '00-entry')
      let scan = base.scan
      let pendingBefore = null
      for (const [index, raw] of feature.steps.entries()) {
        const stepDef = typeof raw === 'string' ? { id: raw } : raw
        const entry = stepDef.id ? this.byId.get(stepDef.id) : null
        const n = String(index + 1).padStart(2, '0')
        const stepName = stepDef.id ?? stepDef.find?.hook ?? [].concat(stepDef.find?.uiKey ?? []).join('|')
        const step = { n: index + 1, id: stepDef.id ?? null, find: stepDef.find ?? null, name: entry?.name?.zh ?? stepDef.note ?? null, kind: stepDef.kind ?? entry?.kind ?? null, risk: entry?.risk ?? null }
        if (stepDef.gap) {
          // v2 里写明的缺口（要真 Key / 要文本模型回复 / 要拖文件或系统文件框）：不算没走通，停在这里拍一张。
          step.reached = null
          step.gap = stepDef.gap
          step.why = stepDef.note ?? stepDef.gap
          step.shot = this.shotTo(dir, `${n}-${safeName(stepName)}-gap`)
          row.steps.push(step)
          row.gap = { n: index + 1, kind: stepDef.gap }
          break
        }
        const selector = stepDef.find?.selector ?? null
        const matches = this.stepMatcher(stepDef)
        // 紧跟在一次点击后面的选择器状态步：点之前就有几个记在 before 里，要比它多才算这一下点出了结果（「加一行」之前表里已有行，不加也不能算过）。
        const before = selector && pendingBefore?.selector === selector ? pendingBefore.count : 0
        pendingBefore = null
        const findTarget = () => {
          if (!selector) return scan.items.find((item) => matches(item) && item.scope !== 'behind-layer')
          const count = this.selectorCount(selector)
          step.selectorCount = { before, now: count }
          return count > before ? { state: true } : null
        }
        let target = findTarget()
        if (!target && step.kind === 'state' && !selector) {
          // 一屏状态没写选择器就核不了：不当成走通（第一段把这类一律算走通，「导出」那一步按钮其实是灰的也记了走通）。
          step.reached = false
          step.why = 'state 步骤没写选择器，核不了'
          step.shot = this.shotTo(dir, `${n}-${safeName(stepName)}-unverifiable`)
          row.steps.push(step)
          break
        }
        // M11：要等的步骤（自动播放之后才出现、点完要等结果的）就地等；引导一路点「下一步」。等不到、且这一步允许，才重新 goto 再找一次。
        const wait = stepDef.wait ?? 4000
        const waitFor = async () => {
          const until = Date.now() + wait
          while (!target && Date.now() < until) {
            const advance = stepDef.advanceTour ? this.tourAdvance(scan.items) : null
            if (advance) {
              this.ui.click(`xy:${advance.x},${advance.y}`)
              row.clicks += 1
              step.advanced = (step.advanced ?? 0) + 1
            }
            await this.sleep(advance ? 600 : 1200)
            scan = this.scan(`${screen.id} | `)
            target = findTarget()
          }
          step.waitedMs = (step.waitedMs ?? 0) + wait - Math.max(0, until - Date.now())
        }
        if (!target) await waitFor()
        if (!target && stepDef.regoto !== false) {
          const again = await this.enterScreen(screen)
          if (again.goto.ok) {
            step.regoto = true
            scan = again.scan
            target = findTarget()
          }
        }
        if (!target) {
          step.reached = false
          step.why = selector && before > 0 ? `点之前选择器 ${selector} 就有 ${before} 个，点完没有变多` : entry ? unreachedReason({ ...entry, world: this.world }, this.world) : 'snap 里没有'
          step.shot = this.shotTo(dir, `${n}-${safeName(stepName)}-missing`)
        } else if (target.state) {
          step.reached = true
          step.by = `选择器 ${selector} 在屏上`
          step.shot = this.shotTo(dir, `${n}-${safeName(stepName)}`)
        } else {
          step.at = { x: target.x, y: target.y, rect: target.rect, label: label(target) }
          if (target.hidden) { this.ui.move(target.x, target.y); await this.sleep(350) }
          step.shot = this.shotTo(dir, `${n}-${safeName(stepName)}`)
          const risk = classifyRisk(target, [this.riskOf(stepDef.id)].filter((r) => r && r !== 'none'), this.nameOverrides)
          const policy = riskPolicy(risk.risk, this.world, target)
          const clickIt = stepDef.click ?? !['input', 'select', 'state'].includes(step.kind)
          step.reached = true
          if (target.disabled) {
            step.reached = false
            step.why = '在屏上但是灰的（disabled）'
          } else if (!target.topmost && !target.hidden) {
            step.reached = false
            step.why = `被挡住（${target.coverLayerDesc ?? target.coveredBy}）`
          } else if (clickIt && !policy.click) {
            step.reached = false
            step.why = `该点却按风险不点：${policy.reason}`
          } else if (clickIt) {
            try {
              const nextDef = feature.steps[index + 1]
              const nextSelector = nextDef && typeof nextDef === 'object' && nextDef.kind === 'state' ? nextDef.find?.selector : null
              if (nextSelector) pendingBefore = { selector: nextSelector, count: this.selectorCount(nextSelector) }
              const click = this.ui.click(`xy:${target.x},${target.y}`)
              row.clicks += 1
              step.clicked = !click.error
              if (stepDef.settle) await this.sleep(stepDef.settle)
              step.after = stepDef.settle ? this.shotTo(dir, `${n}-${safeName(stepName)}-after`) : this.moveShot(click.shot, dir, `${n}-${safeName(stepName)}-after`)
              scan = this.scan(`${screen.id} | `)
            } catch (error) {
              if (error instanceof DriverDesync) this.restart(`steps ${feature.id}：${error.message}`)
              step.reached = false
              step.why = `点了出错：${String(error.message).slice(0, 200)}`
            }
          } else {
            step.by = '只核它在（这一步不点）'
          }
        }
        row.steps.push(step)
        if (step.reached === false) break
      }
      const firstMissing = row.steps.find((step) => step.reached === false)
      Object.assign(row, { walked: row.gap ? 'gap' : !firstMissing, stuck: firstMissing ? firstMissing.n : null })
      fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
      if (this.o['steps-out']) {
        const guideDir = path.join(path.resolve(this.o['steps-out']), safeName(feature.id))
        fs.rmSync(guideDir, { recursive: true, force: true })
        fs.cpSync(dir, guideDir, { recursive: true })
      }
    }
  }

  finish() {
    this.stopNetWatch()
  }
}

/** 焦点落在被点的元素身上（焦点框盖住点击点）。 */
function focusOn(active, trigger) {
  if (!active?.rect || !trigger) return false
  const [left, top, right, bottom] = active.rect
  return trigger.x >= left - 1 && trigger.x <= right + 1 && trigger.y >= top - 1 && trigger.y <= bottom + 1
}

let feelExprCache = null

async function main() {
  const options = parseCli(process.argv.slice(2))
  feelExprCache = await feelExpr('fullcheck')
  const explorer = new Explorer(options)
  const started = Date.now()
  const screens = screensFor(options.features)
  const features = loadFeatures(options['inventory-dir'], options['features-file'])
  let exitCode = 0
  try {
    const doctor = explorer.ensureDriver()
    console.log(`驱动：${doctor.profile} · ${doctor.locale} · ${doctor.theme} · ${doctor.size} · where=${doctor.where} · out=${doctor.out} · 功能清单 ${path.basename(features.file)}`)
    if (options.mode === 'steps' || options.mode === 'both') await explorer.steps(features.list)
    if (options.mode === 'explore' || options.mode === 'both') await explorer.explore(screens, 'explore')
    if (options.mode === 'popups' || options.mode === 'scan') await explorer.explore(screens, options.mode)
    if (explorer.stoppedForBudget) exitCode = EXIT_BUDGET
  } finally {
    const runFile = path.join(explorer.out, `explore-run.${options.mode}.json`)
    const prior = readJson(runFile, null)
    const segment = { at: new Date(started).toISOString(), ms: Date.now() - started, stoppedForBudget: explorer.stoppedForBudget, restarts: explorer.restarts, resets: explorer.resets.length, freshProjects: explorer.freshProjects.length, ladders: explorer.ladders.length, freshWorlds: explorer.freshWorlds, toursEnded: explorer.toursEnded }
    fs.writeFileSync(runFile, JSON.stringify({
      world: options.world, mode: options.mode, locale: options.locale, theme: options.theme, size: options.size, screens: screens.map((s) => s.id),
      ms: (prior?.ms ?? 0) + segment.ms, segments: [...(prior?.segments ?? []), segment],
      restarts: (prior?.restarts ?? 0) + explorer.restarts, stuck: [...(prior?.stuck ?? []), ...explorer.stuck], resets: [...(prior?.resets ?? []), ...explorer.resets],
      freshProjects: [...(prior?.freshProjects ?? []), ...explorer.freshProjects], ladders: [...(prior?.ladders ?? []), ...explorer.ladders], complete: !explorer.stoppedForBudget,
    }, null, 2))
    explorer.finish()
    if (options.down) explorer.downAndReap()
  }
  console.log(`${exitCode === EXIT_BUDGET ? '时间盒到了，未完（下一段接着跑）' : '完成'}：${options.world} · ${options.mode} · ${screens.length} 屏 · ${Math.round((Date.now() - started) / 1000)}s · 重启 ${explorer.restarts} 次 · 重置 ${explorer.resets.length} 次 · 换新项目 ${explorer.freshProjects.length} 次 · 还原梯子 ${explorer.ladders.length} 次 · 换新世界 ${explorer.freshWorlds} 次 · 收掉引导 ${explorer.toursEnded} 次 · ${explorer.out}`)
  process.exit(exitCode)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.stack || error.message)
    process.exit(1)
  })
}
