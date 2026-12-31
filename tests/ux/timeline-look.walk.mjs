// 真窗口走查：时间轴上一眼看得懂。48 镜、三分钟、整条配乐（夹具 _longTimeline.mjs），照着屏幕答题：
// 每段是哪一镜、多长、配乐从哪开始；再把片子放大到底、缩到一屏，任何宽度都不许写半个镜号、不许压到下一段。
// 接着选中、裁剪、整轨静音、把面板拖矮再滚到底、改属性栏；换一个只有 3 镜的老项目看默认高度，另一个老项目看拖过的高度；
// 最后换一个空项目，从左边把第一镜拖进来，再拖一段 21 分钟的素材。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-look.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark  ONLY=long,three,dragged,empty（只看其中几个项目）
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { carryToLane } from './_carryToLane.mjs'
import { EMPTY_CAPTION, LONG_MEDIA_SETTLE, LONG_SHOT_COUNT, longRowOrderIssues, longTimeline, MUTED_SHOT, shotClipId, SILENT_SHOTS } from './_longTimeline.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { fullscreenReachable, LOCALE, playerBarWrong, resizeWindow, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText } from './full-walk/invariants.mjs'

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
    rows: [...root.querySelectorAll('[data-testid="timeline-track"], [data-testid="timeline-text-track"]')].map((row) => {
      const band = row.matches('.bg-workbench-lane') ? row : row.querySelector('.bg-workbench-lane')
      return { kind: row.dataset.trackType, ...box(row), band: box(band), color: getComputedStyle(band).backgroundColor }
    }),
    heads: [...root.querySelectorAll('[data-track-head]')].map((head) => ({
      kind: head.dataset.trackHead, ...box(head), text: head.textContent, name: head.querySelector('[aria-label]')?.getAttribute('aria-label') ?? '', mutePressed: head.querySelector('button')?.getAttribute('aria-pressed') ?? null,
    })),
    clips: [...root.querySelectorAll('[data-testid="timeline-clip"]')].map((clip) => {
      const layer = (name) => { const element = clip.querySelector(`[data-clip-layer="${name}"]`); return element && { height: element.getBoundingClientRect().height, muted: element.dataset.muted, wave: element.dataset.wave } }
      const head = clip.querySelector('[data-clip-layer="head"]')
      const words = [...head.querySelectorAll(':scope > .sticky')].map((part) => part.textContent).filter(Boolean)
      const name = head.querySelector(':scope > span > span')
      const time = head.querySelector(':scope > .sticky ~ .sticky')
      return {
        id: clip.dataset.clipId, type: clip.dataset.clipType, ...box(clip), mode: head.dataset.clipNameMode, words,
        cut: Boolean(name) && name.scrollWidth > name.clientWidth + 1, nameBox: name ? box(name) : null, timeBox: time ? box(time) : null,
        spill: head.scrollWidth - head.clientWidth, head: layer('head'), picture: layer('picture'), wave: layer('wave'), mutedIcon: Boolean(head.querySelector('.tabler-icon-volume-off')),
        handles: ['left', 'right'].map((edge) => clip.querySelector(`.workbench-timeline-clip__handle--${edge}`)).map((handle) => ({ shown: shown(handle), width: handle.getBoundingClientRect().width, from: handle.firstElementChild?.offsetTop })),
      }
    }),
    captions: [...root.querySelectorAll('[data-text-clip-id]')].map((line) => ({ id: line.dataset.textClipId, ...box(line), words: line.textContent, wordsLeft: line.querySelector('span')?.getBoundingClientRect().left, hollow: getComputedStyle(line).borderTopStyle === 'dashed', cut: [...line.querySelectorAll('span')].some((span) => span.scrollWidth > span.clientWidth + 1 && span.textContent) })),
    seams: [...root.querySelectorAll('.workbench-timeline-track__clips > button')].map((button) => box(button)).sort((a, b) => a.top - b.top || a.left - b.left),
    sourceWindows: root.querySelectorAll('[data-timeline-source-window]').length,
  }
})
/** 右边那张卡选中一段时的样子：名字折没折行、滑杆和读数有没有被裁。 */
const FIELDS = '#editing-surface-assistant [data-inspector-fields]'
const readFields = (win) => win.locator(FIELDS).evaluate((fields) => {
  const box = (element) => element.getBoundingClientRect()
  const { left, right } = box(fields)
  const rows = [...fields.querySelectorAll('[data-inspector-row]')]
  return {
    width: Math.round(box(fields.closest('[data-editing-side]')).width) - 8, overflow: fields.scrollWidth - fields.clientWidth,
    labels: rows.map((row) => row.firstElementChild).map((label) => ({ text: label.textContent, lines: Math.round(box(label).height / Number.parseFloat(getComputedStyle(label).lineHeight)), cut: label.scrollWidth > label.clientWidth + 1 })),
    touching: [...fields.querySelectorAll('[role="slider"]')].filter((thumb) => { const next = thumb.closest('.mantine-Slider-root')?.nextElementSibling; return next && box(thumb).right > box(next).left }).map((thumb) => thumb.getAttribute('aria-label')),
    outside: rows.flatMap((row) => [...row.querySelectorAll('*')]).filter((element) => element.getClientRects().length && !element.closest('[data-clip-takes]') && (box(element).right > right + 0.5 || box(element).left < left - 0.5)).map((element) => element.textContent || element.className),
  }
})
const brokenFields = ({ overflow, labels, outside, touching }) => [
  ...labels.filter((label) => label.lines !== 1 || label.cut).map((label) => `「${label.text}」折成 ${label.lines} 行`),
  labels.length ? '' : '一个名字都没读到', overflow > 0 ? `内容比卡宽 ${overflow}` : '', ...outside.map((what) => `伸出卡外：${what}`), ...touching.map((what) => `「${what}」的钮压到了旁边的数`),
].filter(Boolean)
/** 没人拖过高度时：每一行都露得出来、不用上下滚，底下也不空着一截。 */
async function everyRowShows(win, panel) {
  await until('没拖过高度：每一行都露得出来，底下不空着一截', () => readPanel(panel), ({ rows, view }) => [
    ...rows.filter((row) => row.top + row.height > view.top + view.height + 0.5).map((row) => `${row.kind} 那一行露到 ${(view.top + view.height - row.top).toFixed(0)}/${row.height}`),
    view.scrollHeight > view.clientHeight + 1 ? `还要上下滚 ${view.scrollHeight - view.clientHeight}` : '', view.top + view.height - Math.max(...rows.map((row) => row.top + row.height)) <= 16 ? '' : '最后一行下面空着一截',
  ].filter(Boolean))
}
const press = async (panel, name) => { await panel.getByRole('button', { name }).first().click() }
const FIT = /看全片|fit timeline/i
const ZOOM_IN = /放大时间轴|zoom timeline in/i
const UNDO = /撤销时间轴编辑|undo timeline edit/i

