// 真窗口走查：工具条那一行，和片子没拍完时的三种样子。12 镜的项目：第 3 镜还没有、第 6 镜没生成出来（先用着上一版）、
// 第 7 镜生成到 46%、第 8 镜在生成但服务商没报进度。照着屏幕答：缺哪一镜、哪一镜没成、为什么、下一步点哪里。
// 最后换一个 6 镜的项目，前两镜平常带镜号：素材找不到、没生成出来；后四镜名字都很长：素材找不到、没生成出来、正在生成、没毛病。
// 预览页、生成页，窄窗口里各选一遍：工具条谁也不压谁，镜号写得全。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。「生成中」由走查把画布上那两镜的状态写成生成中，不真的发请求。
// 用法：pnpm run build && node tests/ux/timeline-states.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { longTimeline, shotClipId } from './_longTimeline.mjs'
import { collapseGenerationTimeline, railDrawerPanel, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { fullscreenReachable, LOCALE, playerBarWrong, resizeWindow, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const EN = LOCALE === 'en'
const PROJECT = 'timeline-states'
const MISSING = 3
const FAILED = 6
const REPORTED = 7
const SILENT = 8
// 用户项目里真存过的那条报错（见 electron/shared/generationFailureWire.test.ts 的 SHOT_06_MESSAGE）。
const REFUSED = '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'
const timeout = stationTimeout({ operations: 1 })
const ok = (message) => console.log(`  ✓ ${message}`)
const shot = (number) => (EN ? `Shot ${String(number).padStart(2, '0')}` : `镜 ${String(number).padStart(2, '0')}`)
async function until(message, read, wrong) {
  await expect.poll(async () => wrong(await read()), { message, timeout }).toEqual([])
  ok(message)
}

const project = timelineProject(PROJECT, (projectRoot) => {
  const content = longTimeline({ projectId: PROJECT, projectRoot, locale: LOCALE, shotCount: 12 })
  const video = content.timeline.tracks.find((track) => track.type === 'video')
  video.clips = video.clips.filter((clip) => clip.id !== shotClipId(MISSING))
  return {
    ...content,
    nodes: content.nodes.filter((node) => node.id !== `node-${MISSING}`).map((node) => (node.id === `node-${FAILED}`
      ? { ...node, status: 'error', error: REFUSED } : node)),
  }
}, [], { width: 1440, height: 900 })

/** 从屏幕上读：工具条从左到右有什么、各行从上到下是什么、每段是什么状态。 */
const readPanel = (panel) => panel.evaluate((root) => {
  const box = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } }
  const row = root.querySelector('[data-timeline-toolbar-row]')
  return {
    bar: { ...box(root.querySelector('.workbench-timeline__controls-row')), text: row.innerText, hidden: row.scrollWidth - row.clientWidth, slider: Boolean(row.querySelector('[role="slider"]')?.getClientRects().length) },
    tools: [...root.querySelectorAll('[data-toolbar-item], [data-timeline-collapse]')].map((tool) => ({
      item: tool.dataset.toolbarItem ?? 'collapse', ...box(tool), disabled: Boolean(tool.disabled), text: tool.innerText.replace(/\s+/g, ' '), name: tool.getAttribute('aria-label') ?? tool.innerText, pressed: tool.getAttribute('aria-pressed'),
    })).sort((a, b) => a.left - b.left),
    // 中间那一格拆开量：整格的框会随着挤窄变小，里面的字和钮却可能伸到外面压住旁边的。
    parts: [...row.querySelectorAll('button, .mantine-Slider-root, [role="status"] > svg, [role="status"] > [title] > span, [role="status"] > [title]:not(:has(span))')].map((part) => ({ what: part.getAttribute('aria-label') || part.textContent || part.tagName, ...box(part) })).filter(({ width }) => width > 0).sort((a, b) => a.left - b.left),
    flat: [...row.parentElement.querySelectorAll('svg')].filter((icon) => box(icon).width < box(icon).height - 0.5).map((icon) => icon.closest('button')?.getAttribute('aria-label') ?? '警告'),
    said: [...row.querySelectorAll('[role="status"] > [title]')].map((part) => {
      const name = part.firstElementChild
      return { title: part.title, width: box(part).width, room: name ? box(name).width : 0, cut: name ? name.scrollWidth - name.clientWidth : 0 }
    }),
    rows: [...root.querySelectorAll('[data-testid="timeline-track"], [data-testid="timeline-text-track"]')]
      .map((line) => ({ kind: line.dataset.trackType, ...box(line) })).sort((a, b) => a.top - b.top),
    clips: Object.fromEntries([...root.querySelectorAll('[data-testid="timeline-clip"]')].map((clip) => {
      const chip = clip.querySelector('[data-timeline-generation-feedback]')
      const progress = clip.querySelector('[data-timeline-generation-progress] > span')
      const head = clip.querySelector('[data-clip-layer="head"]')
      return [clip.dataset.clipId, { ...box(clip), state: clip.dataset.clipState ?? '', chip: chip?.textContent ?? '', bar: progress ? box(progress).width / box(progress.parentElement).width : null, head: head.innerText, headColor: getComputedStyle(head).backgroundColor, warned: Boolean(head.querySelector('.tabler-icon-alert-triangle')), pictured: Boolean(clip.querySelector('[data-clip-layer="picture"] [style*="background-image"]')?.offsetWidth) }]
    })),
    captions: [...root.querySelectorAll('[data-text-clip-id]')].map((line) => ({ id: line.dataset.textClipId, ...box(line), text: line.innerText.trim(), full: line.getAttribute('aria-label') })),
    gaps: [...root.querySelectorAll('[data-shot-gap]')].map((gap) => ({ shots: gap.dataset.shotGap, ...box(gap), text: gap.innerText, button: (gap.matches('button') ? gap : gap.querySelector('button'))?.innerText ?? '', spill: gap.scrollWidth - gap.clientWidth })),
  }
})
/** 工具条哪里挤坏了：两样叠在一起、有一颗露不全、图标压扁、要横着滚、灰字还没让完就先省略镜头名。 */
const crowded = ({ parts, flat, said: [name, reason], bar, tools }) => {
  const edge = tools.find(({ item }) => item === 'more').left
  return [
    ...parts.slice(1).flatMap((part, index) => (part.left < parts[index].left + parts[index].width - 0.5 ? [`「${parts[index].what}」压住「${part.what}」`] : [])),
    ...parts.filter(({ left, width }) => left < bar.left || left + width > edge + 0.5).map(({ what }) => `「${what}」露不全`),
    ...flat.map((what) => `「${what}」的图标压扁了`),
    bar.hidden > 1 ? `要横着滚 ${bar.hidden}` : '',
    // 名字最宽 192，到了这个数再省略是它自己太长，不算抢。
    name?.cut > 1 && name.room < 191 && reason?.width > 1 ? `灰字还有 ${reason.width} 宽就先省略名字` : '',
  ].filter(Boolean)
}
/** 面板窄到 680 收滑杆；中间有话要说时窄到 880 就先收它。 */
const sliderWrong = ({ bar, said }) => (bar.slider === bar.width > (said.length ? 880 : 680) ? [] : [`宽 ${bar.width}，滑杆 ${bar.slider}`])
/** 把画布上这几镜写成生成中；没给百分比就是服务商没报。 */
const startRunning = (win, entries) => win.evaluate((nodes) => {
  const store = window.__nomiCanvasStore.getState()
  const updatedAt = Date.now()
  for (const [id, percent] of nodes) {
    store.updateNode(id, { status: 'running', runs: [{ id: 'walk-run', status: 'running', startedAt: updatedAt, updatedAt }], progress: { heartbeat: { phase: 'generating', updatedAt }, ...(percent ? { report: { percent, updatedAt } } : {}), updatedAt } })
  }
}, entries)
const items = ({ tools }) => tools.map((tool) => tool.item).join(' ')
// 「收起」只在生成页有：预览页的时间轴一直摆着。「历史版本」只在剪辑页有：画面在眼前才看得出是哪一版。
const ALWAYS = (middle, page = 'preview') => ['undo redo', page === 'preview' && 'versions', 'split trim-left trim-right delete', middle, 'snap zoom-out zoom-in fit more', page === 'generation' && 'collapse'].filter(Boolean).join(' ')

