// Offline only. Read a private export from the metered host, in memory. No key,
// replay of network calls or use of the installed Nomi profile.
import fs from 'node:fs'
import path from 'node:path'
import { require as load } from 'tsx/cjs/api'
import { laneMessageText, readLaneTranscripts } from '../../tests/ux/agent-lane-observer.mjs'
import { allowedReads, classifyPaidRequest } from './chat.mjs'
import { normalizeUsage } from './budget.mjs'
import { meteredModel, digest, photoPrompts, photoSample, prompts, transportOf } from './short-film-metrics.mjs'

const { APIMART_VENDOR_SEED } = load('../../electron/catalog/apimartVendor.ts', import.meta.url)
const { parseNomiLocalAssetUrl } = load('../../src/media/nomiLocalAssetUrl.ts', import.meta.url)

export function turnTimes(events, photo = false) {
  if (events.some(e => e.type === 'background')) throw Error('Background or unfocused window during turn')
  const at = type => {
    const rows = events.filter(e => e.type === type)
    if (rows.length !== 1 || !Number.isFinite(rows[0].at) || rows[0].at < 0) throw Error('Missing or duplicate event ' + type)
    return rows[0].at
  }
  const sentAt = at('send'), endedAt = at('idle'), savedAt = at(photo ? 'observed-end' : 'saved')
  const optional = type => events.some(e => e.type === type) ? at(type) : null
  const firstVisibleAt = photo ? optional('visible-text') : at('visible-text')
  const firstCardAt = photo ? optional('visible-card') : null
  if (sentAt > endedAt || endedAt > savedAt ||
    [firstVisibleAt, firstCardAt].some(n => n !== null && (n < sentAt || n > endedAt)) ||
    events.some(e => e.type === 'tool-end' && (!Number.isFinite(e.at) || e.at < sentAt || e.at > endedAt))) throw Error('Invalid event order')
  return { sentAt, firstVisibleAt, endedAt, savedAt, ...(photo ? { firstCardAt } : {}) }
}

// Same chargeable entry types as laneTrace. A summary without usage marks a
// boundary only. Never manufacture a matching assistant for a summary.
export function joinReceipts(entries, bodies) {
  let compacted = false
  const requests = []
  for (const entry of entries) {
    const summary = entry.type === 'compaction' || entry.type === 'branch_summary'
    if (summary && !entry.usage) { compacted = true; continue }
    if (!summary && (entry.type !== 'message' || entry.message.role !== 'assistant')) continue
    if (['error', 'aborted'].includes(entry.message?.stopReason)) throw Error('Failed assistant turn')
    const body = bodies[requests.length]
    if (!body || body.truncated) throw Error('Missing or truncated request body')
    requests.push(summary ? { body, summary: { type: entry.type, usage: entry.usage } }
      : { body, assistant: entry.message, afterCompaction: compacted })
    compacted = summary
  }
  if (!requests.length || requests.length !== bodies.length) throw Error('Request/receipt count mismatch, check retries and compaction')
  return requests
}

export function recordedBodies(entries) {
  return entries.filter(entry => entry.kind === 'allowed-request' &&
    classifyPaidRequest(new URL(entry.url).pathname, entry.method, { modelKey: meteredModel })).map(entry => {
    if (entry.body?.truncated || !entry.body?.text) throw Error('Missing or truncated request body, use the full in-memory wire capture')
    try { return JSON.parse(entry.body.text) } catch { throw Error('Invalid request body') }
  })
}

const local = (base, name) => {
  const dir = fs.realpathSync(base), file = fs.realpathSync(path.resolve(dir, name))
  const rel = path.relative(dir, file)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('File outside export')
  return file
}
const fingerprint = (root, file) => digest(fs.readFileSync(local(root, file)))
function read(root, file) {
  try {
    const text = fs.readFileSync(local(root, file), 'utf8')
    return file.endsWith('.jsonl') ? text.trim().split(/\r?\n/).map(line => JSON.parse(line)) : JSON.parse(text)
  } catch { throw Error('Incomplete local export: ' + file) }
}

function sessionTurns(dir) {
  // The shared reader skips linked children. Resolve both possible junction roots first.
  local(dir, '.nomi')
  local(dir, '.nomi/agent-sessions')
  const sessions = readLaneTranscripts(dir)
  if (sessions.length !== 1) throw Error('Expected one fresh pi session per project')
  return splitSession(sessions[0], prompts)
}