const LONG = 'timeline-look'
let content
const long = timelineProject(LONG, (projectRoot) => (content = longTimeline({ projectId: LONG, projectRoot, locale: LOCALE })), [], VIEWPORT)
const saved = Object.fromEntries(content.timeline.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, { ...clip, length: clip.endFrame - clip.startFrame }])))
const seconds = (frames) => `${Math.floor(frames / 1800)}:${(Math.round((frames % 1800) / 0.3) / 100).toFixed(2).padStart(5, '0')}`
const shotWord = (number) => (EN ? `Shot ${String(number).padStart(2, '0')}` : `镜 ${String(number).padStart(2, '0')}`)

/** 任何宽度下每一段都要守的规矩。`scale` 是一帧几像素，拿配乐第一段当尺子。 */
function brokenClips({ view, clips, captions, seams }) {
  const music = clips.find((clip) => clip.id === 'music-1')
  const scale = (music.width + 1) / saved['music-1'].length
  const wrong = []
  for (const type of ['image', 'video', 'audio']) {
    const row = clips.filter((clip) => clip.type === type).sort((a, b) => a.left - b.left)
    row.forEach((clip, index) => {
      const own = saved[clip.id]
      // 名字和时长贴着看得见的两头，滚出屏幕的那几截不算宽。
      const right = Math.min(clip.left + clip.width, view.left + view.clientWidth)
      const seen = right - Math.max(clip.left, view.left + 72)
      const say = (what) => wrong.push(`${clip.id}（宽 ${clip.width.toFixed(1)}，写着「${clip.words.join('|')}」）：${what}`)
      if (Math.abs(clip.width - Math.max(1, own.length * scale - 1)) > 1) say(`时长该占 ${(own.length * scale - 1).toFixed(1)}`)
      if (row[index + 1] && clip.left + clip.width > row[index + 1].left + 0.6) say('压到了下一段')
      if (clip.spill > 1) say('名字条里的字溢出来了')
      const text = clip.words.join(' ')
      const number = /^shot-(\d\d)$/.exec(clip.id)?.[1]
      // 不是分镜里的段没有镜号，最窄时露名字头一个字（可以带省略号），不写数字、不切半个字。
      if (!number && clip.mode === 'number' && (!/^\D…?$/u.test(text) || clip.cut)) say('没有镜号，该只露名字头一个字')
      if (clip.mode === 'none' && text) say('该不写字')
      if (number && clip.mode === 'number' && text !== number) say('该只写两位数字')
      if (number && ['full', 'name', 'shot'].includes(clip.mode) && !text.includes(shotWord(Number(number)))) say('镜号不完整')
      if (clip.mode === 'full' && !text.includes(seconds(own.length))) say(`没写时长 ${seconds(own.length)}`)
      if (['name', 'number', 'none'].includes(clip.mode) && /\d:\d\d\.\d\d/.test(text)) say('这么窄不该写时长')
      // 名字再长也只截自己：写了时长，时长就在看得见的那一截里，不压着名字。
      if (clip.timeBox && seen > 0 && (clip.timeBox.left + clip.timeBox.width > right + 1 || clip.timeBox.left < clip.nameBox.left + clip.nameBox.width)) say(`时长在 ${clip.timeBox.left.toFixed(0)}–${(clip.timeBox.left + clip.timeBox.width).toFixed(0)}，看得见到 ${right.toFixed(0)}`)
      if (seen >= 151 && clip.mode !== 'full') say('够宽却没写全')
      if (number && seen < 16 && text) say('比 17 窄还写字')
      if (number && seen >= 18 && !text) say('写得下镜号却没写')
    })
  }
  seams.forEach((seam, index) => { if (seams[index + 1]?.top === seam.top && seams[index + 1].left < seam.left + seam.width - 0.5) wrong.push(`接缝上的圆钮叠在一起：${seam.left.toFixed(0)}`) })
  for (const line of captions) {
    if (line.width >= 32 && !line.words) wrong.push(`${line.id}（宽 ${line.width.toFixed(1)}）：写得下头一个字却空着`)
    if (line.width < 32 && line.words && line.cut) wrong.push(`${line.id}：窄字幕只写了半句「${line.words}」`)
    if ((line.id === EMPTY_CAPTION) !== line.hollow) wrong.push(`${line.id}：${line.hollow ? '有字却画成空的' : '没写字，却和有字的一个样'}`)
  }
  return wrong
}

