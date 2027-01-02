// 网页素材存到本机那一刻，长度、小图、是什么都跟着到——R13 零额度真机走查，用登记过的真素材（15 秒）。
// 2026-12-23 实测旧代码：配乐节点第一次打开多半是 00:00；从「镜头」分类拖进时间轴变成图片轨上的 3 秒；视频进剪辑节点是 6 秒。
//
//   song / song-deaf   配乐节点第一次打开就是 00:15，盘上也有；链接死了重开还是。deaf：播放器一声不响也一样。
//   placed             配乐放进时间轴是 15 秒的声音段（「镜头」分类点图标、「声音」分类拖过去）；老项目没记长度的打开就补上；
//                      老项目里已经放成图片的配乐：不替创作者改，导出点名，删掉就能导出。
//   music-early(-drag) 配乐还在存就点进、拖进时间轴，两个次序都走：落下来就是 15 秒，存完也没变；刚放好又点一次，不多放、马上说一声。
//   sound-*            视频有没有声音：本机、网页各一条有声音但波形画不出来的、各一条真没有声轨的，
//                      再加一条网页那头 12 秒才答话的（问不出来就说不知道，不说成没有声音），中英各一份。
//   clip-fill          视频连进、拖进剪辑节点，正在存时、存完后都是 15 秒；链接死了照样导出，片长和节点显示的一样。
//   clip-dead          剪辑节点导出、链接死了没存过：点名、不出片；链接好了再点一次就有。
//   clip-edited        剪辑节点导出、有一段坏了：只导单段时也按节点上的位置点名；准备时把那段删掉就不再点名，说时间轴刚改过；再点一次就有。
//   pictures           正在存时就放上去的，存完有小图；链接死了重开，四处小图都在，来源节点删了也一样。
//   quiet              素材全在本机、长度小图都齐的老项目，打开不写盘。
//   run-*              制作流程导出：链接正常、死了但存过、死了没存过（停在这一步，任务卡点名，中英各一份）。
//
// 用法：pnpm run build && node tests/ux/web-media-length.walk.mjs [--only <情形,情形>]
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectAbsent, expectText, expectVisibleText, proveProbe } from './_assert.mjs'
import { ENDLESS_SECONDS } from './_longTimeline.mjs'
import { soundVideos } from './_soundVideos.mjs'
import { EXPORT_GATE_ID, writeAwaitingExportRun } from './_awaitingExportRun.mjs'
import { findCanvasBlankPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { canvasFitView, openRailDrawer, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FPS, ID, check, checkFilm, finish, local, outDir, passedChecks, scene, shotLabel, until } from './_webMediaScene.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const LONG = 15
/** 点了按钮多久之内要有一句话。 */
const SAYS_WITHIN = 2_000
/** 剪辑节点自己那条轴每秒几帧。 */
const CLIP_NODE_FPS = 30
const near = (value, seconds) => typeof value === 'number' && Math.abs(value - seconds) < 0.1
const node = (win, id) => win.locator(`article[data-node-id="n-${id}"]`).first()
const nodeOnDisk = (payload, id) => payload.generationCanvas.nodes.find((one) => one.id === `n-${id}`)
const clipsOn = (payload, type) => payload.timeline.tracks.find((track) => track.type === type)?.clips ?? []

/** 选中一个素材节点，交回它那颗「加入时间轴」；点它是放进去，拖它是拖到想放的地方。 */
async function timelineButton(win, id) {
  const blank = await findCanvasBlankPoint(win, { inset: 40 })
  await win.mouse.click(blank.x, blank.y)
  const target = node(win, id)
  await expect(target, '画布上能看到待放入的素材 ' + id).toBeVisible()
  const box = await target.boundingBox()
  if (!box?.width || !box.height) throw new Error('画布素材没有可点的面积 ' + id)
  await target.click({ position: { x: box.width / 2, y: box.height / 5 } })
  const button = node(win, id).locator('[data-node-floating-toolbar] [data-toolbar-action="add-to-timeline"]')
  await button.waitFor({ timeout: stationTimeout({ operations: 1 }) })
  return button
}

/** 拖到可见声音段最右边。DOM 按 id 排，坐标随整片缩放，每段少画 1 px 留缝。 */
async function dragAfterAudio(source, lane) {
  await expect(lane).toBeVisible()
  const targetPosition = await lane.evaluate((row) => {
    const box = row.getBoundingClientRect()
    const clips = row.querySelectorAll('[data-testid="timeline-clip"]')
    const end = Math.max(...Array.from(clips, (clip) => clip.getBoundingClientRect().right + 1))
    const y = box.height / 2
    if (!Number.isFinite(end) || !row.contains(document.elementFromPoint(end, box.top + y))) throw new Error('声音段末尾没有可见的拖放位置')
    return { x: end - box.left, y }
  })
  await source.dragTo(lane, { targetPosition })
}

const audioClips = (payload) => payload.timeline.tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips)

