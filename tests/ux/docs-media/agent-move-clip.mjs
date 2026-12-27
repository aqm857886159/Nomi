// A single edited walkthrough. Only the CLI entry starts Electron or writes files.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const scene = 'agent-move-clip'
const source = 'video-ai-shot-640x360'
const original = ['clip-a', 'clip-b', 'clip-c']
const moved = ['clip-a', 'clip-c', 'clip-b']
const fps = 30
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const save = (dir, name, value) => fs.writeFileSync(path.join(dir, name), value, { flag: 'wx' })
const json = (dir, name, value) => save(dir, name, JSON.stringify(value, null, 2) + '\n')

export function selectMoveClip(args, repoRoot) {
  const only = args.filter(arg => arg.startsWith('--only='))
  if (!only.some(arg => arg.slice(7).split(',').some(name => name.trim() === scene))) return null
  assert.deepEqual(only, [`--only=${scene}`], 'Use --only=agent-move-clip alone')
  const outputs = args.filter(arg => arg.startsWith('--out='))
  const out = outputs[0]?.slice(6)
  assert(outputs.length === 1 && out && path.isAbsolute(out) && !/^[\\/]{2}/.test(out),
    'Supply one local absolute --out directory')
  const dir = path.resolve(out)
  const relative = path.relative(repoRoot, dir)
  assert(dir !== path.parse(dir).root && (path.isAbsolute(relative) || relative.startsWith('..' + path.sep)),
    'Use a separate directory outside the checkout')
  return dir
}

function newBatch(dir) {
  for (let part = dir; part !== path.dirname(part); part = path.dirname(part)) {
    const stat = fs.lstatSync(part, { throwIfNoEntry: false })
    assert(!stat || stat.isDirectory(), 'No links or files in output path')
  }
  fs.mkdirSync(dir, { recursive: true })
  const latest = path.join(dir, 'latest.json')
  const previous = fs.lstatSync(latest, { throwIfNoEntry: false })
  if (previous) {
    assert(previous.isFile() && JSON.parse(fs.readFileSync(latest, 'utf8')).scene === scene,
      'Refusing to replace an unrelated index')
  }
  return fs.mkdtempSync(path.join(dir, scene + '-'))
}

export function lesson(locale) {
  assert(['zh-CN', 'en'].includes(locale))
  const t = (zh, en) => locale === 'en' ? en : zh
  const prompt = t('把最后一段挪到第二段前面。', 'Move the last clip before the second one.')
  return {
    prompt, t,
    labels: t(['A 开场', 'B 结尾', 'C 过渡'], ['A Opening', 'B Ending', 'C Bridge']),
    title: t('一句话调整镜头顺序', 'Reorder clips with one request'),
    intro: t('结尾来得太早？让 Nomi 把过渡镜头挪到中间，开场留在原位。',
      'Does the ending come too soon? Ask Nomi to move the bridge into the middle and leave the opening in place.'),
    done: t('已把 C 挪到 B 前面。现在是 A、C、B。', 'C now comes before B. The order is A, C, B.'),
    notice: t('演示使用预设助手回复，时间轴操作真实执行。画面经过剪辑。',
      'Scripted replies · Real timeline edit · Edited for clarity.'),
    steps: [
      t('打开项目，点「预览」。确认同一条视频轨上有三段，依次是 A 开场、B 结尾、C 过渡。',
        'Open your project and select Preview. Line up A Opening, B Ending and C Bridge on one video track.'),
      t('打开 Nomi 对话，发送这句话。', 'Open the Nomi chat and send this request.'),
      t('从高亮的 C 播放，看看过渡和结尾能否接上。播放头已经停在 C 的新起点。',
        'Find the highlighted C. The playhead is at its new start. Press Play to see how the bridge leads into the ending.'),
    ],
    result: t('顺序变成 A → C → B。想恢复原来的顺序，点这次回复里的「撤销」。',
      'The order is now A → C → B. To restore the original order, choose Undo in the reply to this request.'),
    help: [
      t('找不到第三段？把素材库里的视频加到预览下方的同一条视频轨上。',
        'Missing a clip? Add it from the library to the same video track below the preview.'),
      t('右侧只有片段属性？点属性面板上的 × 回到对话。',
        'Only seeing clip properties? Select × in the properties panel to return to the chat.'),
      t('顺序没变？先看这次回复，再核对当前项目、视频轨和已选的文字模型。',
        'Nothing moved? Read the reply, then check your project, video track and selected text model.'),
    ],
    // Source state, lesson seconds, release seconds, heading, caption, lower close-up.
    shots: [
      ['after', 3, 0, t('让过渡接上开场', 'Follow A with C'), t('一句话，把 C 移到 B 前面。', 'One request puts C before B.'), 'timeline'],
      ['before', 5, 1.5, t('打开预览', 'Open Preview'), t('先选好文字模型，再看 A、B、C 的顺序。', 'Choose a text model. Check the order A, B, C.'), 'timeline'],
      ['prompt', 7, 2.5, t('打开 Nomi，发送这句话', 'Open Nomi and send this'), prompt, 'input'],
      ['after', 7, 2.5, t('C 现在排第二', 'C now follows A'), t('播放头停在高亮片段的起点。', 'The playhead marks the start of the highlighted clip.'), 'timeline'],
      ['after', 4, 0, t('想换回去？', 'Prefer the first cut?'), t('点回复里的「撤销」。', 'Choose Undo in the reply.'), 'receipt'],
    ],
  }
}

