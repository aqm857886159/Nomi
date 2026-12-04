#!/usr/bin/env node
// 全量体检探查器（第一段）：当常驻驱动 `tests/ux/ui.mjs` 的客户端，不另写驱动。
//
//   explore 模式：对每个功能名 `goto` → `snap` 拿当前屏真实可点清单 → 逐项「停指针 → 点前拍两张 → 点 → 点后取证」，
//                 点开了弹层就再往里点一层（--depth 2），每项一行 jsonl。
//   steps 模式：  按清点的 features.json 每个功能的 steps（清单 id）一步一张截图，像用户一样一步步点下去，记走没走通。
//
//   node tests/ux/fullcheck/explore.mjs --world new-user|old-user|connected --out <证据目录> --inventory-dir <清点目录>
//        [--mode explore|steps|both] [--features library,canvas-node:video] [--ids <清单 id,…>] [--depth 2] [--size 1100x720] [--fresh] [--down]
//   驱动没起就按 --world 的开关自己 up（证据目录 = --out）；--down 跑完收掉。整条命令套 gates 锁跑。
//
// 规矩（任务书 §2–§4）：
//   · 只点 snap 列出来、且点在它自己身上的东西（中心点最顶层是它）；不按清单文字推定位器去硬点。
//   · 读页面只用 `read` 只读探针（probes.mjs）；不用 read 改状态、不调 store、不灌 localStorage。
//   · 三个世界都用驱动自己的开关起（WORLDS）；connected 世界里的「已出图」等状态只能经 goto（_shell.mjs 出口像用户一样点）造出来。
//   · risk=external 不点只记目标；risk=spend 只在 connected 点；risk=destructive 点完按撤销、记能不能恢复。
//   · 断点续跑：结果按 key 追加进 <out>/explore.jsonl / steps.jsonl，重跑跳过已有的 key（--fresh 从头来）。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { FEATURES } from '../verifyFeatures.mjs'
import { createUiClient, DriverDesync } from './uiClient.mjs'
import { DIGEST_EXPR, ENRICH_EXPR, feelExpr } from './probes.mjs'
import {
  borrowedInventoryRisks, buildInventoryIndex, classifyRisk, confirmDialogOpened, diffDigest, escClosed, focusReturned, iconOnlyWithoutName,
  judgeClick, matchInventory, popupOpened, riskPolicy, selectedLike,
} from './judge.mjs'
import { shotDelta } from './shotDiff.mjs'