const { app, win, panel } = await project.open('[data-track-type="video"]', { __nomiE2E: '1' })
try {
  const now = () => readPanel(panel)
  const clipAt = (number) => panel.locator(`[data-testid="timeline-clip"][data-clip-id="${shotClipId(number)}"]`)
  const tool = (item) => panel.locator(`[data-toolbar-item="${item}"]`)
  const at = async (item) => (await now()).tools.find((entry) => entry.item === item)

  console.log('\n【工具条】')
  await startRunning(win, [[`node-${REPORTED}`, 46], [`node-${SILENT}`]])
  await until('一行 40 高，从左到右：撤销 重做 历史版本 分割 删除 …… 吸附 缩放 看全片 更多；没有三个组名，也没有百分比', now, (seen) => [
    items(seen) === ALWAYS('failed regenerate') ? '' : items(seen), seen.bar.height === 40 ? '' : `高 ${seen.bar.height}`, /%/.test(seen.bar.text) ? seen.bar.text : '',
  ].filter(Boolean))
  await until('行的次序：字幕、图片、画面、配乐，没有别的行', now, ({ rows }) => (rows.map((row) => row.kind).join(' ') === 'text image video audio' ? [] : [rows.map((row) => row.kind).join(' ')]))
  const idle = await at('delete')
  expect(idle.disabled, '没选中时删除是灰的').toBe(true)
  ok('没选中：删除是灰的')

  console.log('\n【三种样子】')
  await until('缺的那一镜：空档里写着是哪一镜、能点「生成」，框正好占满那段空', now, ({ gaps, clips }) => {
    const [gap] = gaps
    if (gaps.length !== 1 || gap.shots !== '03') return [JSON.stringify(gaps)]
    const from = clips[shotClipId(2)]
    const to = clips[shotClipId(4)]
    return [
      // 窄了先丢「还没有」：英文这里只写得下「Shot 03」和「Generate」，整个框就是一颗钮。
      gap.text.includes('03') ? '' : gap.text, gap.button.includes(uiText(LOCALE, 'timelineEditor.gap.generateShort')) ? '' : `钮写的是「${gap.button}」`, gap.spill > 1 ? '字溢出来了' : '',
      Math.abs(gap.left - from.left - from.width - 1) <= 1 && Math.abs(gap.left + gap.width + 1 - to.left) <= 1 ? '' : `框 ${gap.left}–${gap.left + gap.width}，空 ${from.left + from.width}–${to.left}`,
    ].filter(Boolean)
  })
  await until('第 7 镜写着 46%，底边进度走到 46%；第 8 镜没有数字就不编', now, ({ clips }) => [
    clips[shotClipId(REPORTED)].state === 'generating' && clips[shotClipId(REPORTED)].chip.includes('46%') && Math.abs(clips[shotClipId(REPORTED)].bar - 0.46) < 0.01 ? '' : JSON.stringify(clips[shotClipId(REPORTED)]),
    clips[shotClipId(SILENT)].state === 'generating' && clips[shotClipId(SILENT)].chip && !clips[shotClipId(SILENT)].chip.includes('%') && clips[shotClipId(SILENT)].bar === null ? '' : JSON.stringify(clips[shotClipId(SILENT)]),
  ].filter(Boolean))
  await until('第 6 镜名字条变色带警告；别的镜都没有状态', now, ({ clips }) => Object.entries(clips).flatMap(([id, clip]) => {
    const want = id === shotClipId(FAILED) ? 'failed' : [REPORTED, SILENT].map(shotClipId).includes(id) ? 'generating' : ''
    return clip.state === want && clip.warned === (want === 'failed') ? [] : [`${id} ${clip.state}`]
  }))
  await until('没选中也说得出：第 6 镜没生成出来、为什么、先用着上一版，旁边就是「重新生成」', now, ({ tools }) => {
    const said = tools.find((entry) => entry.item === 'failed')
    const again = tools.find((entry) => entry.item === 'regenerate')
    return [said.text.includes(uiTextWith(LOCALE, 'timelineEditor.toolbar.failed', { clip: shot(FAILED) })) ? '' : said.text, again.text.trim() === uiText(LOCALE, 'generationCommon.composer.regenerate') && again.name === uiTextWith(LOCALE, 'timelineEditor.toolbar.regenerate', { clip: shot(FAILED) }) && !again.disabled ? '' : `钮上写「${again.text}」，读屏「${again.name}」`, said.text.includes(uiText(LOCALE, 'generationCommon.observability.error.contentPolicy.requestReason')) ? '' : `原因写的是 ${said.text}`].filter(Boolean)
  })
  await until('字幕、图片、画面，放得下第一个字的段都写了字，没有一段是空白的', now, ({ captions, clips }) => [
    ...captions.filter(({ width, text }) => width >= 20 && !text).map(({ id, width }) => `${id} ${width}`),
    ...Object.entries(clips).filter(([, { width, head }]) => width >= 20 && !head.trim()).map(([id, { width }]) => `${id} ${width}`),
  ])
  await until('等画面都抽出来', now, ({ clips }) => Object.entries(clips).filter(([id, clip]) => id.startsWith('shot') && !clip.pictured).map(([id]) => id))
  await win.mouse.move(5, 5)
  await snapTo(win, '20-states')

  console.log('\n【没做成要说出来】')
  const rows = (await now()).rows
  await clickOrFail(panel.locator('[data-shot-gap] button, button[data-shot-gap]').first(), '一个模型都没连，点空档里的「生成」')
  const why = panel.locator('[data-timeline-action-feedback]')
  await until('为什么没生成就写在时间轴里，整条看得见；别的行一像素没动', async () => ({ rows: (await now()).rows, room: await panel.boundingBox(), line: await why.boundingBox(), text: await why.innerText() }), (seen) => [
    seen.text === uiText(LOCALE, 'storyboardEditor.strategy.issue.noCandidates') ? '' : seen.text, JSON.stringify(seen.rows) === JSON.stringify(rows) ? '' : '行被顶走了',
    seen.line.y >= seen.room.y && seen.line.y + seen.line.height <= seen.room.y + seen.room.height && seen.line.x >= seen.room.x && seen.line.x + seen.line.width <= seen.room.x + seen.room.width ? '' : `在 ${JSON.stringify(seen.line)}，时间轴是 ${JSON.stringify(seen.room)}`,
  ].filter(Boolean))
  const whyProof = await proveProbe(why, '没做成的原因写出来了')
  await win.mouse.move(5, 5)
  await snapTo(win, '20b-said-why')

  console.log('\n【选中一镜】')
  await clipAt(5).click()
  await expectAbsent(why, { provenBy: whyProof, message: '看过了接着干活，那条字就收走' })
  await win.mouse.move(5, 5)
  await until('选中好好的一镜：中间空着，删除亮了，前四颗一像素没挪', now, (seen) => {
    const remove = seen.tools.find((entry) => entry.item === 'delete')
    return [items(seen) === ALWAYS() ? '' : items(seen), !remove.disabled && remove.left === idle.left ? '' : `删除在 ${remove.left}，原来 ${idle.left}`].filter(Boolean)
  })
  await snapTo(win, '21-selected')
  await clipAt(REPORTED).click()
  await until('选中正在生成的那一镜：中间也空着', now, (seen) => (items(seen) === ALWAYS() ? [] : [items(seen)]))

  console.log('\n【更多】')
  await tool('more').click()
  const menu = win.getByRole('menu')
  await expectVisible(menu, '「更多」菜单')
  expect(await menu.getByRole('menuitem').allInnerTexts().then((texts) => texts.map((text) => text.split('\n')[0]))).toEqual([
    uiText(LOCALE, 'timelineEditor.context.duplicate'), uiText(LOCALE, 'timelineEditor.toolbar.arrangeShots'), uiText(LOCALE, 'timelineEditor.shortcuts.title'),
  ])
  ok('剪辑页三样：创建副本、按顺序排好镜头、快捷键')
  await snapTo(win, '22-more')
  const arrange = menu.locator('[data-menu-item="arrange"]')
  const said = async () => [await arrange.innerText(), await arrange.getAttribute('title'), await arrange.getAttribute('aria-disabled')].join('｜')
  const fromMore = await said()
  expect(fromMore, '都排上了：点不了，说的是整片').toBe([uiText(LOCALE, 'timelineEditor.toolbar.arrangeShots'), uiText(LOCALE, 'timelineEditor.toolbar.allArranged'), 'true'].join('｜'))
  await win.keyboard.press('Escape')

  console.log('\n【按顺序排好】')
  const line = panel.locator('[data-testid="timeline-track"][data-track-type="video"]')
  const lineBox = await line.boundingBox()
  await win.mouse.click(lineBox.x + lineBox.width - 30, lineBox.y + lineBox.height / 2, { button: 'right' })
  await expectVisible(menu, '画面行最右头空着的地方，右键菜单')
  expect(await said(), '空轨右键和「更多」里是同一项、同一句').toBe(fromMore)
  await win.keyboard.press('Escape')
  ok('都排上了：右键和「更多」同一句，都点不了')
  await clipAt(5).click()
  await tool('delete').click()
  await tool('more').click()
  expect(await arrange.innerText(), '拿掉第 5 镜，就有 1 个可排').toBe(uiTextWith(LOCALE, 'timelineEditor.toolbar.arrange', { count: 1 }))
  await arrange.click()
  const arranged = uiTextWith(LOCALE, 'timelineEditor.arranged', { count: 1 })
  const missing = uiTextWith(LOCALE, 'timelineEditor.gap.missing', { count: 1, numbers: '03' })
  const toast = win.locator('.mantine-Notifications-root').filter({ hasText: arranged }).first()
  await expect(toast, '排好的先排，再说还差哪几镜').toContainText(uiTextWith(LOCALE, 'timelineEditor.arrangedSoFar', { arranged, missing }), { timeout })
  ok('排上第 5 镜，同一句里说还差第 3 镜')
  await win.mouse.move(5, 5)
  await snapTo(win, '22b-arranged')
  await tool('undo').click()
  await tool('undo').click()
  await until('撤两下，第 5 镜回到原来的位置', now, ({ clips }) => (clips[shotClipId(5)] ? [] : ['第 5 镜没回来']))

  console.log('\n【看全片时选中一镜】')
  await tool('fit').click()
  await clipAt(9).click()
  await win.mouse.move(5, 5)
  await snapTo(win, '23-fit-selected')

  // 选中的还是第 9 镜，中间空着；有一镜没成时的窄窗，在最后那个项目里看。
  console.log('\n【窄窗】')
  await win.keyboard.press('Escape')
  for (const width of [1060, 1024, 700]) {
    await resizeWindow(app, win, width)
    await tool('fit').click()
    await win.mouse.move(5, 5)
    const fits = (seen) => [
      items(seen).replace(/ (failed )?regenerate/, '') === ALWAYS() ? '' : items(seen), ...crowded(seen), ...sliderWrong(seen),
      seen.tools.every(({ left, width: own }) => left >= seen.bar.left && left + own <= seen.bar.left + seen.bar.width + 1) ? '' : '有工具在外面',
      seen.gaps.every(({ spill }) => spill <= 1) ? '' : '空档里的字溢出来了',
    ].filter(Boolean)
    await until(`窗口 ${width}：工具一颗不少，谁也不压谁、不用横着滚，窄到放不下先收滑杆`, now, fits)
    // 剪辑页片子下面那排：地方不够先收字，再收进「⋯」和收总长；播放一直在正中，全屏一直点得到。
    await until(`窗口 ${width}：播放条的按钮一颗没压扁，播放在正中，现在的时间看得全，总长要么写全要么不写`, () => playerBarWrong(win), (wrong) => wrong)
    await fullscreenReachable(win)
    await tool('more').click({ trial: true, timeout })
    ok(`窗口 ${width}：全屏、更多都点得到`)
    await snapTo(win, `25-window-${width}`)
  }
  await resizeWindow(app, win, 1440)

  console.log('\n【生成页】')
  await switchWorkspace(win, 'generation', '去生成页')
  // 前面排好过镜头，这里的时间轴已经替他打开；收成一条再点开，工具条还在。
  const lower = win.locator('.workbench-generation__timeline .workbench-timeline').first()
  await expectVisible(lower, '排好过镜头，生成页的时间轴已经打开')
  await collapseGenerationTimeline(win, '生成页')
  await clickOrFail(win.locator('[data-timeline-strip]').first(), '点开时间轴')
  await expectVisible(lower, '生成页下面的时间轴')
  await until('同一条工具条，最右边多一颗「收起」', () => readPanel(lower), (seen) => (items(seen) === ALWAYS('', 'generation') ? [] : [items(seen)]))
  await win.mouse.move(5, 5)
  await snapTo(win, '24-generation')
  // 上沿的把手：往下拖就矮，双击回到贴着内容的高度。
  const host = win.locator('.workbench-generation__timeline').first()
  const tall = async () => Math.round((await host.boundingBox()).height)
  const fitted = await tall()
  const grip = await host.locator('[role="separator"]').first().boundingBox()
  await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await win.mouse.down()
  await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 60, { steps: 8 })
  await win.mouse.up()
  await until('把手往下拖 60，面板矮 60', tall, (height) => (Math.abs(fitted - 60 - height) <= 1 ? [] : [`${fitted} → ${height}`]))
  await host.locator('[role="separator"]').first().dblclick()
  await until('双击把手，回到贴着内容的高度', tall, (height) => (height === fitted ? [] : [`${fitted} → ${height}`]))
  await win.mouse.move(5, 5)
  await clickOrFail(lower.locator('[data-toolbar-item="more"]'), '生成页点「更多」')
  await clickOrFail(win.getByRole('menuitem', { name: uiText(LOCALE, 'timelineEditor.toolbar.addMusic') }), '更多 → 添加配乐')
  const assets = railDrawerPanel(win, 'assets')
  await expectVisible(assets, '添加配乐：带到剪辑页，打开最左边的「素材」')
  const songs = assets.locator('[role="button"][aria-haspopup="dialog"][aria-label]')
  const songLabelEnd = uiTextWith(LOCALE, 'assetLibrary.previewAria', { name: '.mp3' })
  await until('生成页也加得了配乐：更多 → 添加配乐，带到剪辑页、打开最左边的「素材」，先只列声音', () => songs.evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label'))), (names) => (names.length ? names.filter((name) => !name.endsWith(songLabelEnd)) : ['一样都没列']))
  await snapTo(win, '26-add-music')
  const music = panel.locator('[data-track-type="audio"] [data-testid="timeline-clip"]')
  const before = await music.count()
  const song = songs.first()
  const previewLabel = await song.getAttribute('aria-label')
  await clickOrFail(song, '点一首先试听')
  const audition = win.locator('[data-asset-preview-dialog]')
  const auditionProof = await proveProbe(audition, '点配乐打开试听窗')
  await expectVisible(audition.locator('audio[controls]'), '试听窗应有音频控件')
  const songName = await audition.locator('audio[controls]').getAttribute('aria-label')
  expect(previewLabel).toBe(uiTextWith(LOCALE, 'assetLibrary.previewAria', { name: songName }))
  await clickOrFail(audition.getByRole('button', { name: uiText(LOCALE, 'assetLibrary.previewClose'), exact: true }), '关试听窗')
  await expectAbsent(audition, { provenBy: auditionProof, message: '关闭后仍有试听窗' })
  await expect(music, '试听不应多出片段').toHaveCount(before)
  await clickOrFail(assets.getByRole('button', { name: uiTextWith(LOCALE, 'timelineEditor.addNamed', { name: songName }), exact: true }), '明确加入同一首')
  await expect(music, '明确加入后只多一段').toHaveCount(before + 1)
  ok('点配乐只试听，明确加入同一首才多一段')
  await switchWorkspace(win, 'generation', '回生成页')
  await clickOrFail(lower.locator('[data-timeline-collapse]'), '点一下收起')
  await expectVisible(win.locator('[data-timeline-strip]').first(), '收起后剩一颗能再打开的小条')
  ok('点一下收起，剩一颗小条')
} catch (error) {
  await snapTo(win, '98-error-states').catch(() => {})
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
} finally {
  await app.close()
}

