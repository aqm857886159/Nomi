import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { require as tsxRequire } from 'tsx/cjs/api'
import { CALCULATOR_CATALOG, CALCULATOR_CHECKED } from '../../scripts/marketing/prices.mjs'
import { pictureRows, trackForClipType } from '../workbench/timeline/timelineTypes.ts'
import { createDemoBridge } from './bridge.ts'
import { demoFeatures } from './features.mjs'
import { estimate } from './pricing.ts'
import { createReplay } from './replay.ts'
import { createTour, tour } from './tour.ts'

const { createDefaultTimeline, loadTimeline } = tsxRequire('../workbench/timeline/kernel/timelineSavedForm.ts', import.meta.url)
const { createSample, quoteNodeId } = tsxRequire('./sample.ts', import.meta.url)
const prices = { ...CALCULATOR_CATALOG, checked: CALCULATOR_CHECKED }
const media = {
  stills: ['first.webp', 'second.webp', 'third.webp'],
  references: ['robot.webp', 'boy.webp', 'street.webp'],
  alternatives: ['crop-a.webp', 'crop-b.webp'],
}
const sample = (locale = 'zh-CN') => createSample(locale, media)
const request = (extras, vendorKey = 'apimart') => ({ vendorKey, request: { extras } })

test('Try.dc.html · 26 approved rows in order, grouped and paired across languages', () => {
  const zh = demoFeatures('zh-CN')
  const en = demoFeatures('en')
  const ids = groups => groups.map(group => [group.id, group.items.map(item => item.id)])
  assert.deepEqual(ids(zh), ids(en))
  assert.deepEqual(zh.map(group => group.items.length), [9, 8, 3, 6])
  const rows = zh.flatMap(group => group.items)
  assert.equal(new Set(rows.map(row => row.id)).size, 26)
  // SHA-256 of the board's 26 <li> text nodes, one per line including the final newline.
  const labels = rows.map(row => row.label + '\n').join('')
  assert.equal(createHash('sha256').update(labels).digest('hex'),
    'dd07c7ce98df051704520c72df9795784348a1e732375b56018793760d7511ea')
  const translated = en.flatMap(group => group.items.map(row => row.label))
  assert.equal(new Set(translated).size, 26)
  for (const label of translated) {
    assert.match(label, /[A-Za-z]/)
    assert.doesNotMatch(label, /\p{Script=Han}/u)
  }
})

test('sample project and document share the localized title', () => {
  for (const [locale, title] of [['zh-CN', '黄昏拾忆'], ['en', 'Dusk Memory']]) {
    const data = sample(locale)
    assert.equal(data.words.title, title)
    assert.ok(data.document.title.startsWith(title + ' · '))
  }
})

test('tour selects all six surfaces, limits guide send to step four and loops back', () => {
  const steps = []
  const blocks = []
  const session = createTour(step => steps.push(step), action => blocks.push(action))
  session.go('script')
  session.go('invalid')
  for (const step of tour) {
    assert.equal(steps.at(-1), step)
    assert.ok(step.en && step['zh-CN'])
    session.send()
    assert.equal(blocks.length, steps.length >= 4 ? 1 : 0)
    session.next()
  }
  assert.deepEqual(steps.map(step => step.mode),
    ['creation', 'storyboard', 'generation', 'generation', 'generation', 'preview', 'creation'])
  assert.deepEqual(blocks, ['generate'])
})