export function clipLayout(frames, ids) {
  const n = Math.floor(frames / 3)
  assert(Number.isSafeInteger(frames) && n >= fps, 'Each clip needs at least one second')
  return ids.map((id, i) => {
    const offsetStartFrame = moved.indexOf(id) * n
    return { id, startFrame: i * n, endFrame: (i + 1) * n, frameCount: frames,
      offsetStartFrame, offsetEndFrame: frames - n - offsetStartFrame }
  })
}

function seedProject(media, copy, frames) {
  const clips = clipLayout(frames, original).map((clip, i) => ({
    ...clip, type: 'video', sourceNodeId: `shot-${i}`, label: copy.labels[i],
    url: media.video.url, thumbnailUrl: media.frame([1, 5, 3][i]).url,
  }))
  const nodes = clips.map(({ sourceNodeId: id, label, url, thumbnailUrl }, i) => {
    const result = { id: id + '-result', type: 'video', url, thumbnailUrl, createdAt: 1 }
    return { id, kind: 'video', title: label, prompt: '', categoryId: 'shots', references: [], runs: [],
      status: 'success', result, history: [result], position: { x: 80 + i * 460, y: 140 },
      size: { width: 420, height: 236 }, meta: { ...media.videoMeta(), previewHeight: 236 } }
  })
  return { nodes, payload: { timeline: {
    version: 1, fps, scale: 3, playheadFrame: 0, textClips: [], transitions: [],
    tracks: [
      { id: 'imageTrack', type: 'image', label: '', clips: [] },
      { id: 'videoTrack', type: 'video', label: copy.t('视频轨', 'Video'), clips },
      { id: 'audioTrack', type: 'audio', label: copy.t('音频轨', 'Audio'), clips: [] },
    ],
  } } }
}

function toolResult(body, id) {
  const messages = body.messages.filter(message => message.role === 'tool' && message.tool_call_id === id)
  assert.equal(messages.length, 1)
  // The tool may append human-facing instructions after its compact JSON record.
  return JSON.parse(messages[0].content.split('\n')[0])
}

function checkRead(read, before, copy) {
  assert(read.operation === 'read_timeline' && read.valid && read.revision && read.fps === fps)
  assert.deepEqual(read.pictures.map(p => p.id), original)
  read.pictures.forEach((p, i) => {
    const clip = before[i]
    assert(p.type === 'video' && p.sourceAvailable && p.label === copy.labels[i])
    assert.deepEqual([p.startFrame, p.endFrame, p.sourceWindow.startFrame, p.sourceWindow.endFrame],
      [clip.startFrame, clip.endFrame, clip.offsetStartFrame, clip.frameCount - clip.offsetEndFrame])
  })
}

export function checkEvidence(proof, locale, frames) {
  const n = Math.floor(frames / 3)
  assert.equal(proof.locale, locale)
  assert.equal(proof.prompt, lesson(locale).prompt)
  assert.equal(proof.source, source)
  assert.deepEqual(proof.before, clipLayout(frames, original))
  assert.deepEqual(proof.result, clipLayout(frames, moved))
  assert.deepEqual(proof.undone, proof.before)
  assert(proof.readRevision && proof.readRevision === proof.baseRevision && proof.applied === true)
  assert.deepEqual(proof.marks, [['changed', 'clip-c', n]])
  assert(proof.playhead && proof.playhead === proof.highlight)
  assert.deepEqual(proof.pictures, [['ai-shot.mp4', Number((n / fps).toFixed(1))]])
  assert.deepEqual(proof.requests, { text: 3, media: 0, external: 0, guarded: true })
}