const clipNode = (clips) => ({
  id: 'n-cut', kind: 'clip', categoryId: 'shots', title: '剪辑', position: { x: 160, y: -120 }, size: { width: 760, height: 140 }, status: 'idle',
  meta: { clip: { nodeRole: 'clip', sourceNodeIds: clips.map((clip) => clip.id), clips } },
})
const inClipNode = (id, label, url, more) => ({ id: `n-${id}`, sourceNodeId: `n-${id}`, type: 'video', label, url, durationSeconds: LONG, trimStart: 0, trimEnd: LONG, ...more })
const emptyTimeline = (payload) => { for (const track of payload.timeline.tracks) track.clips = [] }
/** 节点上最后一段在第几秒结束。 */
const clipNodeEnd = (win) => node(win, 'cut').locator('[data-testid="clip-node-clip"]').evaluateAll(
  (all, fps) => Math.max(...all.map((el) => Number(el.dataset.persistedEndFrame))) / fps, CLIP_NODE_FPS)
/** 剪辑节点上每一段几秒。 */
const clipSeconds = (win) => node(win, 'cut').locator('[data-testid="clip-node-clip"]').evaluateAll(
  (all, fps) => all.map((el) => (Number(el.dataset.persistedEndFrame) - Number(el.dataset.persistedStartFrame)) / fps), CLIP_NODE_FPS)
const toCanvas = (win) => clickOrFail(win.getByTestId('clip-node-export-menu').getByRole('button', { name: uiText('zh-CN', 'generationCommon.clipNode.exportToCanvas') }), '到画布')
async function exportFromClipNode(win) {
  await node(win, 'cut').locator('[data-testid="clip-node-clip"]').first().click()
  await clickOrFail(node(win, 'cut').getByTestId('clip-node-export'), '剪辑节点的导出')
  await toCanvas(win)
}
const clipNodeSays = (win) => node(win, 'cut').getByRole('status')

/** 这几张图或视频画面真画得出来，而且读的是本机那份。 */
async function picturesShow(label, win, selector, count) {
  const read = () => win.locator(selector).evaluateAll((all) => Promise.all(all.map(async (el) => {
    if (el instanceof HTMLVideoElement && !el.poster) {
      const url = el.currentSrc || el.getAttribute('src') || ''
      const wide = !el.error && el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? el.videoWidth : 0
      return { from: url.split('/assets/')[0], wide }
    }
    const url = el.poster || el.currentSrc || /url\("?([^")]+)/.exec(el.style.backgroundImage)?.[1] || ''
    const image = new Image()
    image.src = url
    return { from: url.split('/assets/')[0], wide: await image.decode().then(() => image.naturalWidth, () => 0) }
  })))
  await expect.poll(async () => (await read()).filter((one) => one.wide > 0 && (one.from.startsWith('nomi-local:') || one.from.startsWith('data:') || one.from.startsWith('blob:'))).length,
    { timeout: stationTimeout({ operations: 3 }), message: label }).toBe(count)
  check(true, label)
}