for (const locale of ['zh-CN', 'en']) {
  test(locale + ' · three shots, linked references, real note, three framings and nine-second cut', () => {
    const { plan, nodes, edges, document, timeline: saved, assets, folders } = sample(locale)
    assert.equal(document.contentJson.content.length, 7)
    assert.equal(plan.anchors.length, 3)
    assert.equal(plan.shots.length, 3)
    assert.equal(nodes.find(node => node.id === quoteNodeId).shotIndex, 1)
    assert.deepEqual(nodes.filter(node => node.shotIndex).map(node => node.shotIndex), [1, 2, 3])
    for (const shot of plan.shots) {
      assert.ok(shot.anchorIds.length >= 2)
      for (const id of shot.anchorIds) {
        const anchor = plan.anchors.find(anchor => anchor.id === id)
        assert.ok(shot.prompt.includes('@' + anchor.name))
        assert.equal(nodes.find(node => node.id === id).result.url, anchor.referenceUrl)
      }
    }
    assert.equal(edges.length, 2)
    for (const edge of edges) {
      assert.equal(edge.mode, 'first_frame')
      assert.equal(nodes.find(node => node.id === edge.target).kind, 'video')
      assert.equal(nodes.find(node => node.id === edge.source).result.type, 'image')
    }
    const versions = nodes.find(node => node.id === edges[0].source).history
    assert.equal(new Set(versions.map(image => image.url)).size, 3)
    assert.ok(nodes.find(node => node.kind === 'text').contentJson.content[0].content[0].text.length)
    for (const kind of ['clip', 'audio']) assert.ok(nodes.some(node => node.kind === kind))
    // openSample passes this value to setTimeline, which reads a saved project.
    const { timeline, unread } = loadTimeline(saved)
    assert.equal(unread?.unrecognized ?? '', '')
    assert.deepEqual(unread?.malformed ?? [], [])
    assert.equal(timeline.playheadFrame, 45)
    assert.equal(timeline.aspectAuthority, 'storyboard')
    assert.deepEqual(timeline.tracks.map(({ id, type }) => ({ id, type })),
      createDefaultTimeline().tracks.map(({ id, type }) => ({ id, type })))
    assert.deepEqual(timeline.aspects, ['16:9'])
    const main = trackForClipType(timeline, 'image')
    assert.equal(main, pictureRows(timeline)[0])
    assert.ok(timeline.tracks.every(track => track === main || track.clips.length === 0))
    const clips = main.clips
    assert.deepEqual(clips.map(clip => clip.url), media.stills)
    assert.equal(clips.at(-1).endFrame / timeline.fps, 9)
    assert.deepEqual(timeline.transitions, [
      { fromClipId: clips[0].id, toClipId: clips[1].id, type: 'dissolve', durationFrames: 12 },
    ])
    for (const clip of clips) {
      assert.equal(clip.label, nodes.find(node => node.id === clip.sourceNodeId).title)
      assert.doesNotMatch(clip.label, /^(镜|Shot)\s*\d/)
    }
    assert.equal(assets.length, 6)
    for (const asset of assets) {
      assert.ok(asset.data.relativePath && asset.projectId)
      assert.ok(folders.folders.some(folder => folder.id === folders.assignments[asset.data.url]))
    }
    if (locale === 'en') assert.doesNotMatch(JSON.stringify(sample(locale)), /\p{Script=Han}/u)
  })
}

test('send and preview use dated calculator rates, updated parameters and no guessed prices', async () => {
  const data = sample()
  const initial = data.nodes.find(node => node.id === quoteNodeId).meta
  const { desktop } = createDemoBridge(data, {}, async input => estimate(prices, input)?.quote ?? null, assert.fail)
  const quote = await desktop.onboarding.vendorPricePreview(request(initial))
  const row = prices.videos.find(item => item.id === 'kling-3-720p')
  assert.equal(quote.usd, Number((row.rate * 5).toFixed(6)))
  assert.equal(quote.asOf, CALCULATOR_CHECKED)
  const changed = { ...initial, mode: 'pro', audio: true, duration: 10, n: 2 }
  assert.equal(estimate(prices, request(changed)).quote.usd,
    Number((prices.videos.find(item => item.id === 'kling-3-1080p-audio').rate * 20).toFixed(6)))
  assert.equal(estimate({ ...prices, videos: prices.videos.filter(item => item !== row) }, request(initial)), null)
  assert.equal(estimate(prices, request(initial, 'other')), null)
  for (const patch of [{ mode: '4k' }, { modelKey: 'kling-v3-new' }, { duration: 0 },
    { duration: Infinity }, { modelKey: 'gpt-image-2' }, { count: -1 }]) {
    assert.equal(estimate(prices, request({ ...initial, ...patch })), null)
  }
  for (const shot of data.plan.shots) {
    assert.ok(estimate(prices, request({ modelKey: shot.modelKey, ...shot.params })).quote.usd > 0)
  }
})