async function directEdit(smoke, panel, copy, before, readBack, snap) {
  const { COMPOSER_INPUT, COMPOSER_SEND, hasToolResult, recorded } = await import('../agent-runtime-walk-support.mjs')
  const { flattenRequestText } = await import('../agent-runtime-fixture.mjs')
  const { clickOrFail, expect } = await import('../_assert.mjs')
  const fixture = smoke.needs.loopbackProvider
  const first = fixture.expectText({
    label: 'Read the three clips', match: body => flattenRequestText(body).includes(copy.prompt) && !hasToolResult(body, 'read1'),
    reply: { type: 'tool', id: 'read1', name: 'read_timeline', args: {} },
  })
  const plan = fixture.expectText({ label: 'Plan the move', reply: { type: 'hold' },
    match: body => hasToolResult(body, 'read1') && !hasToolResult(body, 'move1') })
  const done = fixture.expectText({ label: 'Confirm the move', reply: { type: 'hold' },
    match: body => hasToolResult(body, 'move1') })
  const input = panel.locator(COMPOSER_INPUT).first()
  await input.fill(copy.prompt)
  const send = panel.locator(COMPOSER_SEND + '[data-v4-send-intent="send"]')
  await expect(send).toBeEnabled()
  assert.equal(await input.evaluate(el => (el.value ?? el.innerText).trim()), copy.prompt)
  assert(await input.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
    'The message is clipped inside the composer')
  await snap('prompt', { input })
  await clickOrFail(send, 'Send the request to move C before B')
  const { body } = await recorded(first.received, 'read_timeline')
  assert.equal(body.model, smoke.needs.fixtureTextModel.modelKey)
  assert(body.tools.some(tool => tool.function.name === 'move_clips'))
  const read = toolResult((await recorded(plan.received, 'current timeline')).body, 'read1')
  checkRead(read, before, copy)
  assert.deepEqual(await readBack(), before)
  const [, second, last] = read.pictures
  plan.release({ type: 'tool', id: 'move1', name: 'move_clips',
    args: { moves: [{ clipId: last.id, beforeClipId: second.id }] } })
  const receipt = toolResult((await recorded(done.received, 'move_clips')).body, 'move1')
  assert(receipt.ok && receipt.applied === true && receipt.replayed === false && receipt.baseRevision === read.revision)
  assert.equal(receipt.appliedOperationCount, 1)
  assert.deepEqual(receipt.changed.map(c => [c.op, c.clipId, c.startFrame]), [['move', last.id, second.startFrame]])
  done.release({ type: 'text', text: copy.done })
  await expect(panel).toContainText(copy.done)
  return { readRevision: read.revision, baseRevision: receipt.baseRevision, applied: receipt.applied }
}

export function checkCrop(box, target, image) {
  for (const rect of [box, target]) {
    assert(rect && rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 &&
      rect.x + rect.width <= image.width && rect.y + rect.height <= image.height, 'Control outside the capture')
  }
  assert(box.x <= target.x && box.y <= target.y &&
    box.x + box.width >= target.x + target.width && box.y + box.height >= target.y + target.height,
  'Crop cuts off a control')
}

export function checkPixels(rgba) {
  let low = 255
  let high = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const value = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3
    low = Math.min(value, low)
    high = Math.max(value, high)
  }
  assert(high - low > 24, 'Black or blank capture')
}

// Keep only these UI regions. Full-window pixels (including the test model selector) never go to disk.
async function capture(win, dir, state, controls, canvas) {
  const { screenshotSettled } = await import('../_assert.mjs')
  const image = await canvas.loadImage(await screenshotSettled(win, { scale: 'css', animations: 'disabled' }))
  const parts = {}
  for (const [name, locator] of Object.entries(controls)) {
    const target = await locator.boundingBox()
    const box = { x: Math.floor(target.x), y: Math.floor(target.y),
      width: Math.ceil(target.x + target.width) - Math.floor(target.x),
      height: Math.ceil(target.y + target.height) - Math.floor(target.y) }
    checkCrop(box, target, image)
    const crop = canvas.createCanvas(box.width, box.height)
    const ctx = crop.getContext('2d')
    ctx.drawImage(image, -box.x, -box.y)
    checkPixels(ctx.getImageData(0, 0, box.width, box.height).data)
    const bytes = crop.toBuffer('image/png')
    const file = `${state}-${name}.png`
    save(dir, file, bytes)
    parts[name] = { file, sha256: hash(bytes), target, box }
  }
  return parts
}

