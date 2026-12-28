// 真窗口走查：时间轴一段都没有时，创作者看得出下一步点哪里。
// 从「新建空白项目」起头、8 个已经出片的镜头、时间轴空着：预览页一颗「按顺序排好 8 个镜头」，也能从左边拖一个进来（只亮能收的那一行，第一段吸到开头）；
// 生成页同一块；点一下排好 8 段，撤销就回来。最后把镜头都改回没出片：说清还没有，带去生成页。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/arrange-draft-cta.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { carryToLane } from './_carryToLane.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { longTimeline } from './_longTimeline.mjs'
import { switchWorkspace } from './_shell.mjs'
import { LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const PROJECT = 'timeline-empty'
const SHOTS = 8
const STARTER = 'starter-storyboard'
const text = (key, values) => (values ? uiTextWith(LOCALE, key, values) : uiText(LOCALE, key))
async function until(message, read, wrong) {
  await expect.poll(async () => wrong(await read()), { message, timeout: DEFAULT_TIMEOUT_MS }).toEqual([])
  console.log(`  ✓ ${message}`)
}

const project = timelineProject(PROJECT, (projectRoot) => {
  const content = longTimeline({ projectId: PROJECT, projectRoot, locale: LOCALE, shotCount: SHOTS })
  const document = content.activeDocumentId
  return {
    ...content,
    // 「新建空白项目」就是这个样子：自带一份两行空分镜，镜头是直接在画布上做的，不属于它。
    storyboardDesignsByDocumentId: { [document]: [{
      id: STARTER, documentId: document, title: '', committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
      plan: { title: '', anchors: [], aspectRatio: '16:9', shots: [1, 2].map((index) => ({ index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '' })) },
    }] },
    nodes: content.nodes.map((node) => ({ ...node, meta: { ...node.meta, storyboardDesignId: undefined, shotId: undefined } })),
    timeline: { ...content.timeline, textClips: [], tracks: content.timeline.tracks.map((track) => ({ ...track, clips: [] })) },
  }
}, [], { width: 1440, height: 900 })

const readEmpty = (panel) => panel.evaluate((root) => {
  const box = (element) => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom } }
  const block = root.querySelector('[data-timeline-empty]')
  const inside = block ? [...block.children].map((child) => ({ ...box(child), text: child.innerText.trim(), button: child.tagName === 'BUTTON', lines: child.getClientRects().length, cut: child.scrollWidth > child.clientWidth + 1 })) : []
  const frame = block && box(block)
  const ghost = root.querySelector('.workbench-timeline__ghost-playhead')
  return {
    state: block?.dataset.timelineEmpty ?? '',
    buttons: inside.filter(({ button }) => button).map((child) => child.text),
    words: inside.filter(({ button, text: words }) => !button && words).map((child) => child.text),
    // 框里的字和按钮都在框里，没被裁；框自己也没掉到面板外面。
    spills: inside.some((child) => child.cut || child.left < frame.left || child.right > frame.right || child.top < frame.top || child.bottom > frame.bottom) || Boolean(frame && frame.bottom > box(root).bottom + 1),
    rows: [...root.querySelectorAll('[data-testid="timeline-track"]')].map((row) => row.dataset.trackType).sort(),
    lit: [...root.querySelectorAll('[data-testid="timeline-track"]')].filter((row) => row.querySelector('[data-drop-valid="true"]')).map((row) => row.dataset.trackType),
    landing: root.querySelector('[data-drag-over="true"]')?.innerText.trim() ?? '',
    ghost: Boolean(ghost),
    ghostLeft: ghost?.getBoundingClientRect().left,
    clips: [...root.querySelectorAll('[data-testid="timeline-clip"]')].map((clip) => ({ id: clip.dataset.clipId, left: clip.getBoundingClientRect().left })).sort((a, b) => a.left - b.left),
    dead: [...root.querySelectorAll('[data-toolbar-item]')].filter((tool) => tool.disabled || tool.closest('[inert]')).map((tool) => tool.dataset.toolbarItem).join(' '),
  }
})
const { app, win, panel } = await project.open('[data-timeline-empty]', { __nomiE2E: '1' })
try {
  const now = () => readEmpty(panel)
  const arrange = text('timelineEditor.toolbar.arrange', { count: SHOTS })
  const ready = (words) => (seen) => (seen.state === 'ready' && seen.buttons.join() === arrange && seen.words.join() === words && !seen.spills ? [] : [JSON.stringify(seen)])
  const saved = () => project.savedTimeline().tracks.find((track) => track.type === 'video').clips.slice().sort((a, b) => a.startFrame - b.startFrame)

  console.log('\n【有出片的镜头】')
  await until(`一颗「${arrange}」，下面说也能从左边拖；字都在框里`, now, ready(text('timelineEditor.empty.dragFromLeft')))
  const arrangeButton = panel.getByRole('button', { name: arrange, exact: true })
  await expectAbsent(win.locator('[data-testid="timeline-arrange-cta"]'), {
    provenBy: await proveProbe(arrangeButton, arrange),
    message: '已退场的 timeline-arrange-cta 横幅又出现了',
  })
  await until('没有东西可动的工具都是灰的', now, ({ dead }) => (dead === 'undo redo split trim-left trim-right delete zoom-out zoom-in fit' ? [] : [dead]))
  await win.mouse.move(5, 5)
  await snapTo(win, '50-empty-ready')
  const hint = await panel.locator('[data-timeline-empty]').boundingBox()
  await win.mouse.move(hint.x + hint.width / 2, hint.y + hint.height - 12, { steps: 4 })
  await snapTo(win, '50b-empty-hover')
  await until('指针停在提示上，没有竖线从字里穿过去', now, ({ ghost }) => (ghost ? ['画着竖线'] : []))

  console.log('\n【从左边拖一个进来】')
  const source = win.locator('[data-testid="preview-source-shot"]').nth(2)
  await expectVisible(source, '左边素材栏里的第 3 个镜头')
  await carryToLane(win, source, panel, { timeout: DEFAULT_TIMEOUT_MS })
  await until('拎进来，那块提示让位；只亮能收它的画面那一行', now, ({ state, lit }) => (state === '' && lit.join() === 'video' ? [] : [`${state} 亮着：${lit}`]))
  await until('第一段不管指针在哪，都吸到开头', now, ({ landing }) => (landing.includes(text('timelineEditor.track.placeAt', { timecode: '0:00.00' })) ? [] : [landing]))
  await snapTo(win, '51-empty-dragging')
  await win.mouse.up()
  await until('松手就从 0 开始', saved, (clips) => (clips.length === 1 && clips[0].startFrame === 0 && clips[0].sourceNodeId === 'node-3' ? [] : [JSON.stringify(clips.map(({ sourceNodeId, startFrame }) => [sourceNodeId, startFrame]))]))
  await until('那块提示不再出现', now, ({ state, clips }) => (state === '' && clips.length === 1 ? [] : [state]))
  await win.keyboard.press('ControlOrMeta+z')
  await until('撤销，又回到一段都没有', now, ready(text('timelineEditor.empty.dragFromLeft')))

  console.log('\n【看过一眼那份空分镜，再回来】')
  await openStoryboardEditor(win, STARTER, '空项目自带的分镜')
  await switchWorkspace(win, 'preview', '回预览页')
  await until('它一个字没写过，不把做好的镜头圈在外面：还是同一颗按钮', now, ready(text('timelineEditor.empty.dragFromLeft')))

  console.log('\n【生成页】')
  await switchWorkspace(win, 'generation', '去生成页')
  await clickOrFail(win.locator('[data-timeline-strip]').first(), '点开时间轴')
  const lower = win.locator('.workbench-generation__timeline .workbench-timeline').first()
  await until('同一颗按钮；这一页左边没有素材栏，不说从左边拖', () => readEmpty(lower), ready(''))
  await win.mouse.move(5, 5)
  await snapTo(win, '52-empty-generation')

  console.log('\n【点一下排好】')
  await switchWorkspace(win, 'preview', '回预览页')
  await clickOrFail(arrangeButton, arrange)
  await until(`${SHOTS} 段按镜号首尾相接`, saved, (clips) => (clips.length === SHOTS && clips.every((clip, index) => clip.sourceNodeId === `node-${index + 1}` && clip.startFrame === (index ? clips[index - 1].endFrame : 0)) ? [] : [JSON.stringify(clips.map(({ sourceNodeId, startFrame, endFrame }) => [sourceNodeId, startFrame, endFrame]))]))
  await until('提示让位给片段，每段都写着镜号', async () => [await now(), await panel.locator('[data-clip-layer="head"]').allInnerTexts()], ([{ state, clips }, names]) => (state === '' && clips.length === SHOTS && names.every((name) => name.trim()) ? [] : [`${state} ${names.join('|')}`]))
  // 按钮被点时还是空轴。排好后扫过两处标尺，不能把空轴上一次移动留下的帧当成这次悬停。
  const ruler = await panel.locator('[data-timeline-ruler]').boundingBox()
  if (!ruler) throw new Error('排好后找不到时间轴标尺')
  for (const index of [1, 4]) {
    const { clips } = await now()
    const x = (clips[index].left + clips[index + 1].left) / 2
    await win.mouse.move(x, ruler.y + ruler.height / 2)
    await until('排好以后，指针那条竖线照常跟着', now, ({ ghost }) => (ghost ? [] : ['没有竖线']))
    await until(`预告线落在第 ${index + 1} 段`, now, ({ ghostLeft, clips: current }) => (
      ghostLeft >= current[index].left && ghostLeft < current[index + 1].left ? [] : [JSON.stringify({ x, ghostLeft, current })]
    ))
  }
  await win.mouse.move(5, 5)
  await snapTo(win, '53-arranged')
  await win.keyboard.press('ControlOrMeta+z')
  await until('撤销一次，8 段一起拿掉', now, ready(text('timelineEditor.empty.dragFromLeft')))

  console.log('\n【一个出片的镜头都没有】')
  await win.evaluate((count) => {
    for (let number = 1; number <= count; number += 1) window.__nomiCanvasStore.getState().updateNode(`node-${number}`, { status: 'idle', result: undefined })
  }, SHOTS)
  const go = text('generationList.openInCanvas')
  await until('说清还没有生成好的镜头，一颗「去画布」，自己的素材也能拖进来', now, (seen) => (seen.state === 'none' && seen.buttons.join() === go && seen.words.join('|') === [text('timelineEditor.empty.title'), text('timelineEditor.empty.dragOwn')].join('|') && !seen.spills ? [] : [JSON.stringify(seen)]))
  await win.mouse.move(5, 5)
  await snapTo(win, '54-empty-none')
  await clickOrFail(panel.getByRole('button', { name: go, exact: true }), go)
  await expect(win.locator('nav.nomi-stepper [data-mode="generation"]').first(), '点「去画布」就到了生成页').toHaveAttribute('aria-current', 'page')
  await until('已经在生成页了，不再出「去画布」', () => readEmpty(lower), (seen) => (seen.state === 'none' && seen.buttons.length === 0 && !seen.spills ? [] : [JSON.stringify(seen)]))
  await win.mouse.move(5, 5)
  await snapTo(win, '55-empty-none-generation')
  console.log(`\n✅ 空时间轴说得清下一步，点一下排好 ${SHOTS} 段`)
} catch (error) {
  await snapTo(win, '98-error-empty').catch(() => {})
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
} finally {
  await app.close()
}
