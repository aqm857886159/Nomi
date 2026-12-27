import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import {
  checkCrop, checkDecoded, checkEvidence, clipLayout, cutList, indexBatch, lesson, selectMoveClip, writeDraft,
} from './agent-move-clip.mjs'

const root = path.resolve('checkout')
const destination = path.resolve('drafts')
const select = (...args) => selectMoveClip(args, root)
const only = '--only=agent-move-clip'
const out = `--out=${destination}`

describe('docs-media dispatch', () => {
  it('leaves the default tour, single locale and previous name lists alone', () => {
    expect(select()).toBeNull()
    expect(select('--locale=en')).toBeNull()
    expect(select('--only=mcp-card,mcp-clients')).toBeNull()
    expect(select('--only=agent-move-clip-preview')).toBeNull()
    expect(select(only, '--locale=all', out)).toBe(destination)
    expect(select('--locale=zh-CN', out, only)).toBe(destination)
  })

  it('rejects mixed selections and ambiguous or in-tree outputs before launch', () => {
    for (const args of [
      [only], [only, '--out=relative'], [only, out, out], [only, `--out=${root}`],
      [only, `--out=${path.join(root, 'marketing')}`], [only, `--out=${path.parse(root).root}`],
      [only, '--out=//server/share'], [only + ',library', out], ['--only=mcp-card', only, out],
      [only, '--only=library', out], ['--only=library,agent-move-clip', out],
    ]) expect(() => select(...args)).toThrow()
  })
})

const original = ['clip-a', 'clip-b', 'clip-c']
const moved = ['clip-a', 'clip-c', 'clip-b']
function evidence() {
  return {
    locale: 'en', prompt: 'Move the last clip before the second one.', source: 'video-ai-shot-640x360',
    before: clipLayout(151, original), result: clipLayout(151, moved), undone: clipLayout(151, original),
    readRevision: 'initial', baseRevision: 'initial', applied: true,
    marks: [['changed', 'clip-c', 50]], pictures: [['ai-shot.mp4', 1.7]],
    playhead: 'translateX(225px)', highlight: 'translateX(225px)',
    requests: { guarded: true, external: 0, text: 3, media: 0 },
  }
}

describe('the edit must actually move C, preserve its source and undo', () => {
  it('keeps the entire source length, even with a leftover frame', () => {
    expect(() => clipLayout(89, original)).toThrow()
    expect(clipLayout(90, original)[2].startFrame).toBe(60)
    const proof = evidence()
    expect(proof.before.map(c => [c.offsetStartFrame, c.offsetEndFrame])).toEqual([[0, 101], [100, 1], [50, 51]])
    expect(proof.result.map(c => [c.id, c.startFrame, c.endFrame, c.offsetStartFrame, c.frameCount])).toEqual([
      ['clip-a', 0, 50, 0, 151], ['clip-c', 50, 100, 50, 151], ['clip-b', 100, 150, 100, 151],
    ])
    expect(() => checkEvidence(proof, 'en', 151)).not.toThrow()
  })

  it.each([
    ['no change', p => { p.result = p.before }],
    ['all blocked', p => { p.applied = false; p.requests.text = 0 }],
    ['no receipt', p => { delete p.applied }],
    ['stale read', p => { p.baseRevision = 'another' }],
    ['wrong undo', p => { p.undone = p.result }],
    ['missing clip', p => { p.result.pop() }],
    ['wrong window', p => { p.result[1].offsetStartFrame = 0 }],
    ['wrong highlight', p => { p.marks[0][1] = 'clip-b' }],
    ['wrong playhead', p => { p.playhead = 'translateX(0)' }],
    ['wrong footage', p => { p.pictures[0][0] = 'another.mp4' }],
    ['wrong language', p => { p.prompt = lesson('zh-CN').prompt }],
    ['unobserved network', p => { p.requests.guarded = false }],
    ['external attempt', p => { p.requests.external++ }],
    ['upload or generation', p => { p.requests.media++ }],
  ])('rejects %s', (_name, mutate) => {
    const proof = evidence()
    mutate(proof)
    expect(() => checkEvidence(proof, 'en', 151)).toThrow()
  })
})

// Each consumer gets a fresh set of just the regions captured by walk().
function makeStills() {
  const regions = { before: ['film', 'timeline'], prompt: ['film', 'input'], after: ['film', 'timeline', 'receipt'] }
  return Object.fromEntries(Object.entries(regions).map(([state, keys]) => [
    state, Object.fromEntries(keys.map(key => [key, { file: `${state}-${key}.png`, sha256: 'a'.repeat(64) }])),
  ]))
}

