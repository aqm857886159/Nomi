// Agent 形象走查（2026-10-27 拍板 docs/design/boards/2026-10-27-agent-persona/AgentPersona.board.json）。
// #1773（Option 2A D7 开合舞台移交）：顶栏入口保持 36×36 安静侧栏开关，收起时唯一 48px 六姿态活形象住在右下胶囊
// `[data-shell-agent-collapsed-capsule]`，打开时移交至面板头（38px）；由 shell-redesign.walk.mjs 在画布页、Nomi 收着时调用。
//
// 做三件事：
//   ① 六副长相（idle / running / needs-confirm / done / failed / unread）逐格量（真计算样式 / 盒子）并裁图；
//   ② 脸只是装饰：脸上任一点命中的仍是胶囊原生按钮（不吃指针），读屏 / 悬停那一句由按钮自己说（打开说明 · 状态 · 未读条数）；
//   ③ 动效纪律：空闲时形象上没有一直在跑的动画（眨眼除外）；减弱动效下形变硬切、不眨不跳，在跑那段弧静止留着。
import { expect, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { NOMI_ENTRY } from './_shell.mjs'

const CAPSULE = '[data-shell-agent-collapsed-capsule]'
/** 1 个形象单位（收起小方里的活形象是 28px 舞台 / 28 = 1）。 */
const U = 28 / 28

/** 收起胶囊与顶栏开关此刻的长相事实：盒子、圆角、底色、眼睛、笑弧、转弧、点、胶囊文案、命中、动画。 */
function readFace(win) {
  return win.evaluate(([capsuleSelector, entrySelector]) => {
    const capsule = document.querySelector(capsuleSelector)
    const entry = document.querySelector(entrySelector)
    if (!capsule || !entry) return null
    const face = capsule.querySelector('[data-nomi-agent-face]')
    const body = capsule.querySelector('[data-nomi-agent-body]')
    const eyes = [...capsule.querySelectorAll('[data-nomi-agent-eye]')]
    const smiles = [...capsule.querySelectorAll('[data-nomi-agent-smile]')]
    const smilePaths = capsule.querySelectorAll('[data-nomi-agent-smile] path').length
    const ring = capsule.querySelector('[data-nomi-entry-progress]')
    const poseDot = capsule.querySelector('[data-nomi-agent-dot]')?.getAttribute('data-nomi-agent-dot') ?? null
    const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
    const bgOfClass = (cls) => {
      const probe = document.createElement('span')
      probe.className = cls
      document.body.appendChild(probe)
      const resolved = getComputedStyle(probe).backgroundColor
      probe.remove()
      return resolved
    }
    const logoGround = bgOfClass('bg-[var(--nomi-logo-ground)]')
    const inkGround = bgOfClass('bg-nomi-ink')
    const bgGround = bgOfClass('bg-nomi-bg')
    const style = body ? getComputedStyle(body) : null
    const capsuleStyle = getComputedStyle(capsule)
    const hitAt = (el) => {
      const b = el.getBoundingClientRect()
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return Boolean(hit && capsule.contains(hit) && (!face || !face.contains(hit)))
    }
    const names = (el) => el ? el.getAnimations({ subtree: true }).map((animation) => animation.animationName ?? animation.transitionProperty ?? 'unknown') : []
    return {
      pose: face?.getAttribute('data-nomi-agent-face') ?? null,
      faceHidden: face ? face.closest('[aria-hidden="true"]') !== null : null,
      shape: entry.getAttribute('data-shape'),
      capsule: box(capsule),
      capsuleRadius: Number.parseFloat(capsuleStyle.borderTopLeftRadius),
      capsuleBg: capsuleStyle.backgroundColor,
      capsuleText: (capsule.textContent ?? '').trim(),
      capsuleCount: capsule.querySelector('[data-nomi-agent-count]')?.textContent ?? null,
      capsuleClipped: capsule.scrollWidth > capsule.clientWidth + 0.5,
      body: body ? box(body) : null,
      bodyRadius: style ? Number.parseFloat(style.borderTopLeftRadius) : null,
      bodyBg: style?.backgroundColor ?? null,
      bodyTransform: style?.transform ?? null,
      bodyDuration: style?.transitionDuration ?? null,
      bodyTransitionProperty: style?.transitionProperty ?? null,
      bodyEase: style?.transitionTimingFunction ?? null,
      ariaLabel: capsule.getAttribute('aria-label') ?? '',
      entryAriaLabel: entry.getAttribute('aria-label') ?? '',
      logoGround,
      inkGround,
      bgGround,
      eyes: eyes.map((eye) => ({ ...box(eye), ownHeight: Number.parseFloat(getComputedStyle(eye).height), opacity: Number(getComputedStyle(eye).opacity), bg: getComputedStyle(eye).backgroundColor })),
      smiles: smiles.map((smile) => Number(getComputedStyle(smile).opacity)),
      smilePaths,
      ring: ring ? { ...box(ring), animations: ring.getAnimations().length } : null,
      poseDot,
      unreadDot: poseDot === 'unread' && Boolean(entry.querySelector('[data-nomi-entry-dot="unread"]')),
      entryUnreadDot: Boolean(entry.querySelector('[data-nomi-entry-dot="unread"]')),
      capsuleUnreadDot: Boolean(capsule.querySelector('[data-nomi-agent-dot="unread"]')),
      dangerDot: poseDot === 'failed' && Boolean(entry.querySelector('[data-nomi-entry-dot="failed"]')),
      hits: [body, ...eyes, ...smiles, ring].filter(Boolean).every(hitAt),
      animations: names(face),
    }
  }, [CAPSULE, NOMI_ENTRY])
}

const near = (actual, wanted, slack, message) => expect(Math.abs(actual - wanted), `${message}（实测 ${actual?.toFixed?.(2)}，应约 ${wanted.toFixed(2)}）`).toBeLessThanOrEqual(slack)

/**
 * @param {import('playwright').Page} win
 * @param {{ locale: string, zh: boolean, scheme: 'light'|'dark', shotPath: (name: string) => string, setBadge: (status: string|null, pending: number, unread?: number) => Promise<unknown>, onShot?: (file: string) => void }} options
 */
export async function walkAgentPersona(win, { locale, zh, scheme, shotPath, setBadge, onShot = () => {} }) {
  const measures = {}
  const capsule = win.locator(CAPSULE)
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
  const idle = await pose('idle', 0, 0, 'idle', 'board:AgentPersona/state.idle')
  near(idle.body.w, 22 * U, 1, '空闲的形边长不对 · board:AgentPersona/persona.body')
  near(idle.bodyRadius / idle.body.w, 0.25, 0.02, '空闲的形圆角不是边长 25%（与 logo mark 同一比例） · board:AgentPersona/persona.body')
  expect(idle.bodyBg, '形底色不符（浅色 --nomi-logo-ground / 暗色 --nomi-ink） · board:AgentPersona/persona.body').toBe(scheme === 'dark' ? idle.inkGround : idle.logoGround)
  if (scheme === 'dark') {
    expect(idle.eyes[0].bg, '暗色下眼睛不是高对比深色（--nomi-bg） · board:AgentPersona/persona.on-dark').toBe(idle.bgGround)
  } else {
    expect(idle.bodyBg, '浅色下身体不是 --nomi-logo-ground · board:AgentPersona/persona.on-dark').toBe(idle.logoGround)
  }
  expect(idle.eyes.filter((eye) => eye.opacity > 0.9), '空闲时不是两只睁开的眼 · board:AgentPersona/persona.body').toHaveLength(2)
  // 眼睛比例（T1 细调，Obvious / Notion 的细长竖眼：宽 3.0、高 6.0、上沿 6.4、左沿 7.0 / 12.0，身体 22；按身体边长算）。
  near(idle.eyes[0].w / idle.body.w, 3.0 / 22, 0.02, '眼睛宽不是身体的 13.6% · board:AgentPersona/persona.body')
  near(idle.eyes[0].h / idle.body.h, 6.0 / 22, 0.02, '眼睛高不是身体的 27.3% · board:AgentPersona/persona.body')
  near((idle.eyes[0].y - idle.body.y) / idle.body.h, 6.4 / 22, 0.02, '眼睛上沿不在 29% · board:AgentPersona/persona.body')
  near((idle.eyes[0].x - idle.body.x) / idle.body.w, 7.0 / 22, 0.02, '左眼左沿不在 32% · board:AgentPersona/persona.body')
  near((idle.eyes[1].x - idle.body.x) / idle.body.w, 12.0 / 22, 0.02, '右眼左沿不在 54.5% · board:AgentPersona/persona.body')
  near(idle.eyes[0].h, 6.0 * U, 0.8, '空闲眼睛高度不对 · board:AgentPersona/state.idle')
  expect(idle.ring, '空闲时还挂着在跑的弧 · board:AgentPersona/state.idle').toBeNull()
  expect(idle.poseDot, '空闲时冒了点 · board:AgentPersona/state.idle').toBeNull()
  expect(idle.ariaLabel, '悬停 / 读屏那句丢了状态 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockIdle'))
  expect(idle.entryAriaLabel, '顶栏开关读屏那句与胶囊不一致 · board:AgentPersona/persona.tooltip').toBe(idle.ariaLabel)
  expect(idle.bodyDuration, '形变没走 morph token（550ms） · board:AgentPersona/motion.morph-token').toContain('0.55s')
  expect(idle.bodyEase, '形变缓动不是 morph token · board:AgentPersona/motion.morph-token').toContain('cubic-bezier(0.16, 1, 0.3, 1)')
  // 空闲时没有一直在跑的动画（眨眼是定时器加一次、眨完摘，可能恰好撞上，只放过它）。
  expect(idle.animations.filter((name) => name !== 'nomi-agent-blink'), '空闲时形象上还有动画在跑 · board:AgentPersona/state.idle').toEqual([])
  await crop('persona-idle')
  measures.idle = idle

  const running = await pose('running', 0, 0, 'running', 'board:AgentPersona/state.running')
  near(running.bodyRadius, running.body.w / 2, 0.8, '在跑时没变圆 · board:AgentPersona/state.running')
  expect(running.ring, '在跑时没有 accent 弧（data-nomi-entry-progress） · board:AgentPersona/state.running').not.toBeNull()
  expect(running.ring.animations, '在跑的弧没在转 · board:AgentPersona/state.running').toBeGreaterThan(0)
  expect(running.animations, '在跑时眼睛没扫 · board:AgentPersona/state.running').toContain('nomi-agent-scan')
  expect(running.ariaLabel, '在跑的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockRunning'))
  await crop('persona-running')
  measures.running = running

  // 等你确认（Option 2A v3）：NomiAgentFace needs-confirm 姿态（高耸警觉眼 + 右上 warning 点），胶囊呈 warning 浅底并写「等你确认 N」。
  const confirmStatusLabel = uiTextWith(locale, 'agentPanelV4.dockNeedsConfirm', { count: 2 })
  const confirm = await pose('needs-confirm', 2, 0, 'needs-confirm', 'board:AgentPersona/state.needs-confirm')
  expect(confirm.capsuleText, '右下入口里除了待确认数没有别的字（整句只在悬停 / 读屏） · board:AgentPersona/state.needs-confirm').toBe('2')
  expect(confirm.capsuleCount, '待确认数不在槽位角标里 · board:AgentPersona/state.needs-confirm').toBe('2')
  near(confirm.capsule.w, 36, 0.5, '右下入口不是 36 宽 · board:AgentPersona/state.needs-confirm')
  near(confirm.capsule.h, 36, 0.5, '右下入口不是 36 高 · board:AgentPersona/state.needs-confirm')
  expect(confirm.capsuleRadius, '右下入口不是圆角方（rounded-nomi） · board:AgentPersona/state.needs-confirm').toBeLessThan(18)
  expect(confirm.capsuleBg, '右下入口不是 warning 浅底 · board:AgentPersona/state.needs-confirm').not.toBe(idle.capsuleBg)
  near(confirm.eyes[0].h, 8.0 * U, 0.8, '等你确认时警觉眼高度不对 · board:AgentPersona/state.needs-confirm')
  expect(confirm.poseDot, '槽位里数字和点只能一个（数字时不画点） · board:AgentPersona/state.needs-confirm').toBeNull()
  expect(confirm.ariaLabel, '胶囊的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(confirmStatusLabel)
  await crop('persona-confirm')
  measures.confirm = confirm

  const done = await pose('done', 0, 0, 'done', 'board:AgentPersona/state.done')
  expect(done.eyes.every((eye) => eye.opacity < 0.1), '刚做完时圆眼没收起 · board:AgentPersona/state.done').toBe(true)
  expect(done.smiles.filter((opacity) => opacity > 0.9), '刚做完时没露出弧形笑眼 SVG · board:AgentPersona/state.done').toHaveLength(1)
  expect(done.smilePaths, '刚做完时不是两条弧形笑眼 path · board:AgentPersona/state.done').toBe(2)
  near(done.body.w, 25 * U, 1, '刚做完的形宽不对（25u） · board:AgentPersona/state.done')
  near(done.body.h, 20 * U, 1, '刚做完的形高不对（20u） · board:AgentPersona/state.done')
  expect(done.poseDot, '刚做完时没有 success 点 · board:AgentPersona/state.done').toBe('done')
  expect(done.ariaLabel, '刚做完的悬停 / 读屏那句不对 · board:AgentPersona/persona.tooltip').toContain(uiText(locale, 'agentPanelV4.dockDone'))
  await crop('persona-done')
  measures.done = done

  const failed = await pose('failed', 0, 2, 'failed', 'board:AgentPersona/state.failed')
  expect(failed.bodyTransform, '出错时没歪倒 · board:AgentPersona/state.failed').not.toBe('none')
  const tilt = failed.bodyTransform.match(/matrix\(([^,]+), ([^,]+)/)
  near(Math.atan2(Number(tilt?.[2]), Number(tilt?.[1])) * 180 / Math.PI, -9, 0.5, '出错时歪的角度不对 · board:AgentPersona/state.failed')
  near(failed.eyes[0].ownHeight, 1.6 * U, 0.3, '出错时眼睛没塌成一条 · board:AgentPersona/state.failed')
  expect(failed.dangerDot, '出错时没有 danger 点 · board:AgentPersona/state.failed').toBe(true)
  expect(failed.ariaLabel, '读屏读不出出错 · board:AgentPersona/state.failed').toContain(uiText(locale, 'agentPanelV4.dockFailed'))
  expect(failed.unreadDot, '出错时还叠了未读点（出错点占同一个角） · board:AgentPersona/variant.unread').toBe(false)
  await crop('persona-failed')
  measures.failed = failed

  const unread = await pose('idle', 0, 3, 'unread', 'board:AgentPersona/variant.unread')
  expect(unread.unreadDot, '有未读却没冒点 · board:AgentPersona/variant.unread').toBe(true)
  expect(unread.eyes[0].y - unread.body.y, '有未读时眼睛没往屏幕里看（相对身体抬一点） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[0].y - idle.body.y)
  expect(unread.eyes[0].x - unread.body.x, '有未读时眼睛没往屏幕里看（相对身体往左一点） · board:AgentPersona/variant.unread').toBeLessThan(idle.eyes[0].x - idle.body.x)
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
    const hardCut = reducedRunning.bodyTransitionProperty === 'none' || /^0s(, 0s)*$/.test(reducedRunning.bodyDuration ?? '')
    expect(hardCut, `减弱动效时形变不是硬切（transition-property ${reducedRunning.bodyTransitionProperty} / duration ${reducedRunning.bodyDuration}） · board:AgentPersona/motion.morph-token`).toBe(true)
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