function splitSession(transcript, script) {
  // The live reader ignores an unfinished final write. An archive must be complete.
  const { entries, sessionId, bytes } = transcript
  if (typeof sessionId !== 'string' || !sessionId) throw Error('Missing pi session')
  if (!bytes.endsWith('\n')) throw Error('Incomplete session archive, missing final newline')
  for (const entry of entries) {
    if (entry.type !== 'custom' || entry.customType !== 'nomi.ui.trace') continue
    const trace = entry.data
    if (trace?.status !== 'completed' || trace.error || trace.stopped || trace.pricing === 'unpriced') throw Error('Incomplete or unpriced lane trace')
  }
  const indexes = entries.flatMap((e, i) => e.type === 'message' && ['nomi.input', 'user'].includes(e.message.role) ? [i] : [])
  if (indexes.length !== script.length || indexes.some((n, i) => laneMessageText(entries[n].message) !== script[i]) ||
      entries.slice(0, indexes[0]).some(e => e.type === 'message' || e.usage)) throw Error('Wrong prompt order or prior session history')
  return { session: digest(sessionId), turns: indexes.map((start, i) => entries.slice(start, indexes[i + 1])) }
}

// The Mac walk exports paid.readAllowedRequests() as one JSON array. It contains
// no successful streaming responses. Use the logged URL, body and dispatch time
// as-is, and only pair them with the pi messages for the same recorded turn.
function guardRows(entries, times) {
  const result = [], indexes = times.map(() => 0)
  for (const entry of entries) {
    const url = new URL(entry.url)
    if (entry.method === 'GET' && allowedReads.includes(url.pathname)) continue
    if (entry.kind !== 'allowed-request') throw Error('Unexpected response or failed request in guard log')
    const route = classifyPaidRequest(url.pathname, entry.method, { modelKey: meteredModel })
    if (!route || url.origin !== APIMART_VENDOR_SEED.baseUrl) throw Error('Unexpected provider or model POST')
    const startedAt = typeof entry.at === 'string' ? Date.parse(entry.at) : NaN
    const turn = times.findIndex(t => t.sentAt <= startedAt && startedAt <= t.savedAt)
    if (turn < 0 || startedAt < result.at(-1)?.startedAt) throw Error('Guard POST outside turn or out of order')
    result.push({ ...entry, turn: turn + 1, index: indexes[turn]++, startedAt, protocol: route.protocol,
      model: meteredModel, provider: 'apimart' })
  }
  return result
}

function pair(entries, wires, times, guard) {
  const bodies = wires.map((wire, index) => {
    if (wire.index !== index || wire.model !== meteredModel || wire.provider !== 'apimart') throw Error('Unexpected model or request order')
    if (wire.truncated) throw Error('Truncated request body')
    if (wire.kind === 'allowed-request') return recordedBodies([wire])[0]
    try { return JSON.parse(wire.requestBody) } catch { throw Error('Missing full POST body') }
  })
  const requests = joinReceipts(entries, bodies)
  const first = requests.findIndex(request => !request.summary)
  for (const [i, request] of requests.entries()) {
    const wire = wires[i], native = wire.protocol === 'gemini'
    let endedAt = wire.endedAt
    if (guard) {
      const m = request.assistant
      if (m && (!Number.isFinite(m.durationMs) || m.durationMs < 0 || !(m.timestamp >= times.sentAt && m.timestamp <= wire.startedAt))) {
        throw Error('Missing pi duration or inconsistent start time')
      }
      // pi measures dialogue from its own start, not from the later guard log.
      // A summary has a charge but no equivalent response timer.
      endedAt = m ? m.timestamp + m.durationMs : null
    }
    if (!Number.isFinite(wire.startedAt) || wire.startedAt < times.sentAt || wire.startedAt > times.savedAt ||
        (!(guard && request.summary) && (!Number.isFinite(endedAt) || wire.startedAt > endedAt || endedAt > times.savedAt)) ||
        (i && wire.startedAt < wires[i - 1].startedAt)) throw Error('Request outside turn')
    if (i === first && times.firstCardAt != null && wire.startedAt > times.firstCardAt) throw Error('Card predates dialogue')
    if (i === first && times.firstVisibleAt !== null && wire.startedAt > times.firstVisibleAt) throw Error('First visible text predates dialogue')
    if (!request.summary && endedAt > times.endedAt) throw Error('Dialogue ended after idle')
    if ((native && !Array.isArray(request.body.contents)) ||
        (!native && (wire.protocol !== 'openai' || request.body.model !== meteredModel || !Array.isArray(request.body.messages ?? request.body.input))) ||
        (wire.responseModel !== undefined && wire.responseModel !== meteredModel)) throw Error('Wrong protocol or response model')
    request.protocol = wire.protocol
    request.startedAt = wire.startedAt
    request.endedAt = endedAt
    if (guard) {
      request.piOnly = true
      continue
    }
    const raw = native ? wire.usageMetadata : wire.usage
    const counts = normalizeUsage(wire.protocol, raw)
    request.providerTotal = raw.cost
    const usage = (request.summary ?? request.assistant).usage
    const hit = native ? raw.cachedContentTokenCount : raw.prompt_tokens_details?.cached_tokens ?? raw.prompt_cache_hit_tokens ?? raw.cached_tokens
    request.cacheReported = hit != null
    if (counts.badCache || counts.prompt !== usage.input + usage.cacheRead + usage.cacheWrite ||
        counts.completion !== usage.output || (request.cacheReported && counts.cached !== usage.cacheRead)) {
      throw Error('Wire and pi usage mismatch')
    }
  }
  return requests
}

