// 真窗口走查：时间轴上一眼看得懂。48 镜、三分钟、整条配乐（夹具 _longTimeline.mjs），照着屏幕答题：
// 每段是哪一镜、多长、配乐从哪开始；再把片子放大到底、缩到一屏，任何宽度都不许写半个镜号、不许压到下一段。
// 然后换一个空项目，从左边把第一镜拖进来。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-look.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import { expect } from './_assert.mjs'
import { LONG_SHOT_COUNT, longTimeline, MUTED_SHOT, shotClipId, SILENT_SHOTS } from './_longTimeline.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'

const EN = LOCALE === 'en'
const VIEWPORT = { width: 1440, height: 900 }
const TIME = /^\d+:\d\d\.\d\d$/
const timeout = stationTimeout({ operations: 1 })
const ok = (message) => console.log(`  ✓ ${message}`)
/** 屏幕上要变成这样；不是的话把看到的东西写进错误里。 */
async function until(message, read, wrong) {
  await expect.poll(async () => wrong(await read()), { message, timeout }).toEqual([])
  ok(message)
}

/** 把一块时间轴读成数字和字：全部从屏幕上量。 */
const readPanel = (panel) => panel.evaluate((root) => {
  const box = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } }
  const shown = (element) => Boolean(element) && getComputedStyle(element).opacity !== '0' && getComputedStyle(element).visibility !== 'hidden'
  const tracks = root.querySelector('.workbench-timeline__tracks')
  const ruler = root.querySelector('[data-timeline-ruler]')
  return {
    view: { ...box(tracks), clientWidth: tracks.clientWidth, scrollWidth: tracks.scrollWidth, scrollHeight: tracks.scrollHeight, clientHeight: tracks.clientHeight },
    ruler: { ...box(ruler), labels: [...ruler.querySelectorAll('.workbench-timeline__ruler-label')].map((label) => label.textContent) },
    playheadWidth: getComputedStyle(root.querySelector('[data-timeline-playhead]')).width,
    rows: [...root.querySelectorAll('[data-testid="timeline-track"], [data-testid="timeline-text-track"], [data-testid="timeline-secondary-add"]')].map((row) => ({
      kind: row.dataset.trackType ?? (row.dataset.testid === 'timeline-text-track' ? 'text' : 'add'), ...box(row),
    })),
    heads: [...root.querySelectorAll('[data-track-head]')].map((head) => ({
      kind: head.dataset.trackHead, ...box(head), text: head.textContent, name: head.querySelector('[aria-label]')?.getAttribute('aria-label') ?? '', mutePressed: head.querySelector('button')?.getAttribute('aria-pressed') ?? null,
    })),
    clips: [...root.querySelectorAll('[data-testid="timeline-clip"]')].map((clip) => {
      const layer = (name) => { const element = clip.querySelector(`[data-clip-layer="${name}"]`); return element && { height: element.getBoundingClientRect().height, muted: element.dataset.muted, decoded: element.dataset.waveDecoded } }
      const head = clip.querySelector('[data-clip-layer="head"]')
      const words = [...head.querySelectorAll(':scope > span')].map((span) => span.textContent)
      const name = head.querySelector(':scope > span')
      return {
        id: clip.dataset.clipId, type: clip.dataset.clipType, ...box(clip), mode: head.dataset.clipNameMode, words,
        cut: Boolean(name) && name.scrollWidth > name.clientWidth + 1, nameBox: name ? box(name) : null,
        spill: head.scrollWidth - head.clientWidth, head: layer('head'), picture: layer('picture'), wave: layer('wave'), mutedIcon: Boolean(head.querySelector('.tabler-icon-volume-off')),
        handles: ['left', 'right'].map((edge) => clip.querySelector(`.workbench-timeline-clip__handle--${edge}`)).map((handle) => ({ shown: shown(handle), width: handle.getBoundingClientRect().width })),
      }
    }),
    captions: [...root.querySelectorAll('[data-text-clip-id]')].map((line) => ({ id: line.dataset.textClipId, ...box(line), words: line.textContent, cut: [...line.querySelectorAll('span')].some((span) => span.scrollWidth > span.clientWidth + 1 && span.textContent) })),
    sourceWindows: root.querySelectorAll('[data-timeline-source-window]').length,
  }
})
const press = async (panel, name) => { await panel.getByRole('button', { name }).first().click() }
const FIT = /重置|看全片|reset|fit/i
const ZOOM_IN = /放大时间轴|zoom timeline in/i