async function walk(smoke, { dir, copy, frames, locale, canvas }) {
  const { expect, proveProbe, expectAbsent } = await import('../_assert.mjs')
  const { PREVIEW_PANEL, COMPOSER_INPUT } = await import('../agent-runtime-walk-support.mjs')
  const { ensureAgentPanelOpen } = await import('../_shell.mjs')
  const { shownPictures } = await import('../_timelineRealFilm.mjs')
  const { uiText } = await import('../full-walk/invariants.mjs')
  const { stationTimeout } = await import('../_station-budget.mjs')
  const timeout = stationTimeout({ operations: 2 })
  const win = await smoke.openProject()
  const { vendorKey, modelKey } = smoke.needs.fixtureTextModel
  const model = await win.evaluate(() => JSON.parse(localStorage.getItem('nomi.assistantModel')))
  assert.deepEqual([model.vendorKey, model.modelKey], [vendorKey, modelKey])
  await win.locator('.nomi-stepper [data-mode="preview"]').first().click()
  const preview = win.locator('.workbench-preview').first()
  const timeline = preview.locator('.workbench-timeline').first()
  await expect(timeline).toBeVisible({ timeout })
  await ensureAgentPanelOpen(win, 'Open Nomi in Preview', { timeout })
  const panel = win.locator(PREVIEW_PANEL)
  await expect(panel.locator(COMPOSER_INPUT).first()).toBeVisible({ timeout })
  const notice = panel.getByRole('button', { name: copy.t('知道了', 'Got it'), exact: true }).first()
  if (await notice.isVisible()) await notice.click()

  const { projectId } = smoke.project
  const readBack = async () => {
    const record = await win.evaluate(id => window.nomiDesktop.projects.readAsync(id), projectId)
    assert.equal(record.payload.timeline.fps, fps)
    const clips = record.payload.timeline.tracks.flatMap(track => track.clips)
    return clips.sort((a, b) => a.startFrame - b.startFrame).map(clip => {
      const { id, startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame } = clip
      assert.equal(clip.type, 'video')
      assert.equal(clip.url, smoke.project.record.payload.timeline.tracks[1].clips[0].url)
      return { id, startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame }
    })
  }
  const order = async ids => {
    await expect.poll(readBack, { timeout }).toEqual(clipLayout(frames, ids))
    return readBack()
  }
  const film = preview.locator('video[data-preview-stage-role]:not([data-preview-stage-role="standby"])')
  const stills = {}
  const snap = async (state, controls) => {
    const clips = timeline.locator('[data-clip-id]')
    const positions = () => clips.evaluateAll(nodes => nodes.map(node => ({
      id: node.dataset.clipId, box: node.getBoundingClientRect().toJSON(),
    })).sort((a, b) => a.box.x - b.box.x))
    const expected = state === 'after' ? moved : original
    await expect.poll(async () => (await positions()).map(item => item.id), { timeout }).toEqual(expected)
    stills[state] = await capture(win, dir, state, { film, ...controls }, canvas)
    if (controls.timeline) {
      const visible = await positions()
      assert.deepEqual(visible.map(item => item.id), expected)
      for (const { box } of visible) checkCrop(stills[state].timeline.box, box, win.viewportSize())
    }
  }
  const before = await order(original)
  await expect.poll(() => shownPictures(win), { timeout }).toEqual([['ai-shot.mp4', 0]])
  await snap('before', { timeline })
  const edit = await directEdit(smoke, panel, copy, before, readBack, snap)
  const result = await order(moved)
  const bands = preview.locator('[data-plan-preview-band]')
  await expect(bands).toHaveCount(1, { timeout })
  const provenBy = await proveProbe(bands, 'C is highlighted')
  const marks = await bands.evaluateAll(nodes => nodes.map(({ dataset: d }) =>
    [d.planPreviewBand, d.planPreviewClipId, Number(d.planPreviewStartFrame)]))
  const highlight = await bands.evaluate(node => node.style.transform)
  const head = preview.locator('.workbench-timeline__playhead').first()
  const readHead = () => head.evaluate(node => node.style.transform)
  await expect.poll(readHead, { timeout }).toBe(highlight)
  const expectedPicture = [['ai-shot.mp4', Number((result[1].offsetStartFrame / fps).toFixed(1))]]
  await expect.poll(() => shownPictures(win), { timeout }).toEqual(expectedPicture)
  const pictures = await shownPictures(win)
  const playhead = await readHead()
  const receipt = panel.locator('[data-v4-block="tool"]:visible').filter({ has: win.locator('[data-v4-receipt-view]') })
  const undo = receipt.getByRole('button', { name: uiText(locale, 'common.undo') })
  await expect(undo).toBeVisible({ timeout })
  await snap('after', { timeline, receipt })
  const dimensions = win.viewportSize()
  checkCrop(stills.after.receipt.box, await undo.boundingBox(), dimensions)
  checkCrop(stills.after.timeline.box, await bands.boundingBox(), dimensions)
  const proof = { locale, prompt: copy.prompt, source, frames, before, result, ...edit, marks, playhead, highlight,
    pictures, stills, viewport: dimensions }
  // Preserve the moved project as a portable list of source windows before undoing the real edit.
  json(dir, 'timeline.json', { source, fps, labels: Object.fromEntries(original.map((id, i) => [id, copy.labels[i]])), before, result })
  await undo.click()
  const undone = await order(original)
  await expectAbsent(bands, { provenBy, message: 'Undo removes the highlight' })
  return { ...proof, undone }
}