/** 三个世界 = 驱动自己的开关（任务书 §2）。新用户 / 老用户世界驱动不挂网络守卫，这里给 App 进程补上产品自带的测试网络守卫和关自动更新。 */
export const WORLDS = Object.freeze({
  'new-user': { up: [], env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' } },
  'old-user': { up: ['--data', 'v0.24.0-library'], env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' } },
  connected: { up: ['--vendor', 'fake-apimart', '--vendor-pending', '1'], env: {} },
})

const GENERIC_HOOKS = new Set(['data-state', 'data-testid', 'data-active', 'data-disabled', 'data-selected', 'data-position', 'data-size', 'data-variant', 'data-orientation', 'data-expanded', 'data-side', 'data-align', 'data-highlighted', 'data-radix-collection-item'])
const SHELL_TOP = 46
const SHELL_RAIL = 52
// 一屏里重置到第 2 次就不再点剩下的（每次重置要 up + 走回这一屏，共享锁下约 3 分钟；任务书「卡住 3 次就停」）。
const MAX_RESETS_PER_SCREEN = 2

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
const safeName = (text) => String(text).replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-+/g, '-').slice(0, 60)

/** 屏上一项的稳定身份：标签 + 角色 + 名字（没名字用 data-* 钩子），同名的按出现顺序编号。 */
export function keyItems(items, prefix) {
  const seen = new Map()
  return items.map((item) => {
    const base = `${item.tag}${item.role ? `[${item.role}]` : ''}:${label(item) || hookSig(item.data) || '?'}`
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

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' }, out: { type: 'string' }, 'inventory-dir': { type: 'string' },
      mode: { type: 'string', default: 'explore' }, features: { type: 'string' }, ids: { type: 'string' },
      depth: { type: 'string', default: '2' }, size: { type: 'string', default: '1100x720' }, fresh: { type: 'boolean', default: false },
      'max-children': { type: 'string', default: '24' }, 'no-restart': { type: 'boolean', default: false }, down: { type: 'boolean', default: false },
    },
  })
  if (!WORLDS[values.world]) throw new Error(`--world 只能是 ${Object.keys(WORLDS).join(' / ')}`)
  if (!values.out) throw new Error('要 --out <证据目录>（和 up --out 同一个）')
  if (!values['inventory-dir']) throw new Error('要 --inventory-dir <清点目录>（含 inventory.json / features.json）')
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

class Explorer {
  constructor(options) {
    this.o = options
    this.world = options.world
    this.out = path.resolve(options.out)
    this.itemsDir = path.join(this.out, 'items')
    fs.mkdirSync(this.itemsDir, { recursive: true })
    this.env = { ...process.env, ...WORLDS[this.world].env }
    this.ui = createUiClient({ env: this.env, journal: (entry) => fs.appendFileSync(path.join(this.out, 'explore-client.jsonl'), `${JSON.stringify(entry)}\n`) })
    const inventory = JSON.parse(fs.readFileSync(path.join(options['inventory-dir'], 'inventory.json'), 'utf8'))
    this.inventory = Array.isArray(inventory) ? inventory : inventory.items
    this.index = buildInventoryIndex(this.inventory)
    this.byId = new Map(this.inventory.map((entry) => [entry.id, entry]))
    this.ids = options.ids ? new Set(options.ids.split(',')) : null
    this.depth = Number(options.depth)
    this.maxChildren = Number(options['max-children'])
    this.restarts = 0
    this.stuck = []
    this.resets = []
    this.freshProjects = []
  }

  upArgs() {
    return [...WORLDS[this.world].up, '--size', this.o.size, '--out', this.out]
  }

  /** 驱动在不在、是不是隔离资料、尺寸对不对；不在就按这个世界的开关起一个。 */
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
    this.doctor = doctor
    this.errorsLog = path.join(doctor.out, 'errors.log')
    this.networkLog = path.join(doctor.out, 'network.jsonl')
    return doctor
  }

  /** 驱动失步 / 卡死：down → up（同一世界开关）。第 3 次就停（任务书停点：卡住 3 次）。 */
  restart(reason) {
    this.restarts += 1
    this.stuck.push({ at: new Date().toISOString(), reason })
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} ${reason}\n`)
    if (this.restarts >= 3 || this.o['no-restart']) throw new Error(`驱动第 ${this.restarts} 次卡住，按停点停下：${reason}`)
    try { this.ui.down() } catch { /* 已经没了 */ }
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`重启 up 失败：${up.text.slice(0, 400)}`)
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

  /** 当前屏：snap（真实可点清单）+ 补全探针，对齐成一张表。 */
  scan(prefix) {
    const snap = this.ui.snap()
    const enriched = this.read(ENRICH_EXPR)
    const joined = keyItems(joinSnap(snap, enriched.items), prefix)
    const snapKeys = new Set(joined.map((item) => `${item.tag}@${item.x},${item.y}`))
    const outsideSnap = enriched.items.filter((item) => !snapKeys.has(`${item.tag}@${item.x},${item.y}`))
    return { snap, items: joined, outsideSnap, pointerOnly: enriched.pointerOnly ?? [], viewport: { width: enriched.vw, height: enriched.vh }, truncated: snap.length >= 140 }
  }

  // ── explore 模式 ──────────────────────────────────────────────────────────────

  async explore(screens) {
    const file = path.join(this.out, 'explore.jsonl')
    const screenFile = path.join(this.out, 'screens.jsonl')
    if (this.o.fresh) for (const f of [file, screenFile]) fs.rmSync(f, { force: true })
    const done = new Set(readJsonl(file).map((row) => row.key))
    this.clickedSig = new Map(readJsonl(file).filter((row) => row.clicked && row.sig).map((row) => [row.sig, row.key]))
    const write = (row) => {
      fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
      done.add(row.key)
    }
    for (const screen of screens) {
      const prefix = `${screen.id} | `
      const started = Date.now()
      let base
      try {
        this.clearLeftovers()
        base = await this.enterScreen(screen)
      } catch (error) {
        fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, reached: false, error: String(error.message).slice(0, 400) })}\n`)
        if (/按停点停下/.test(error.message)) throw error
        continue
      }
      if (!base.goto.ok) {
        const firstError = base.goto.error
        try { base = await this.enterInFreshProject(screen, firstError) } catch (error) { base = { goto: { ok: false, error: error.message } } }
        if (!base.goto.ok) {
          fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, reached: false, error: base.goto.error, firstError, shot: base.goto.shot })}\n`)
          continue
        }
        base.freshProject = firstError
      }
      const feel = this.safeFeel(`${screen.id}`)
      const queue = this.orderQueue(base.scan.items)
      fs.appendFileSync(screenFile, `${JSON.stringify({
        world: this.world, screen: screen.id, reached: true, at: base.goto.at, shot: base.shot, freshProjectAfter: base.freshProject ?? null, snapCount: base.scan.snap.length, snapTruncated: base.scan.truncated,
        outsideSnap: base.scan.outsideSnap.map((item) => ({ tag: item.tag, role: item.role, label: label(item), x: item.x, y: item.y, inSnapSelector: item.inSnapSelector })),
        pointerOnly: base.scan.pointerOnly, feel: feel?.findings ?? null,
      })}\n`)
      // 截断 / 口径外的也各记一行（没到达），覆盖率才算得清。
      for (const item of keyItems(base.scan.outsideSnap, `${prefix}(snap外) `)) {
        if (done.has(item.key)) continue
        write(this.baseRow(screen, item, { reached: false, unreached: item.inSnapSelector ? 'snap 里没有（snap 截断到 140 项）' : 'snap 里没有（snap 口径外的角色：switch / checkbox / combobox…）' }))
      }
      for (const item of base.scan.pointerOnly.map((p, i) => ({ ...p, key: `${prefix}(只有指针手势) ${p.tag}:${label(p) || hookSig(p.data) || '?'}#${i + 1}` }))) {
        if (done.has(item.key)) continue
        write(this.baseRow(screen, item, { reached: false, unreached: 'snap 里没有（只有 cursor:pointer，没有可交互角色）' }))
      }
      let current = base
      this.screenResets = 0
      for (const key of queue) {
        if (done.has(key)) continue
        if (this.screenResets >= MAX_RESETS_PER_SCREEN) {
          for (const rest of queue.filter((k) => !done.has(k))) write(this.baseRow(screen, { key: rest }, { reached: false, unreached: `被挡住（这一屏已重置 ${MAX_RESETS_PER_SCREEN} 次，剩下的不再点）` }))
          break
        }
        current = await this.ensureBaseline(screen, current)
        if (!current) {
          for (const rest of queue.filter((k) => !done.has(k))) write(this.baseRow(screen, { key: rest }, { reached: false, unreached: '被挡住（goto 回不到这一屏）' }))
          break
        }
        const item = current.scan.items.find((candidate) => candidate.key === key)
        if (!item) {
          write(this.baseRow(screen, { key }, { reached: false, unreached: 'snap 里没有（回到这一屏后它不见了）' }))
          continue
        }
        const row = await this.probe(screen, item, current, null)
        write(row)
        this.lastKey = row.key
        current.stale = row.stale
        if (row.children?.length && this.depth >= 2) {
          for (const child of row.children.slice(0, this.maxChildren)) {
            if (done.has(child.key)) continue
            current = await this.ensureBaseline(screen, current)
            if (!current) break
            write(await this.probeChild(screen, item, child, current))
            current.stale = false
          }
        }
      }
      fs.appendFileSync(screenFile, `${JSON.stringify({ world: this.world, screen: screen.id, finished: true, ms: Date.now() - started })}\n`)
    }
  }

  /** 先点不改东西的，删除 / 覆盖类放最后（一次性资料，但别让它先把后面要点的东西删了）。 */
  orderQueue(items) {
    const rank = (item) => (classifyRisk(item).risk === 'destructive' ? 1 : 0)
    return [...items].sort((a, b) => rank(a) - rank(b)).map((item) => item.key)
  }

  /** 换下一屏之前按两下 Esc：上一屏点开的弹层 / 确认卡留着会盖住下一屏的 goto（2026-12-05 冒烟：花钱确认卡没关，后三屏全超时）。 */
  clearLeftovers() {
    if (!this.doctor) return
    this.ui.press('Escape')
    this.ui.press('Escape')
    // 预览「全屏」是 HTML 全屏（requestFullscreen）：合成的 Esc 退不出来（真 Esc 由浏览器层处理），留着它后面的 goto 全点不到
    // （2026-12-05 正式试跑 connected：点了「全屏」，tour 屏 goto 失败）。像用户按 Esc 一样退出全屏。
    try { this.read('document.fullscreenElement ? (document.exitFullscreen(), true) : false') } catch { /* 读不到就算了 */ }
  }

  async enterScreen(screen) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (!this.doctor) this.ensureDriver()
        const goto = this.goto(screen)
        if (!goto.ok) return { goto }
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
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [fresh-project] ${screen.id}（上一个点的是「${this.lastKey ?? '—'}」${collapsedTimeline ? '；先收起了生成页时间轴' : ''}）：${String(why).slice(0, 200)}\n`)
    if (!home.ok) return { goto: home }
    const next = await this.enterScreen(screen)
    if (next.goto.ok) this.freshProjects.push({ at: new Date().toISOString(), screen: screen.id, why: String(why).slice(0, 200), lastKey: this.lastKey ?? null })
    return next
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
      this.clearLeftovers()
      let next = await this.enterScreen(screen)
      if (next.goto.ok) return next
      // 回不去：再走一次；还不行就换新项目、再不行重起这个世界（一次性资料，状态归零），记一笔。
      next = await this.enterScreen(screen)
      if (next.goto.ok) return next
      next = await this.enterInFreshProject(screen, next.goto.error)
      if (next.goto.ok) return next
      this.screenResets = (this.screenResets ?? 0) + 1
      this.reset(`goto ${screen.id} 回不到这一屏（上一个点的是「${this.lastKey ?? '—'}」）：${String(next.goto.error).slice(0, 200)}`)
      next = await this.enterScreen(screen)
      return next.goto.ok ? next : null
    } catch (error) {
      if (/按停点停下/.test(error.message)) throw error
      return null
    }
  }

  /** 不是驱动卡死、只是点乱了回不去：重起同一个世界，不算「卡住」，另记 resets。 */
  reset(reason) {
    this.resets.push({ at: new Date().toISOString(), reason, lastKey: this.lastKey ?? null })
    fs.appendFileSync(path.join(this.out, 'restarts.log'), `${new Date().toISOString()} [reset] ${reason}\n`)
    try { this.ui.down() } catch { /* 已经没了 */ }
    const up = this.ui.up(this.upArgs())
    if (up.status !== 0) throw new Error(`重置 up 失败：${up.text.slice(0, 400)}`)
    this.adopt(this.ui.doctor())
  }

  /** _feel.mjs 的版面检测（整页一次）。量具自己出错不算产品问题，记 null。 */
  safeFeel(name) {
    try { return this.read(feelExprCache.replace('"label":"fullcheck"', `"label":${JSON.stringify(name)}`)) } catch { return null }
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
    const risk = classifyRisk(item, borrowedInventoryRisks(inventory, (id) => this.byId.get(id)?.risk))
    const policy = riskPolicy(risk.risk, this.world, item)
    const sig = `${item.tag}|${item.role}|${label(item)}|${hookSig(item.data)}|${Math.round(item.x / 8)}|${Math.round(item.y / 8)}`
    const row = this.baseRow(screen, item, {
      reached: true, sig, risk: risk.risk, riskWhy: risk.why, disabled: Boolean(item.disabled), noName: iconOnlyWithoutName(item), title: item.title || '',
      parent: parent?.key ?? null, shellArea: item.y <= SHELL_TOP ? 'topbar' : item.x <= SHELL_RAIL ? 'rail' : null,
    })
    if (item.hidden) return { ...row, reached: false, unreached: 'snap 列出但看不见（透明 / visibility:hidden）' }
    if (item.offscreenX) return { ...row, reached: false, unreached: '被挡住（中心点在窗口外）' }
    if (!item.topmost) return { ...row, reached: false, unreached: '被挡住', coveredBy: item.coveredBy }
    if (!policy.click) return { ...row, clicked: false, skip: policy.reason, target: item.href || null }
    const dupOf = this.clickedSig.get(sig)
    if (dupOf && !parent) return { ...row, clicked: false, dupOf, skip: '同一控件已在别的屏点过' }

    const dir = path.join(this.itemsDir, safeName(screen.id))
    const stem = `${String(Date.now()).slice(-7)}-${safeName(label(item) || hookSig(item.data) || item.tag)}`
    const errOffset = fileSize(this.errorsLog)
    const netOffset = fileSize(this.networkLog)
    const timelineCollapsedBefore = this.generationTimelineCollapsed()
    try {
      this.ui.move(item.x, item.y)
      await sleep(450)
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
      const focusOnTarget = Boolean(afterDigest.active && focusReturned(afterDigest.active, item))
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
      // 弹层：开了就量它（出窗 / 版面检测）、收集里面的一层子项、按 Esc 看关不关、焦点回不回。
      if (popupOpened(idleB, afterDigest)) {
        const prior = new Set((idleB.layers ?? []).map((layer) => `${layer.role}:${layer.label}`))
        const fresh = (afterDigest.layers ?? []).filter((layer) => !prior.has(`${layer.role}:${layer.label}`))
        row.popup = { layers: fresh, outOfWindow: fresh.filter((layer) => layer.outOfWindow).map((layer) => `${layer.role}:${layer.label}`) }
        const feel = this.safeFeel(`${screen.id} > ${label(item)}`)
        if (feel?.findings) row.popup.feel = feel.findings.filter((finding) => fresh.some((layer) => finding.rects?.some((rect) => inside({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, layer.rect)))).map((finding) => ({ rule: finding.rule, text: finding.text?.map((t) => t.slice(0, 40)), detail: finding.detail ?? null }))
        if (!parent && fresh.length) {
          const inner = this.scan(`${item.key} > `)
          row.children = inner.items.filter((child) => child.topmost && fresh.some((layer) => inside(child, layer.rect))).map((child) => ({ key: child.key, label: label(child), tag: child.tag, role: child.role }))
        }
        this.ui.press('Escape')
        const afterEsc = this.digest()
        row.popup.escClosed = escClosed(idleB, afterEsc)
        row.popup.focusReturned = focusReturned(afterEsc.active, item)
        row.popup.focusAfterEsc = afterEsc.active ? `${afterEsc.active.tag}:${afterEsc.active.aria || afterEsc.active.text}`.slice(0, 60) : 'body'
        row.stale = diffDigest(current.digest, afterEsc).some((field) => field !== 'visibleCount')
      } else {
        row.stale = verdict.verdict === 'alive'
      }
      // 删除 / 覆盖类：点完按撤销，看能不能回到点前。先弹确认框、Esc 已经关掉的 = 取消了，没真删，不按撤销。
      if (risk.risk === 'destructive' && verdict.verdict === 'alive' && confirmDialogOpened(idleB, afterDigest) && row.popup?.escClosed) {
        row.undo = { skipped: '点了先弹确认框，Esc 关掉 = 取消，没真删' }
      } else if (risk.risk === 'destructive' && verdict.verdict === 'alive') {
        this.ui.press('Meta+z')
        const undo = this.digest()
        row.undo = { pressed: 'Meta+z', restored: undo.textHash === idleB.textHash && undo.where === idleB.where, whereAfterUndo: undo.where }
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

  async steps(featuresJson) {
    const file = path.join(this.out, 'steps.jsonl')
    if (this.o.fresh) fs.rmSync(file, { force: true })
    const done = new Set(readJsonl(file).map((row) => row.feature))
    const guideToScreen = new Map()
    for (const [name, feature] of Object.entries(FEATURES)) for (const id of feature.guide ?? []) if (!guideToScreen.has(id)) guideToScreen.set(id, { name, args: feature.guideArgs ?? [], id: [name, ...(feature.guideArgs ?? [])].join(':') })
    const wanted = featuresJson.filter((feature) => feature.level === '新手必会')
    for (const feature of wanted) {
      if (done.has(feature.id)) continue
      const screen = guideToScreen.get(feature.id)
      const row = { world: this.world, feature: feature.id, name: feature.name?.zh, prerequisites: feature.prerequisites, screen: screen?.id ?? null, steps: [], clicks: 0, t: new Date().toISOString() }
      if (!screen) {
        fs.appendFileSync(file, `${JSON.stringify({ ...row, walked: false, stuck: 0, why: '没有对到 goto 名字' })}\n`)
        continue
      }
      const dir = path.join(this.out, 'steps', safeName(feature.id))
      let base
      try { this.clearLeftovers(); base = await this.enterScreen(screen) } catch (error) { base = { goto: { ok: false, error: error.message } } }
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
      for (const [index, stepId] of feature.steps.entries()) {
        const entry = this.byId.get(stepId)
        const n = String(index + 1).padStart(2, '0')
        const step = { n: index + 1, id: stepId, name: entry?.name?.zh ?? null, kind: entry?.kind ?? null, risk: entry?.risk ?? null }
        const find = () => scan.items.find((item) => matchInventory(item, this.index).some(({ id }) => id === stepId))
        let target = find()
        if (!target && entry?.kind !== 'state' && index > 0) {
          // 上一步点完可能关了弹层 / 换了屏：像人一样重新走到这一屏再找一次（只重试一次）。
          try {
            const again = await this.enterScreen(screen)
            if (again.goto.ok) { scan = again.scan; target = find(); step.retried = true }
          } catch (error) { step.retryError = String(error.message).slice(0, 200) }
        }
        if (entry?.kind === 'state' && !target) {
          step.reached = true
          step.by = 'state（这一步是一屏状态，不是按钮）'
          step.shot = this.shotTo(dir, `${n}-${safeName(stepId)}`)
        } else if (!target) {
          step.reached = false
          step.why = entry?.world === 'connected' && this.world !== 'connected' ? '前置状态造不出（要已连接模型）' : 'snap 里没有'
          step.shot = this.shotTo(dir, `${n}-${safeName(stepId)}-missing`)
        } else {
          step.reached = true
          step.at = { x: target.x, y: target.y, rect: target.rect, label: label(target) }
          step.shot = this.shotTo(dir, `${n}-${safeName(stepId)}`)
          const risk = classifyRisk(target, [entry?.risk])
          const policy = riskPolicy(risk.risk, this.world, target)
          if (!target.topmost) step.why = `被挡住（${target.coveredBy}）`
          else if (!policy.click) step.why = policy.reason
          else if (entry?.kind !== 'input' && entry?.kind !== 'select' && entry?.kind !== 'state') {
            try {
              const click = this.ui.click(`xy:${target.x},${target.y}`)
              row.clicks += 1
              step.clicked = !click.error
              step.after = this.moveShot(click.shot, dir, `${n}-${safeName(stepId)}-after`)
              scan = this.scan(`${screen.id} | `)
            } catch (error) {
              if (error instanceof DriverDesync) this.restart(`steps ${feature.id}：${error.message}`)
              step.why = `点了出错：${String(error.message).slice(0, 200)}`
            }
          }
        }
        row.steps.push(step)
      }
      const firstMissing = row.steps.find((step) => !step.reached)
      Object.assign(row, { walked: !firstMissing, stuck: firstMissing ? firstMissing.n : null })
      fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
    }
  }
}

let feelExprCache = null

async function main() {
  const options = parseCli(process.argv.slice(2))
  feelExprCache = await feelExpr('fullcheck')
  const explorer = new Explorer(options)
  const doctor = explorer.ensureDriver()
  console.log(`驱动：${doctor.profile} · ${doctor.size} · where=${doctor.where} · out=${doctor.out}`)
  const screens = screensFor(options.features)
  const featuresJson = JSON.parse(fs.readFileSync(path.join(options['inventory-dir'], 'features.json'), 'utf8'))
  const list = Array.isArray(featuresJson) ? featuresJson : featuresJson.features
  const started = Date.now()
  try {
    if (options.mode === 'steps' || options.mode === 'both') await explorer.steps(list)
    if (options.mode === 'explore' || options.mode === 'both') await explorer.explore(screens)
  } finally {
    const runFile = path.join(explorer.out, `explore-run.${options.mode}.json`)
    fs.writeFileSync(runFile, JSON.stringify({ world: options.world, mode: options.mode, screens: screens.map((s) => s.id), ms: Date.now() - started, restarts: explorer.restarts, stuck: explorer.stuck, resets: explorer.resets, freshProjects: explorer.freshProjects }, null, 2))
    if (options.down) explorer.ui.down()
  }
  console.log(`完成：${options.world} · ${screens.length} 屏 · ${Math.round((Date.now() - started) / 1000)}s · 重启 ${explorer.restarts} 次 · 重置 ${explorer.resets.length} 次 · 换新项目 ${explorer.freshProjects.length} 次 · ${explorer.out}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.stack || error.message)
    process.exit(1)
  })
}