/** 冷开要逐条抽帧。按共用长片准备上限等，一段都没多画出来时尽早报出缺哪几段。 */
async function waitForLongPictures(panel) {
  const ids = Object.values(saved).filter((clip) => clip.type !== 'audio').map((clip) => clip.id)
  const { attempts, intervalMs } = LONG_MEDIA_SETTLE
  const message = '停在这里等，每一段都画出了画面'
  let fewest = ids.length
  let progressedAt = performance.now()
  await expect.poll(async () => {
    const pending = await panel.evaluate((root, expected) => {
      const missing = new Set(expected)
      const blank = []
      for (const clip of root.querySelectorAll('[data-testid="timeline-clip"]')) {
        const picture = clip.querySelector('[data-clip-layer="picture"]')
        if (!picture) continue
        missing.delete(clip.dataset.clipId)
        if (!picture.querySelector('[style*="background-image"]')?.offsetWidth) blank.push(clip.dataset.clipId)
      }
      return [...missing, ...blank]
    }, ids)
    const now = performance.now()
    if (pending.length < fewest) { fewest = pending.length; progressedAt = now }
    if (now - progressedAt >= timeout) throw new Error(`画面 ${timeout / 1000} 秒没有进展，还差 ${pending.length} 段：${pending.join('、')}`)
    return pending
  }, { message, timeout: attempts * intervalMs, intervals: [intervalMs] }).toEqual([])
  ok(message)
}