try {
  for (const name of ['song', 'song-deaf']) {
    await scene(name, { into: 'generation', deaf: name.endsWith('deaf'), whileOpening: 200, clips: (origin) => [['music', 'audio', '配乐', `${origin}/music.m4a`, true]] }, async ({ win, web, taken, onDisk, reopen, shot }) => {
      const shows = async (label) => { await expectText(node(win(), 'music'), /\/ 00:15/, label); check(true, `${label}：配乐节点是 00:15`) }
      await shows('第一次打开')
      await until('长度存进项目文件', () => near(nodeOnDisk(onDisk(), 'music').result.durationSeconds, LONG))
      check(taken.join() === '/music.m4a', '第一次打开：只取一遍', taken)
      await shot('opened')
      web(404)
      await reopen()
      await shows('链接死了重开')
      check(taken.length === 0, '链接死了重开：一遍都不取', taken)
      await shot('reopened')
    })
  }

  await scene('placed', {
    into: 'generation', whileOpening: 200,
    clips: (origin) => [
      ['video', 'video', '镜头一', local('video.mp4'), true],
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
      ['bgm', 'audio', '片尾曲', `${origin}/music-b.m4a`, true],
      ['old', 'audio', '老配乐', local('music.m4a'), true],
    ],
    change: (payload, origin) => {
      nodeOnDisk(payload, 'bgm').categoryId = 'audio'
      for (const track of payload.timeline.tracks) {
        if (track.type === 'audio') track.clips = []
        // 旧版把「镜头」分类里的配乐放成了图片轨上的 3 秒。
        if (track.type === 'image') track.clips = [{ id: 'c-stray', type: 'image', sourceNodeId: 'n-music', label: '配乐', url: `${origin}/music.m4a`, startFrame: 96, endFrame: 168, frameCount: 72, offsetStartFrame: 0, offsetEndFrame: 0 }]
      }
    },
  }, async ({ win, onDisk, films, film, jobs, exportFilm, said, shot }) => {
    await expectText(node(win(), 'old'), /\/ 00:15/, '老项目')
    check(true, '老项目没记长度的本机配乐：打开就补上，不用点播放')
    await until('网页配乐存好', () => near(nodeOnDisk(onDisk(), 'music').result.durationSeconds, LONG))
    await win().locator('[data-timeline-strip]').click()
    // 空着的声音轨不画出来，放上第一段才有。
    const lane = win().locator('.workbench-generation__timeline [data-testid="timeline-track"][data-track-type="audio"]')
    const placed = () => audioClips(onDisk()).map((clip) => [clip.type, clip.label, clip.startFrame / FPS, clip.endFrame / FPS].join(' '))

    await clickOrFail(await timelineButton(win(), 'music'), '把「镜头」分类里的配乐加入时间轴')
    await until('第一段放上去', () => placed().length === 1)
    check(placed()[0] === 'audio 配乐 0 15', '「镜头」分类里的配乐：15 秒的声音段', placed())

    await openRailDrawer(win(), 'catalog')
    const category = win().locator('[data-category-id="audio"]')
    if (await category.getAttribute('data-active') !== 'true') await category.click()
    await expect(category).toHaveAttribute('data-active', 'true')
    await win().keyboard.press('Escape')
    await node(win(), 'bgm').waitFor({ timeout: stationTimeout({ operations: 1 }) })
    await dragAfterAudio(await timelineButton(win(), 'bgm'), lane)
    await until('第二段放上去', () => placed().length >= 2)
    check(clipsOn(onDisk(), 'audio').length === 2 && placed().join(' / ') === 'audio 配乐 0 15 / audio 片尾曲 15 30', '「声音」分类里的配乐，拖过去：15 秒的声音段，接在后面', placed())
    await shot('placed')

    const stray = () => clipsOn(onDisk(), 'image').map((clip) => [clip.type, clip.startFrame, clip.endFrame].join(' ')).join()
    check(stray() === 'image 96 168', '老项目里放成图片的那段：没有替创作者改', stray())
    await switchWorkspace(win(), 'preview')
    await win().locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await win().locator('[data-clip-id="c-stray"]:visible').click()
    await shot('stray')
    await exportFilm()
    const lines = await said()
    check(/0:04 处的「[^」]+」/.test(lines.join()) && films().length === 0 && jobs().length === 0, '放成图片的那段：导出点名是它，不出片', lines)
    await shot('stray-named')
    await win().locator('[data-clip-id="c-stray"]:visible').click()
    await win().keyboard.press('Delete')
    await until('删掉了', () => stray() === '')
    await exportFilm()
    check(films().length === 1, '删掉它再导出：有成片', films())
    checkFilm(film(films()[0]), '删掉放错的那段以后', LONG * 2)
  })

  // 两个次序都走：先点后拖、先拖后点。时间轴没再动过就又点一次：不多放一份，马上说一声，不能一声不响。
  for (const [name, order] of [['music-early', ['点', '拖', '再点']], ['music-early-drag', ['拖', '再点']]]) {
    await scene(name, {
      into: 'generation', whileOpening: 'hold',
      clips: (origin) => [
        ['video', 'video', '镜头一', local('video.mp4'), true],
        ['old', 'audio', '片头曲', local('music.m4a'), true],
        ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
      ],
      // 时间轴上先只有片头曲那 4 秒：空着的声音轨不画出来，没有地方可拖。
      change: (payload) => { for (const track of payload.timeline.tracks) track.clips = track.clips.filter((clip) => clip.id !== 'c-music') },
    }, async ({ win, release, onDisk, shot }) => {
      const saved = () => nodeOnDisk(onDisk(), 'music').result.url.startsWith('nomi-local://')
      const placed = () => audioClips(onDisk()).filter((clip) => clip.id !== 'c-old').map((clip) => (clip.endFrame - clip.startFrame) / FPS)
      const add = async (label) => clickOrFail(await timelineButton(win(), 'music'), label)
      await win().locator('[data-timeline-strip]').click()
      const lane = win().locator('.workbench-generation__timeline [data-testid="timeline-track"][data-track-type="audio"]')
      await expect(lane).toBeVisible()
      // 这组配乐在第三列，展开时间轴后先用底栏把所有素材收进画布。
      await canvasFitView(win(), '适应画布，找到正在存的第三列配乐')
      await waitForCanvasViewportSettled(win())
      await expect(node(win(), 'music')).toBeVisible()
      check(!saved(), '操作前配乐仍在存')
      const steps = {
        点: async () => add('还在存就点「加入时间轴」'),
        拖: async () => dragAfterAudio(await timelineButton(win(), 'music'), lane),
      }
      let count = 0
      for (const step of order) {
        if (step !== '再点') {
          await steps[step]()
          count += 1
          await until(`${step}进去的那段放上去`, () => placed().length === count)
          continue
        }
        check(!saved(), '到这里还没存完')
        check(placed().every((one) => near(one, LONG)), `还在存就放进时间轴（${order.slice(0, -1).join('、')}）：都是 15 秒`, placed())
        await add('刚放好又点一次「加入时间轴」')
        const said = win().locator('[data-toast-message]').filter({ hasText: uiText('zh-CN', 'timelineEditor.adoption.alreadyOnTimeline') })
        await expect(said.first(), '刚放好又点一次：马上说已在时间轴上').toBeVisible({ timeout: SAYS_WITHIN })
        await shot('again')
        check(placed().length === count, '刚放好又点一次：没有多放一份', placed())
      }
      release()
      await until('存完了', saved)
      check(placed().length === count && placed().every((one) => near(one, LONG)), '存完以后：还是 15 秒', placed())
    })
  }

  const SOUND = { 'local-long': 'unreadable', 'local-silent': 'none', 'web-long': 'unreadable', 'web-silent': 'none', 'web-slow': 'unknown' }
  for (const locale of ['zh-CN', 'en']) {
    await scene(`sound-${locale}`, {
      locale, whileOpening: 'hold',
      serve: () => { const { long, silent } = soundVideos(); return { '/long.mp4': { file: long }, '/silent.mp4': { file: silent }, '/slow.mp4': { file: long, slow: 12_000 } } },
      prepare: (home) => { for (const file of Object.values(soundVideos())) fs.copyFileSync(file, path.join(home, 'assets', 'imported', path.basename(file))) },
      clips: (origin) => [
        ['local-long', 'video', '本机，有声音', local('long.mp4'), true],
        ['local-silent', 'video', '本机，没有声轨', local('silent.mp4'), true],
        ['web-long', 'video', '网页，有声音', `${origin}/long.mp4`, true],
        ['web-silent', 'video', '网页，没有声轨', `${origin}/silent.mp4`, true],
        ['web-slow', 'video', '网页，很慢', `${origin}/slow.mp4`, true],
      ],
      change: (payload) => {
        for (const clip of clipsOn(payload, 'video')) {
          delete clip.audio
          if (!clip.id.endsWith('-silent')) Object.assign(clip, { frameCount: ENDLESS_SECONDS * FPS, offsetEndFrame: ENDLESS_SECONDS * FPS - clip.endFrame + clip.startFrame })
        }
      },
    }, async ({ win, release, savedFiles, shot }) => {
      const clip = (id) => win().locator(`[data-clip-id="c-${id}"]:visible`)
      const waves = async () => Object.fromEntries(await Promise.all(Object.keys(SOUND).map(async (id) => [
        id, (await clip(id).locator('[data-clip-layer="wave"]').evaluateAll((all) => all.map((el) => el.dataset.wave)))[0] ?? 'none'])))
      await expect.poll(waves, { timeout: stationTimeout({ operations: 4 }), message: '五段各是什么' }).toEqual(SOUND)
      // 「没有声音」和「还没问完」长得一样：再盯一会儿，问完了也还是这样才算。
      const watchedFrom = Date.now()
      await until('盯 6 秒', () => Date.now() - watchedFrom > 6_000)
      check(JSON.stringify(await waves()) === JSON.stringify(SOUND), `${locale}：有声音的留着底，没有声轨的不占那一层，问不出来的是「不知道」`, await waves())
      const [hears, unknown] = ['waveformUnreadable', 'waveformUnknown'].map((key) => uiText(locale, `generationCommon.audio.${key}`))
      const says = async (id) => {
        await win().mouse.move(5, 5)
        await clip(id).hover()
        const tip = win().getByRole('tooltip').first()
        await tip.waitFor({ timeout: stationTimeout({ operations: 1 }) })
        return (await tip.innerText()).replace(/\s+/g, ' ')
      }
      for (const id of ['local-long', 'web-long']) { const said = await says(id); check(said.includes(hears), `${locale}：${id} 说「${hears}」`, said) }
      await shot('has-sound')
      for (const id of ['local-silent', 'web-silent']) { const said = await says(id); check(!said.includes(unknown), `${locale}：${id} 不提波形`, said) }
      const said = await says('web-slow')
      check(said.includes(unknown) && !said.includes(hears), `${locale}：web-slow 只说「${unknown}」`, said)
      await shot('unknown')
      release()
      await until('三条网页的都存好', () => savedFiles().length === 3)
      await expect.poll(waves, { timeout: stationTimeout({ operations: 4 }), message: '存好以后' }).toEqual({ ...SOUND, 'web-slow': 'unreadable' })
      check(true, `${locale}：存到本机以后，刚才不知道的那条问出来了，说声音照常播`)
      await shot('saved')
    })
  }

  await scene('clip-fill', {
    into: 'generation', whileOpening: 'hold',
    clips: (origin) => [['video', 'video', '镜头一', `${origin}/video.mp4`, true]],
    change: (payload) => {
      emptyTimeline(payload)
      payload.generationCanvas.nodes.push(clipNode([]))
      payload.generationCanvas.edges.push({ id: 'e-cut', source: 'n-video', target: 'n-cut', mode: 'reference', order: 0 })
    },
  }, async ({ win, web, release, taken, onDisk, films, film, shot }) => {
    const has = async (count, label) => {
      await expect.poll(async () => (await clipSeconds(win())).length, { timeout: stationTimeout({ operations: 2 }), message: label }).toBe(count)
      const seconds = await clipSeconds(win())
      check(seconds.every((one) => near(one, LONG)), `${label}：每段都是 15 秒`, seconds)
    }
    const dragIn = async () => (await timelineButton(win(), 'video')).dragTo(node(win(), 'cut').getByTestId('clip-node-axis-content'))
    const saved = () => nodeOnDisk(onDisk(), 'video').result.url.startsWith('nomi-local://')
    await has(1, '正在存时连进来')
    await dragIn()
    await has(2, '正在存时拖进来')
    check(!saved(), '到这里还没存完')
    release()
    await until('存完了', saved)
    await dragIn()
    await has(3, '存完后拖进来')
    await shot('three')

    web(404)
    await exportFromClipNode(win())
    await expectText(clipNodeSays(win()), uiTextWith('zh-CN', 'generationCommon.clipNode.exportToCanvasComplete', { count: 1 }), '剪辑节点说导出好了', stationTimeout({ operations: 12 }))
    check(films().length === 1 && taken.length === 0, '链接死了但存过：剪辑节点照样导出，一遍都不取', { films: films(), taken })
    checkFilm(film(films()[0]), '剪辑节点导出的成片，和节点上一样长', await clipNodeEnd(win()))
    await shot('exported')
  })

  await scene('clip-dead', {
    into: 'generation', whileOpening: 404,
    clips: (origin) => [['video', 'video', '镜头一', `${origin}/video.mp4`, true]],
    change: (payload, origin) => { emptyTimeline(payload); payload.generationCanvas.nodes.push(clipNode([inClipNode('video', '镜头一', `${origin}/video.mp4`)])) },
  }, async ({ win, web, taken, films, film, jobs, shot }) => {
    await exportFromClipNode(win())
    await expectText(clipNodeSays(win()), `0:00 处的「${shotLabel('zh-CN', 1)} · 镜头一」的视频链接已失效，这次没有开始。到画布重新生成或换掉，再来一次。`, '剪辑节点点名')
    check(films().length === 0 && jobs().length === 0, '剪辑节点导出、链接死了没存过：点名，不出片、不建任务', { films: films(), jobs: jobs() })
    await shot('named')
    web(200)
    // 没做出来，菜单还开着，直接再点一次。
    await toCanvas(win())
    await until('链接好了再导：有成片', () => films().length === 1)
    check(taken.join() === '/video.mp4', '剪辑节点导出、链接正常：只取一遍', taken)
    checkFilm(film(films()[0]), '剪辑节点导出、链接正常', LONG)
  })

  await scene('clip-edited', {
    into: 'generation', whileOpening: 200, probeCanWait: true,
    clips: () => [['video', 'video', '镜头一', local('video.mp4'), true]],
    prepare: (home) => { const imported = path.join(home, 'assets', 'imported'); fs.writeFileSync(path.join(imported, '雨夜.mp4'), fs.readFileSync(path.join(imported, 'video.mp4')).subarray(0, 2_000)) },
    change: (payload) => { emptyTimeline(payload); payload.generationCanvas.nodes.push(clipNode([inClipNode('video', '镜头一', local('video.mp4')), inClipNode('rain', '雨夜', local('雨夜.mp4'))])) },
  }, async ({ win, holdProbe, films, film, jobEnds, shot }) => {
    const [first, second] = [0, 1].map((index) => node(win(), 'cut').locator('[data-testid="clip-node-clip"]').nth(index))
    const menu = win().getByTestId('clip-node-export-menu')
    await first.click()
    await clickOrFail(node(win(), 'cut').getByTestId('clip-node-export'), '剪辑节点的导出')
    await clickOrFail(menu.getByText(uiTextWith('zh-CN', 'generationCommon.clipNode.exportSegments', { count: 2 })), '选一段一段导出')
    await toCanvas(win())
    await expectText(clipNodeSays(win()), /^视频没有导出：0:15 处的「雨夜」读不出来/, '一段一段导出，坏的是第二段：说它在节点上的第几秒', stationTimeout({ operations: 12 }))
    check(films().length === 1, '一段一段导出：好的那段照样出片', films())
    await shot('named')
    const named = await proveProbe(clipNodeSays(win()), '上一次没导出来的那句')
    const broken = await proveProbe(second, '坏的那段')

    await clickOrFail(menu.getByText(uiText('zh-CN', 'generationCommon.clipNode.exportFull')), '选整条导出')
    const probe = holdProbe()
    await toCanvas(win())
    await until('正在准备', () => probe.stopped())
    await expectAbsent(clipNodeSays(win()), { provenBy: named, message: '再点导出，上一次那句就收掉' })
    await second.click()
    await win().keyboard.press('Delete')
    await expectAbsent(second, { provenBy: broken, message: '坏的那段删掉了' })
    probe.letGo()
    await expectText(clipNodeSays(win()), uiText('zh-CN', 'runtime.export.timelineChanged'), '准备时把坏的那段删了：不再点名，说时间轴刚改过', stationTimeout({ operations: 4 }))
    check(films().length === 1 && !jobEnds().includes('failed'), '准备时把坏的那段删了：没有新的成片，也没开过任务', { films: films(), jobs: jobEnds() })
    await shot('changed')
    await exportFromClipNode(win())
    await until('照说的再点一次：有成片', () => films().length === 2)
    checkFilm(film(films().find((file) => file.startsWith('nomi-cut'))), '照说的再点一次', LONG)
    await shot('exported')
  })

  await scene('pictures', {
    into: 'generation', whileOpening: 'hold',
    clips: (origin) => [['kept', 'video', '来源还在', `${origin}/video.mp4`, true], ['gone', 'video', '来源已删', `${origin}/video-b.mp4`, false]],
    // 0.23 及更早留下的片段，小图写的也是网页链接。
    change: (payload, origin) => {
      const web = { thumbnailUrl: `${origin}/picture.png` }
      for (const clip of clipsOn(payload, 'video')) Object.assign(clip, web)
      payload.generationCanvas.nodes.push(clipNode([inClipNode('kept', '来源还在', `${origin}/video.mp4`, web), inClipNode('gone', '来源已删', `${origin}/video-b.mp4`, web)]))
    },
  }, async ({ win, web, release, taken, savedFiles, reopen, shot }) => {
    await until('两条都在存', () => taken.length === 2)
    release()
    await until('两条都存好', () => savedFiles().length === 2)
    await picturesShow('正在存时就在时间轴上的：存完，底部条两段都有小图', win(), '[data-timeline-strip] img', 2)
    web(404)
    await reopen()
    await picturesShow('链接死了重开：底部条两段都有小图', win(), '[data-timeline-strip] img', 2)
    await picturesShow('链接死了重开：剪辑节点轨道两段都有小图', win(), '[data-clip-node="true"] [data-testid="clip-node-clip"] img, [data-clip-node="true"] [data-clip-filmstrip]', 2)
    await win().locator('[data-timeline-strip]').click()
    await picturesShow('链接死了重开：时间轴两段都有小图', win(), '.workbench-generation__timeline [data-clip-layer="picture"] > :first-child', 2)
    for (const [index, who] of ['来源还在', '来源已删'].entries()) {
      await node(win(), 'cut').locator('[data-testid="clip-node-clip"]').nth(index).click()
      await picturesShow(`链接死了重开：剪辑节点预览有画面（${who}）`, win(), '[data-testid="clip-node-preview"] video[data-preview-stage-role="visible"]', 1)
      await shot(`preview-${index}`)
    }
    check(taken.length === 0, '链接死了重开：一遍都不取', taken)
  })

  await scene('quiet', {
    into: 'generation', whileOpening: 200,
    clips: () => [['video', 'video', '镜头一', local('video.mp4'), true], ['music', 'audio', '配乐', local('music.m4a'), true]],
    change: (payload) => { for (const one of payload.generationCanvas.nodes) Object.assign(one.result, { durationSeconds: LONG }, one.kind === 'video' ? { previewState: 'missing' } : {}) },
  }, async ({ win, projectFile }) => {
    await expectText(node(win(), 'music'), /\/ 00:15/, '素材全在本机')
    const written = fs.statSync(projectFile).mtimeMs
    // 补全在打开后 3 秒、画布安静 1 秒才开始：盯过这段时间。
    const watchedFrom = Date.now()
    await until('盯 10 秒', () => Date.now() - watchedFrom > 10_000)
    check(fs.statSync(projectFile).mtimeMs === written, '素材全在本机、长度小图都齐：打开以后项目文件没被写过')
  })

  const RUN = 'run-export', SHOTS = 3, SHOT_FRAMES = 5 * FPS
  const run = (name, { locale = 'zh-CN', whileOpening }, steps) => scene(name, {
    locale, into: 'generation', whileOpening,
    clips: (origin) => [
      ...Array.from({ length: SHOTS }, (_, index) => [`s${index + 1}`, 'video', `海边${index + 1}`, `${origin}/video${index + 1}.mp4`, true, SHOT_FRAMES]),
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true, LONG * FPS],
    ],
    prepare: (home) => writeAwaitingExportRun({ projectDir: home, projectId: ID, runId: RUN, shots: SHOTS }),
  }, async (at) => {
    const tasks = at.win().locator('[data-nomi-right-panel="tasks"]')
    const openTasks = async () => { if (!(await tasks.isVisible())) await clickOrFail(at.win().locator('[data-task-center-trigger="true"]'), '打开任务中心') }
    const approve = async () => {
      await openTasks()
      await clickOrFail(tasks.locator('[data-production-task-card] [data-production-primary-action]').first(), '任务卡上的导出')
      const dialog = at.win().getByRole('dialog', { name: uiText(locale, 'generationCommon.production.gate.exportTitle'), exact: true })
      await dialog.waitFor({ timeout: stationTimeout({ operations: 1 }) })
      await at.shot('approve')
      await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), `确认导出（${EXPORT_GATE_ID}）`)
    }
    const events = path.join(path.dirname(at.projectFile), 'runs', RUN, 'events.ndjson')
    const status = () => JSON.parse(fs.readFileSync(events, 'utf8').trim().split('\n').at(-1)).payload.run.status
    const ends = () => until('制作流程有结局', () => ['completed', 'needs_attention'].includes(status()), 12)
    await steps({ ...at, approve, openTasks, tasks, status, ends })
  })
  const FILM = SHOTS * SHOT_FRAMES / FPS, LINKS = SHOTS + 1

  await run('run-web', { whileOpening: 503 }, async ({ web, approve, ends, status, taken, films, film, home, shot }) => {
    web(200)
    await approve()
    await ends()
    check(status() === 'completed' && films().length === 1, '制作流程导出、链接正常：做完了，有成片', { status: status(), films: films() })
    check(taken.length === LINKS && new Set(taken).size === LINKS, '制作流程导出：每条地址只取一遍', taken)
    checkFilm(film(films()[0]), '制作流程的成片', FILM)
    const manifest = JSON.parse(fs.readFileSync(path.join(home, '.nomi', 'runs', RUN, 'manifest.json'), 'utf8'))
    check(manifest.diagnostics.warnings.includes('Timeline has no subtitles.'), '成片没有字幕，导出清单如实记录')
    await shot('exported')
  })

  await run('run-saved', { whileOpening: 200 }, async ({ web, approve, ends, status, taken, savedFiles, films, film }) => {
    await until('都存好了', () => savedFiles().length === LINKS)
    web(404)
    await approve()
    await ends()
    check(status() === 'completed' && films().length === 1 && taken.length === 0, '制作流程导出、链接死了但存过：做完了，一遍都不取', { status: status(), films: films(), taken })
    checkFilm(film(films()[0]), '制作流程、存过的', FILM)
  })

  const DEAD = {
    'zh-CN': `0:10 处的「${shotLabel('zh-CN', 3)} · 海边3」的视频链接已失效，这次没有开始。到画布重新生成或换掉，再来一次。`,
    en: `"${shotLabel('en', 3)} · 海边3" at 0:10: the video link has expired, so this didn't start. Regenerate or replace on the canvas, then try again.`,
  }
  for (const locale of ['zh-CN', 'en']) {
    await run(`run-dead-${locale}`, { locale, whileOpening: 503 }, async ({ web, approve, ends, openTasks, tasks, status, films, shot }) => {
      web((url) => (url === '/video3.mp4' ? 404 : 200))
      await approve()
      await ends()
      check(status() === 'needs_attention' && films().length === 0, `${locale}：制作流程导出、有一段死了没存过：没有成片`, { status: status(), films: films() })
      await openTasks()
      await expectVisibleText(tasks.locator('[data-production-task-card]').first(), DEAD[locale], { message: `${locale}：任务卡点名` })
      check(true, `${locale}：流程停在这一步，任务卡说清是哪一段、为什么、去哪改`)
      await shot('named')
    })
  }
  console.log(`\n✅ 网页素材的长度、小图走查通过（${passedChecks()} 项断言）\n   截图：${outDir}`)
} finally {
  finish()
}
