// 真窗口走查：接缝上的转场看得见、多长看得出、点得到，又不挡裁剪。
// 9 段真素材：镜 01→02 叠化半秒，外加一条老项目里多记的淡入淡出；镜 03 只有一秒，两头都有叠化；镜 04→05 旧项目的匹配剪辑按硬切显示；
// 镜 05→06 还没有转场；镜 06→07 中间有空隙却记着一条淡入淡出。照着屏幕答：哪里有转场、多长、哪条没起作用、为什么。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-visual-feedback.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import { DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectOverlayReachable, expectVisible, proveProbe } from './_assert.mjs'
import { longTimeline, shotClipId } from './_longTimeline.mjs'
import { LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText } from './full-walk/invariants.mjs'

const PROJECT = 'timeline-transitions'
/** 每段几帧。镜 02 用满整条素材，没裁过。 */
const LENGTHS = [150, 240, 30, 150, 120, 150, 120, 60, 90]
const NARROW = 3
const GAP_AFTER = 6
const HALF_SECOND = 15
const text = (key) => uiText(LOCALE, key)
async function until(message, read, wrong) {
  await expect.poll(async () => wrong(await read()), { message, timeout: DEFAULT_TIMEOUT_MS }).toEqual([])
  console.log(`  ✓ ${message}`)
}

const project = timelineProject(PROJECT, (projectRoot) => {
  const content = longTimeline({ projectId: PROJECT, projectRoot, locale: LOCALE, shotCount: LENGTHS.length })
  const video = content.timeline.tracks.find((track) => track.type === 'video')
  let cursor = 0
  video.clips = video.clips.map((clip, index) => {
    const startFrame = cursor
    const offsetStartFrame = index === 0 ? 20 : 0
    cursor += LENGTHS[index] + (index + 1 === GAP_AFTER ? 40 : 0)
    return { ...clip, startFrame, endFrame: startFrame + LENGTHS[index], offsetStartFrame, offsetEndFrame: clip.frameCount - LENGTHS[index] - offsetStartFrame }
  })
  const between = (from, type, durationFrames) => ({ fromClipId: shotClipId(from), toClipId: shotClipId(from + 1), type, durationFrames })
  return {
    ...content,
    timeline: {
      ...content.timeline,
      transitions: [between(1, 'dissolve', HALF_SECOND), between(1, 'fade', 6), between(2, 'dissolve', 12), between(3, 'dissolve', 12), between(4, 'match_cut', 8), between(GAP_AFTER, 'fade', 10)],
    },
  }
}, [], { width: 1440, height: 900 })

/** 从屏幕上读：每段在哪、开头那道斜线多宽，每条缝上那颗亮不亮、说什么。 */
const readSeams = (panel) => panel.evaluate((root) => {
  const box = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } }
  const clips = [...root.querySelectorAll('[data-track-type="video"] [data-testid="timeline-clip"]')]
  return {
    clips: Object.fromEntries(clips.map((clip) => {
      const slope = clip.querySelector('[data-timeline-dissolve]')
      return [clip.dataset.clipId, { ...box(clip), headBottom: clip.querySelector('[data-clip-layer="head"]').getBoundingClientRect().bottom, slope: slope ? box(slope) : null }]
    })),
    seams: [...root.querySelectorAll('[data-track-type="video"] [data-timeline-seam]')].map((seam) => ({
      ...box(seam), kind: seam.dataset.timelineSeam, from: seam.dataset.transitionFrom ?? '', type: seam.dataset.transitionType ?? '', status: seam.dataset.timelineTransition ?? '', says: seam.getAttribute('aria-label'), opacity: Number(getComputedStyle(seam).opacity),
    })),
  }
})