async function lookAtLongFilm() {
  const { app, win, panel } = await long.open('[data-track-type="video"]')
  const now = () => readPanel(panel)
  const clipAt = (id) => panel.locator(`[data-testid="timeline-clip"][data-clip-id="${id}"]`)
  try {
    console.log('\n【开项目】')
    const opened = Date.now()
    await waitForLongPictures(panel)
    console.log(`    从时间轴出来算起 ${((Date.now() - opened) / 1000).toFixed(1)} 秒（素材都没有封面，要现抽 48 条）`)
    await everyRowShows(win, panel)
    await until('没选中片段：分割能点，删除是灰的，但只淡一次，图标看得清', () => panel.locator('[data-toolbar-item="delete"]').evaluate((button) => {
      let opacity = 1
      for (let element = button; element; element = element.parentElement) opacity *= Number(getComputedStyle(element).opacity)
      const swatch = document.body.appendChild(document.createElement('i'))
      swatch.style.color = 'var(--nomi-ink-30)'
      // 同一个颜色浏览器有几种写法，画成像素再比。
      const paper = document.createElement('canvas').getContext('2d')
      const pixel = (element) => { paper.fillStyle = getComputedStyle(element).color; paper.fillRect(0, 0, 1, 1); return [...paper.getImageData(0, 0, 1, 1).data].join() }
      const [color, want] = [pixel(button), pixel(swatch)]
      swatch.remove()
      return { opacity, color, want, disabled: button.disabled }
    }), ({ opacity, color, want, disabled }) => (disabled && opacity === 1 && color === want ? [] : [`透明度 ${opacity}，颜色 ${color}，该是 ${want}`]))
    await expect(win.locator('[data-preview-timecode]:visible').first()).toHaveText('0:00.00/ 3:00.00')
    await until('老项目从上到下只有字幕、画面、垫底的图片、配乐；几行的底看着是一整块：同一个颜色、行间只有 2、从最左铺到最右', now, ({ rows, view }) => {
      const lines = [...rows].sort((a, b) => a.top - b.top)
      return [
        ...longRowOrderIssues(lines),
        new Set(lines.map((row) => row.color)).size === 1 ? '' : lines.map((row) => row.color).join(' '),
        ...lines.map((row, index) => (index === 0 || Math.abs(row.band.top - lines[index - 1].band.top - lines[index - 1].band.height - 2) <= 0.5 ? '' : `${row.kind} 和上一行隔着 ${(row.band.top - lines[index - 1].band.top - lines[index - 1].band.height).toFixed(1)}`)),
        ...lines.map((row) => (row.band.left <= view.left + 1 && row.band.left + row.band.width >= view.left + view.clientWidth - 1 ? '' : `${row.kind} 的底只从 ${row.band.left} 铺到 ${row.band.left + row.band.width}`)),
      ].filter(Boolean)
    })
    await until('行头 72 宽，只有图标没有字；画面和配乐有静音，图片和字幕没有', now, ({ heads, rows }) => heads.length !== rows.length ? [`${rows.length} 行只有 ${heads.length} 个行头`] : heads.flatMap((head) => [
      head.width === 72 ? '' : `${head.kind} 宽 ${head.width}`, head.text ? `${head.kind} 写着「${head.text}」` : '', head.name ? '' : `${head.kind} 没有名字`,
      (head.mutePressed !== null) === ['main', 'sound'].includes(head.kind) ? '' : `${head.kind} 的静音钮不对`,
    ]).filter(Boolean))
    await until('整条片的波形都解出来了', now, ({ clips }) => clips.filter((clip) => clip.wave && clip.wave.wave !== 'drawn').map((clip) => clip.id).concat(clips.filter((clip) => clip.wave).length === LONG_SHOT_COUNT - SILENT_SHOTS.length + 2 ? [] : [`有波形的 ${clips.filter((clip) => clip.wave).length} 段`]))
    await until('三层高矮对：有声的画面 44、波形 20；没声轨的画面补满 64；图片 24；配乐名字 18、波形 26', now, ({ clips }) => clips.flatMap((clip) => {
      const silent = SILENT_SHOTS.some((number) => clip.id === shotClipId(number))
      const want = clip.type === 'audio' ? [18, null, 26] : clip.type === 'image' ? [20, 24, null] : silent ? [20, 64, null] : [20, 44, 20]
      const got = [clip.head.height, clip.picture?.height ?? null, clip.wave?.height ?? null]
      return JSON.stringify(got) === JSON.stringify(want) ? [] : [`${clip.id} ${JSON.stringify(got)}`]
    }))
    await until('老的源素材色条没有了，播放头线宽 1.5，字幕高 24', now, ({ sourceWindows, playheadWidth, captions }) => [
      sourceWindows ? `色条 ${sourceWindows} 个` : '', playheadWidth === '1.5px' ? '' : playheadWidth, captions.length === 20 && captions.every((line) => line.height === 24) ? '' : '字幕高矮不对',
    ].filter(Boolean))
    await until('只有第 8 镜写着静音，波形跟着变淡', now, ({ clips }) => clips.filter((clip) => clip.type !== 'image' && (clip.id === shotClipId(MUTED_SHOT)) !== (clip.wave?.muted === 'true')).map((clip) => clip.id))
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

    console.log('\n【拖播放头】')
    // 播放头一路吸到每镜的头一帧，那里切不开。分割要是跟着算，就一灰一黑闪一路。
    // 数的是整条工具条，不只是分割那颗。
    const split = panel.locator('[data-toolbar-item="split"]')
    await panel.getByRole('toolbar').evaluate((toolbar) => { window.toolbarChanges = 0; new MutationObserver((changes) => { window.toolbarChanges += changes.length }).observe(toolbar.parentElement, { attributes: true, childList: true, characterData: true, subtree: true }) })
    const changes = () => win.evaluate(() => window.toolbarChanges)
    const seenAtFit = await now()
    const middle = (number) => { const clip = seenAtFit.clips.find((item) => item.id === shotClipId(number)); return clip.left + clip.width / 2 }
    await win.mouse.move(middle(1), seenAtFit.ruler.top + 12)
    await win.mouse.down()
    // 按下那一下播放头跳到第 1 镜，工具条该跟着变一次；从这以后才数。
    await win.waitForTimeout(400)
    const pressed = await changes()
    await win.mouse.move(middle(12), seenAtFit.ruler.top + 12, { steps: 60 })
    expect(await changes() - pressed, '拖过 12 镜，工具条一处也没变').toBe(0)
    await win.mouse.up()
    await expect(split).toHaveAccessibleName(uiText(LOCALE, 'timelineEditor.toolbar.split').replace('{{clip}}', shotWord(12)), { timeout })
    await expect(split).toBeEnabled({ timeout })
    ok('拖着播放头掠过 12 镜，工具条一处没动、分割不闪；松手就说切的是第 12 镜')
    await win.mouse.move(middle(12), seenAtFit.ruler.top + 12)
    await win.mouse.down()
    await win.mouse.move(seenAtFit.clips.find((clip) => clip.id === shotClipId(1)).left, seenAtFit.ruler.top + 12, { steps: 20 })
    await win.mouse.up()
    await expect(split, '停在头一帧切不开').toBeDisabled({ timeout })

    console.log('\n【一级一级放大】')
    const modes = new Set()
    let third
    let seams = 0
    let previous = 0
    for (let step = 0; step < 40; step += 1) {
      const seen = await now()
      const wrong = brokenClips(seen).concat(seen.ruler.labels.filter((label) => !TIME.test(label)))
      if (wrong.length) throw new Error(`第 ${step} 级放大不对：\n${wrong.slice(0, 8).join('\n')}`)
      seen.clips.forEach((clip) => modes.add(clip.mode))
      seams = Math.max(seams, seen.seams.length)
      third ??= seen.clips.find((clip) => clip.id === shotClipId(3) && clip.words.join(' ').includes('0:03.80'))
      if (seen.view.scrollWidth === previous) break
      previous = seen.view.scrollWidth
      if (step === 6) await snapTo(win, '03-zoomed')
      await press(panel, ZOOM_IN)
      await win.waitForTimeout(120)
    }
    expect([...modes].sort()).toEqual(['full', 'name', 'none', 'number', 'shot'])
    expect(seams, '放得下的接缝上要有加转场的圆钮').toBeGreaterThan(40)
    ok('从一屏到最大，每一级都不压、不溢、不写半个镜号，接缝上的圆钮不叠；五种写法都出现过')
    expect(third?.words.join(' '), '第 3 段是哪一镜、多长').toContain(shotWord(3))
    ok(`照着图答得出：第 3 段是 ${third.words.join('，')}`)
    await until('放到最大能横着滚，标尺有半秒一格', now, ({ view, ruler }) => [view.scrollWidth > view.clientWidth ? '' : '滚不动', ruler.labels.some((label) => label.endsWith('.50')) ? '' : ruler.labels.join(' ')].filter(Boolean))
    await snapTo(win, '04-max')
    await tracksOf(panel).evaluate((tracks, by) => { tracks.scrollLeft += by }, (await now()).clips.find((clip) => clip.id === shotClipId(19)).left - (await now()).view.left - 72)
    // 英文 120 个字母在这么宽的屏上放得下，只看压没压到时长；中文 120 个字一定放不下。
    await until('写了 120 字的那一镜比屏幕还宽：名字放不下就截断，时长 0:07.40 留在屏幕右边', now, (seen) => {
      const clip = seen.clips.find((item) => item.id === shotClipId(19))
      return [...brokenClips(seen), clip.cut || EN ? '' : '名字没截断', clip.words.at(-1) === '0:07.40' ? '' : clip.words.join('|')].filter(Boolean)
    })
    await snapTo(win, '04b-max-long-name')
    await workOnLongFilm({ win, panel, now, clipAt })

    console.log('\n【生成页】')
    await switchWorkspace(win, 'generation', '去生成页')
    await clickOrFail(win.locator('[data-timeline-strip]').first(), '点开时间轴')
    const lower = win.locator('.workbench-generation__timeline .workbench-timeline').first()
    await everyRowShows(win, lower)
    await until('不拖不滚就看得见配乐叫什么', () => readPanel(lower), ({ clips }) => (clips.some((clip) => clip.type === 'audio' && clip.words.length) ? [] : ['一段配乐的名字都没有']))
    await snapTo(win, '14-generation')
    return app
  } catch (error) {
    await snapTo(win, '98-error-long').catch(() => {})
    await app.close().catch(() => {})
    throw error
  }
}