async function recordLocaleDraft(options) {
  const { repoRoot, locale, theme, copy, frames, FFMPEG, scratch } = options
  const { launchCoreSmoke, readCoreSmokeEnvironment } = await import('../core-smoke/fixture.mjs')
  const { startEgressWatch, classifyEgress } = await import('../full-walk/egress.mjs')
  const env = readCoreSmokeEnvironment()
  assert(env.fixture === 'empty' && !env.profileCopyRoot && !process.env.NOMI_UI_USER_DATA)
  assert(!env.locale || env.locale === locale, 'Core smoke locale conflicts with the selected locale')
  const home = path.join(scratch, 'home')
  const appData = path.join(home, 'AppData', 'Roaming')
  fs.mkdirSync(appData, { recursive: true })
  const guard = await startEgressWatch({ logFile: path.join(scratch, 'network.jsonl') })
  let smoke, proof, video
  try {
    smoke = await launchCoreSmoke({
      name: 'Move', locale, emptyViewport: { width: 1280, height: 800 },
      syntheticCredentialStorage: true, needs: ['loopbackProvider', 'fixtureTextModel'],
      preferences: { 'nomi-color-scheme': theme, 'nomi.timelinePanel.collapsed': '0' },
      seed(media) {
        video = media.video.relative
        return seedProject(media, copy, frames)
      },
      extras: {
        mainRequire: [path.join(repoRoot, 'tests/ux/_quietWalk.cjs')],
        env: { ...guard.env, USERPROFILE: home, HOME: home, APPDATA: appData,
          NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_WALK_URL_REDIRECTS: '',
          NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '', NOMI_TEST_NETWORK_REDIRECTS: '', NOMI_WALK_NET_BODIES: '' },
      },
    })
    try {
      assert(smoke.fixture === 'empty' && smoke.isolatedCredentials && smoke.locale === locale)
      assert.equal(new URL(smoke.needs.loopbackProvider.baseURL).hostname, '127.0.0.1')
      // Strip audio only from the isolated fixture copy, before the project is opened.
      const local = path.join(smoke.project.projectRoot, video)
      const silent = path.join(scratch, 'silent.mp4')
      execFileSync(FFMPEG, ['-v', 'error', '-n', '-i', local, '-map', '0:v:0', '-c:v', 'copy', '-an', silent])
      fs.copyFileSync(silent, local)
      proof = await walk(smoke, options)
    } finally {
      await smoke.close()
    }
  } finally {
    await guard.close()
  }
  const fixture = smoke.needs.loopbackProvider
  fixture.assertClean()
  const entries = guard.read()
  const { guardReady } = classifyEgress(entries, new Map())
  proof.requests = {
    guarded: guardReady, external: entries.filter(entry => entry.kind !== 'guard-loaded').length,
    text: fixture.requests.length,
    media: fixture.images.length + fixture.videos.length + fixture.speeches.length + fixture.uploads.length,
  }
  checkEvidence(proof, locale, frames)
  return proof
}

const formats = [
  { file: scene + '.webm', width: 1280, height: 720, codec: 'vp9', rate: 12 },
  { file: 'short.mp4', width: 1080, height: 1920, codec: 'h264', rate: 24 },
  { file: 'release.mp4', width: 1280, height: 720, codec: 'h264', rate: 24 },
]

export function cutList(proof, file) {
  const { rate } = formats.find(format => format.file === file)
  let cursor = 0
  const cuts = []
  for (const [state, full, release, title, caption, focus] of lesson(proof.locale).shots) {
    const seconds = file === 'release.mp4' ? release : full
    if (!seconds) continue
    const inputs = ['film', focus].map(key => {
      const part = proof.stills[state][key]
      assert.equal(part.file, `${state}-${key}.png`)
      assert.match(part.sha256, /^[a-f0-9]{64}$/)
      return part
    })
    const end = cursor + seconds * rate
    cuts.push({ state, title, caption, focus, inputs, seconds, inFrame: cursor, outFrame: end })
    cursor = end
  }
  return cuts
}

function readAsset(dir, file) {
  const full = path.join(dir, file)
  const info = fs.lstatSync(full)
  assert(info.isFile() && info.size > 0, `Empty or missing ${file}`)
  return fs.readFileSync(full)
}

