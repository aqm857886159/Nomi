// Same isolated project, three fresh processes. The old executable is the verified
// 0.25.1 payload, not a second NSIS installation. Only the text provider is simulated.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from '../../ux/agent-runtime-fixture.mjs'
import { ASSISTANT_MESSAGE, COMPOSER_INPUT, COMPOSER_MODEL, CREATION_PANEL, USER_BUBBLE,
  chooseAssistantModel, recorded, sendCreation, waitForV4TurnIdle } from '../../ux/agent-runtime-walk-support.mjs'
import { expect } from '../../ux/_assert.mjs'
import { ensureAgentPanelOpen, showCreationDocument, switchWorkspace } from '../../ux/_shell.mjs'

const turns = [
  ['记下场景：雨后的站台。', '记住了，雨后的站台。'],
  ['刚才的场景在哪里？', '刚才的场景在站台。'],
]
const stages = ['origin', 'edit', 'return']

// Only inspect the synthetic project's transcript. Never write or repair it.
// Read both legacy nomi.input and the new Pi custom_message form.
function transcript(root, checkedFile, sha, count) {
  assert.equal(fs.realpathSync(root), root)
  const files = []
  for (const child of fs.readdirSync(root, { withFileTypes: true })) {
    if (!child.isDirectory()) continue
    const dir = path.join(root, child.name)
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.endsWith('.jsonl')) files.push(checkedFile(path.join(dir, entry.name)))
    }
  }
  assert.equal(files.length, 1, 'expected one persisted conversation')
  const raw = fs.readFileSync(files[0])
  const [header, ...rows] = raw.toString('utf8').trim().split(/\r?\n/).flatMap(line => [JSON.parse(line)].flat())
  assert.equal(header.type, 'session')
  assert(header.id && typeof header.id === 'string')
  const messages = rows.flatMap(row => {
    if (row.type === 'custom_message' && row.customType === 'nomi.input') return [[row.id, 'user', row.content]]
    if (row.type !== 'message') return []
    const { role, content } = row.message
    if (role === 'nomi.input') return [[row.id, 'user', content]]
    if (role !== 'assistant') return []
    const text = typeof content === 'string' ? content : content.filter(p => p.type === 'text').map(p => p.text).join('')
    return [[row.id, role, text.trim()]]
  })
  assert.deepEqual(messages.map(m => m.slice(1)), turns.slice(0, count).flatMap(([q,a]) => [['user',q],['assistant',a]]))
  const ids = messages.map(m => m[0])
  assert(ids.every(id => typeof id === 'string' && id.length) && new Set(ids).size === ids.length)
  return { file: files[0], session: sha(header.id), ids, bytes: sha(raw) }
}

async function checkConversation(panel, count, timeout) {
  const expected = turns.slice(0, count).flatMap(([question, answer]) => [['user', question], ['assistant', answer]])
  const blocks = panel.locator(USER_BUBBLE + ':visible,' + ASSISTANT_MESSAGE + ':visible')
  await expect.poll(async () => blocks.evaluateAll((items, required) => {
    const rows = items.map(item => [item.dataset.v4Block, item.innerText])
    return rows.length === required.length && required.every(([role, text], i) =>
      rows[i][0] === role && rows[i][1].includes(text))
  }, expected), { timeout }).toBe(true)
}

