// A new, entirely synthetic exchange for each fixture POST. No endpoint,
// caller-supplied tariff, credentials or network callback.
import { randomUUID } from 'node:crypto'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { calculateCost } from '@earendil-works/pi-ai/models'
import { completeReport, createShortFilmCap, readBalancePair } from './short-film-cap.mjs'
import { defaultModel, digest, middle, photoPrompts, priceOf, prompts } from './short-film-metrics.mjs'
import { openPhotoUpload } from './short-film-upload.mjs'

const route = { provider: 'apimart', modelKey: defaultModel, protocol: 'gemini', via: 'rehearsal-vendor' }
const path = '/v1beta/models/' + defaultModel + ':streamGenerateContent?alt=sse'
const packet = data => Buffer.from('data: ' + JSON.stringify(data) + '\n\n')
const message = (role, content) => ({ type: 'message', message: { role, content } })
const request = (turn, body, usage) => ({
  turn, body: JSON.stringify(body), usageMetadata: { promptTokenCount: usage.input + usage.cacheRead + usage.cacheWrite,
    cachedContentTokenCount: usage.cacheRead, candidatesTokenCount: usage.output },
})

function photoFixture(image) {
  const contents = [], entries = [], sessionId = randomUUID()
  const requests = photoPrompts.map((text, i) => {
    const parts = [{ text }]
    if (!i && image) parts.push({ inlineData: { mimeType: 'image/jpeg', data: image } })
    contents.push({ role: 'user', parts })
    const usage = { input: 100, cacheRead: i * 200, output: 1, cacheWrite: 0, cost: {} }
    calculateCost({ cost: priceOf(defaultModel) }, usage)
    const post = request(i + 1, { contents }, usage)
    entries.push(message('user', text), { type: 'message', message: { role: 'assistant', provider: route.provider,
      model: defaultModel, timestamp: Date.now(), usage } })
    contents.push({ role: 'model', parts: [{ text: 'OK' }] })
    return post
  })
  return { requests, session: digest(sessionId), transcript: { entries, sessionId, bytes: entries.map(e => JSON.stringify(e) + '\n').join('') } }
}

function filmFixture(run, sample, offset) {
  const turns = run.turns.slice(offset)
  const requests = turns.flatMap((turn, i) => turn.requests.map(call => {
    if (call.protocol !== route.protocol || call.piOnly || !call.cacheReported) throw Error('Missing native fixture usage')
    return request(i + 1, call.body, (call.summary ?? call.assistant).usage)
  }))
  if (!offset) return { requests, sample, session: run.session }
  // Pre-existing context is a condition of the exercise, not another timed turn.
  const opening = turns[0].requests.find(r => !r.summary).body.contents
  const history = opening.slice(0, -1)
  if (history.length < 2 || opening.at(-1).parts[0].text !== turns[0].prompt) throw Error('Missing starting conversation')
  const historyDigest = digest(JSON.stringify([history, run.turns[0].requests.map(r => r.body)]))
  const skip = sample.turns[0].requests
  return { requests, historyDigest, session: run.session, sample: { ...sample,
    turns: sample.turns.slice(1), all: sample.edits,
    posts: sample.posts.slice(skip).map(post => ({ ...post, turn: post.turn - 1 })),
    breaks: sample.breaks.filter(b => b.request > skip).map(b => ({ ...b, request: b.request - skip })),
  } }
}

async function exchange(io, cap, post, signal) {
  const bytes = Buffer.from(post.body)
  const { fixtureBytes, fixtureReply, response } = io.post({ turn: post.turn, method: 'POST', path, bytes, signal })
  const hold = cap.snapshot().trials.at(-1).attempts.at(-1)
  if (hold?.status !== 'held' || !bytes.equals(fixtureBytes)) throw Error('Unreserved or changed fixture')
  const writer = fixtureReply.getWriter()
  await Promise.all([response.arrayBuffer(), (async () => {
    await writer.write(packet({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }))
    await writer.write(packet({ candidates: [{ finishReason: 'STOP' }], usageMetadata: post.usageMetadata }))
    await writer.close()
  })()])
  return { seq: hold.seq, turn: post.turn, requestBytes: bytes.length }
}

async function runTrial(cap, n, arm, fixture, progress) {
  progress.phase = 'start'
  const trial = cap.startTrial(n, fixture.session)
  const io = openPhotoUpload({ ...route, arm, trial })
  const events = [], sent = []
  const signal = AbortSignal.timeout(30_000)
  try {
    for (const post of fixture.requests) {
      progress.phase = 'exchange'
      progress.turn = post.turn
      progress.previousSeq = cap.snapshot().trials.at(-1).attempts.at(-1)?.seq
      const event = type => events.push({ type, turn: post.turn, at: Date.now() })
      if (arm !== 'film') event('send')
      sent.push(await exchange(io, cap, post, signal))
      // Photo observations are simulated. A stream chunk never measures a UI.
      if (arm !== 'film') for (const type of ['visible-text', 'idle', 'observed-end']) event(type)
    }
    progress.phase = 'receipt'
    progress.turn = null
    const result = io.read({ events, transcript: fixture.transcript, requests: fixture.requests })
    const sample = fixture.sample ?? result
    if (sample.session !== fixture.session || sample.posts.length !== sent.length) throw Error('Incomplete sample')
    const posts = sample.posts.map((post, i) => {
      const size = arm === 'film' ? result[i] : post.requestBytes
      if (post.turn !== sent[i].turn || size !== sent[i].requestBytes) throw Error('Mismatched POST receipt')
      return { ...post, ...sent[i] }
    })
    trial.finish()
    return { ...sample, posts, mode: 'rehearsal', via: route.via }
  } finally { io.stop() }
}

