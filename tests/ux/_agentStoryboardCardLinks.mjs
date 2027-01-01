// Task-specific assertions for #631/#502. The app's saved identities and actual clicked locations are the facts.
import assert from 'node:assert/strict'
import { require as tsxRequire } from 'tsx/cjs/api'
import { budget } from '../../evals/agent-editing/budget.mjs'
import { answerRehearsalChat } from './agent-runtime-fixture.mjs'
import { DEFAULT_PAID_BRAIN } from './_paidRun.mjs'

const { findInternalId } = tsxRequire('../../electron/shared/redaction/internalId.ts', import.meta.url)
export const ASK = '清晨，林薇推开旧书店的门，在书架间找到一封信，走到窗边阅读，最后把信放在木桌上。请起草4镜的图片分镜方案，先别生成。'
export const IMAGE = { vendorKey: 'apimart', modelKey: 'gpt-image-2' }
export const BRAIN = DEFAULT_PAID_BRAIN
export const MODEL = { provider: BRAIN.vendorKey, modelKey: BRAIN.modelKey, maxOutputTokens: 4096, replyTimeoutMs: 180_000 }
export const PRICE_KEY = `${MODEL.provider}/${MODEL.modelKey}`
export const newLedger = () => budget('full', '0.15', '0.45')
export const newTrial = () => ({ spent: 0, usage: [], finishReasons: [], reads: [], badCacheCounts: 0, held: 0 })
const titled = text => String(text ?? '').trim().replace(/\s+/g, ' ')

export function assertCards(nodes, links) {
  assert.equal(nodes.length, 6, 'Expected exactly six actual cards in a new project')
  assert.equal(new Set(nodes.map(node => node.id)).size, 6, 'Actual cards must have distinct node IDs')
  const anchors = nodes.filter(node => node.role === 'anchor')
  const shots = nodes.filter(node => node.role === 'shot')
  assert.equal(anchors.length, 2, 'Expected exactly two reference anchors')
  assert.equal(shots.length, 4, 'Expected exactly four storyboard shots')
  assert.ok(shots.every(shot => shot.kind === 'image'), 'All four shots must be image drafts')
  assert.ok(nodes.every(node => node.shotId && node.title && !node.hasResult), 'All six cards must be named, draft-only and have a real production binding')
  assert.equal(new Set(nodes.map(node => `${node.runId}/${node.shotId}`)).size, 6, 'Duplicate production card')
  assert.equal(links.length, 6, 'The assistant reply must provide exactly six clickable card links')
  assert.equal(new Set(links.map(link => link.id)).size, 6, 'Reply repeats a card')
  for (const link of links) {
    const node = nodes.find(candidate => candidate.id === link.id)
    assert.ok(node, 'Reply links to a node outside the six saved cards')
    assert.ok(!link.disabled, `Disabled link: ${link.label}`)
    assert.equal(titled(link.label), titled(node.title), 'Reply link label does not identify the actual card title')
  }
}