async function compose(options, proof, cut, format) {
  const { canvas, dir, copy } = options
  const { width, height } = format
  const portrait = height > width
  const page = canvas.createCanvas(width, height)
  const ctx = page.getContext('2d')
  const margin = portrait ? 60 : 56
  const span = width - margin * 2
  const mint = '#a1efce'
  const white = '#fbf8f1'
  ctx.fillStyle = '#122224'
  ctx.fillRect(0, 0, width, height)
  function text(value, x, y, size, color, limit = span, weight = 600) {
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    do {
      ctx.font = `${weight} ${size--}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`
    } while (size > 22 && ctx.measureText(value).width > limit)
    assert(ctx.measureText(value).width <= limit, 'Caption overflow')
    ctx.fillText(value, x, y)
  }
  const [film, detail] = await Promise.all(cut.inputs.map(async part => {
    const bytes = readAsset(dir, part.file)
    assert.equal(hash(bytes), part.sha256)
    const image = await canvas.loadImage(bytes)
    assert.deepEqual([image.width, image.height], [part.box.width, part.box.height])
    checkCrop(part.box, part.target, proof.viewport)
    return image
  }))
  function place(image, x, y, w, h) {
    const scale = Math.min(w / image.width, h / image.height)
    const dw = image.width * scale
    const dh = image.height * scale
    ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  }
  text(copy.t('Nomi   /   剪辑手册', 'Nomi   /   EDITING GUIDE'), margin, portrait ? 135 : 58, portrait ? 36 : 22, mint)
  text(cut.title, margin, portrait ? 300 : 142, portrait ? 76 : 54, white)
  text(cut.caption, margin, portrait ? 410 : 218, portrait ? 46 : 32, mint, span, 500)
  const clips = cut.state === 'after' ? proof.result : proof.before
  const order = clips.map(clip => copy.labels[original.indexOf(clip.id)]).join('    /    ')
  if (portrait) {
    place(film, margin, 500, span, 540)
    text(order, margin, 1170, 54, white)
    place(detail, margin, 1250, span, 350)
  } else {
    place(film, margin, 288, 490, 290)
    text(order, 590, 320, 34, white, 630)
    place(detail, 590, 370, 630, 190)
  }
  ctx.fillStyle = '#465858'
  ctx.fillRect(margin, portrait ? 1700 : 618, span, 2)
  text(copy.notice, margin, portrait ? 1760 : 660, portrait ? 31 : 21, '#c6d3cf', span, 400)
  return page
}

const sampleWidth = 64
const sampleHeight = 36
function signature(canvas, page) {
  const small = canvas.createCanvas(sampleWidth, sampleHeight)
  const ctx = small.getContext('2d')
  ctx.drawImage(page, 0, 0, sampleWidth, sampleHeight)
  return ctx.getImageData(0, 0, sampleWidth, sampleHeight).data
}

// Compare every decoded frame to its own uncompressed slide. Check the full sequence, including the last cut.
export function checkDecoded(pixels, cuts, samples) {
  const stride = samples[0].length
  assert(stride > 0 && pixels.length === stride * cuts.at(-1).outFrame, 'Missing or extra frames')
  cuts.forEach(({ inFrame, outFrame }, i) => {
    const sample = samples[i]
    checkPixels(sample)
    for (let frame = inFrame; frame < outFrame; frame++) {
      const actual = pixels.subarray(frame * stride, (frame + 1) * stride)
      checkPixels(actual)
      let difference = 0
      for (let j = 0; j < stride; j++) difference += Math.abs(actual[j] - sample[j])
      assert(difference / stride < 14, `Frame ${frame} does not match its source`)
    }
  })
}

async function encodeMovie(options, proof, format) {
  const { dir, scratch, encodeFrames, FFMPEG, FFPROBE, canvas } = options
  const { file, rate, width, height, codec } = format
  const cuts = cutList(proof, file)
  const frames = []
  const samples = []
  for (const cut of cuts) {
    const page = await compose(options, proof, cut, format)
    const name = `${file}-${cut.inFrame}.png`
    save(scratch, name, page.toBuffer('image/png'))
    frames.push({ file: name, seconds: cut.seconds })
    samples.push(signature(canvas, page))
  }
  const target = path.join(dir, file)
  const codecArgs = codec === 'vp9'
    ? ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '6', '-b:v', '0', '-crf', '22']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-movflags', '+faststart']
  const count = cuts.at(-1).outFrame
  encodeFrames(path.join(scratch, file + '.txt'), frames, target, [
    '-vf', `fps=${rate},format=yuv420p`, '-frames:v', String(count), '-threads', '2', ...codecArgs,
  ], rate)
  const { streams, format: meta } = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries',
    'stream=codec_type,codec_name,width,height,avg_frame_rate:format=duration', '-of', 'json', target], { encoding: 'utf8' }))
  assert.equal(streams.length, 1, 'Expected one silent video stream')
  const stream = streams[0]
  assert.deepEqual([stream.codec_type, stream.codec_name, stream.width, stream.height, stream.avg_frame_rate],
    ['video', codec, width, height, `${rate}/1`])
  assert(Math.abs(Number(meta.duration) - count / rate) < 1 / rate, 'Wrong duration')
  const pixels = execFileSync(FFMPEG, ['-v', 'error', '-xerror', '-i', target,
    '-vf', `scale=${sampleWidth}:${sampleHeight}:flags=area`, '-fps_mode', 'passthrough',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: (count + 1) * samples[0].length })
  checkDecoded(pixels, cuts, samples)
  return { ...format, frames: count, seconds: count / rate, cuts }
}