const tracksOf = (panel) => panel.locator('.workbench-timeline__tracks')
/** 按住 (x, y) 拖过 (dx, dy)；`held` 在松手前看一眼。 */
async function dragBy(win, { x, y }, dx, dy, held) {
  await win.mouse.move(x, y)
  await win.mouse.down()
  for (let step = 1; step <= 8; step += 1) await win.mouse.move(x + (dx * step) / 8, y + (dy * step) / 8)
  await held?.()
  await win.mouse.up()
}
const center = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } }

async function workOnLongFilm({ win, panel, now, clipAt }) {
  const away = () => win.mouse.move(5, 5)
  const read = async (id) => (await now()).clips.find((clip) => clip.id === id)
  await tracksOf(panel).evaluate((tracks) => { tracks.scrollLeft = 0 })

  console.log('\n【放大着往右滚】')
  const long = await read(shotClipId(3))
  await tracksOf(panel).evaluate((tracks, by) => { tracks.scrollLeft += by }, long.left - (await tracksOf(panel).boundingBox()).x + 120)
  await until('第 3 镜的开头滚出去了，镜号还贴在左边看得见', now, ({ view, clips }) => {
    const clip = clips.find((item) => item.id === shotClipId(3))
    return clip.left < view.left + 72 && clip.nameBox?.left >= view.left + 72 && clip.words.join(' ').includes(shotWord(3)) ? [] : [JSON.stringify(clip.nameBox)]
  })
  await until('开头滚出去的那句字幕，字也贴在左边看得见', now, ({ view, captions }) => {
    const line = captions.find((item) => item.left < view.left + 72 && item.left + item.width > view.left + 72 + 200)
    return line && line.words && Math.abs(line.wordsLeft - view.left - 72) <= 1 ? [] : [JSON.stringify(line ?? '没有滚出去一半的字幕')]
  })
  await until('横着滚，行头还钉在左边', now, ({ view, heads }) => (heads.length ? heads.filter((head) => Math.abs(head.left - view.left) > 1).map((head) => `${head.kind} 行头跑了`) : ['一个行头都没有']))
  await snapTo(win, '05-scrolled')

  console.log('\n【选中和靠近】')
  await press(panel, FIT)
  await tracksOf(panel).evaluate((tracks) => { tracks.scrollLeft = 0 })
  for (let step = 0; step < 7; step += 1) await press(panel, ZOOM_IN)
  await clipAt(shotClipId(3)).click()
  await away()
  await until('选中：两边把手都亮，各 8 宽', () => read(shotClipId(3)), ({ handles }) => handles.filter((handle) => !handle.shown || handle.width !== 8).map((handle) => JSON.stringify(handle)))
  for (const [side, at] of [['左', 0.2], ['右', 0.8]]) {
    const box = await clipAt(shotClipId(4)).boundingBox()
    await win.mouse.move(box.x + box.width * at, box.y + 40)
    await until(`没选中的一段，指针靠近${side}边只亮${side}边，不压名字`, () => read(shotClipId(4)), ({ handles }) => (handles[0].shown === (side === '左') && handles[1].shown === (side === '右') && handles.every((handle) => handle.from === 20) ? [] : [JSON.stringify(handles)]))
  }
  await clipAt(shotClipId(MUTED_SHOT)).scrollIntoViewIfNeeded()
  await expect(clipAt(shotClipId(MUTED_SHOT)).locator('[data-clip-layer="head"] .tabler-icon-volume-off')).toBeVisible()
  ok('第 8 镜的名字条上有静音图标')

  console.log('\n【裁剪】')
  await tracksOf(panel).evaluate((tracks) => { tracks.scrollLeft = 0 })
  const uncut = (await read(shotClipId(3))).width
  const join = async () => {
    const { clips } = await now()
    const third = clips.find((clip) => clip.id === shotClipId(3))
    const fourth = clips.find((clip) => clip.id === shotClipId(4))
    return { width: third.width, gap: fourth.left - third.left - third.width }
  }
  const original = await join()
  const edge = await clipAt(shotClipId(3)).locator('.workbench-timeline-clip__handle--right').boundingBox()
  await win.mouse.move(edge.x + 2, edge.y + 40)
  const hint = await proveProbe(win.getByRole('tooltip'), '裁剪前指针停在这一段上，会弹出名字和时长')
  await dragBy(win, { x: edge.x + 2, y: edge.y + 40 }, -40, 0, async () => {
    await expect(clipAt(shotClipId(3)).locator('.workbench-timeline-clip__trim-tag')).toHaveText(/^0:0[0-3]\.\d\d\u3000\u22120:0\d\.\d\d$/, { timeout })
    await expectAbsent(win.getByRole('tooltip'), { provenBy: hint, message: '裁剪时只留裁剪那一条提示' })
    const follows = ({ width, gap }) => width < uncut - 1 && Math.abs(gap - original.gap) < 1 ? [] : [{ width, gap, uncut }]
    await until('向内拖右柄，第四镜跟着第三镜的末尾走', join, follows)
    await snapTo(win, '06-trimming')
    await win.keyboard.down('Alt')
    try {
      await until('不动鼠标，按住 Alt 才留下刚裁掉的空当', join, ({ width, gap }) =>
        width < uncut - 1 && Math.abs(gap - original.gap - (uncut - width)) < 1 ? [] : [{ width, gap, uncut }])
      await snapTo(win, '06b-alt-gap')
    } finally {
      await win.keyboard.up('Alt')
    }
    await until('松开 Alt 自己合拢', join, follows)
  })
  ok('裁剪时写着裁完多长、少了多少')
  await press(panel, UNDO)
  await until('点一下撤销，片长和接缝一起复原', join, ({ width, gap }) =>
    Math.abs(width - uncut) <= 0.5 && Math.abs(gap - original.gap) < 1 ? [] : [{ width, gap, uncut }])

  console.log('\n【分割】')
  const fourth = await clipAt(shotClipId(4)).boundingBox()
  const ruler = await panel.locator('[data-timeline-ruler]').boundingBox()
  await win.mouse.click(fourth.x + fourth.width / 2, ruler.y + ruler.height / 2)
  await clipAt(shotClipId(4)).click()
  await panel.locator('[data-toolbar-item="split"]').click()
  await until('点一下分割，第 4 镜变成两段', now, ({ clips }) => (clips.length === Object.keys(saved).length + 1 ? [] : [`${clips.length} 段`]))
  await press(panel, UNDO)
  await until('点一下撤销，又是一段', now, ({ clips }) => (clips.length === Object.keys(saved).length ? [] : [`${clips.length} 段`]))

  console.log('\n【右边那张卡】')
  await clipAt(shotClipId(3)).click()
  await until('选中一段：名字都在一行里，没有东西伸出卡外', () => readFields(win), brokenFields)
  const zoomSlider = win.locator(FIELDS).getByRole('slider', { name: uiText(LOCALE, 'timelinePreview.previewInspector.scale') })
  const before = await zoomSlider.getAttribute('aria-valuenow')
  await dragBy(win, await center(zoomSlider), 24, 0)
  await until('「大小」的滑杆拖得动', () => zoomSlider.getAttribute('aria-valuenow'), (value) => (value !== before ? [] : [`还是 ${value}`]))
  await snapTo(win, '07-inspector')
  await clipAt(shotClipId(3)).click()
  await win.keyboard.press('Meta+z')
  await until('拖一次滑杆只要撤销一次', () => zoomSlider.getAttribute('aria-valuenow'), (value) => (value === before ? [] : [`撤销后是 ${value}，原来 ${before}`]))

  console.log('\n【整轨静音】')
  const mute = panel.locator('[data-track-head="main"] button')
  await mute.click()
  await away()
  await until('按一下：钮按下去了，整轨的波形都变淡', now, ({ heads, clips }) => [heads.find((head) => head.kind === 'main')?.mutePressed === 'true' ? '' : '钮没按下', ...clips.filter((clip) => clip.type === 'video' && clip.wave && clip.wave.muted !== 'true').map((clip) => clip.id)].filter(Boolean))
  await snapTo(win, '08-muted')
  await win.keyboard.press('Meta+z')
  await until('撤销：只剩第 8 镜静音', now, ({ clips }) => clips.filter((clip) => clip.type === 'video' && clip.wave && (clip.wave.muted === 'true') !== (clip.id === shotClipId(MUTED_SHOT))).map((clip) => clip.id))

  console.log('\n【拖高拖矮】')
  const seam = async () => { const box = await panel.boundingBox(); return { x: box.x + box.width / 2, y: box.y } }
  await dragBy(win, await seam(), 0, 170)
  await tracksOf(panel).evaluate((tracks) => { tracks.scrollTop = tracks.scrollHeight })
  await until('拖矮再滚到底：标尺和行头还钉着，最后一行看得全', now, ({ view, ruler, rows, heads }) => {
    const last = rows.reduce((low, row) => (row.top > low.top ? row : low))
    return [
      view.scrollHeight > view.clientHeight + 20 ? '' : '没矮下去', Math.abs(ruler.top - view.top) <= 1 ? '' : `标尺在 ${ruler.top - view.top}`,
      last.top + last.height <= view.top + view.height + 1 ? '' : `${last.kind} 只露半行`, ...heads.filter((head) => Math.abs(head.left - view.left) > 1).map((head) => `${head.kind} 行头跑了`),
    ].filter(Boolean)
  })
  await snapTo(win, '09-short')
  await dragBy(win, await seam(), 0, -600)
  await until('往上拖到头：不过这一列的一半，画面还有 260', async () => ({ panel: await panel.boundingBox(), stage: await win.locator('#editing-surface-stage-row').boundingBox() }), ({ panel: box, stage }) => (box.height <= (box.height + stage.height) / 2 + 1 && stage.height >= 260 && box.height > 300 ? [] : [`时间轴 ${box.height}，画面 ${stage.height}`]))
  await snapTo(win, '10-tall')
}

