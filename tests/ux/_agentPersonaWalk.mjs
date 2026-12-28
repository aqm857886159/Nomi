// 右下角的纸人（BrandFigure 板 figure.peek）：shell-redesign.walk 和 nomi-corner-entry.walk 在画布页、助手收着时都调这一份。
// 量四件事：六副长相各露多少、脸朝左；旁边那句话只在做事和等你时有；它只是装饰，点到的永远是按钮；换完姿势一帧都不再画。
// 大小照 src/design/brandPlaces.mts 算，这里不另写一份数字。
import { expect, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { NOMI_ENTRY } from './_shell.mjs'
import { resolveBrandFigureSize } from '../../src/design/brandPlaces.mts'

const CAPSULE = '[data-shell-agent-collapsed-capsule]'
/** 姿势 → 眼睛画成哪一种。 */
const EYES = { idle: 'dot', unread: 'dot', running: 'squint', 'needs-confirm': 'big', done: 'arc', failed: 'bar' }

function readFigure(win) {
  return win.evaluate(([capsuleSelector, entrySelector]) => {
    const capsule = document.querySelector(capsuleSelector)
    const face = capsule?.querySelector('[data-nomi-agent-face]')
    if (!face) return null
    const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom } }
    const eyes = [...face.querySelectorAll('[data-nomi-agent-eye]')].map((eye) => ({ kind: eye.dataset.nomiAgentEye, ...box(eye) }))
    const b = box(face)
    const hit = document.elementFromPoint(b.x + b.w / 2, b.y + b.h * 0.7)
    const image = face.querySelector('img')
    return {
      pose: face.dataset.nomiAgentFace, face: b, capsule: box(capsule), eyes,
      loaded: Boolean(image?.complete && image.naturalWidth > 0),
      says: capsule.querySelector('[data-shell-agent-says]')?.textContent ?? null,
      text: (capsule.textContent ?? '').trim(),
      hidden: face.closest('[aria-hidden="true"]') !== null,
      hitsButton: Boolean(hit && capsule.contains(hit) && !face.contains(hit)),
      animations: face.getAnimations({ subtree: true }).length,
      alert: Boolean(face.querySelector('[data-nomi-agent-alert]')),
      label: capsule.getAttribute('aria-label') ?? '',
      entryLabel: document.querySelector(entrySelector)?.getAttribute('aria-label') ?? '',
      background: getComputedStyle(capsule).backgroundColor,
    }
  }, [CAPSULE, NOMI_ENTRY])
}

/**
 * @param {import('playwright').Page} win
 * @param {{ locale: string, zh: boolean, shotPath: (name: string) => string, setBadge: (status: string|null, pending: number, unread?: number) => Promise<unknown>, onShot?: (file: string) => void }} options
 */
export async function walkAgentPersona(win, { locale, zh, shotPath, setBadge, onShot = () => {} }) {
  const measures = {}
  const capsule = win.locator(CAPSULE)
  const crop = async (name) => {
    const b = await capsule.boundingBox()
    if (!b) throw new Error(`裁 ${name} 时右下的纸人不在`)
    const file = shotPath(name)
    const x = Math.max(0, b.x - 24)
    const y = Math.max(0, b.y - 24)
    await screenshotSettled(win, { path: file, clip: { x, y, width: b.x + b.width - x, height: b.y + b.height - y } })
    onShot(file)
  }
  const cases = [
    ['idle', ['idle', 0, 0], null, 'dockIdle'],
    ['unread', ['idle', 0, 3], null, 'dockIdle'],
    ['running', ['running', 0, 0], 'dockRunning', 'dockRunning'],
    ['needs-confirm', ['needs-confirm', 2, 0], 'dockNeedsConfirm', 'dockNeedsConfirm'],
    ['done', ['done', 0, 0], null, 'dockDone'],
    ['failed', ['failed', 0, 2], null, 'dockFailed'],
  ]
  const phrase = (key) => key === 'dockNeedsConfirm' ? uiTextWith(locale, `agentPanelV4.${key}`, { count: 2 }) : uiText(locale, `agentPanelV4.${key}`)
  await win.mouse.move(8, 400)
  for (const [pose, badge, says, status] of cases) {
    await setBadge(...badge)
    await expect(capsule.locator(`[data-nomi-agent-face="${pose}"]`), `纸人没换成「${pose}」`).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(600) // 站起来 360ms
    const facts = await readFigure(win)
    const size = resolveBrandFigureSize('corner', pose)
    expect(facts.loaded, `${pose}：纸人的图没加载出来`).toBe(true)
    expect(Math.abs(facts.face.w - size.width), `${pose}：宽 ${facts.face.w}，应为 ${size.width}`).toBeLessThanOrEqual(1)
    expect(Math.abs(facts.face.h - size.height), `${pose}：露出 ${facts.face.h}，应为 ${size.height}`).toBeLessThanOrEqual(1)
    expect(facts.eyes.map((eye) => eye.kind), `${pose}：眼睛不对`).toEqual([EYES[pose], EYES[pose]])
    // 原图朝右；站在右边要看左，两只眼的中点就在头的左半边。
    expect((facts.eyes[0].x + facts.eyes[1].right) / 2, `${pose}：脸没朝左`).toBeLessThan(facts.face.x + facts.face.w / 2)
    expect(facts.says, `${pose}：旁边那句话不对`).toBe(says ? phrase(says) : null)
    expect(facts.text, `${pose}：那句话以外还有字`).toBe(says ? phrase(says) : '')
    expect(facts.alert, `${pose}：红「!」只在没成时有`).toBe(pose === 'failed')
    expect(facts.hidden, `${pose}：读屏会读到装饰`).toBe(true)
    expect(facts.hitsButton, `${pose}：纸人挡住了按钮`).toBe(true)
    expect(facts.animations, `${pose}：换完姿势还在动`).toBe(0)
    expect(facts.background, `${pose}：纸人外面套了底色`).toBe('rgba(0, 0, 0, 0)')
    expect(facts.label, `${pose}：悬停 / 读屏那句没说状态`).toContain(phrase(status))
    expect(facts.label, `${pose}：和顶栏开关说的不是同一句`).toBe(facts.entryLabel)
    if (pose === 'unread') expect(facts.label, '没说有几条新消息').toMatch(zh ? /3 条新消息/ : /New messages: 3/)
    await crop(`persona-${pose}`)
    measures[pose] = facts
  }
  await win.emulateMedia({ reducedMotion: 'reduce' })
  try {
    await setBadge('idle', 0, 0)
    await expect(capsule.locator('[data-nomi-agent-face="idle"]')).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    expect((await readFigure(win)).animations, '减弱动效时换姿势还在过渡').toBe(0)
  } finally {
    await win.emulateMedia({ reducedMotion: null })
  }
  return measures
}