export function writeGuide({ locale, locales, dir, copy }) {
  const { title, intro, notice, prompt, steps, result, help, t } = copy
  const body = `<p>${intro}</p>
<video controls muted playsinline preload="metadata" src="./${scene}.webm" aria-label="${title}"></video>
<p><small>${notice}</small></p>
<h2>${t('三步调整顺序', 'Reorder in three steps')}</h2>
<p>${t('开始前，先接入文字助手并选好文字模型。', 'Before you start, connect the assistant and select a text model.')}</p>
<ol>
<li>${steps[0]}</li>
<li>${steps[1]}<blockquote>${prompt}</blockquote></li>
<li>${steps[2]}</li>
</ol>
<h2>${t('检查结果与撤销', 'Check the result and undo')}</h2>
<p>${result}</p>
<h2>${t('卡住了怎么办', 'Troubleshooting')}</h2>
${help.map(line => `<p>${line}</p>`).join('\n')}`
  save(dir, 'index.mdx', `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(intro)}\ndraft: true\n---\n\n${body}\n`)
  const nav = locales.filter(lang => lang !== locale).map(lang =>
    `<a lang="${lang}" href="../${lang}/index.html">${lang === 'en' ? 'English' : '中文'}</a>`).join(' ')
  save(dir, 'index.html', `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${title} · Nomi</title>
<style>
:root{color-scheme:light dark;--paper:light-dark(#fcfbf8,#1c1b19);--ink:light-dark(#22201b,#f8f6f1);
--muted:light-dark(#68645b,#c2bcb0);--accent:light-dark(#215889,#9dccfc);--line:color-mix(in srgb,currentColor 16%,transparent)}
body{max-width:50rem;margin:auto;padding:clamp(1rem,4vw,3rem);font:1.05rem/1.7 system-ui,sans-serif;color:var(--ink);background:var(--paper)}
header,footer{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;font-size:.9rem}
header{justify-content:space-between;padding-bottom:.9rem;border-bottom:1px solid var(--line)}
footer{margin-top:2.25rem;padding:1.25rem 0;border-top:1px solid var(--line)}
a{color:var(--accent);text-underline-offset:.22em}h1{margin:1em 0 .4em;font-size:clamp(1.8rem,5vw,2.75rem);line-height:1.22;text-wrap:balance}
h2{font-size:1.32rem;margin:1.7em 0 .6em}p{margin:.6em 0}small{color:var(--muted);font-size:.85rem}
video{display:block;margin-top:1.5rem;width:100%;aspect-ratio:16/9;border-radius:.75rem;background:#1c1b19}
ol{padding-left:1.5rem}li{padding-left:.25rem;margin:1rem 0}li::marker{font-weight:650;color:var(--accent)}
blockquote{margin:.8rem 0;padding:.8rem 1rem;border-left:3px solid var(--accent);background:color-mix(in srgb,var(--accent) 7%,transparent);user-select:all}
</style></head><body><header><strong>Nomi · ${t('内部预览', 'Internal draft')}</strong>${nav}</header>
<main><h1>${title}</h1>${body}</main>
<footer><a href="./short.mp4">${t('竖版短片', 'Vertical short')}</a>
<a href="./release.mp4">${t('发版备选镜头', 'Release excerpt')}</a></footer></body></html>`)
}

function digest(dir, file) {
  return { file, sha256: hash(readAsset(dir, file)) }
}

const draftFiles = ['index.html', 'index.mdx', 'proof.json', 'timeline.json']

