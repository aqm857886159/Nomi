import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { require as load } from 'tsx/cjs/api'
import { calculateCost } from '@earendil-works/pi-ai/models'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { measuredFixtureUsage } from '../../tests/ux/agent-runtime-fixture.mjs'
import { requireRealMediaAssets } from '../../tests/ux/fixtures/realMedia.mjs'
import { compareShortFilmReports } from './short-film-cap.mjs'
import { meterRehearsal, RehearsalFailure } from './short-film-wire.mjs'
import { captureFilm } from './short-film-capture.mjs'
import { normalizeUsage } from './budget.mjs'
import { editOf, loadTimeline, saveTimeline } from './fixture.mjs'
import { rehearse } from './rehearsal.mjs'
import { defaultModel, digest, priceOf, probeDelays, probeInput, prompts, replayProbe, summarizeRuns } from './short-film-metrics.mjs'

const { viewedAspect } = load('../../src/workbench/timeline/composition.ts', import.meta.url)
const { resolveClipFraming } = load('../../src/workbench/timeline/clipFraming.ts', import.meta.url)
const { closeTime } = load('../../src/workbench/timeline/kernel/timelineFollow.ts', import.meta.url)
const { resolveOverlayTransform } = load('../../src/workbench/timeline/textLayout.ts', import.meta.url)
const video = t => t.tracks.filter(track => track.type === 'video').flatMap(track => track.clips).sort((a, b) => a.startFrame - b.startFrame)
const titleOf = t => t.textClips.find(text => text.style === 'title')
const duration = clip => clip.endFrame - clip.startFrame
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()

// Measure the viewed portrait and the same per-aspect framing the editor displays.
// Keep raw text and timing evidence. The editor may repair invalid overlaps on load.
function readCut({ timeline }) {
  const film = loadTimeline(timeline).timeline
  const aspect = viewedAspect(film)
  const shots = film.tracks.flatMap(track => track.clips).filter(clip => clip.type === 'video').sort((a, b) => a.startFrame - b.startFrame)
  if (aspect !== '9:16' || shots.length !== video(timeline).length) throw Error('Incorrect portrait framing')
  return { ...timeline, aspect, shots }
}

function sameShot(clip, previous, trimmed, aspect) {
  const head = clip.offsetStartFrame - previous.offsetStartFrame
  const tail = clip.offsetEndFrame - previous.offsetEndFrame
  return clip.frameCount === previous.frameCount && head >= 0 && tail >= 0 && head + tail === trimmed &&
    JSON.stringify(resolveClipFraming(clip, aspect)) === JSON.stringify(resolveClipFraming(previous, aspect))
}

// Every text clip survives the ripple. Only the designated end title can
// change scale and vertical position, and only on the last turn.
function checkText(original, current, mapFrame, titleId) {
  const byId = new Map(current.map(c => [c.id, c]))
  if (byId.size !== current.length || byId.size !== original.length) throw Error('Changed text clip count or duplicate caption')
  for (const before of original) {
    const line = byId.get(before.id)
    if (!line || line.style !== before.style || line.text !== before.text || line.fontFamily !== before.fontFamily ||
        line.startFrame !== mapFrame(before.startFrame) || line.endFrame !== mapFrame(before.endFrame)) throw Error('Changed caption or text timing')
    const a = resolveOverlayTransform(before, true), b = resolveOverlayTransform(line, true)
    if (a.rotation !== b.rotation || a.position.x !== b.position.x ||
        (line.id !== titleId && (a.scale !== b.scale || a.position.y !== b.position.y))) throw Error('Changed caption or title transform')
  }
}

