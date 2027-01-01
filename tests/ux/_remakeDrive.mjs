// 「照着一条片子拍」交给真模型走的时候，谁来点头：它停在哪，就照一个放心的人那样答一次，每一停先截图、记下卡上写的字，再点。
// 和 `agent-remake-from-film.walk.mjs` 的差别：那条里助手每一步说什么是写好的，这里不知道它下一步会停在哪，所以只认界面上等着他的是什么。
// 花钱有硬上限：整条约价（拆解表表底那一行）加上助手已经花掉的，超过上限就停在卡上不按；价读不出来也不按。
// 只走到报价为止（`stopBeforeSpend`）：第一张要出图 / 出片的卡或报价框一露面就截图、记下卡上和表底写的价，一下都不按。
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, waitForVisualQuiescence } from './_assert.mjs'
import { refuseCommandCard } from './_commandCard.mjs'
import { canvasNodes, lookAtTable, printedPrices } from './_remakeFilm.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, INTERVENTION_CONFIRM, sendCanvas,
} from './agent-runtime-walk-support.mjs'

const QUOTE = '[data-spend-confirm-dialog]'
const FILM_CARD = `${CANVAS_PANEL} [data-v4-block="remake-film"]`
/** 价目页写的：1 美元 = 10 积分。 */
const CREDITS_PER_USD = 10
const wait = (win, ms) => win.waitForTimeout(ms)
const plain = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()
/** 头一个价（合计写在最前），只认 APIMart 的积分；没写价、写的是别的单位，都是 null。 */
const firstCredits = async (scope) => {
  const [price] = await printedPrices(scope)
  return price?.unit === 'credits' && Number.isFinite(price.amount) ? price.amount : null
}

/** 它停下来等的是什么。一直在做事就一直等，等到 `stopTimeout`。 */
async function nextStop(win, stopTimeout, overspent) {
  const quote = win.locator(QUOTE)
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`).first()
  const running = win.locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"]`).first()
  const deadline = Date.now() + stopTimeout
  let quietFor = 0
  while (Date.now() < deadline) {
    if (await quote.isVisible()) return { kind: 'quote', at: quote }
    if (overspent()) return { kind: 'over-the-cap' }
    if (await card.isVisible()) return { kind: await card.getAttribute('data-kind') ?? 'card', at: card }
    // 两步之间会有一瞬间既不在跑也没有卡：连着三次都闲着，才算它说完了。
    quietFor = await running.isVisible() ? 0 : quietFor + 1
    if (quietFor >= 3) return { kind: 'idle' }
    await wait(win, 1_000)
  }
  return { kind: 'too-long' }
}

/**
 * 反问卡一次只亮一题（别的题也在版面里，只是看不见）：一题一题答亮着的那一题。有选项点第一个，没选项的把
 * `answers` 里下一句打进去。回每题答了什么；要打字而手里没有话可回，回 null（不替他编答案）。
 */
async function answerAsk(card, answers) {
  const active = card.locator('[data-ask-question][data-active="true"]')
  const place = async () => (await active.count() ? active.getAttribute('data-ask-question', { timeout: 500 }).catch(() => null) : null)
  const replied = []
  for (let at = await place(); at !== null; at = await place()) {
    const option = active.locator('[data-v4-control="question-option"]').first()
    if (await option.count()) {
      replied.push(plain(await option.innerText()))
      const multi = await option.locator('input[type="checkbox"]').count() > 0
      await clickOrFail(option, '选第一个')
      // 单选点了自己翻到下一题；多选要按「继续」。
      if (multi) await clickOrFail(card.locator('[data-v4-control="ask-continue"]'), '答完这一题')
    } else {
      const words = answers.shift()
      if (!words) return null
      await active.locator('[data-v4-control="question-answer"]').first().fill(words)
      await clickOrFail(card.locator('[data-v4-control="ask-continue"]'), '答完这一题')
      replied.push(words)
    }
    await expect.poll(place, { message: '答过的题翻过去了', timeout: DEFAULT_TIMEOUT_MS }).not.toBe(at)
  }
  return replied
}

/** 整条约多少（积分）：拆解表表底那一行的头一个数。还没有新稿、或表里写不出价，都是 null。 */
async function wholeFilmCredits(win, projectId) {
  const tableNode = (await canvasNodes(win, projectId)).find((node) => node.kind === 'shot_table')
  if (!tableNode) return null
  const line = (await lookAtTable(win, tableNode.id)).locator('[data-testid="remade-cost"]')
  // 价是现问的：给它一会儿，问不出来就是没有。
  await expect(line).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS }).catch(() => undefined)
  if (!await line.isVisible()) return null
  const credits = await firstCredits(line)
  return credits === null ? null : { credits, words: plain(await line.innerText()) }
}