const LONG_NAME = EN ? 'She stays on the platform long after the last night train leaves' : '雨夜车站里最后一班车开走以后她还站在原地'
const NARROW = 'timeline-states-narrow'
const NARROW_STATES = [[1, 'lost-shot', 'lost regenerate'], [2, 'failed-shot', 'failed regenerate'], [3, 'lost', 'lost regenerate'], [4, 'failed', 'failed regenerate'], [5, 'generating', ''], [6, 'fine', '']]
/** 有镜号的是前两镜。 */
const NUMBERED = 2
/** 分镜表只留前两镜，它们有镜号（镜号按表里的位置编，所以留的得是最前面的）；后四镜不在表里，工具条只能写它们的长名字。 */
const narrowProject = timelineProject(NARROW, (projectRoot) => {
  const content = longTimeline({ projectId: NARROW, projectRoot, locale: LOCALE, shotCount: 6 })
  for (const number of [1, 3]) fs.rmSync(path.join(projectRoot, 'assets', 'generated', `${shotClipId(number)}.mp4`))
  return {
    ...content,
    storyboardDesignsByDocumentId: Object.fromEntries(Object.entries(content.storyboardDesignsByDocumentId).map(([id, designs]) => [id, designs.map((design) => ({ ...design, plan: { ...design.plan, shots: design.plan.shots.slice(0, NUMBERED) } }))])),
    nodes: content.nodes.map((node, index) => ({ ...node, ...(index >= NUMBERED ? { title: LONG_NAME } : {}), ...(index === 1 || index === 3 ? { status: 'error', error: REFUSED } : {}) })),
  }
}, [], { width: 1440, height: 900 })