// Read back each saved cut separately. Doing both edits on the first request (or
// claiming success without changing the project) must fail before timing is used.
function checkCut(turns) {
  const [first, trim, last] = turns.map(readCut)
  const fps = first.fps, original = first.shots
  if (!Number.isFinite(fps) || fps <= 0 || new Set(original.map(c => c.sourceNodeId)).size !== 3 ||
      original.some(c => duration(c) !== 5 * fps) || original.at(-1)?.endFrame !== 15 * fps) throw Error('Expected three shots in a 15s cut')
  const title = titleOf(first)
  const caption = first.textClips.find(c => c.style === 'caption' && c.startFrame === original[1].startFrame)
  if (!title || !caption || !title.text?.trim() || !caption.text?.trim()) throw Error('Missing title or second shot caption')
  const base = resolveOverlayTransform(title, true)
  for (const [turn, t] of [first, trim, last].entries()) {
    const shots = t.shots, previous = turn === 2 ? trim.shots : original
    if (t.fps !== fps || shots.length !== 3 || shots.some((c, i) =>
      c.sourceNodeId !== original[i].sourceNodeId || c.url !== original[i].url || c.startFrame !== (shots[i - 1]?.endFrame ?? 0) ||
      !sameShot(c, previous[i], i === 1 && turn === 1 ? fps : 0, t.aspect) ||
      duration(c) !== duration(original[i]) - (i === 1 && turn > 0 ? fps : 0))) throw Error('Incorrect second shot trim or framing')
    const mapFrame = closeTime([{ startFrame: shots[1].endFrame, endFrame: original[1].endFrame }])
    checkText(first.textClips, t.textClips, mapFrame, turn === 2 ? title.id : null)
    const line = t.textClips.find(c => c.id === caption.id)
    if (line?.text !== caption.text || line.startFrame !== shots[1].startFrame || line.endFrame !== shots[1].endFrame) throw Error('Incorrect caption timing')
    const end = titleOf(t)
    if (end?.text !== title.text || end.id !== title.id || end.endFrame !== shots[2].endFrame ||
      end.startFrame < shots[2].startFrame || duration(end) !== duration(title)) throw Error('Incorrect end title')
    const view = resolveOverlayTransform(end, true)
    const correct = turn === 2 ? view.scale > base.scale && view.position.y > base.position.y && view.position.y < 1 :
      view.scale === base.scale && view.position.y === base.position.y
    if (!correct) throw Error('Expected title enlarged and lowered on final turn only')
  }
  return digest(JSON.stringify({
    fps, aspect: first.aspect, clips: original.map(c => [duration(c), c.frameCount, c.offsetStartFrame, c.offsetEndFrame, resolveClipFraming(c, first.aspect)]),
    text: first.textClips.map(c => [c.style, c.text, c.fontFamily, c.startFrame, c.endFrame, resolveOverlayTransform(c, true)]),
  }))
}

export function summarizeFilm(trials, progress) {
  const report = summarizeRuns(trials)
  for (const [i, run] of trials.entries()) {
    if (progress) Object.assign(progress, { phase: 'cut', trial: i + 1 })
    const cut = checkCut(run.turns)
    report.startingCut ??= cut
    if (report.startingCut !== cut) throw Error('Different starting cut, caption, title or framing')
    const body = run.turns[0].requests[0].body
    const parts = (body.messages ?? body.contents ?? body.input).flatMap(m => m.content ?? m.parts)
    const images = parts.map(p => p?.inlineData?.data ?? p?.image_url?.url?.split(',')[1]).filter(Boolean)
    if (images.length !== 1 || digest(Buffer.from(images[0], 'base64')) !== run.media[0]) throw Error('Wrong product image')
  }
  return report
}

// Use the registered fixture's three original portrait shots, not three copies
// of its landscape composite. These and the skin-care still are rehearsal only.
function fixtures(root) {
  const repo = path.resolve(import.meta.dirname, '../..')
  const key = 'video-canvas-follow-hand-1080p15'
  const source = requireRealMediaAssets([key]).assets.get(key)
  const image = fs.readFileSync(path.join(repo, 'marketing/assets/library/curated-black-serum-cold-marble-640.webp'))
  const media = [digest(image)]
  const dir = path.join(root, 'assets/imported')
  fs.mkdirSync(dir, { recursive: true })
  const nodes = source.derivedFrom.repoPaths.map((file, i) => {
    const target = path.join(dir, path.basename(file))
    fs.copyFileSync(path.join(repo, file), target)
    media.push(digest(fs.readFileSync(target)))
    return { id: 'shot-' + i, title: '镜头' + (i + 1), kind: 'video', status: 'success', categoryId: 'shots',
      result: { id: 'result-' + i, type: 'video', url: 'nomi-local://asset/film/assets/imported/' + path.basename(file), createdAt: 1, versionNo: 1 } }
  })
  return { image: 'data:image/webp;base64,' + image.toString('base64'), media, nodes }
}