const genericCardWords = /^(?:这(?:张|些)卡片?|(?:对应|相应|各个|下方|上方|上述|以下|每张|任意)?的?(?:镜头|参考|分镜|标签|链接|卡片|卡)(?:卡|链接|标签)?|(?:the |each |any |corresponding )?(?:shot|card|link|reference)s?)$/i
export function namedButtonMentions(text, visibleNames, cardLabels = []) {
  const names = [...new Set([...visibleNames, ...cardLabels].map(titled).filter(Boolean))].sort((a, b) => b.length - a.length)
  const mentions = []
  const add = candidate => {
    const name = titled(candidate).replace(/(?:按钮|button)$/i, '').trim()
    if (name && !genericCardWords.test(name)) mentions.push(name)
  }
  const instructions = [...text.matchAll(/(?:点击|点按|点开|点一下|选择|按下|\b(?:click|press|select|choose)\b)/gi)]
  for (const [index, match] of instructions.entries()) {
    // Stop at the next action or punctuation so a real button cannot mask a second invented one.
    const tail = text.slice(match.index + match[0].length, instructions[index + 1]?.index).trim()
    const quoted = /^[「“"『]([^」”"』\n]+)[」”"』]/.exec(tail)
    if (quoted) { add(quoted[1]); continue }
    const phrase = titled(tail.split(/[\n，。；、,.!?;]/)[0]).replace(/^(?:the\s+)?/i, '').trim()
    const named = phrase.split(/(?:按钮|button|即可|就能|可查看|可以|后|来|\s+to\s+|\s+and\s+|\s+then\s+|[（(])/i)[0].trim()
    const known = names.find(name => titled(name) === named)
    add(known ?? named)
  }
  // A stated button label is still a claim even if there is no instruction to click it.
  for (const match of text.matchAll(/[「“"『'‘]([^」”"』'’\n]+)[」”"』'’]\s*(?:的\s*)?(?:按钮|button)/gi)) add(match[1])
  for (const match of text.matchAll(/(?:按钮\s*(?:名为|叫作?|标为|显示为)|\bbutton\s+(?:named|called|labelled|labeled|marked))\s*[「“"『'‘]([^」”"』'’\n]+)[」”"』'’]/gi)) add(match[1])
  return [...new Set(mentions)].map(name => ({ name, exists: names.includes(name) }))
}

export function assertReply(text, visibleNames, nodes, links) {
  assert.ok(text.trim(), 'No assistant reply')
  assert.ok(!findInternalId(text) && !/\b(?:anchor|shot)-\d+\b|\b(?:nodeId|shotId|operationId|jobId)\s*=/i.test(text), 'Visible reply contains an internal ID')
  assertCards(nodes, links)
  const mentions = namedButtonMentions(text, visibleNames, links.map(link => link.label))
  assert.deepEqual(mentions.filter(mention => !mention.exists).map(mention => mention.name), [], 'Reply mentions a button that is not present')
  return mentions
}

export function assertClicked(nodes, clicked) {
  assert.deepEqual(new Set(clicked.map(link => link.id)), new Set(nodes.map(node => node.id)), 'Did not click every actual saved card')
  assert.equal(clicked.length, 6, 'Not all six links clicked exactly once')
  assert.ok(clicked.every(link => link.location?.located && link.location.inside && Math.abs(link.location.x - link.location.stageCenterX) <= 4 && Math.abs(link.location.y - link.location.stageCenterY) <= 4), 'Click did not bring its actual card to the centre')
}

export function stageRoundCount(value, mode) {
  if (mode === 'paid') assert.match(value ?? '', /^[12]$/, 'Paid runs require explicit --rounds 1 for a new stage, then --rounds 2 on that same ledger')
  else assert.match(value ?? '3', /^[123]$/, 'Only 1–3 rehearsal rounds allowed')
  return Number(value ?? 3)
}

export function selectStageLedger(saved, { mode, date, rounds, ledgerPath }) {
  if (mode === 'paid') {
    if (!saved) assert.equal(rounds, 1, 'A new paid ledger authorizes the first round only')
    else assert.ok(rounds === 2 && Array.isArray(saved.rounds) && saved.rounds.length === 1, 'The next two paid rounds require exactly one previously completed round on this ledger')
  }
  assert.ok(typeof ledgerPath === 'string' && ledgerPath, 'A persistent stage ledger path is required')
  if (!saved) return newLedger()
  const ledger = validatePriorLedger(saved, { mode, date, rounds })
  assert.equal(saved.ledgerPath, ledgerPath, 'Continuation must use the same stage ledger path')
  return ledger
}

export function validatePriorLedger(saved, { mode, date, rounds }) {
  assert.equal(saved.mode, mode, 'Ledger mode differs')
  assert.equal(saved.date, date, 'Ledger is not dated today')
  assert.equal(saved.state, 'complete', 'Previous invocation failed or did not finish; inspect its reserved amount before any new authorization')
  assert.ok(Array.isArray(saved.rounds) && saved.rounds.length > 0 && saved.rounds.length + rounds <= 3, 'A stage can contain at most three rounds')
  assert.ok(saved.rounds.every((round, index) => round.round === index + 1 && typeof round.projectId === 'string' && round.projectId.startsWith('project-') && round.passed === true && Number.isSafeInteger(round.spent) && round.spent > 0 && round.spent <= 150000 && Number.isSafeInteger(round.held) && round.held >= round.spent && round.held <= 150000 && Number.isSafeInteger(round.requests) && round.requests > 0), 'Malformed prior ledger')
  assert.equal(new Set(saved.rounds.map(round => round.projectId)).size, saved.rounds.length, 'Stage repeats a project')
  const spent = saved.rounds.reduce((sum, round) => sum + round.spent, 0)
  const calls = saved.rounds.reduce((sum, round) => sum + round.requests, 0)
  assert.equal(saved.spent, spent)
  assert.equal(saved.calls, calls)
  assert.ok(saved.active === null && Number.isSafeInteger(saved.held) && saved.held >= spent && saved.held <= 450000 && spent <= 450000, 'Stage budget or completed state is invalid')
  return { ...newLedger(), spent, calls }
}

// This local stand-in deliberately returns old-style draft addresses. It uses the real successful tool receipts
// to name each card, so stale fixture IDs or a missing card fail the same assertions as a real assistant.
const titles = ['林薇', '旧书店', '推门', '发现信件', '窗边读信', '放下信件']
const phrases = ['晨光从门缝照进来。', '她从书架间抽出一封信。', '窗边的光落在信纸上。', '她把信轻轻放在木桌上。']
const image = `${IMAGE.modelKey}@${IMAGE.vendorKey}`
export function standInReply(fitView) {
  return answerRehearsalChat('card-links-rehearsal', BRAIN.modelKey, body => {
    const results = (body.messages ?? []).filter(message => message.role === 'tool')
      .map(message => Array.isArray(message.content) ? message.content.map(part => part.text).join('\n') : message.content)
    const args = { model: image, aspectRatio: '16:9' }
    if (!results.length) return { type: 'tool', id: 'cards', name: 'add_anchors', args: { ...args, anchors: [
      { kind: 'character', title: titles[0], prompt: '林薇，白衬衫，浅米色针织开衫' },
      { kind: 'scene', title: titles[1], prompt: '清晨，木质书架，老窗，木桌，暖光' },
    ] } }
    const keys = [...new Set(results.flatMap(result => [...result.matchAll(/^- (?:Shot|Anchor)\b.*?\(shotId=([^,)]+)/gm)].map(match => match[1])))]
    if (results.length === 1 && keys.length === 2) {
      const operationId = /operationId=([^\s,)]+)/.exec(results[0])?.[1]
      assert.ok(operationId, 'Missing actual draft operation handle')
      return { type: 'tool', id: 'shots', name: 'add_shots', args: { ...args, operationId, media: 'image', shots: phrases.map((prompt, index) => ({
        title: titles[index + 2], prompt: '林薇，旧书店。' + prompt, anchorIds: index === 3 ? keys.slice(1) : keys,
      })) } }
    }
    assert.equal(keys.length, 6, 'Stand-in cannot name all six real cards')
    const link = index => `[${titles[index]}](nomi:canvas/${keys[index]})`
    return { type: 'text', text: `已起草 4 镜图片分镜，还没生成。\n\n参考卡 ${link(0)} ${link(1)}\n\n${phrases.map((phrase, index) => `${link(index + 2)} ${phrase}`).join('\n\n')}\n\n点击「${fitView}」可查看完整分镜。` }
  })
}