async function pickEachState() {
  const { app: second, win: page, panel } = await narrowProject.open('[data-track-type="video"]', { __nomiE2E: '1' })
  const pick = async (strip, width, where) => {
    await resizeWindow(second, page, width)
    await strip.locator('[data-toolbar-item="fit"]').click()
    const snap = strip.locator('[data-toolbar-item="snap"]')
    for (const [number, state, middle] of NARROW_STATES) {
      await strip.locator(`[data-testid="timeline-clip"][data-clip-id="${shotClipId(number)}"]`).click()
      await page.mouse.move(5, 5)
      await until(`${where} ${width}、${state}：每两样都不叠，图标没压扁，不用横着滚，该有的钮整颗露在外面${number <= NUMBERED ? '，镜号写得全' : ''}`, () => readPanel(strip), (now) => [
        items(now) === ALWAYS(middle, where) ? '' : items(now), ...crowded(now), ...sliderWrong(now),
        now.said.length === 0 || now.said[0].title.includes(number <= NUMBERED ? shot(number) : LONG_NAME) ? '' : `停上去的名字是「${now.said[0].title}」`,
        number <= NUMBERED && (!now.said[0]?.room || now.said[0].cut > 1) ? '镜号没写全' : '',
      ].filter(Boolean))
      const fits = await strip.locator('[data-toolbar-item="fit"]').evaluate((button) => {
        const { right, top, height } = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(right - 2, top + height / 2))
      })
      expect(fits, '看全片按钮右边也要点得到').toBe(true)
      await snapTo(page, `27-${where}-${width}-${state}`)
      const { bar, said } = await readPanel(strip)
      const was = await snap.getAttribute('aria-pressed')
      await snap.click({ timeout })
      await expect(snap, '吸附真点得到').toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true')
      await snap.click({ timeout })
      for (const item of [...(middle ? ['regenerate'] : []), 'zoom-in', 'fit', 'more']) await strip.locator(`[data-toolbar-item="${item}"]`).click({ trial: true, timeout })
      ok(`${where} ${width}、${state}：吸附点两下又回来，别的钮也都点得到；面板 ${bar.width}，名字 ${said[0]?.room ?? '—'} 宽`)
    }
  }
  try {
    console.log('\n【名字很长、镜号要全，窗口又窄】')
    await startRunning(page, [['node-5', 46]])
    for (const width of [1440, 1024, 700]) await pick(panel, width, 'preview')
    await resizeWindow(second, page, 1060)
    await switchWorkspace(page, 'generation', '去生成页')
    await clickOrFail(page.locator('[data-timeline-strip]').first(), '点开时间轴')
    const lower = page.locator('.workbench-generation__timeline .workbench-timeline').first()
    await expectVisible(lower, '生成页下面的时间轴')
    for (const width of [1440, 1024, 700]) await pick(lower, width, 'generation')
  } catch (error) {
    await snapTo(page, '98-error-narrow').catch(() => {})
    throw error
  } finally {
    await second.close()
  }
}
if (!process.exitCode) {
  await pickEachState().then(() => console.log('\n✅ 工具条和三种样子，走查通过'), (error) => {
    console.error(`\n❌ ${error.message}`)
    process.exitCode = 1
  })
}