// readBalancePair uses the host's timers. Give only this synthetic pair a
// private clock. No caller timers, environment variables or samples enter it.
if (parentPort && workerData?.type === 'short-film-balance') {
  const { mock } = await import('node:test')
  const fetchedAt = []
  let now = 1
  mock.method(performance, 'now', () => now)
  mock.method(globalThis, 'setTimeout', (resume, ms) => {
    now += ms
    queueMicrotask(resume)
  })
  try {
    const pair = await readBalancePair(() => {
      const second = fetchedAt.length === 1
      const at = now - (second ? workerData.secondReadAgeMs : 0)
      fetchedAt.push(at)
      return { unlimited: false, remainUsd: second ? 2.4 : 2.1, fetchedAt: at }
    })
    parentPort.postMessage({ synthetic: true, fetchedAt, ...pair })
  } catch (error) {
    parentPort.postMessage({ code: error.message === 'stale_balance' ? 'stale_balance' : 'missing_balance' })
  } finally { mock.restoreAll() }
}

function syntheticBalance(secondReadAgeMs) {
  return new Promise((resolve, reject) => {
    if (!Number.isSafeInteger(secondReadAgeMs) || secondReadAgeMs < 0) throw Error('missing_balance')
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { type: 'short-film-balance', secondReadAgeMs }, env: {}, execArgv: [],
    })
    let result
    worker.once('message', message => { result = message })
    worker.once('error', () => reject(Error('missing_balance')))
    worker.once('exit', code => {
      if (code || !result?.synthetic) reject(Error(result?.code ?? 'missing_balance'))
      else resolve(result)
    })
  })
}

const identity = (task, arm) => ({
  synthetic: true, mode: 'rehearsal', source: 'wire', via: route.via, provider: route.provider, model: defaultModel,
  ...(arm === 'film' ? { task } : { task: 'phone-photo', arm }),
})
const armOf = task => task === 'phone-photo' ? 'photo' : task === 'photo-control' ? 'text' : 'film'

// Never attach the exception, fixture, request body or unverified fields.
// Preserve the ledger verbatim, including a held/failed last reservation.
export class RehearsalFailure extends Error {
  constructor(task, progress, budget = createShortFilmCap(route).snapshot(), samples = []) {
    const { phase, trial, turn = null, code = budget.reason ?? phase + '_failed' } = progress
    super('Stopped synthetic rehearsal (' + code + ') after ' + samples.length + ' completed trials')
    const last = budget.trials.at(-1)?.attempts.at(-1)
    const seq = phase === 'exchange' && last && last.seq !== progress.previousSeq ? last.seq : null
    this.report = {
      ...identity(task, armOf(task)), status: 'stopped', comparable: false,
      completedTrials: samples.length, failure: { phase, trial, turn, seq, code }, budget,
      samples: samples.map(({ session, posts }) => ({
        session, posts: posts.map(({ seq, turn, requestBytes }) => ({ seq, turn, requestBytes })),
      })),
    }
  }
}

export async function meterRehearsal(task, base, runs, { secondReadAgeMs = 0 } = {}) {
  if (!['short-film', 'mid-chat', 'phone-photo', 'photo-control'].includes(task)) throw Error('Unknown rehearsal')
  const arm = armOf(task)
  const photo = arm !== 'film', offset = Number(task === 'mid-chat')
  const script = photo ? photoPrompts : prompts.slice(offset)
  // Size fixture only. No real photo or image generation.
  const image = photo ? Buffer.alloc(4_000_000, 17) : null
  const cap = createShortFilmCap(route)
  const samples = []
  let historyDigest
  const progress = { trial: null, phase: 'fixture' }
  try {
    for (let i = 0; i < 3; i++) {
      progress.trial = i + 1
      progress.phase = 'fixture'
      const fixture = photo ? photoFixture(arm === 'photo' ? image.toString('base64') : null)
        : filmFixture(runs[i], base.samples[i], offset)
      if (typeof fixture.session !== 'string' || !/^[a-f0-9]{64}$/.test(fixture.session)) throw Error('Invalid session')
      if (i && historyDigest !== fixture.historyDigest) throw Error('Different starting conversation')
      historyDigest = fixture.historyDigest
      samples.push(await runTrial(cap, i + 1, arm, fixture, progress))
    }
    progress.trial = null
    const budget = cap.snapshot()
    progress.phase = 'balance'
    const afterSeq = budget.trials.at(-1).attempts.at(-1).seq
    const balance = { afterSeq, ...await syntheticBalance(secondReadAgeMs) }
    progress.phase = 'evidence'
    const report = {
      ...identity(task, arm), revision: base.revision, promptDigests: script.map(digest),
      ...(photo ? { media: [digest(image)] } : { media: base.media, startingCut: base.startingCut, historyDigest }),
      budget, balance, samples, medians: {
        turns: script.map((_, i) => middle(samples.map(s => s.turns[i]))),
        all: middle(samples.map(s => s.all)), edits: middle(samples.map(s => s.edits)),
      },
    }
    if (!completeReport(report)) throw Error('Incomplete synthetic evidence')
    return report
  } catch (error) {
    if (progress.phase === 'balance') progress.code = error.message === 'stale_balance' ? 'stale_balance' : 'missing_balance'
    throw new RehearsalFailure(task, progress, cap.snapshot(), samples)
  }
}
