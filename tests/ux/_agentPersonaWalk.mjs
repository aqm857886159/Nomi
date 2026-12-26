// Agent 形象走查（2026-12-26 拍板 docs/design/boards/2026-12-26-brand-figure/BrandFigure.board.json）。
// 折纸小人（NomiAgentFigure）：顶栏入口保持 36×36 安静侧栏开关，收起时唯一探头档活形象（place="corner"）住在右下无框宿主
// `[data-shell-agent-collapsed-capsule]`，打开时移交至面板头（40px）；由 shell-redesign.walk.mjs 在画布页、Nomi 收着时调用。
//
// 做三件事：
//   ① 六副长相（idle / running / needs-confirm / done / failed / unread）逐格量（真计算样式 / 盒子 / SVG 属性）并裁图；
//   ② 形象只是装饰：任一点命中的仍是宿主原生按钮（不吃指针），读屏 / 悬停那一句由按钮自己说（打开说明 · 状态 · 未读条数）；
//   ③ 动效纪律：空闲时形象上没有一直在跑的动画（眨眼除外）；减弱动效下形变硬切、不眨不跳，在跑那段弧静止留着。
import { expect, expectAbsent, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { NOMI_ENTRY } from './_shell.mjs'

const CAPSULE = '[data-shell-agent-collapsed-capsule]'
/** 探头档基准几何（place="corner"，width = 52，头框 644，全身宽 674，探头基准高 670）。 */
const PEEK_SCALE = 52 / 644
const PEEK_W = 674 * PEEK_SCALE
const PEEK_BASE_H = 670 * PEEK_SCALE
const FIGURE_EYE_INK = '#26211d'

/** 收起宿主与顶栏开关此刻的长相事实：形象属性、底图、倾角容器、SVG 眼/笑弧/平杠、转弧、点、按钮命中、动画。 */
function readFace(win) {
  return win.evaluate(([capsuleSelector, entrySelector]) => {
    const capsule = document.querySelector(capsuleSelector)
    const entry = document.querySelector(entrySelector)
    if (!capsule || !entry) return null
    const face = capsule.querySelector('[data-nomi-agent-face]')
    const img = face?.querySelector('img') ?? null
    const tiltEl = img?.parentElement ?? null
    const eyes = [...capsule.querySelectorAll('[data-nomi-agent-eye]')]
    const smiles = [...capsule.querySelectorAll('[data-nomi-agent-smile]')]
    const smilePaths = capsule.querySelectorAll('[data-nomi-agent-smile] path').length
    const flat = [...capsule.querySelectorAll('[data-nomi-agent-flat]')]
    const flatPaths = capsule.querySelectorAll('[data-nomi-agent-flat] path').length
    const ring = capsule.querySelector('[data-nomi-entry-progress]')
    const poseDot = capsule.querySelector('[data-nomi-agent-dot]')?.getAttribute('data-nomi-agent-dot') ?? null
    const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
    const tiltStyle = tiltEl ? getComputedStyle(tiltEl) : null
    const capsuleStyle = getComputedStyle(capsule)
    const hitAt = (el) => {
      const b = el.getBoundingClientRect()
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return Boolean(hit && capsule.contains(hit) && (!face || !face.contains(hit)))
    }
    const names = (el) => el ? el.getAnimations({ subtree: true }).map((animation) => animation.animationName ?? animation.transitionProperty ?? 'unknown') : []
    return {
      pose: face?.getAttribute('data-nomi-agent-face') ?? null,
      figure: face?.getAttribute('data-nomi-agent-figure') ?? null,
      brandPlace: face?.getAttribute('data-nomi-brand-place') ?? null,
      board: face?.getAttribute('data-board') ?? null,
      faceHidden: face ? face.closest('[aria-hidden="true"]') !== null : null,
      face: face ? box(face) : null,
      imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      shape: entry.getAttribute('data-shape'),
      capsule: box(capsule),
      capsuleBg: capsuleStyle.backgroundColor,
      capsuleBorderWidth: Number.parseFloat(capsuleStyle.borderTopWidth),
      capsuleShadow: capsuleStyle.boxShadow,
      capsuleText: (capsule.textContent ?? '').trim(),
      capsuleCount: capsule.querySelector('[data-nomi-agent-count]')?.textContent ?? null,
      capsuleClipped: capsule.scrollWidth > capsule.clientWidth + 0.5,
      tiltTransform: tiltStyle?.transform ?? null,
      tiltDuration: tiltStyle?.transitionDuration ?? null,
      tiltTransitionProperty: tiltStyle?.transitionProperty ?? null,
      tiltEase: tiltStyle?.transitionTimingFunction ?? null,
      ariaLabel: capsule.getAttribute('aria-label') ?? '',
      entryAriaLabel: entry.getAttribute('aria-label') ?? '',
      eyes: eyes.map((eye) => ({
        ...box(eye),
        rx: Number(eye.getAttribute('rx')),
        ry: Number(eye.getAttribute('ry')),
        cx: Number(eye.getAttribute('cx')),
        cy: Number(eye.getAttribute('cy')),
        fill: eye.getAttribute('fill'),
      })),
      smiles: smiles.map((smile) => Number(getComputedStyle(smile).opacity)),
      smilePaths,
      flat: flat.map((node) => Number(getComputedStyle(node).opacity)),
      flatPaths,
      ring: ring ? { ...box(ring), animations: ring.getAnimations().length } : null,
      poseDot,
      unreadDot: poseDot === 'unread' && Boolean(entry.querySelector('[data-nomi-entry-dot="unread"]')),
      entryUnreadDot: Boolean(entry.querySelector('[data-nomi-entry-dot="unread"]')),
      capsuleUnreadDot: Boolean(capsule.querySelector('[data-nomi-agent-dot="unread"]')),
      dangerDot: poseDot === 'failed' && Boolean(entry.querySelector('[data-nomi-entry-dot="failed"]')),
      hits: [face, ...eyes, ...smiles, ...flat, ring].filter(Boolean).every(hitAt),
      animations: names(face),
    }
  }, [CAPSULE, NOMI_ENTRY])
}

const near = (actual, wanted, slack, message) => expect(Math.abs(actual - wanted), `${message}（实测 ${actual?.toFixed?.(2)}，应约 ${wanted.toFixed(2)}）`).toBeLessThanOrEqual(slack)
const angleOf = (transform) => {
  if (!transform || transform === 'none') return 0
  const m = transform.match(/matrix\(([^,]+), ([^,]+)/)
  return m ? Math.atan2(Number(m[2]), Number(m[1])) * 180 / Math.PI : Number.NaN
}

/**
 * @param {import('playwright').Page} win
 * @param {{ locale: string, zh: boolean, shotPath: (name: string) => string, setBadge: (status: string|null, pending: number, unread?: number) => Promise<unknown>, onShot?: (file: string) => void }} options
 */
export async function walkAgentPersona(win, { locale, zh, shotPath, setBadge, onShot = () => {} }) {
  const measures = {}
  const capsule = win.locator(CAPSULE)
  const smilePathLoc = capsule.locator('[data-nomi-agent-smile] path')
  const flatPathLoc = capsule.locator('[data-nomi-agent-flat] path')
  const crop = async (name) => {
    const b = await capsule.boundingBox()
    if (!b) throw new Error(`裁 ${name} 时右下收起胶囊不在`)
    const pad = 16
    const file = shotPath(name)
    const x = Math.max(0, b.x - pad)
    const y = Math.max(0, b.y - pad)
    const vw = await win.evaluate(() => window.innerWidth)
    const vh = await win.evaluate(() => window.innerHeight)
    await screenshotSettled(win, { path: file, clip: { x, y, width: Math.min(vw - x, b.width + pad * 2), height: Math.min(vh - y, b.height + pad * 2) } })
    onShot(file)
    return file
  }
  const settle = () => win.waitForTimeout(900) // 形变 550ms + 轻跳 700ms 的大头，截图再由 screenshotSettled 等安定
  const pose = async (status, pending, unread, wantedPose, assertion) => {
    await setBadge(status, pending, unread)
    await expect(capsule.locator(`[data-nomi-agent-face="${wantedPose}"]`), `收起胶囊没换成「${wantedPose}」的长相 · ${assertion}`).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await settle()
    const facts = await readFace(win)
    expect(facts.faceHidden, `脸不是装饰（读屏会读到） · ${assertion}`).toBe(true)
    expect(facts.hits, `脸上某一块挡住了胶囊原生按钮的命中（装饰必须不吃指针） · board:AgentPersona/persona.body`).toBe(true)
    return facts
  }

  await win.mouse.move(8, 400)

  // ── ① 六副长相 ──
  const idle = await pose('idle', 0, 0, 'idle', 'board:BrandFigure/figure.peek')
  expect(idle.figure, '右下入口不是 peek 探头档 · board:BrandFigure/figure.peek').toBe('peek')
  expect(idle.brandPlace, '右下入口不是登记的 corner 位置 · board:BrandFigure/figure.peek').toBe('corner')
  expect(idle.board, '右下入口缺少 data-board="figure.peek" · board:BrandFigure/figure.peek').toBe('figure.peek')
  expect(idle.imgLoaded, '探头档底图没加载成功 · board:BrandFigure/figure.peek').toBe(true)
  expect(idle.capsuleBg, '无外框宿主不是透明底 · board:BrandFigure/figure.peek').toBe('rgba(0, 0, 0, 0)')
  expect(idle.capsuleBorderWidth, '无外框宿主不应有边框 · board:BrandFigure/figure.peek').toBe(0)
  expect(idle.capsuleShadow, '无外框宿主不应有外阴影 · board:BrandFigure/figure.peek').toBe('none')
  near(idle.face.w, PEEK_W, 1, '空闲探头宽不对 · board:BrandFigure/figure.peek')
  near(idle.face.h, PEEK_BASE_H, 1, '空闲探头高不对 · board:BrandFigure/figure.peek')
  near(angleOf(idle.tiltTransform), 0, 0.5, '空闲时不应倾斜 · board:AgentPersona/state.idle')
  expect(idle.eyes, '空闲时不是两只 SVG 椭圆眼 · board:BrandFigure/figure.peek').toHaveLength(2)
  expect(idle.eyes.every((eye) => eye.fill === FIGURE_EYE_INK), '空闲眼睛颜色不对 · board:BrandFigure/figure.peek').toBe(true)
  expect([idle.eyes[0].rx, idle.eyes[0].ry, idle.eyes[0].cx, idle.eyes[0].cy], '左眼 SVG 几何不对 · board:BrandFigure/figure.peek').toEqual([43, 48, 618, 372])
  expect([idle.eyes[1].rx, idle.eyes[1].ry, idle.eyes[1].cx, idle.eyes[1].cy], '右眼 SVG 几何不对 · board:BrandFigure/figure.peek').toEqual([41, 46, 818, 333])
  expect(idle.ring, '空闲时还挂着在跑的弧 · board:AgentPersona/state.idle').toBeNull()
  expect(idle.poseDot, '空闲时冒了点 · board:AgentPersona/state.idle').toBeNull()
  expect(idle.ariaLabel, '悬停 / 读屏那句丢了状态 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockIdle'))
  expect(idle.entryAriaLabel, '顶栏开关读屏那句与宿主不一致 · board:AgentPersona/persona.tooltip').toBe(idle.ariaLabel)
  expect(idle.tiltDuration, '形变没走 morph token（550ms） · board:AgentPersona/motion.morph-token').toContain('0.55s')
  expect(idle.tiltEase, '形变缓动不是 morph token · board:AgentPersona/motion.morph-token').toContain('cubic-bezier(0.16, 1, 0.3, 1)')
  // 空闲时没有一直在跑的动画（眨眼是定时器加一次、眨完摘，可能恰好撞上，只放过它）。
  expect(idle.animations.filter((name) => name !== 'nomi-agent-blink'), '空闲时形象上还有动画在跑 · board:AgentPersona/state.idle').toEqual([])
  await crop('persona-idle')
  measures.idle = idle

  const running = await pose('running', 0, 0, 'running', 'board:AgentPersona/state.running')
  near(angleOf(running.tiltTransform), -2, 0.5, '在跑时倾角不是 -2° · board:AgentPersona/state.running')
  near(running.face.h, PEEK_BASE_H - 3, 1, '在跑时探头高度偏移不对（-3） · board:AgentPersona/state.running')
  expect(running.eyes, '在跑时不是两只 SVG 椭圆眼 · board:AgentPersona/state.running').toHaveLength(2)
  expect(running.ring, '在跑时没有 accent 弧（data-nomi-entry-progress） · board:AgentPersona/state.running').not.toBeNull()
  expect(running.ring.animations, '在跑的弧没在转 · board:AgentPersona/state.running').toBeGreaterThan(0)
  expect(running.animations, '在跑时眼睛没扫 · board:AgentPersona/state.running').toContain('nomi-agent-scan')
  expect(running.ariaLabel, '在跑的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockRunning'))
  await crop('persona-running')
  measures.running = running

  // 等你确认：NomiAgentFigure needs-confirm 姿态（站高 +9、放大警觉眼 ry 52/50），透明无外框宿主，数字在右上槽位。
  const confirmStatusLabel = uiTextWith(locale, 'agentPanelV4.dockNeedsConfirm', { count: 2 })
  const confirm = await pose('needs-confirm', 2, 0, 'needs-confirm', 'board:AgentPersona/state.needs-confirm')
  expect(confirm.capsuleText, '右下入口里除了待确认数没有别的字（整句只在悬停 / 读屏） · board:AgentPersona/state.needs-confirm').toBe('2')
  expect(confirm.capsuleCount, '待确认数不在槽位角标里 · board:AgentPersona/state.needs-confirm').toBe('2')
  expect(confirm.capsule.w, '右下热区宽不足 54 · board:AgentPersona/state.needs-confirm').toBeGreaterThanOrEqual(54)
  expect(confirm.capsule.h, '右下热区高不足 44 · board:AgentPersona/state.needs-confirm').toBeGreaterThanOrEqual(44)
  expect(confirm.capsuleBg, '无外框宿主不是透明底 · board:AgentPersona/state.needs-confirm').toBe('rgba(0, 0, 0, 0)')
  near(confirm.face.h, PEEK_BASE_H + 9, 1, '等你确认时探头高度偏移不对（+9） · board:AgentPersona/state.needs-confirm')
  expect(confirm.eyes, '等你确认时不是两只 SVG 椭圆眼 · board:AgentPersona/state.needs-confirm').toHaveLength(2)
  expect(confirm.eyes.map((eye) => eye.ry), '等你确认时警觉眼 ry 不对（52 / 50） · board:AgentPersona/state.needs-confirm').toEqual([52, 50])
  expect(confirm.poseDot, '槽位里数字和点只能一个（数字时不画点） · board:AgentPersona/state.needs-confirm').toBeNull()
  expect(confirm.ariaLabel, '宿主的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(confirmStatusLabel)
  await crop('persona-confirm')
  measures.confirm = confirm

  const done = await pose('done', 0, 0, 'done', 'board:AgentPersona/state.done')
  expect(done.eyes, '刚做完时圆眼没收起 · board:AgentPersona/state.done').toHaveLength(0)
  expect(done.smiles.filter((opacity) => opacity > 0.9), '刚做完时没露出弧形笑眼 SVG · board:AgentPersona/state.done').toHaveLength(1)
  expect(done.smilePaths, '刚做完时不是两条弧形笑眼 path · board:AgentPersona/state.done').toBe(2)
  const smileProof = await proveProbe(smilePathLoc, '刚做完时笑弧 path 会出现')
  near(done.face.h, PEEK_BASE_H + 5, 1, '刚做完时探头高度偏移不对（+5） · board:AgentPersona/state.done')
  expect(done.poseDot, '刚做完时没有 success 点 · board:AgentPersona/state.done').toBe('done')
  expect(done.ariaLabel, '刚做完的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockDone'))
  await crop('persona-done')
  measures.done = done

  const failed = await pose('failed', 0, 2, 'failed', 'board:AgentPersona/state.failed')
  expect(failed.tiltTransform, '出错时没歪倒 · board:AgentPersona/state.failed').not.toBe('none')
  near(angleOf(failed.tiltTransform), 6, 0.5, '出错时歪的角度不对（+6°） · board:AgentPersona/state.failed')
  expect(failed.eyes, '出错时圆眼没收起 · board:AgentPersona/state.failed').toHaveLength(0)
  expect(failed.flat.filter((opacity) => opacity > 0.9), '出错时没露出 flat 平杠 SVG · board:AgentPersona/state.failed').toHaveLength(1)
  expect(failed.flatPaths, '出错时不是两条平杠 path · board:AgentPersona/state.failed').toBe(2)
  const flatProof = await proveProbe(flatPathLoc, '出错时平杠 path 会出现')
  near(failed.face.h, PEEK_BASE_H - 17, 1, '出错时探头高度偏移不对（-17） · board:AgentPersona/state.failed')
  expect(failed.capsule.h, '出错缩低时按钮热区高不足 44 · board:AgentPersona/state.failed').toBeGreaterThanOrEqual(44)
  expect(failed.dangerDot, '出错时没有 danger 点 · board:AgentPersona/state.failed').toBe(true)
  expect(failed.ariaLabel, '读屏读不出出错 · board:AgentPersona/state.failed').toContain(uiText(locale, 'agentPanelV4.dockFailed'))
  expect(failed.unreadDot, '出错时还叠了未读点（出错点占同一个角） · board:AgentPersona/variant.unread').toBe(false)
  await crop('persona-failed')
  measures.failed = failed

  // 用上面已证活的探针（done 笑弧 / failed 平杠），切回空闲确认两种 SVG path 持续不存在。
  await setBadge('idle', 0, 0)
  await expect(capsule.locator('[data-nomi-agent-face="idle"]'), '收起胶囊没切回「idle」的长相 · board:AgentPersona/state.idle').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
  await expectAbsent(smilePathLoc, { provenBy: smileProof, message: '空闲时不应有笑弧 · board:AgentPersona/state.idle' })
  await expectAbsent(flatPathLoc, { provenBy: flatProof, message: '空闲时不应有平杠 · board:AgentPersona/state.idle' })

  const unread = await pose('idle', 0, 3, 'unread', 'board:AgentPersona/variant.unread')
  expect(unread.unreadDot, '有未读却没冒点 · board:AgentPersona/variant.unread').toBe(true)
  near(unread.face.h, PEEK_BASE_H + 2, 1, '有未读时探头高度偏移不对（+2） · board:AgentPersona/variant.unread')
  expect(unread.eyes, '有未读时不是两只 SVG 椭圆眼 · board:AgentPersona/variant.unread').toHaveLength(2)
  expect(unread.eyes[0].cy, '有未读时左眼没往上移（cy -22） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[0].cy)
  expect(unread.eyes[0].cx, '有未读时左眼没往左移（cx -22） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[0].cx)
  expect(unread.eyes[1].cy, '有未读时右眼没往上移（cy -22） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[1].cy)
  expect(unread.eyes[1].cx, '有未读时右眼没往左移（cx -22） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[1].cx)
  expect(unread.ariaLabel, '悬停 / 读屏那句没说有几条新消息 · board:AgentPersona/variant.unread').toMatch(zh ? /3 条新消息/ : /New messages: 3/)
  await crop('persona-unread')
  const runningUnread = await pose('running', 0, 1, 'running', 'board:AgentPersona/variant.unread')
  // 规则（D-1216-running-unread-no-dot）：在跑时又来未读，顶栏和右下都不另挂蓝点，未读只在悬停整句和读屏里；跑完由完成 / 待确认接手挂点。
  expect(runningUnread.entryUnreadDot, '在跑时来了未读，顶栏入口却挂了未读点（在跑不挂未读点，点只由姿态定） · board:AgentPersona/variant.unread').toBe(false)
  expect(runningUnread.capsuleUnreadDot, '在跑时来了未读，右下入口却挂了未读点（在跑不挂未读点，点只由姿态定） · board:AgentPersona/variant.unread').toBe(false)
  expect(runningUnread.ariaLabel, '在跑时的未读没写进悬停 / 读屏整句 · board:AgentPersona/variant.unread').toMatch(zh ? /1 条新消息/ : /New messages: 1/)
  await crop('persona-running-unread')
  measures.unread = unread

  // ── ② 减弱动效 ──
  await win.emulateMedia({ reducedMotion: 'reduce' })
  try {
    const reducedRunning = await pose('running', 0, 0, 'running', 'board:AgentPersona/state.running')
    expect(reducedRunning.ring, '减弱动效时在跑那段弧不见了（应静止留着） · board:AgentPersona/state.running').not.toBeNull()
    expect(reducedRunning.ring.animations, '减弱动效时弧还在转 · board:AgentPersona/state.running').toBe(0)
    expect(reducedRunning.animations, '减弱动效时形象上还有动画 · board:AgentPersona/motion.morph-token').toEqual([])
    // 硬切 = 没有过渡：要么不过渡任何属性（transition-property: none），要么时长全是 0。
    const hardCut = reducedRunning.tiltTransitionProperty === 'none' || /^0s(, 0s)*$/.test(reducedRunning.tiltDuration ?? '')
    expect(hardCut, `减弱动效时形变不是硬切（transition-property ${reducedRunning.tiltTransitionProperty} / duration ${reducedRunning.tiltDuration}） · board:AgentPersona/motion.morph-token`).toBe(true)
    await crop('persona-reduced-running')
    const reducedDone = await pose('done', 0, 0, 'done', 'board:AgentPersona/state.done')
    expect(reducedDone.animations, '减弱动效时刚做完还在跳 · board:AgentPersona/state.done').toEqual([])
    measures.reduced = { running: reducedRunning, done: reducedDone }
  } finally {
    await win.emulateMedia({ reducedMotion: null })
    await setBadge('idle', 0, 0)
  }
  return measures
}