// Input is a single isolated walk's transcript and its existing in-memory wire
// rows. No transport, archive writer, approval, media generation or budget here.
function photoUpload(body, row, arm, first, opening) {
  let imageBytes = 0, openingImageBytes = 0, openingData = null
  const partsOf = message => {
    if (!Array.isArray(message.parts)) throw Error('Expected native Gemini parts')
    return message.parts
  }
  function count(part) {
    if (part.fileData || part.file_data || part.image_url || part.inline_data || part.function_response) {
      throw Error('Unsupported image representation')
    }
    if (!Object.hasOwn(part, 'inlineData')) return null
    const { mimeType, data } = part.inlineData ?? {}
    if (typeof mimeType !== 'string' || !mimeType.startsWith('image/') || typeof data !== 'string' || !data) throw Error('Expected inline image')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.toString('base64') !== data) throw Error('Incomplete inline image')
    imageBytes += bytes.length
    return { data, bytes: bytes.length }
  }
  for (const message of body.contents) {
    const parts = partsOf(message)
    const text = message.role === 'user' ? parts.map(p => p.text).join('') : ''
    for (const part of parts) {
      const direct = count(part)
      if (part.functionResponse?.parts) for (const child of partsOf(part.functionResponse)) count(child)
      if (!direct) continue
      if (photoPrompts.some((prompt, i) => i > 0 && text.includes(prompt))) throw Error('Unexpected attached image in follow-up')
      if (!text.includes(photoPrompts[0])) continue
      if (openingData || arm === 'text') throw Error('Wrong number of opening photos')
      openingData = direct.data
      openingImageBytes = direct.bytes
    }
  }
  if (first && arm === 'photo' && !openingData) throw Error('Missing photo on first request')
  if (first && arm === 'text' && imageBytes) throw Error('Unexpected image in control')
  return { openingData, numbers: { requestBytes: Buffer.byteLength(row.requestBody, 'utf8'), imageBytes, openingImageBytes,
    sameOpeningImage: arm === 'text' || first ? null : openingData !== null && openingData === opening } }
}

const validPhotoTurn = turn => Number.isInteger(turn) && turn >= 1 && turn <= photoPrompts.length

export function photoTrial({ arm, events, wire, transcript }) {
  const via = transportOf(wire)
  if (!['photo', 'text'].includes(arm) || !via || !wire.length) throw Error('Missing photo arm or transport')
  if ([...events, ...wire].some(r => !validPhotoTurn(r.turn))) throw Error('Unassigned photo turn')
  for (const [i, row] of wire.entries()) {
    if (row.kind !== undefined || row.bodySource !== 'raw-utf8' || row.redacted !== false || row.truncated !== false ||
        typeof row.requestBody !== 'string' || !row.requestBody.isWellFormed() || row.protocol !== 'gemini') throw Error('Need complete original Gemini wire')
    if (i && (row.turn < wire[i - 1].turn || row.startedAt < wire[i - 1].endedAt)) throw Error('Ambiguous request order')
  }
  const session = splitSession(transcript, photoPrompts)
  let opening
  const turns = photoPrompts.map((prompt, i) => {
    const times = turnTimes(events.filter(r => r.turn === i + 1), true)
    const rows = wire.filter(r => r.turn === i + 1)
    const requests = pair(session.turns[i], rows, times, false)
    for (const [j, request] of requests.entries()) {
      const first = i === 0 && j === 0
      const result = photoUpload(request.body, rows[j], arm, first, opening)
      if (first) opening = result.openingData
      request.upload = result.numbers
    }
    return { prompt, ...times, requests }
  })
  const result = photoSample({ turns, session: session.session })
  // No image hash, dynamic key, raw text or individual before/after hashes in breaks.
  return { ...result, arm, via, mode: via === 'rehearsal-vendor' ? 'rehearsal' : 'unverified-import',
    breaks: result.breaks.map(({ request, afterCompaction, field, char }) => ({ request, afterCompaction, field, char })) }
}