/**
 * 陪它走到成片。回 `{ ended, steps }`：`ended` 是 `film`（对话里有「片子好了」那张卡）或停下来的原因。
 * `brainUsd()` 报助手到这会儿自己花了多少；`replies` 是它停下来等人说话时依次回的几句；`answers` 是反问里没选项的题
 * 依次打进去的话。要跑电脑命令的卡一律取消、记一步（`_commandCard.mjs`）。
 * `stopBeforeSpend` 时第一张花钱的卡就是终点（`ended: 'stopped-before-spend'`）。每一步记着从他发话起第几秒。
 */
export async function driveRemake(win, { projectId, snap, capUsd, brainUsd = () => 0, replies = [], answers = [], stopTimeout, maxStops = 16, stopBeforeSpend = false }) {
  const steps = []
  const began = Date.now()
  const said = [...replies]
  const typed = [...answers]
  /** 已经点过头的那些，整条一共约多少（美元）。 */
  let agreed = 0
  const spentSoFar = () => agreed + brainUsd()
  const note = async (kind, words) => {
    await waitForVisualQuiescence(win).catch(() => undefined)
    const shot = await snap(`${String(steps.length + 1).padStart(2, '0')}-${kind}`)
    const step = { kind, at: Math.round((Date.now() - began) / 1000), words: plain(words).slice(0, 600), shot }
    steps.push(step)
    console.log(`[照着拍] ${steps.length}. ${kind}：${step.words.slice(0, 160)}`)
    return step
  }
  for (let stop = 0; stop < maxStops; stop += 1) {
    const { kind, at } = await nextStop(win, stopTimeout, () => spentSoFar() > capUsd)
    if (kind === 'too-long' || kind === 'over-the-cap') { await note(kind, `到这会儿约花了 ${spentSoFar().toFixed(4)} 美元`); return { ended: kind, steps } }
    if (kind === 'idle') {
      const film = win.locator(FILM_CARD).last()
      if (await film.isVisible().catch(() => false)) { await note('film', await film.innerText()); return { ended: 'film', steps } }
      const last = win.locator(`${CANVAS_PANEL} [data-v4-block="assistant"]`).last()
      const step = await note('waits-for-him', await last.innerText().catch(() => ''))
      const reply = said.shift()
      if (!reply) return { ended: 'stopped-talking', steps }
      step.replied = reply
      await sendCanvas(win, reply)
      await wait(win, 2_000)
      continue
    }
    const words = await at.innerText()
    if (kind === 'question') {
      const step = await note(kind, words)
      step.replied = await answerAsk(at, typed)
      if (!step.replied) return { ended: 'asked-for-words', steps }
      await wait(win, 2_000)
      continue
    }
    if (await at.locator('[data-v4-command-text="true"]').count()) {
      const step = await note('command-refused', words)
      step.command = await refuseCommandCard(at)
      await wait(win, 2_000)
      continue
    }
    const confirm = kind === 'quote' ? at.locator('[data-spend-confirm-action="confirm"]') : at.locator(INTERVENTION_CONFIRM)
    const step = await note(kind, words)
    step.button = plain(await confirm.innerText())
    if (stopBeforeSpend && (kind === 'quote' || kind === 'spend')) {
      step.whole = (await wholeFilmCredits(win, projectId))?.words ?? null
      step.brainUsd = Number(brainUsd().toFixed(4))
      step.notPressed = true
      return { ended: 'stopped-before-spend', steps }
    }
    if (kind === 'quote') {
      step.credits = await firstCredits(at)
      if (step.credits === null) return { ended: 'quote-without-a-price', steps }
    }
    if (kind === 'spend') {
      const whole = await wholeFilmCredits(win, projectId)
      step.whole = whole?.words ?? null
      step.brainUsd = Number(brainUsd().toFixed(4))
      // 先出图、后写镜的走法也认：这一下只出图，按每张 2 美分的高估记，不等整条的价。
      const pictures = /图/.test(step.button) ? Number(/\d+/.exec(step.button)?.[0] ?? 1) : 0
      if (!whole && !pictures) return { ended: 'no-price-for-the-whole-film', steps }
      const films = whole ? whole.credits / CREDITS_PER_USD : pictures * 0.02
      step.usd = Number((films + step.brainUsd).toFixed(4))
      step.shotWithTable = await snap(`${String(steps.length).padStart(2, '0')}-spend-with-table`)
      if (step.usd > capUsd) return { ended: `over-the-cap: ${step.usd} > ${capUsd}`, steps }
      agreed = films
    }
    await clickOrFail(confirm, `${kind}：点头`, { noWaitAfter: true })
    await expect(confirm, '点完那张卡就收走').toBeHidden({ timeout: DEFAULT_TIMEOUT_MS }).catch(() => undefined)
    await wait(win, 2_000)
  }
  return { ended: 'too-many-stops', steps }
}