export async function writeDraft(options, proof, encode) {
  const { dir, batch, commit, locale, asset, frames } = options
  const identity = { scene, batch, commit, locale, source, asset, status: 'internal-review' }
  json(dir, 'proof.json', { ...identity, ...proof })
  writeGuide(options)
  const movies = []
  for (const spec of formats) {
    const movie = await encode(options, proof, spec)
    movies.push({ ...movie, ...digest(dir, spec.file) })
  }
  const files = draftFiles.map(name => digest(dir, name))
  json(dir, 'cuts.json', { ...identity, frames, fps, summary: options.copy.intro,
    timing: 'Zero-based frames, inclusive in, exclusive out. Edited stills.', files, movies })
  return { ...identity, ...digest(dir, 'cuts.json') }
}

// Re-read each finished bundle before changing the single pointer. No previous run is an input.
function checkBundle(dir, record, seen) {
  assert.deepEqual(digest(dir, 'cuts.json'), { file: record.file, sha256: record.sha256 }, 'Digest mismatch: cuts.json')
  const manifest = JSON.parse(readAsset(dir, record.file))
  const proof = JSON.parse(readAsset(dir, 'proof.json'))
  assert.equal(record.status, 'internal-review')
  for (const key of ['scene', 'batch', 'commit', 'locale', 'source', 'asset', 'status']) {
    assert.equal(manifest[key], record[key])
    assert.equal(proof[key], record[key])
  }
  assert.equal(proof.frames, manifest.frames)
  checkEvidence(proof, record.locale, manifest.frames)
  assert.deepEqual(manifest.files, draftFiles.map(name => digest(dir, name)), 'Draft file digest mismatch')
  assert.deepEqual(manifest.movies.map(movie => movie.file), formats.map(spec => spec.file))
  for (const [i, movie] of manifest.movies.entries()) {
    const spec = formats[i]
    for (const key of Object.keys(spec)) assert.equal(movie[key], spec[key])
    assert.equal(movie.frames, movie.cuts.at(-1).outFrame)
    assert.equal(movie.seconds, movie.frames / spec.rate)
    assert.equal(digest(dir, movie.file).sha256, movie.sha256, `Digest mismatch: ${movie.file}`)
    assert(!seen.has(movie.sha256), 'Duplicate movie')
    seen.add(movie.sha256)
    assert.deepEqual(movie.cuts, cutList(proof, movie.file))
    for (const { inputs } of movie.cuts) {
      for (const input of inputs) {
        assert.equal(digest(dir, input.file).sha256, input.sha256, `Digest mismatch: ${input.file}`)
        checkCrop(input.box, input.target, proof.viewport)
      }
    }
  }
}

export function indexBatch(root, identity, locales, records) {
  const seen = new Set()
  assert.equal(path.basename(root), identity.batch, 'Batch directory mismatch')
  assert(locales.length > 0)
  assert.deepEqual(records.map(record => record.locale), locales, 'Incomplete or mismatched locales')
  for (const record of records) {
    for (const key of ['scene', 'batch', 'commit', 'source', 'asset']) assert.equal(record[key], identity[key], `Mismatched ${key}`)
    checkBundle(path.join(root, record.locale), record, seen)
  }
  const { batch } = identity
  const index = { ...identity, drafts: records.map(({ locale, sha256 }) =>
    ({ locale, guide: `${batch}/${locale}/index.html`, cuts: `${batch}/${locale}/cuts.json`, sha256 })) }
  json(root, 'latest.tmp', index)
  fs.renameSync(path.join(root, 'latest.tmp'), path.join(path.dirname(root), 'latest.json'))
  return index
}

export async function recordMoveClip(options) {
  const { destination, locales, repoRoot, videoFrames } = options
  const { requireRealMediaAssets } = await import('../fixtures/realMedia.mjs')
  const { makeTempDir, cleanupTestTemp } = await import('../../../scripts/_test-temp.mjs')
  const { default: canvas } = await import('@napi-rs/canvas')
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  assert.match(commit, /^[0-9a-f]{40}$/)
  const file = requireRealMediaAssets([source]).assets.get(source).file
  const asset = hash(fs.readFileSync(file))
  const frames = videoFrames(file)
  clipLayout(frames, original)
  const root = newBatch(destination)
  const batch = path.basename(root)
  const records = []
  console.log(`docs-media: ${root}`)
  for (const locale of locales) {
    const dir = path.join(root, locale)
    fs.mkdirSync(dir)
    const scratch = makeTempDir('nomi-docs-media-')
    try {
      const take = { ...options, locale, dir, scratch, commit, batch, asset, frames, canvas, copy: lesson(locale) }
      const proof = await recordLocaleDraft(take)
      records.push(await writeDraft(take, proof, encodeMovie))
    } finally {
      cleanupTestTemp(scratch)
    }
  }
  const index = indexBatch(root, { scene, batch, commit, source, asset }, locales, records)
  for (const item of index.drafts) console.log(`Local draft: ${path.join(destination, item.guide)}`)
}