/** 3 镜的项目，布局是上一版存下来的样子。 */
const threeShots = (id, timelineHeight, preset) => timelineProject(id, (projectRoot) => ({
  ...longTimeline({ projectId: id, projectRoot, locale: LOCALE, shotCount: 3 }),
  editingPanelLayout: { sourceWidth: 292, inspectorWidth: 200, assistantWidth: 390, timelineHeight, visibility: { source: true, inspector: true, assistant: true }, preset },
}), [], VIEWPORT)

async function lookAtThreeShots() {
  // 上一版默认高度 260 随内容适配；明确标为 custom 的旧尺寸由 keepOldHeight 验。
  const { app, win, panel } = await threeShots('timeline-look-three', 260, 'default').open('[data-track-type="video"]')
  try {
    console.log('\n【只有 3 镜】')
    await everyRowShows(win, panel)
    await until('没有图片就没有图片那一行；三镜都写着镜号和时长', () => readPanel(panel), ({ rows, clips }) => [
      rows.some((row) => row.kind === 'image') ? '空的图片行还占着' : '',
      ...clips.filter((clip) => clip.type === 'video' && clip.mode !== 'full').map((clip) => `${clip.id} 只写了 ${clip.words.join(' ')}`),
    ].filter(Boolean))
    await until('波形都解出来了', () => readPanel(panel), ({ clips }) => clips.filter((clip) => clip.wave?.wave !== 'drawn').map((clip) => clip.id))
    await resizeWindow(app, win, 1200)
    await panel.locator('[data-testid="timeline-clip"]').first().click()
    await until('窗口窄了，右边那张卡收到最窄 300：名字还是一行，滑杆让出地方', () => readFields(win), (seen) => (Math.abs(seen.width - 300) <= 1 ? brokenFields(seen) : [`宽 ${seen.width}`]))
    await snapTo(win, '11-three-shots')
    return app
  } catch (error) {
    await snapTo(win, '98-error-three').catch(() => {})
    await app.close().catch(() => {})
    throw error
  }
}