const LONG = 'timeline-look'
let content
const long = timelineProject(LONG, (projectRoot) => (content = longTimeline({ projectId: LONG, projectRoot, locale: LOCALE })), [], VIEWPORT)
const saved = Object.fromEntries(content.timeline.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, { ...clip, length: clip.endFrame - clip.startFrame }])))
const seconds = (frames) => `${Math.floor(frames / 1800)}:${(Math.round((frames % 1800) / 0.3) / 100).toFixed(2).padStart(5, '0')}`
const shotWord = (number) => (EN ? `Shot ${String(number).padStart(2, '0')}` : `镜 ${String(number).padStart(2, '0')}`)

/** 任何宽度下每一段都要守的规矩。`scale` 是一帧几像素，拿配乐第一段当尺子。 */
function brokenClips({ clips, captions }) {
  const music = clips.find((clip) => clip.id === 'music-1')
  const scale = (music.width + 1) / saved['music-1'].length
  const wrong = []
  for (const type of ['image', 'video', 'audio']) {
    const row = clips.filter((clip) => clip.type === type).sort((a, b) => a.left - b.left)
    row.forEach((clip, index) => {
      const own = saved[clip.id]
      const say = (what) => wrong.push(`${clip.id}（宽 ${clip.width.toFixed(1)}，写着「${clip.words.join('|')}」）：${what}`)
      if (Math.abs(clip.width - Math.max(1, own.length * scale - 1)) > 1) say(`时长该占 ${(own.length * scale - 1).toFixed(1)}`)
      if (row[index + 1] && clip.left + clip.width > row[index + 1].left + 0.6) say('压到了下一段')
      if (clip.spill > 1) say('名字条里的字溢出来了')
      const text = clip.words.join(' ')
      const number = /^shot-(\d\d)$/.exec(clip.id)?.[1]
      if (!number && clip.mode === 'number') say('没有镜号却写了数字')
      if (clip.mode === 'none' && text) say('该不写字')
      if (clip.mode === 'number' && text !== number) say('该只写两位数字')
      if (number && ['full', 'name', 'shot'].includes(clip.mode) && !text.includes(shotWord(Number(number)))) say('镜号不完整')
      if (clip.mode === 'full' && !text.includes(seconds(own.length))) say(`没写时长 ${seconds(own.length)}`)
      if (['name', 'number', 'none'].includes(clip.mode) && /\d:\d\d\.\d\d/.test(text)) say('这么窄不该写时长')
      if (clip.width >= 150 && clip.mode !== 'full') say('够宽却没写全')
      if (clip.width < 17 && text) say('比 17 窄还写字')
      if (number && clip.width >= 18 && !text) say('写得下镜号却没写')
    })
  }
  for (const line of captions) if (line.width < 36 && line.words && line.cut) wrong.push(`${line.id}：窄字幕只写了半句「${line.words}」`)
  return wrong
}