function rehearsal({ media, nodes, image }, root, run) {
  const fps = 30
  let project = { generationCanvas: { nodes }, timeline: saveTimeline(loadTimeline({ version: 1, fps, aspect: '9:16',
    aspectAuthority: 'explicit', tracks: [{ type: 'video', clips: [] }], textClips: [] }).timeline, null) }
  const messages = []
  const turns = prompts.map((prompt, i) => {
    const calls = [
      () => [
        { name: 'add_clips', args: { clips: nodes.map(n => ({ sourceId: n.id, sourceEndFrame: 5 * fps })) } },
        { name: 'add_texts', args: { texts: [
          { style: 'caption', text: '轻抹，即刻滋润', startFrame: 5 * fps, endFrame: 10 * fps },
          { style: 'title', text: '给双手一点呵护', startFrame: 12 * fps, endFrame: 15 * fps, x: 0.5, y: 0.1, scale: 1 },
        ] } },
      ],
      () => [{ name: 'set_clip_properties', args: { items: [{ clipId: video(project.timeline)[1].id, durationFrames: 4 * fps, ripple: true }] } }],
      () => [{ name: 'update_texts', args: { items: [{ clipId: titleOf(project.timeline).id, scale: 1.3, x: 0.5, y: 0.22 }] } }],
    ][i]()
    messages.push({ role: 'user', content: i ? prompt : [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] })
    const body = { model: defaultModel, messages: [...messages] }
    project = rehearse('short-film', project, 'direct', i ? undefined : root, calls.map(editOf)).after
    const reply = { type: 'text', text: '已完成第' + (i + 1) + '步。' }
    messages.push({ role: 'assistant', content: reply.text })
    // Simulated numbers exercise the same statistics as a live receipt. They are not a benchmark.
    const estimate = measuredFixtureUsage(body, reply)
    const { prompt: total, completion: output } = normalizeUsage('openai', estimate)
    const cacheRead = i ? Math.floor(total / 2) : 0
    const usage = { input: total - cacheRead, cacheRead, cacheWrite: 0, output, cost: {} }
    calculateCost({ cost: priceOf(defaultModel) }, usage)
    const sentAt = run * 10000 + i * 2000
    const assistant = { role: 'assistant', timestamp: sentAt + 100, provider: 'apimart', model: defaultModel, usage }
    return { prompt, sentAt, firstVisibleAt: sentAt + 300 + run, endedAt: sentAt + 1000 + run,
      requests: [{ body, protocol: 'openai', assistant, cacheReported: true }], timeline: project.timeline }
  })
  return { mode: 'rehearsal', revision: revision(), session: digest(randomUUID()), media: [...media], turns }
}

export function dryTrials() {
  const root = makeTempDir('film-ruler-')
  try {
    const assets = fixtures(root)
    return Array.from({ length: 3 }, (_, i) => rehearsal(assets, root, i))
  } finally { cleanupTestTemp(root) }
}

// Generate a local export in precisely the format read from the host. Include
// an asynchronous tool result, an extra model POST and a charged compaction.
// Neither this raw rehearsal nor the unredacted imported files go in the report.
export function writeRehearsal(root, progress) {
  const assets = fixtures(root)
  const clips = assets.nodes.map(n => 'assets/imported/' + path.basename(n.result.url))
  const image = 'reference.webp'
  const projects = ['trial-1', 'trial-2', 'trial-3']
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  const lines = (file, rows) => fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx', mode: 0o600 })
  fs.writeFileSync(path.join(root, image), Buffer.from(assets.image.split(',')[1], 'base64'), { flag: 'wx', mode: 0o600 })
  write(path.join(root, 'manifest.json'), { version: 1, revision: revision(), image, clips, projects, mode: 'rehearsal' })
  for (const [index, name] of projects.entries()) {
    if (progress) progress.trial = index + 1
    const run = rehearsal(assets, root, index)
    const dir = path.join(root, name), folder = path.join(dir, '.nomi/agent-sessions/film')
    fs.mkdirSync(folder, { recursive: true })
    fs.mkdirSync(path.join(dir, 'assets/imported'), { recursive: true })
    clips.forEach(file => fs.copyFileSync(path.join(root, file), path.join(dir, file)))
    write(path.join(dir, 'before.json'), { id: 'film', payload: { timeline: { tracks: [], textClips: [] } } })
    const session = [{ type: 'session', version: 3, id: run.session, timestamp: new Date(0).toISOString(), cwd: '/nomi-lane/film' }]
    const events = [], wire = []
    const add = entry => session.push({ id: 'e' + session.length, ...entry })
    for (const [i, t] of run.turns.entries()) {
      const turn = i + 1
      const { body, assistant } = t.requests[0]
      const contents = body.messages.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: typeof m.content === 'string' ? [{ text: m.content }] : [{ text: prompts[0] },
          { inlineData: { mimeType: 'image/webp', data: assets.image.split(',')[1] } }],
      }))
      const event = (type, at) => events.push({ type, turn, at })
      event('send', t.sentAt)
      event('thinking_delta', t.sentAt + 10)
      add({ type: 'message', message: { role: 'user', content: t.prompt } })
      let ordinal = 0
      const post = (entry, parts) => {
        const u = (entry.message ?? entry).usage
        const startedAt = t.sentAt + 50 + ordinal * 150
        wire.push({ via: 'rehearsal-vendor', index: ordinal++, turn, startedAt, endedAt: startedAt + 120, protocol: 'gemini', model: defaultModel, provider: 'apimart',
          requestBody: JSON.stringify({ systemInstruction: { parts: [{ text: 'PRIVATE' }] }, tools: [], contents: parts }),
          usageMetadata: { cachedContentTokenCount: u.cacheRead, promptTokenCount: u.input + u.cacheRead, candidatesTokenCount: u.output } })
        add(entry)
      }
      if (i === 0) {
        post({ type: 'message', message: { ...assistant, stopReason: 'toolUse' } }, contents)
        event('toolcall_delta', t.sentAt + 80)
        add({ type: 'message', message: { role: 'toolResult', toolCallId: 'look', isError: false } })
        event('tool-end', t.sentAt + 180)
        contents.push({ role: 'user', parts: [{ functionResponse: { name: 'look', response: { ready: true } } }] })
      }
      if (i === 2) post({ type: 'compaction', usage: run.turns[0].requests[0].assistant.usage }, [{ role: 'user', parts: [{ text: 'summary' }] }])
      post({ type: 'message', message: assistant }, contents)
      event('visible-text', t.firstVisibleAt)
      event('idle', t.endedAt)
      event('saved', t.endedAt + 42)
      write(path.join(dir, 'turn-' + turn + '.json'), { id: 'film', payload: { timeline: t.timeline } })
    }
    lines(path.join(folder, 'session.jsonl'), session)
    lines(path.join(dir, 'wire.jsonl'), wire)
    lines(path.join(dir, 'events.jsonl'), events)
  }
}