describe('local draft inputs and frame ranges', () => {
  it.each([
    ['zh-CN', ['A 开场', 'B 结尾', 'C 过渡'], '把最后一段挪到第二段前面。', '撤销'],
    ['en', ['A Opening', 'B Ending', 'C Bridge'], 'Move the last clip before the second one.', 'Undo'],
  ])('matches the recorded %s project, prompt and recovery steps', (locale, labels, prompt, undo) => {
    const copy = lesson(locale)
    expect(copy.labels).toEqual(labels)
    expect(copy.prompt).toBe(prompt)
    expect(copy.steps).toHaveLength(3)
    expect(copy.result).toContain('A → C → B')
    expect(copy.result).toContain(undo)
    expect(copy.help.join(' ')).toContain('×')
  })

  it.each(['zh-CN', 'en'])('uses the same takes in all three %s drafts', locale => {
    const proof = { locale, stills: makeStills() }
    const release = cutList(proof, 'release.mp4')
    expect(release.map(c => [c.state, c.inFrame, c.outFrame])).toEqual([
      ['before', 0, 36], ['prompt', 36, 96], ['after', 96, 156],
    ])
    const short = cutList(proof, 'short.mp4')
    const guide = cutList(proof, 'agent-move-clip.webm')
    expect(short.at(-1).outFrame).toBe(624)
    expect(guide.at(-1).outFrame).toBe(312)
    expect(short.map(c => c.inputs)).toEqual(guide.map(c => c.inputs))
    expect(short.map(c => c.inputs).slice(1, 4)).toEqual(release.map(c => c.inputs))
    expect(short.at(-1).inputs[1].file).toBe('after-receipt.png')
    expect(release[1].caption).toBe(lesson(locale).prompt)
    expect(release[1].inputs[1].file).toBe('prompt-input.png')
  })

  it('rejects missing or substituted captures and a vertical crop that clips the prompt', () => {
    const proof = { locale: 'en', stills: makeStills() }
    proof.stills.after.film.file = 'before-film.png'
    expect(() => cutList(proof, 'release.mp4')).toThrow()
    proof.stills.after.film.file = 'after-film.png'
    delete proof.stills.prompt.input
    expect(() => cutList(proof, 'short.mp4')).toThrow()
    const input = { x: 903, y: 695, width: 348, height: 38 }
    const view = { width: 1280, height: 800 }
    expect(() => checkCrop(input, input, view)).not.toThrow()
    expect(() => checkCrop({ ...input, width: 347 }, input, view)).toThrow()
    expect(() => checkCrop({ ...input, y: 700 }, input, view)).toThrow()
  })

  it('rejects truncated, stale and black frames even when the file is nonempty', () => {
    const cuts = [{ inFrame: 0, outFrame: 1 }, { inFrame: 1, outFrame: 3 }]
    const first = [0, 0, 0, 255, 255, 255, 255, 255]
    const last = [255, 255, 255, 255, 0, 0, 0, 255]
    const check = (...frames) => checkDecoded(Buffer.from(frames.flat()), cuts, [first, last])
    expect(() => check(first, last, last)).not.toThrow()
    expect(() => check()).toThrow()
    expect(() => check(first, last)).toThrow()
    expect(() => check(first, first, first)).toThrow()
    expect(() => check(first, Array(8).fill(0), last)).toThrow()
  })
})

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Use the recorder's page and manifest writers. Only the media payloads are text sentinels.
async function localDraft(batch, identity, locales, locale) {
  const dir = path.join(batch, locale)
  fs.mkdirSync(dir, { recursive: true })
  const copy = lesson(locale)
  const viewport = { width: 1280, height: 800 }
  const box = { x: 0, y: 0, width: 100, height: 40 }
  const proof = { ...evidence(), locale, prompt: copy.prompt, frames: 151, viewport, stills: makeStills() }
  for (const parts of Object.values(proof.stills)) {
    for (const part of Object.values(parts)) {
      const bytes = locale + '/' + part.file
      fs.writeFileSync(path.join(dir, part.file), bytes)
      Object.assign(part, { sha256: sha256(bytes), box, target: box })
    }
  }
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({ before: proof.before, result: proof.result }))
  return writeDraft({ ...identity, locale, locales, dir, copy, frames: proof.frames }, proof, (options, take, spec) => {
    const cuts = cutList(take, spec.file)
    const frames = cuts.at(-1).outFrame
    fs.writeFileSync(path.join(options.dir, spec.file), options.locale + '/' + spec.file)
    return { ...spec, cuts, frames, seconds: frames / spec.rate }
  })
}