function readTrial(dir, manifest, media, guard) {
  const { id, payload } = read(dir, 'before.json')
  if (typeof id !== 'string' || !id.trim()) throw Error('Missing project identity')
  const before = payload?.timeline
  if (!before || before.tracks.some(t => t.clips.length) || before.textClips.length) throw Error('Starting timeline must be empty')
  const session = sessionTurns(dir)
  const events = read(dir, 'events.jsonl')
  const byTurn = prompts.map((_, i) => events.filter(e => e.turn === i + 1))
  const timings = byTurn.map(rows => turnTimes(rows))
  const wire = guard ? guardRows(read(dir, 'bodies.json'), timings) : read(dir, 'wire.jsonl')
  const via = transportOf(wire)
  if ([...events, ...wire].some(row => ![1, 2, 3].includes(row.turn))) throw Error('Unassigned turn')
  const turns = prompts.map((prompt, i) => {
    const rows = byTurn[i], times = timings[i]
    const requests = pair(session.turns[i], wire.filter(w => w.turn === i + 1), times, guard)
    const project = read(dir, 'turn-' + (i + 1) + '.json')
    if (project.id !== id) throw Error('Changed project identity')
    const { timeline } = project.payload
    const clips = timeline.tracks.filter(t => t.type === 'video').flatMap(t => t.clips).sort((a, b) => a.startFrame - b.startFrame)
    if (clips.length !== 3 || clips.some((clip, n) => {
      const asset = parseNomiLocalAssetUrl(clip.url)
      return asset?.projectId !== id || /[?#]|%2f|%5c/i.test(clip.url) || !asset.relativePath.startsWith('assets/') ||
        fingerprint(dir, asset.relativePath) !== media[n + 1]
    })) throw Error('Wrong media on timeline')
    return { prompt, ...times, timeline, requests, billedUsd: rows.find(e => e.type === 'saved').billedUsd }
  })
  const mode = manifest.mode === 'rehearsal' || via === 'rehearsal-vendor' ? 'rehearsal' : 'unverified-import'
  return { mode, via, media, session: session.session, revision: manifest.revision, turns }
}

export function captureFilm(root, { source = 'wire' } = {}) {
  if (!['guard', 'wire'].includes(source)) throw Error('Unexpected capture source')
  if (typeof root !== 'string') throw Error('Requires an authorized local export')
  const manifest = read(root, 'manifest.json')
  if (manifest.version !== 1 || !/^[0-9a-f]{40}$/.test(manifest.revision) || manifest.clips?.length !== 3 ||
      !Array.isArray(manifest.projects) || manifest.projects.length < 3) throw Error('Expected revision, three shots and at least three projects')
  const media = [manifest.image, ...manifest.clips].map(file => fingerprint(root, file))
  return manifest.projects.map(dir => readTrial(local(root, dir), manifest, media, source === 'guard'))
}

// Installed on the existing walk's resident panel before the operator sends.
// No submission, transport, persistent browser globals or text leaves this observer.
export function watchPanel(panel, selectors) {
  const doc = panel.ownerDocument, view = doc.defaultView
  if (selectors.spend && panel.querySelector(selectors.spend)) throw Error('Existing pending spend card')
  function visibleText(node, flow = node.closest(selectors.flow)) {
    if (!flow) return false
    const bounds = flow.getBoundingClientRect()
    const walker = doc.createTreeWalker(node, view.NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.data.trim()) continue
      const element = text.parentElement
      if (view.getComputedStyle(element).visibility !== 'visible' ||
          element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue
      const range = doc.createRange()
      range.selectNodeContents(text)
      for (const box of range.getClientRects()) {
        const left = Math.max(0, bounds.left, box.left), right = Math.min(view.innerWidth, bounds.right, box.right)
        const top = Math.max(0, bounds.top, box.top), bottom = Math.min(view.innerHeight, bounds.bottom, box.bottom)
        if (right > left && bottom > top && node.contains(doc.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return true
      }
    }
    return false
  }
  const rows = []
  const emit = type => rows.push({ type, at: Date.now() })
  let timer, running = false, visible = false, card = false
  const stop = () => {
    panel.removeEventListener('click', onSend, true)
    view.clearInterval(timer)
    doc.removeEventListener('visibilitychange', checkForeground)
    view.removeEventListener('blur', background)
  }
  function background() {
    emit('background')
    stop()
  }
  function checkForeground() {
    if (doc.visibilityState === 'visible' && doc.hasFocus()) return true
    background()
    return false
  }
  function onSend(event) {
    const button = event.target.closest(selectors.send)
    if (button?.dataset.v4SendIntent !== 'send') return
    panel.removeEventListener('click', onSend, true)
    if (selectors.spend && panel.querySelector(selectors.spend)) { emit('stale-card'); return }
    const prior = panel.querySelectorAll(selectors.user).length
    emit('send')
    if (!checkForeground()) return
    doc.addEventListener('visibilitychange', checkForeground)
    view.addEventListener('blur', background)
    timer = view.setInterval(() => {
      if (!checkForeground()) return
      const composer = panel.querySelector(selectors.composer)
      if (!composer) return
      const active = composer.dataset.mode === 'running'
      running ||= active
      const users = panel.querySelectorAll(selectors.user)
      if (users.length !== prior + 1) return
      // The spend slot is a sibling of the scroll area and may appear before prose.
      const slot = selectors.spend && panel.querySelector(selectors.spend)
      if (!card && slot && visibleText(slot, panel)) { emit('visible-card'); card = true }
      if (!visible) {
        const prose = panel.querySelectorAll(selectors.assistant + ' [data-v4-markdown]')
        visible = [...prose].some(node =>
          (users[prior].compareDocumentPosition(node) & view.Node.DOCUMENT_POSITION_FOLLOWING) && visibleText(node))
        if (visible) emit('visible-text')
      }
      if (running && !active && !slot) {
        emit('idle')
        stop()
      }
    }, 100)
  }
  panel.addEventListener('click', onSend, true)
  return { rows, stop }
}

// A pending card may outlive the turn timeout. Preserve the observed events
// without pretending it went idle or clicking a confirmation.
export async function observePhotoTurn(win, turn) {
  if (!validPhotoTurn(turn)) throw Error('Unexpected photo turn')
  const handle = await panelHandle(win, true)
  return async () => {
    try {
      const rows = await handle.evaluate(state => { state.stop(); return state.rows })
      if (rows.some(r => r.type === 'idle')) rows.push({ type: 'observed-end', at: Date.now() })
      return rows.map(row => ({ ...row, turn }))
    } finally { await handle.dispose() }
  }
}

async function panelHandle(win, photo) {
  const { AGENT_PANEL, APPROVAL_CARD, COMPOSER, COMPOSER_SEND, ASSISTANT_MESSAGE, USER_BUBBLE, V4_FLOW } = await import('../../tests/ux/agent-runtime-walk-support.mjs')
  return win.locator(AGENT_PANEL).evaluateHandle(watchPanel, {
    composer: COMPOSER, send: COMPOSER_SEND, assistant: ASSISTANT_MESSAGE, user: USER_BUBBLE, flow: V4_FLOW,
    ...(photo ? { spend: APPROVAL_CARD + '[data-kind="spend"]' } : {}),
  })
}

export async function observeFilmTurn(win, projectRoot, turn) {
  if (![1, 2, 3].includes(turn)) throw Error('Unexpected turn')
  const snapshot = () => {
    const { id, payload } = read(projectRoot, '.nomi/project.json')
    return { id, payload: { timeline: payload.timeline } }
  }
  const before = turn === 1 ? snapshot() : undefined
  const handle = await panelHandle(win, false)
  // The host calls this after independently verifying idle and persistence.
  return async () => {
    try {
      const rows = await handle.evaluate(state => { state.stop(); return state.rows })
      const project = snapshot()
      rows.push({ type: 'saved', at: Date.now() })
      turnTimes(rows)
      return { before, project, events: rows.map(row => ({ ...row, turn })) }
    } finally { await handle.dispose() }
  }
}