export async function proveConversation({ repo, world, folder, checkedFile, sha, exercise, snap, step, proof, checkpoint, timeout }) {
  const root = path.join(folder, '.nomi', 'agent-sessions')
  assert(!fs.existsSync(root), 'expected a new project without seeded conversation history')
  const fixture = await createAgentRuntimeFixture({
    rootDir: repo, settingsDir: world.settingsDir, locale: 'zh-CN', generationProvider: 'loopback', seedApimartKey: false,
  })
  const disallowed = ['images','videos','speeches','transcriptions','uploads','unexpected']
  const counts = () => Object.fromEntries(['requests', ...disallowed,
    'modelListProbes','balanceProbes','accountBalanceProbes'].map(k => [k, fixture[k].length]))
  const checkProtocol = count => {
    proof.protocol = counts()
    assert.equal(proof.protocol.requests, count)
    for (const kind of disallowed) assert.equal(proof.protocol[kind], 0, kind)
    fixture.assertClean()
  }
  let prior
  try {
    assert.match(fixture.baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
    for (const [index, stage] of stages.entries()) {
      const label = ['chat-legacy','chat-upgrade','chat-reopen'][index]
      const count = Math.min(index + 1, 2)
      await exercise(label, async win => {
        const row = proof.windows.at(-1)
        step('chat-panel')
        await switchWorkspace(win, 'creation')
        await win.locator('[data-creation-editor="true"]:visible,[data-storyboard-plan-footer="true"]:visible').first().waitFor({ timeout })
        await showCreationDocument(win)
        await ensureAgentPanelOpen(win, '打开旧项目的助手', { timeout })
        const panel = win.locator(CREATION_PANEL)
        await expect(panel.locator(COMPOSER_INPUT)).toBeVisible({ timeout })
        if (prior) {
          step('chat-previous-messages')
          await checkConversation(panel, index, timeout)
          row.before = index * 2
        }
        assert.equal(fixture.requests.length, index)
        if (index < turns.length) {
          step('chat-model')
          await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CREATION_PANEL)
          await expect.poll(async () => {
            const shown = await panel.locator(COMPOSER_MODEL).getAttribute('aria-label')
            return shown === FIXTURE_TEXT_MODEL_LABEL || Boolean(shown?.startsWith(FIXTURE_TEXT_MODEL_LABEL + ' · '))
          }, { timeout }).toBe(true)
          await expect(panel.locator(COMPOSER_INPUT)).toBeEditable({ timeout })
          const [question, answer] = turns[index]
          const call = fixture.expectText({ label, match: body => flattenRequestText(body).includes(question), reply: { type:'text', text:answer } })
          step('chat-send')
          await sendCreation(win, question)
          step('chat-request')
          const request = await recorded(call.received, label)
          assert(['/v1/chat/completions','/v1/responses'].includes(request.path))
          assert.equal(request.body.model, FIXTURE_TEXT_MODEL)
          const input = request.body.messages ?? request.body.input
          assert(Array.isArray(input))
          const sent = input.filter(m => m.role === 'user' || m.role === 'assistant')
          const required = index ? [...turns[0], question] : [question]
          const tail = sent.slice(-required.length)
          assert.deepEqual(tail.map(m => m.role), index ? ['user','assistant','user'] : ['user'])
          assert(required.every((text, i) => flattenRequestText({messages:[tail[i]]}).includes(text)))
          row.request = { ordinal:index+1, priorMessages:required.length-1, model:FIXTURE_TEXT_MODEL, prompt:question }
          step('chat-reply')
          const settledBy = panel.locator(ASSISTANT_MESSAGE).filter({ hasText:answer })
          await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy, doneTimeout: timeout })
          row.reply = answer
        }
        step('chat-visible-order')
        await checkConversation(panel, count, timeout)
        row.orderedMessages = count * 2
        row.screenshot = await snap(win, label)
      }, stage)
      step('chat-disk-after-exit')
      const row = proof.windows.at(-1)
      const saved = transcript(root, checkedFile, sha, count)
      if (prior) {
        assert.equal(saved.file, prior.file)
        assert.equal(saved.session, prior.session)
        assert.deepEqual(saved.ids.slice(0, prior.ids.length), prior.ids)
      }
      row.transcript = { sessionSha256:saved.session, fileSha256:saved.bytes, messages:saved.ids.length,
        messageIdsSha256:sha(JSON.stringify(saved.ids)), retained:prior?.ids.length ?? 0 }
      prior = saved
      checkProtocol(count)
      checkpoint()
    }
  } finally {
    await fixture.close()
    proof.protocol = counts()
  }
  assert.deepEqual(proof.windows.map(r => r.version), ['0.25.1','0.25.2','0.25.2'])
  checkProtocol(2)
  proof.passed = true
  checkpoint()
}