const { app, win, panel } = await project.open('[data-track-type="video"]')
try {
  const now = () => readSeams(panel)
  const clip = async (number) => (await now()).clips[shotClipId(number)]
  const saved = () => project.savedTimeline().transitions
  const seamOf = (seen, from, type) => seen.seams.find((seam) => seam.from === shotClipId(from) && (!type || seam.type === type))
  const marker = (from, type) => panel.locator(`[data-timeline-transition][data-transition-from="${shotClipId(from)}"][data-transition-type="${type}"]`)
  /** 一帧几像素：拿最长那段当尺子。 */
  const perFrame = async () => ((await clip(2)).width + 1) / LENGTHS[1]
  const rest = () => win.mouse.move(5, 5)
  /** 镜 from 和下一镜的接缝，画面那一截的正中。 */
  async function seamCenter(from) {
    const { left, top, height, headBottom } = await clip(from + 1)
    const seam = (await now()).seams.find((entry) => Math.abs(entry.left + entry.width / 2 - left) <= 2)
    return { x: left, y: seam ? seam.top + seam.height / 2 : (headBottom + top + height) / 2 }
  }
  const hover = async (from, dx = 0) => { const { x, y } = await seamCenter(from); await win.mouse.move(x + dx, y) }
  /** 指针在这里会碰到什么：裁剪把手、转场，还是片段本身。 */
  const under = (x, y) => panel.evaluate((root, point) => {
    const hit = document.elementFromPoint(point.x, point.y)
    const handle = hit?.closest('[class*="workbench-timeline-clip__handle"]')
    const owner = hit?.closest('[data-clip-id]')?.dataset.clipId ?? ''
    return hit?.closest('[data-timeline-seam]') ? 'seam' : handle ? `${owner} ${handle.className.includes('--left') ? 'left' : 'right'}` : owner && `${owner} body`
  }, { x, y })

  console.log('\n【看一眼】')
  await rest()
  await until('斜线只画在后一段开头，占多宽就是多长', async () => [await now(), await perFrame()], ([{ clips }, scale]) => {
    const want = { [shotClipId(2)]: HALF_SECOND, [shotClipId(NARROW)]: 12, [shotClipId(NARROW + 1)]: 12 }
    return Object.entries(clips).flatMap(([id, { left, headBottom, slope }]) => {
      if (!want[id]) return slope ? [`${id} 不该有斜线`] : []
      return slope && Math.abs(slope.width - Math.max(6, want[id] * scale)) <= 1 && Math.abs(slope.left - left) <= 1 && slope.top >= headBottom - 1 ? [] : [`${id} ${JSON.stringify(slope)}，该宽 ${want[id] * scale}`]
    })
  })
  await until('起作用的转场平时不摆图标；没起作用的一直亮着，压不到名字', now, (seen) => seen.seams.filter(({ kind }) => kind === 'transition').flatMap(({ from, status, opacity, top }) => {
    const loud = status !== 'ready'
    return (opacity === 1) === loud && top >= seen.clips[from].headBottom - 1 ? [] : [`${from} ${status} 透明度 ${opacity}`]
  }))
  await until('没起作用的两条，各说各的原因', now, (seen) => [
    [GAP_AFTER, 'fade', 'not_contiguous'], [1, 'fade', 'duplicate_connection'],
  ].flatMap(([from, type, status]) => {
    const seam = seamOf(seen, from, type)
    return seam?.status === status && seam.says.includes(text(`timelineEditor.transition.reasons.${status}`)) ? [] : [`${from} ${JSON.stringify(seam)}`]
  }))
  await expectVisible(marker(4, 'cut'), '旧转场按硬切打开')
  await snapTo(win, '40-transitions')

  console.log('\n【指针靠近】')
  await hover(1)
  await until('停在接缝正中：图标出来，写着叠化 0:00.50', now, (seen) => {
    const seam = seamOf(seen, 1, 'dissolve')
    return seam.opacity === 1 && seam.says === `${text('timelineEditor.transition.types.dissolve')} 0:00.50` ? [] : [JSON.stringify(seam)]
  })
  await snapTo(win, '41-hover-dissolve')
  await hover(1, 40)
  await until('指针挪开 40 像素，图标又收起来', now, (seen) => (seamOf(seen, 1, 'dissolve').opacity === 0 ? [] : ['还亮着']))
  await until('没有转场的那条缝上有一颗转场入口；有空隙的地方没有', now, ({ seams, clips }) => {
    const adds = seams.filter(({ kind }) => kind === 'add')
    const at = ({ left, width }) => Object.entries(clips).find(([, box]) => Math.abs(box.left - left - width / 2) <= 2)?.[0]
    const where = adds.map(at).join(' ')
    return where === [6, 8, 9].map(shotClipId).join(' ') && adds.every(({ says }) => says === text('timelinePreview.previewInspector.addTransition')) ? [] : [where]
  })

  console.log('\n【裁剪和转场各有各的地方】')
  {
    // 5、6 之间没有转场，也没有老项目里错开的第二颗，指针底下只该有三样东西。
    const { left, top, height } = await clip(6)
    const { y } = await seamCenter(5)
    const bottom = top + height - 6
    await until('接缝正中是转场；往两边挪，上下挪，都是裁剪', async () => Promise.all([under(left, y), under(left - 14, y), under(left + 14, y), under(left - 4, bottom), under(left + 4, bottom)]), (seen) => {
      const want = ['seam', `${shotClipId(5)} right`, `${shotClipId(6)} left`, `${shotClipId(5)} right`, `${shotClipId(6)} left`]
      return seen.join('|') === want.join('|') ? [] : [seen.join('|')]
    })
  }
  const slider = panel.getByRole('slider', { name: text('timelineEditor.toolbar.zoom') })
  await slider.focus()
  for (let step = 0; step < 80 && (await clip(NARROW)).width < 36; step += 1) await win.keyboard.press('ArrowRight')
  await panel.locator(`[data-clip-id="${shotClipId(NARROW)}"]`).scrollIntoViewIfNeeded()
  const narrow = await clip(NARROW)
  expect(narrow.width, '那段一秒的画成 36 宽出头').toBeGreaterThanOrEqual(36)
  expect(narrow.width).toBeLessThan(39)
  {
    const third = narrow.width / 3
    const middle = await seamCenter(NARROW - 1)
    await until(`${narrow.width.toFixed(1)} 宽、两头都有叠化：两条缝的正中各点得到自己那颗转场`, async () => Promise.all([under(middle.x, middle.y), under(narrow.left + narrow.width + 1, middle.y)]), (seen) => (seen.join('|') === 'seam|seam' ? [] : [seen.join('|')]))
    // 转场那颗只占画面正中 24 高，它底下这一截全归裁剪。
    const y = narrow.top + narrow.height - 10
    await until('同一段再往下：左边三分之一裁开头，中间是这一段，右边三分之一裁结尾', async () => Promise.all([2, third - 2, narrow.width / 2, narrow.width - third + 2, narrow.width - 2].map((dx) => under(narrow.left + dx, y))), (seen) => {
      const want = ['left', 'left', 'body', 'right', 'right'].map((part) => `${shotClipId(NARROW)} ${part}`)
      return seen.join('|') === want.join('|') ? [] : [seen.join('|')]
    })
    await snapTo(win, '42-narrow-both-ends')
    // 真拖一次右边：这一段真的变短，不是点开了转场。
    await win.mouse.move(narrow.left + narrow.width - 4, y)
    await win.mouse.down()
    for (let step = 1; step <= 6; step += 1) await win.mouse.move(narrow.left + narrow.width - 4 - step * 2, y)
    await win.mouse.up()
    await until('按住右边那截往回拖，这一段真的短了', () => clip(NARROW), ({ width }) => (width < narrow.width - 5 ? [] : [`还是 ${width}`]))
    await win.keyboard.press('ControlOrMeta+z')
    await until('撤销一次就回来，两头的叠化都在', now, ({ clips }) => (Math.abs(clips[shotClipId(NARROW)].width - narrow.width) < 1 && clips[shotClipId(NARROW)].slope && clips[shotClipId(NARROW + 1)].slope ? [] : [JSON.stringify(clips[shotClipId(NARROW)])]))
    // 刚拖过，这一段选中着：两头亮着把手，抓手印就在正中，抓上去是裁剪。
    await until('选中的一段，两头正中也归裁剪', async () => Promise.all([under(narrow.left + 3, middle.y), under(narrow.left + narrow.width - 3, middle.y)]), (seen) => (seen.join('|') === `${shotClipId(NARROW)} left|${shotClipId(NARROW)} right` ? [] : [seen.join('|')]))
  }

  console.log('\n【加一个，再改】')
  await panel.locator(`[data-clip-id="${shotClipId(6)}"]`).scrollIntoViewIfNeeded()
  await hover(5)
  await until('停上去，转场入口出来', now, ({ seams, clips }) => (seams.find(({ kind, left, width }) => kind === 'add' && Math.abs(left + width / 2 - clips[shotClipId(6)].left) <= 2)?.opacity === 1 ? [] : ['没出来']))
  await snapTo(win, '43-hover-add')
  { const { x, y } = await seamCenter(5); await win.mouse.click(x, y) }
  await rest()
  const picker = win.getByRole('dialog', { name: text('timelineEditor.transition.pickerTitle') })
  async function expectControlsClear() {
    const play = win.locator('[data-preview-play]:visible').first()
    await expectVisible(play, '选择器开着也能看到播放')
    await expectVisible(panel.locator('[data-timeline-toolbar-row]'), '选择器开着时间轴工具条仍在')
    await until('选择器避开播放和时间轴工具条', () => picker.evaluate((dialog) => {
      const box = dialog.getBoundingClientRect()
      const bars = document.querySelectorAll('[data-preview-controls], [data-timeline-toolbar-row], [data-timeline-toolbar-tail]')
      return [...bars].filter((bar) => {
        const rect = bar.getBoundingClientRect()
        return bar.checkVisibility() && box.left < rect.right && rect.left < box.right && box.top < rect.bottom && rect.top < box.bottom
      }).map((bar) => bar.getAttribute('aria-label') ?? bar.className)
    }), (wrong) => wrong)
    await play.click({ trial: true, timeout: DEFAULT_TIMEOUT_MS })
    await expectVisible(picker, '检查播放命中后选择器仍在')
  }
  await expectVisible(picker, '第一下只打开选择器')
  await expectOverlayReachable(picker, '空接缝的转场选择器')
  await expectControlsClear()
  await expect((await clip(6)).slope).toBeNull()
  const emptyPicker = await proveProbe(picker, '空缝第一次点击后的选择器')
  await snapTo(win, '43-empty-picker')
  await win.keyboard.press('Escape')
  await expectAbsent(picker, { provenBy: emptyPicker, message: 'Esc 应当关闭选择器' })
  await expect((await clip(6)).slope).toBeNull()
  { const { x, y } = await seamCenter(5); await win.mouse.click(x, y) }
  await picker.getByRole('button', { name: text('timelineEditor.transition.types.dissolve'), exact: true }).click()
  await until('选了叠化才加上半秒，镜 06 开头多了一道斜线', async () => [await clip(6), await perFrame()], ([{ slope }, scale]) => (slope && Math.abs(slope.width - HALF_SECOND * scale) <= 1 ? [] : [JSON.stringify(slope)]))
  await expectOverlayReachable(picker, '转场选择器')
  await expectControlsClear()
  await expect(picker.locator('.grid > button')).toHaveText(['cut', 'dissolve', 'fade'].map((type) => text(`timelineEditor.transition.types.${type}`)))
  await snapTo(win, '44-picker')
  await picker.getByRole('button', { name: text('timelineEditor.transition.types.cut'), exact: true }).click()
  await expectVisible(marker(5, 'cut'), '切换为硬切')
  await picker.getByRole('button', { name: text('timelineEditor.transition.types.fade'), exact: true }).click()
  await expect(marker(5, 'fade')).toHaveAccessibleName(`${text('timelineEditor.transition.types.fade')} 0:00.50`)
  for (let step = 0; step < 3; step += 1) await picker.getByRole('button', { name: text('timelineEditor.transition.durationShorter') }).click()
  // 存盘比界面慢半拍：文件里还没有这一条时接着等，不当成出错。
  await until('改成淡入淡出、调短三帧：选择器还开着，存下来的也变了', async () => [await picker.isVisible(), saved().find(({ fromClipId }) => fromClipId === shotClipId(5))], ([open, transition]) => (open && transition?.type === 'fade' && transition.durationFrames === HALF_SECOND - 3 ? [] : [`${open} ${JSON.stringify(transition)}`]))
  await until('斜线跟着变窄，停上去写淡入淡出 0:00.40', async () => [await now(), await perFrame()], ([seen, scale]) => {
    const { slope } = seen.clips[shotClipId(6)]
    const seam = seamOf(seen, 5)
    return Math.abs(slope.width - 12 * scale) <= 1 && seam?.says === `${text('timelineEditor.transition.types.fade')} 0:00.40` ? [] : [`${slope.width} ${seam?.says}`]
  })
  const markerProof = await proveProbe(marker(5, 'fade'), '镜 05 和 06 之间的转场')
  await picker.getByRole('button', { name: text('timelineEditor.transition.remove') }).click()
  await expectAbsent(marker(5, 'fade'), { provenBy: markerProof, message: '点「删除转场」，这条缝上就没有转场了' })
  await until('斜线也没了', () => clip(6), ({ slope }) => (slope ? ['还在'] : []))

  console.log('\n✅ 转场看得见、多长看得出、点得到，又不挡裁剪')
} catch (error) {
  await snapTo(win, '98-error-transitions').catch(() => {})
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
} finally {
  await app.close()
}