async function lookAtLongFilm() {
  const { app, win, panel } = await long.open('[data-track-type="video"]')
  const now = () => readPanel(panel)
  const clipAt = (id) => panel.locator(`[data-testid="timeline-clip"][data-clip-id="${id}"]`)
  try {
    console.log('\n【开项目】')
    await until('没拖过高度的人打开就是 300 高', async () => (await panel.boundingBox()).height, (height) => (Math.abs(height - 300) <= 1 ? [] : [`高 ${height}`]))
    await until('行的次序和今天一样：图片、画面、配乐、字幕、加一条', now, ({ rows }) => {
      const order = [...rows].sort((a, b) => a.top - b.top).map((row) => row.kind).join(' ')
      return order === 'image video audio text add' ? [] : [order]
    })
    await until('行头 64 宽，只有图标没有字；画面和配乐有静音，图片和字幕没有', now, ({ heads }) => heads.flatMap((head) => [
      head.width === 64 ? '' : `${head.kind} 宽 ${head.width}`, head.text ? `${head.kind} 写着「${head.text}」` : '', head.name ? '' : `${head.kind} 没有名字`,
      (head.mutePressed !== null) === ['video', 'audio'].includes(head.kind) ? '' : `${head.kind} 的静音钮不对`,
    ]).filter(Boolean))
    await until('整条片的波形都解出来了', now, ({ clips }) => clips.filter((clip) => clip.wave && clip.wave.decoded !== 'true').map((clip) => clip.id).concat(clips.filter((clip) => clip.wave).length === LONG_SHOT_COUNT - SILENT_SHOTS.length + 2 ? [] : [`有波形的 ${clips.filter((clip) => clip.wave).length} 段`]))
    await until('三层高矮对：有声的画面 44、波形 20；没声轨的画面补满 64；图片 24；配乐名字 18、波形 26', now, ({ clips }) => clips.flatMap((clip) => {
      const silent = SILENT_SHOTS.some((number) => clip.id === shotClipId(number))
      const want = clip.type === 'audio' ? [18, null, 26] : clip.type === 'image' ? [20, 24, null] : silent ? [20, 64, null] : [20, 44, 20]
      const got = [clip.head.height, clip.picture?.height ?? null, clip.wave?.height ?? null]
      return JSON.stringify(got) === JSON.stringify(want) ? [] : [`${clip.id} ${JSON.stringify(got)}`]
    }))
    await until('老的源素材色条没有了，播放头线宽 1.5，字幕高 24', now, ({ sourceWindows, playheadWidth, captions }) => [
      sourceWindows ? `色条 ${sourceWindows} 个` : '', playheadWidth === '1.5px' ? '' : playheadWidth, captions.length === 20 && captions.every((line) => line.height === 24) ? '' : '字幕高矮不对',
    ].filter(Boolean))
    await snapTo(win, '01-open')

    console.log('\n【看全片】')
    await press(panel, FIT)
    await until('48 镜一屏放得下', now, ({ view, clips }) => {
      const last = clips.find((clip) => clip.id === shotClipId(LONG_SHOT_COUNT))
      return view.scrollWidth <= view.clientWidth && last.left + last.width <= view.left + view.width ? [] : [`内容 ${view.scrollWidth} / 看得见 ${view.clientWidth}`]
    })
    await until('每段宽窄都对，字不溢出、不写半个镜号', now, brokenClips)
    await until('标尺每个数都是 0:00.00 这种写法', now, ({ ruler }) => (ruler.labels.length ? ruler.labels.filter((label) => !TIME.test(label)) : ['没有数']))
    await until('配乐从头开始，第二段从第 25 镜开头接上', now, ({ clips }) => {
      const left = (id) => clips.find((clip) => clip.id === id).left
      return Math.abs(left('music-1') - left('shot-01')) <= 1 && Math.abs(left('music-2') - left('shot-25')) <= 1 ? [] : ['对不上']
    })
    await clipAt(shotClipId(23)).click()
    await until('点中比 36 窄的一段：画一圈框，不出把手', now, ({ clips }) => {
      const clip = clips.find((item) => item.id === shotClipId(23))
      return clip.width < 36 && clip.handles.every((handle) => !handle.shown) ? [] : [`宽 ${clip.width}`]
    })
    await expect(clipAt(shotClipId(23)).locator('.border-2')).toBeVisible()
    await win.mouse.move(5, 5)
    await clipAt(shotClipId(23)).hover()
    await expect(win.getByRole('tooltip').first()).toContainText(shotWord(23), { timeout })
    await expect(win.getByRole('tooltip').first()).toContainText('0:00.60', { timeout })
    ok('最窄那段停上去说出是哪一镜、多长')
    await snapTo(win, '02-fit')

    console.log('\n【一级一级放大】')
    const modes = new Set()
    let third
    let previous = 0
    for (let step = 0; step < 40; step += 1) {
      const seen = await now()
      const wrong = brokenClips(seen).concat(seen.ruler.labels.filter((label) => !TIME.test(label)))
      if (wrong.length) throw new Error(`第 ${step} 级放大不对：\n${wrong.slice(0, 8).join('\n')}`)
      seen.clips.forEach((clip) => modes.add(clip.mode))
      third ??= seen.clips.find((clip) => clip.id === shotClipId(3) && clip.words.join(' ').includes('0:03.80'))
      if (seen.view.scrollWidth === previous) break
      previous = seen.view.scrollWidth
      if (step === 6) await snapTo(win, '03-zoomed')
      await press(panel, ZOOM_IN)
      await win.waitForTimeout(120)
    }
    expect([...modes].sort()).toEqual(['full', 'name', 'none', 'number', 'shot'])
    ok('从一屏到最大，每一级都不压、不溢、不写半个镜号；五种写法都出现过')
    expect(third?.words.join(' '), '第 3 段是哪一镜、多长').toContain(shotWord(3))
    ok(`照着图答得出：第 3 段是 ${third.words.join('，')}`)
    await until('放到最大能横着滚，标尺有半秒一格', now, ({ view, ruler }) => [view.scrollWidth > view.clientWidth ? '' : '滚不动', ruler.labels.some((label) => label.endsWith('.50')) ? '' : ruler.labels.join(' ')].filter(Boolean))
    await snapTo(win, '04-max')
    return { app, win, panel, now, clipAt }
  } catch (error) {
    await snapTo(win, '98-error-long').catch(() => {})
    await app.close().catch(() => {})
    throw error
  }
}

const opened = []
try {
  const film = await lookAtLongFilm()
  opened.push(film.app)
  console.log('\n✅ 时间轴一眼看得懂，走查通过')
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
} finally {
  for (const app of opened) await app.close().catch(() => {})
}