async function keepOldHeight() {
  const { app, win, panel } = await threeShots('timeline-look-dragged', 210, 'custom').open('[data-track-type="video"]')
  try {
    console.log('\n【上一版拖过高度的项目】')
    await until('还是他拖的 210，露不全的行往下滚得到', async () => ({ ...await readPanel(panel), height: (await panel.boundingBox()).height }), ({ height, view }) => (Math.abs(height - 210) <= 1.5 && view.scrollHeight > view.clientHeight ? [] : [`高 ${height}`]))
    return app
  } catch (error) {
    await snapTo(win, '98-error-dragged').catch(() => {})
    await app.close().catch(() => {})
    throw error
  }
}

async function dragIntoEmpty() {
  const { app, win, panel } = await timelineProject('timeline-look-empty', (projectRoot) => longTimeline({ projectId: 'timeline-look-empty', projectRoot, locale: LOCALE, shotCount: 2, onTimeline: false }), [], VIEWPORT).open('[data-timeline-ruler]')
  const now = () => readPanel(panel)
  const card = (number) => win.locator(`[data-testid="preview-source-shot"][data-node-id="node-${number}"]:visible`).first()
  const carry = (number) => carryToLane(win, card(number), panel, { timeout })
  try {
    console.log('\n【空项目拖第一镜进来】')
    await until('空着的行一条都不占位置', now, ({ rows }) => rows.map((row) => row.kind))
    await carry(1)
    await until('拎着的时候只亮出画面那一行', now, ({ rows }) => (rows.map((row) => row.kind).join(' ') === 'video' ? [] : [rows.map((row) => row.kind).join(' ')]))
    await expect(panel.locator('[data-timeline-track-feedback]').first()).toHaveText(EN ? /0:00\.00/ : '放到 0:00.00', { timeout })
    ok('写着会放到 0:00.00')
    await snapTo(win, '12-carrying')
    const out = await center(card(1))
    await win.mouse.move(out.x, out.y, { steps: 6 })
    await until('拎出去：亮出来的那一行收回去', now, ({ rows }) => rows.map((row) => row.kind))
    await win.mouse.up()
    await carry(1)
    await win.mouse.up()
    await until('松手：第一镜从头开始，写着镜号和时长', now, ({ view, clips }) => (clips.length === 1 && Math.abs(clips[0].left - view.left - 72) <= 1 && clips[0].words.join(' ').includes(shotWord(1)) && clips[0].words.includes('0:08.00') ? [] : [JSON.stringify(clips.map((clip) => clip.words))]))

    // 第一行紧挨着标尺，裁剪提示会伸到标尺那一条里：时间必须看得全，不能被刻度盖掉。
    const only = panel.locator('[data-testid="timeline-clip"]')
    const body = await only.boundingBox()
    await win.mouse.move(body.x + body.width - 3, body.y + 40, { steps: 4 })
    await dragBy(win, { x: body.x + body.width - 3, y: body.y + 40 }, -30, 0, async () => {
      const covered = await only.locator('.workbench-timeline-clip__trim-tag').evaluate((tag) => {
        const { left, top, right, bottom } = tag.getBoundingClientRect()
        const ruler = tag.ownerDocument.elementFromPoint(right - 4, top + 3)?.closest('[data-timeline-ruler]')
        tag.style.pointerEvents = 'auto'
        const points = [[left + 4, top + 3], [right - 4, top + 3], [left + 4, bottom - 3], [right - 4, bottom - 3]]
        const over = points.filter(([x, y]) => tag.ownerDocument.elementFromPoint(x, y) !== tag).length
        tag.style.pointerEvents = ''
        return { onRuler: Boolean(ruler), over }
      })
      expect(covered, '提示伸到了标尺上，而且四个角都露在最上面').toEqual({ onRuler: true, over: 0 })
      await snapTo(win, '12b-trim-over-ruler')
    })
    ok('裁第一行的片段：提示盖在刻度上面，一个字没被挡')
    await press(panel, UNDO)
    await until('点一下撤销，又是 0:08.00', now, ({ clips }) => (clips.length === 1 && clips[0].words.includes('0:08.00') ? [] : [JSON.stringify(clips.map((clip) => clip.words))]))

    console.log('\n【21 分钟的素材】')
    await carry(2)
    await win.mouse.up()
    await until('接在后面；留着声音那一层，不画线', now, ({ clips }) => (clips.length === 2 && clips.some((clip) => clip.wave?.wave === 'unreadable') ? [] : [JSON.stringify(clips.map((clip) => clip.wave))]))
    await panel.locator('[data-testid="timeline-clip"]:has([data-wave="unreadable"])').hover()
    await expect(win.getByRole('tooltip').first()).toContainText(uiText(LOCALE, 'generationCommon.audio.waveformUnreadable'), { timeout })
    ok('停上去说：波形没读出来，声音照常播')
    await snapTo(win, '13-endless')
    // 片子过了 10 分钟，时间多写一位；窗口又窄、Nomi 停在右边时，播放条最挤。
    await win.mouse.move(5, 5)
    await resizeWindow(app, win, 1060)
    await until('窗口 1060、片子 21 分钟：播放条的按钮一颗没压扁，播放在正中，现在的时间看得全，总长要么写全要么不写', () => playerBarWrong(win), (wrong) => wrong)
    await fullscreenReachable(win)
    await snapTo(win, '14-endless-1060')
    return app
  } catch (error) {
    await snapTo(win, '98-error-empty').catch(() => {})
    await app.close().catch(() => {})
    throw error
  }
}

const only = process.env.ONLY?.split(',')
try {
  for (const [name, look] of [['long', lookAtLongFilm], ['three', lookAtThreeShots], ['dragged', keepOldHeight], ['empty', dragIntoEmpty]]) {
    if (!only || only.includes(name)) await (await look()).close()
  }
  console.log('\n✅ 时间轴一眼看得懂，走查通过')
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
}