test('bridge has no execution or credential surfaces, keeps folder edits in one session', async () => {
  const data = sample()
  const blocked = []
  const open = () => createDemoBridge(data, {}, async () => null, action => blocked.push(action))
  const { desktop, block } = open()
  assert.deepEqual(Object.keys(desktop).sort(),
    ['agentLane', 'assets', 'modelCatalog', 'onboarding', 'projects', 'promptLibrary', 'settings', 'skill'])
  assert.deepEqual(Object.keys(desktop.onboarding), ['vendorPricePreview'])
  assert.deepEqual(await desktop.projects.listAsync(), [{ id: data.projectId, name: data.words.title }])
  const assets = await desktop.assets.list({ projectId: data.projectId })
  assets.items.pop()
  assert.equal((await desktop.assets.list({ projectId: data.projectId })).items.length, 6)
  const { state } = await desktop.assets.foldersGet()
  state.folders[0].label = 'edited'
  await desktop.assets.foldersSave({ state })
  assert.equal((await desktop.assets.foldersGet()).state.folders[0].label, 'edited')
  assert.deepEqual((await open().desktop.assets.foldersGet()).state, data.folders)
  const catalog = await desktop.modelCatalog.snapshot()
  assert.equal(catalog.health.counts.enabledApiKeys, 0)
  for (const action of ['generate', 'export', 'edit', 'settings', 'agent', 'project']) {
    assert.deepEqual(block(action), { ok: false, reason: 'demo-blocked' })
  }
  assert.equal(blocked.length, 6)
})

test('local projection replay advances only the current question, never grants spend or runs prompts', async () => {
  const empty = { lanes: [], active: { parts: [] } }
  const projection = toolCallId => ({ ...empty, active: { ...empty.active, pending: { toolCallId } } })
  const recording = { version: 1, locale: 'en', scenes: {
    agent: [{ projection: projection('ask'), advance: 'answer' }, // Even a malformed recording cannot authorize a spend.
      { projection: projection('spend'), advance: 'allow-once' }, { projection: empty }],
    split: [{ projection: empty }],
  } }
  const blocked = []
  const player = createReplay(empty, 'en', action => blocked.push(action), recording)
  const frames = []
  const off = player.bridge.onProjection(frame => frames.push(frame))
  const { workspaceId } = await player.bridge.send({ kind: 'workspace-open' })
  assert.equal(player.play('agent'), true)
  const approve = (toolCallId, action) => player.bridge.send({ workspaceId, kind: 'approval', toolCallId, action })
  assert.equal((await approve('old', 'answer')).ok, false)
  assert.equal((await approve('ask', 'answer')).ok, true)
  assert.equal(frames.at(-1).active.pending.toolCallId, 'spend')
  assert.equal((await approve('spend', 'allow-once')).ok, false)
  assert.equal((await approve('spend', 'allow-session')).ok, false)
  assert.equal((await player.bridge.send({ workspaceId, kind: 'prompt' })).ok, false)
  assert.deepEqual(blocked, ['agent', 'generate', 'generate', 'agent'])
  assert.equal(frames.length, 3)
  off()
  assert.equal(player.play('split'), true)
  assert.equal(frames.length, 3)
  assert.equal(createReplay(empty, 'zh-CN', assert.fail, recording).play('agent'), false)
  assert.equal(createReplay(empty, 'en', assert.fail).play('agent'), false)
})