describe('local index', () => {
  it('keeps a single-language draft usable without a link to an absent locale', async () => {
    const outDir = makeTempDir('nomi-docs-index-')
    try {
      const identity = { scene: 'agent-move-clip', batch: 'take', commit: 'b'.repeat(40),
        source: 'video-ai-shot-640x360', asset: 'a'.repeat(64) }
      const batch = path.join(outDir, identity.batch)
      const record = await localDraft(batch, identity, ['en'], 'en')
      indexBatch(batch, identity, ['en'], [record])
      const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'latest.json'), 'utf8'))
      expect(saved.drafts).toEqual([{ locale: 'en', guide: 'take/en/index.html', cuts: 'take/en/cuts.json', sha256: record.sha256 }])
      expect(fs.readFileSync(path.join(outDir, saved.drafts[0].guide), 'utf8')).not.toContain('../zh-CN/')
    } finally {
      cleanupTestTemp(outDir)
    }
  })

  it('advances the previous index only for a complete, matching batch', async () => {
    const outDir = makeTempDir('nomi-docs-index-')
    try {
      const identity = { scene: 'agent-move-clip', batch: 'take', commit: 'b'.repeat(40),
        source: 'video-ai-shot-640x360', asset: 'a'.repeat(64) }
      const batch = path.join(outDir, identity.batch)
      const pointer = path.join(outDir, 'latest.json')
      const previous = JSON.stringify({ scene: identity.scene, batch: 'previous' })
      fs.writeFileSync(pointer, previous)
      const locales = ['zh-CN', 'en']
      const records = []
      for (const locale of locales) records.push(await localDraft(batch, identity, locales, locale))
      const index = () => indexBatch(batch, identity, locales, records)
      const rejects = (run, reason) => {
        expect(run).toThrow(reason)
        expect(fs.readFileSync(pointer, 'utf8')).toBe(previous)
        expect(fs.existsSync(path.join(batch, 'latest.tmp'))).toBe(false)
      }
      rejects(() => indexBatch(batch, identity, locales, records.slice(0, 1)), /locale/i)
      rejects(() => indexBatch(batch, identity, locales, [records[0], { ...records[1], batch: 'previous' }]), /batch/i)
      rejects(() => indexBatch(batch, { ...identity, batch: 'previous' }, locales, records), /directory/i)

      // The first language is already complete. A missing or stale second one must leave the pointer alone.
      const en = path.join(batch, 'en')
      const short = path.join(en, 'short.mp4')
      fs.unlinkSync(short)
      rejects(index, /short\.mp4/)
      fs.writeFileSync(short, 'stale')
      rejects(index, /short\.mp4/)
      fs.writeFileSync(short, 'en/short.mp4')
      for (const file of ['release.mp4', 'prompt-input.png', 'index.mdx', 'index.html', 'cuts.json']) {
        const target = path.join(en, file)
        const bytes = fs.readFileSync(target)
        fs.copyFileSync(path.join(batch, 'zh-CN', file), target)
        rejects(index, /digest/i)
        fs.writeFileSync(target, bytes)
      }

      const published = index()
      const saved = JSON.parse(fs.readFileSync(pointer, 'utf8'))
      expect(saved).toEqual(published)
      expect(saved).toMatchObject(identity)
      expect(saved.drafts.map(item => item.locale)).toEqual(locales)
      expect(fs.existsSync(path.join(batch, 'latest.tmp'))).toBe(false)
      for (const item of saved.drafts) {
        const { locale } = item
        expect(item.guide).toBe(`take/${locale}/index.html`)
        expect(item.cuts).toBe(`take/${locale}/cuts.json`)
        const guide = fs.readFileSync(path.join(outDir, item.guide), 'utf8')
        const bytes = fs.readFileSync(path.join(outDir, item.cuts))
        expect(sha256(bytes)).toBe(item.sha256)
        const manifest = JSON.parse(bytes)
        expect(manifest).toMatchObject({ ...identity, locale, status: 'internal-review', frames: 151, fps: 30 })
        const folder = path.dirname(path.join(outDir, item.cuts))
        const mdx = fs.readFileSync(path.join(folder, 'index.mdx'), 'utf8')
        expect(mdx).toContain('draft: true')
        expect(guide).toContain(`<html lang="${locale}">`)
        expect(guide).toContain(`href="../${locales.find(other => other !== locale)}/index.html"`)
        for (const page of [guide, mdx]) {
          expect(page).toContain(`<blockquote>${lesson(locale).prompt}</blockquote>`)
          expect(page).toContain('src="./agent-move-clip.webm"')
          expect(page).toContain(lesson(locale).result)
          expect(page).toContain(lesson(locale).notice)
        }
        expect(manifest.movies.map(movie => [movie.file, movie.width, movie.height, movie.codec, movie.rate])).toEqual([
          ['agent-move-clip.webm', 1280, 720, 'vp9', 12],
          ['short.mp4', 1080, 1920, 'h264', 24],
          ['release.mp4', 1280, 720, 'h264', 24],
        ])
        for (const movie of manifest.movies) {
          expect(movie.sha256).toBe(sha256(locale + '/' + movie.file))
          if (movie.codec === 'h264') expect(guide).toContain(`href="./${movie.file}"`)
        }
        const release = manifest.movies.find(movie => movie.file === 'release.mp4')
        expect(release.cuts.map(cut => [cut.state, cut.inFrame, cut.outFrame])).toEqual([
          ['before', 0, 36], ['prompt', 36, 96], ['after', 96, 156],
        ])
        expect(release.cuts[1].inputs[1].sha256).toBe(sha256(locale + '/prompt-input.png'))
      }
    } finally {
      cleanupTestTemp(outDir)
    }
  })
})