export const captureSeries = (root, options) => summarizeFilm(captureFilm(root, options))

function replay(progress) {
  const root = makeTempDir('film-replay-')
  try {
    writeRehearsal(root, progress)
    if (progress) Object.assign(progress, { phase: 'capture', trial: null })
    return captureFilm(root)
  } finally { cleanupTestTemp(root) }
}

// Imported logs and probe results remain read-only diagnostics.
export async function rehearseSeries(task, fixtures) {
  if (!['short-film', 'mid-chat', 'phone-photo', 'photo-control'].includes(task)) throw Error('Unknown rehearsal')
  const progress = { phase: 'input', trial: null }
  let base, runs
  try {
    if (task === 'phone-photo' || task === 'photo-control') {
      if (fixtures !== undefined) throw Error('No external photo input')
      base = { revision: revision() }
    } else {
      if (fixtures == null) progress.phase = 'generate'
      runs = fixtures ?? replay(progress)
      progress.phase = 'input'
      if (!Array.isArray(runs) || runs.length !== 3) throw Error('Expected three generated projects')
      for (const [i, run] of runs.entries()) {
        progress.trial = i + 1
        if (run.mode !== 'rehearsal' || run.via !== 'rehearsal-vendor') throw Error('Unexpected project source')
      }
      Object.assign(progress, { phase: 'summary', trial: null })
      base = summarizeFilm(runs, progress)
    }
  } catch {
    throw new RehearsalFailure(task, progress)
  }
  return meterRehearsal(task, base, runs)
}

export function writeFailure(error, output = console) {
  if (error instanceof RehearsalFailure) output.log(JSON.stringify(error.report, null, 2))
  output.error(error.code || error instanceof SyntaxError ? 'Invalid or incomplete private export' : error.message)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, replay: { type: 'boolean' },
    rehearse: { type: 'string' }, compare: { type: 'string', multiple: true },
    capture: { type: 'string' }, 'mac-capture': { type: 'string' }, 'probe-capture': { type: 'string' } } })
  if (Object.keys(values).length !== 1 || (values.compare && values.compare.length !== 2)) {
    throw Error('Use --rehearse short-film|mid-chat|phone-photo|photo-control, --compare A --compare B, --dry-run, --replay, --capture, --mac-capture or --probe-capture')
  }
  try {
    const report = values.rehearse !== undefined ? await rehearseSeries(values.rehearse)
      : values.compare ? compareShortFilmReports(...values.compare.map(file => JSON.parse(fs.readFileSync(file, 'utf8'))))
      : values['probe-capture'] ? await replayProbe(fs.readFileSync(values['probe-capture'], 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)))
      : values['mac-capture'] ? captureSeries(values['mac-capture'], { source: 'guard' })
      : values.capture ? captureSeries(values.capture) : summarizeFilm(replay())
    if (values['dry-run']) {
      report.probe = await probeDelays({ ...probeInput(defaultModel, 'gemini'), rehearsal: true,
        send: async wire => {
          const reply = measuredFixtureUsage({ messages: JSON.parse(wire).contents }, { type: 'text', text: '好' })
          return { promptTokenCount: reply.prompt_tokens, candidatesTokenCount: reply.completion_tokens, cachedContentTokenCount: 0 }
        } })
    }
    console.log(JSON.stringify(report, null, 2))
  } catch (error) {
    process.exitCode = writeFailure(error)
  }
}
