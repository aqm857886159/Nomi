// 「圈一处，说一句」真 App 走查共用：一条五镜咖啡广告（画布五张图、时间轴五段，每段 3 秒），和用真鼠标指东西的几步。
// 图是仓里自己的示例图。免费走查 point-and-say.walk.mjs 和真模型那五句 point-and-say-real.paid.mjs 用同一条片子、同一套手势。
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { repoRoot } from './_launchApp.mjs'
import { canvasFitView } from './_shell.mjs'
import { buildWorld } from './_world.mjs'
import { CANVAS_PANEL, COMPOSER_INPUT, COMPOSER_SEND, USER_BUBBLE, newConversation, openCanvas } from './agent-runtime-walk-support.mjs'

const FPS = 30
const SECONDS = 3
export const DESIGN_ID = 'coffee-design'
const DOCUMENT_ID = 'coffee-script'
const SHOTS = [
  { picture: 'sunrise-pour-over-ritual', width: 576, height: 1024, x: 0, y: 0, w: 292, 'zh-CN': '晨光手冲', en: 'Sunrise pour-over' },
  { picture: 'espresso-slow-pour', width: 1024, height: 576, x: 332, y: 0, w: 412, 'zh-CN': '慢慢流下来', en: 'Slow espresso' },
  { picture: 'desk-coffee-morning-ritual', width: 1024, height: 1024, x: 784, y: 0, w: 519, 'zh-CN': '桌上那一杯', en: 'Cup on the desk' },
  { picture: 'burnt-tongue-steady-sip', width: 576, height: 1024, x: 1343, y: 0, w: 292, 'zh-CN': '第一口', en: 'First sip' },
  { picture: 'thermal-data-overlay-smart-mug', width: 1024, height: 576, x: 332, y: 290, w: 412, 'zh-CN': '还是热的', en: 'Still hot' },
]
/** 接在后面、还没出图的两镜：只有字，片子里也还没有它们。要用就 `coffeeFilms(locales, { unshot: true })`。第 7 镜要照着「窗台」那张参考卡出。 */
const UNSHOT = [
  { width: 576, height: 1024, x: 1675, y: 0, w: 292, 'zh-CN': '合上电脑', en: 'Laptop closed' },
  { width: 1024, height: 576, x: 2007, y: 0, w: 412, needs: ['sill'], 'zh-CN': '杯子放回窗台', en: 'Cup back on the sill' },
]
/** 那张参考卡，也还没出图：不先出它，第 7 镜发不出去。 */
export const SILL = {
  id: 'coffee-sill', x: 2007, y: 290, 'zh-CN': '窗台', en: 'Window sill',
  look: { 'zh-CN': '白漆木窗台，早上的光从左边进来', en: 'White painted wooden sill, morning light from the left' },
}
/** 第 3 镜桌上那只杯子（占整张图的几分之几）。 */
export const CUP = [0.55, 0.57, 0.72, 0.75]
export const nodeOf = (shot) => `coffee-${shot}`
export const clipOf = (shot) => `cut-${shot}`
const pictureFile = (shot) => path.join(repoRoot, 'marketing/assets/library', `curated-${SHOTS[shot - 1].picture}-1280.webp`)

function filmPayload(projectId, locale, shots) {
  const title = locale === 'en' ? 'Slow morning · 15s ad' : '慢一点 · 咖啡广告 15 秒'
  const urlOf = (shot) => `nomi-local://asset/${projectId}/assets/generated/shot-${shot}.webp`
  const nodes = shots.map((shot, index) => {
    const url = urlOf(index + 1)
    const result = shot.picture ? { id: `take-${index + 1}`, type: 'image', url, thumbnailUrl: url, createdAt: index + 1 } : undefined
    return {
      id: nodeOf(index + 1), kind: 'image', categoryId: 'shots', title: shot[locale], prompt: shot[locale], references: [], runs: [], status: result ? 'success' : 'idle',
      position: { x: shot.x, y: shot.y }, exactPosition: true, size: { width: shot.w, height: Math.round(shot.w * shot.height / shot.width) },
      ...(result ? { result, history: [result] } : {}),
      meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart', ...(result ? { imageWidth: shot.width, imageHeight: shot.height } : {}), storyboardDesignId: DESIGN_ID, shotId: `s${index + 1}` },
    }
  })
  const anchors = shots.some((shot) => shot.needs) ? [{ id: 'sill', kind: 'scene', name: SILL[locale], description: SILL.look[locale], carrier: 'visual', scope: 'selective' }] : []
  if (anchors.length) nodes.push({
    id: SILL.id, kind: 'image', categoryId: 'scene', title: SILL[locale], prompt: SILL.look[locale], references: [], runs: [], status: 'idle',
    position: { x: SILL.x, y: SILL.y }, exactPosition: true, size: { width: 412, height: 232 },
    meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart', storyboardDesignId: DESIGN_ID, anchorId: 'sill', referenceSheet: true },
  })
  const length = SECONDS * FPS
  const clips = SHOTS.map((shot, index) => ({
    id: clipOf(index + 1), type: 'image', sourceNodeId: nodeOf(index + 1), label: shot[locale], url: urlOf(index + 1),
    startFrame: index * length, endFrame: (index + 1) * length, frameCount: length, offsetStartFrame: 0, offsetEndFrame: 0,
  }))
  const track = (type, items = []) => ({ id: `${type}Track`, type, label: type, clips: items })
  return {
    timeline: { version: 1, fps: FPS, scale: 1, playheadFrame: 0, transitions: [], textClips: [], tracks: [track('image', clips), track('video'), track('audio')] },
    generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] },
    workbenchDocuments: [{ id: DOCUMENT_ID, version: 1, title, updatedAt: 1, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] } }],
    activeDocumentId: DOCUMENT_ID,
    storyboardDesignsByDocumentId: { [DOCUMENT_ID]: [{
      id: DESIGN_ID, documentId: DOCUMENT_ID, title, committed: true, status: 'committed', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
      plan: { title, anchors, shots: shots.map((shot, index) => ({ shotId: `s${index + 1}`, index: index + 1, shotKind: 'image', durationSec: SECONDS, anchorIds: shot.needs ?? [], prompt: shot[locale] })) },
    }] },
  }
}

/** 一份隔离的资料，里面每种语言一条同样的片子。`profileDir` 交给 createRuntimeWalk。 */
export function coffeeFilms(locales, { unshot = false } = {}) {
  const profileDir = makeTempDir('nomi-point-and-say-')
  const films = locales.map((locale) => ({ locale, id: `coffee-${locale === 'en' ? 'en' : 'zh'}` }))
  const world = buildWorld({
    rootDir: profileDir, builtinSeeds: false,
    projects: films.map(({ id, locale }) => ({ id, name: locale === 'en' ? 'Slow morning' : '慢一点', payload: filmPayload(id, locale, unshot ? [...SHOTS, ...UNSHOT] : SHOTS) })),
  })
  return {
    profileDir,
    films: Object.fromEntries(films.map(({ id, locale }, index) => {
      const root = world.projects[index].lastKnownRootPath ?? world.projects[index].rootPath
      const directory = path.join(root, 'assets', 'generated')
      fs.mkdirSync(directory, { recursive: true })
      SHOTS.forEach((_, shot) => fs.copyFileSync(pictureFile(shot + 1), path.join(directory, `shot-${shot + 1}.webp`)))
      return [locale, { id, root }]
    })),
  }
}

/** 从项目库打开这条片子，停在画布，时间轴展开，五张卡都看得见。 */
export async function openFilm(win, film) {
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1')) // filmNow 要读的画布桥
  const card = win.locator(`[data-project-card][data-project-id="${film.id}"]`).first()
  await expect(card, `项目库里有 ${film.id}`).toBeVisible()
  await card.dblclick()
  await openCanvas(win)
  const strip = win.locator('[data-timeline-strip]:visible').first()
  if (await strip.isVisible().catch(() => false)) await clickOrFail(strip, '点开收着的时间轴')
  await expect(win.locator(`[data-testid="timeline-clip"][data-clip-id="${clipOf(1)}"]:visible`).first(), '时间轴上有第一段').toBeVisible()
  await canvasFitView(win)
}

/** 另起一段对话，等它真的换过去：输入框跟着对话换一个新的，早一步点进去，点到的是旧的那个。 */
export async function freshTalk(win, locale) {
  await newConversation(win, CANVAS_PANEL, locale)
  await expect(win.locator(`${CANVAS_PANEL} [data-v4-panel-greeting]`), '换到新的一段对话').toBeVisible()
}

const inputOf = (win) => win.locator(`${CANVAS_PANEL} ${COMPOSER_INPUT}`)
/** 他这句话里现在有几枚标签，各指着什么。 */
export const tagsInDraft = (win) => inputOf(win).locator('[data-thing-tag]').evaluateAll((tags) => tags.map((tag) => tag.getAttribute('data-thing-url')))
/** 还没发的那句里，每枚标签写着什么字。 */
export const draftTags = (win) => inputOf(win).locator('[data-thing-tag]').allInnerTexts()

/** 画布缩放、挪动完了再量：还在动的时候量，拖出来的框会落到别处。 */
async function standing(target) {
  let last
  await expect.poll(async () => {
    const now = JSON.stringify(await target.boundingBox())
    const still = now === last
    last = now
    return still
  }, { message: '画布停稳', intervals: [120] }).toBe(true)
  return JSON.parse(last)
}

/**
 * 边写边指：字符串就打出来，`{ area, box }` 在那一镜的图上拖出一块，`{ card }` 点那张卡，`{ clip }` 点时间轴那一段。
 * 全程真鼠标、真键盘；每指一样，句子里就多一枚标签。
 */
export async function say(win, parts) {
  const input = inputOf(win)
  // 上一句点过回话里的标签，画布可能停在别处：先看全，再指。
  if (parts.some((part) => part.area || part.card)) await canvasFitView(win)
  await input.click()
  for (const part of parts) {
    if (typeof part === 'string') { await win.keyboard.type(part, { delay: 6 }); continue }
    const before = (await tagsInDraft(win)).length
    const button = win.locator(`${CANVAS_PANEL} [data-v4-control="point"]`)
    if (await button.getAttribute('aria-pressed') !== 'true') await clickOrFail(button, '指一处')
    if (part.clip) await clickOrFail(win.locator(`[data-point-at-clip="${clipOf(part.clip)}"]:visible`).first(), `点时间轴第 ${part.clip} 段`)
    else {
      const picture = await standing(win.locator(`[data-pointed-layer="${nodeOf(part.card ?? part.area)}"]`).first())
      const at = (x, y) => [picture.x + picture.width * x, picture.y + picture.height * y]
      if (part.card) await win.mouse.click(...at(0.5, 0.5))
      else {
        const [left, top, right, bottom] = part.box
        await win.mouse.move(...at(left, top))
        await win.mouse.down()
        for (let step = 1; step <= 6; step += 1) await win.mouse.move(...at(left + ((right - left) * step) / 6, top + ((bottom - top) * step) / 6))
        await win.mouse.up()
      }
    }
    await expect.poll(async () => (await tagsInDraft(win)).length, { message: `指了一样，句子里多一枚标签：${JSON.stringify(part)}` }).toBe(before + 1)
    if (part.area) {
      const box = /box=([^&]+)/.exec((await tagsInDraft(win)).at(-1))[1].split(',').map(Number)
      const [left, top, right, bottom] = part.box
      ;[left, top, right - left, bottom - top].forEach((want, index) => expect(Math.abs(box[index] - want), `框落在他拖的地方：${box}`).toBeLessThan(0.03))
    }
  }
}

/** 点发送。有卡在等他、他又写了字时，这颗钮也是发送。 */
export const send = (win) => clickOrFail(win.locator(`${CANVAS_PANEL} ${COMPOSER_SEND}[data-v4-send-intent="send"]`), '发送', { noWaitAfter: true })

/** 收起「指一处」（按 Esc），鼠标挪开，截图里没有十字光标的底色。 */
export async function rest(win) {
  if (await win.locator(`${CANVAS_PANEL} [data-v4-control="point"]`).getAttribute('aria-pressed') === 'true') await win.keyboard.press('Escape')
  await win.mouse.move(4, 4)
}

/** 这条片子此刻：画布上有哪几张卡（各是哪一版）、时间轴上从头到尾是哪几段、每段装的是哪张卡的画面。读的是他眼前这一份。 */
export const filmNow = (win) => win.evaluate(() => ({
  cards: Object.fromEntries(window.__nomiCanvasStore.getState().nodes.map((node) => [node.id, JSON.stringify([node.result?.id ?? null, node.title, node.prompt])])),
  cut: [...document.querySelectorAll('[data-testid="timeline-clip"][data-clip-id]')].filter((clip) => clip.getClientRects().length)
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    .map((clip) => ({ id: clip.getAttribute('data-clip-id'), holds: clip.querySelector('[data-clip-layer="picture"] img')?.src.replace(/^.*shot-(\d+)\.webp.*$/, 'coffee-$1') ?? null })),
}))
/** 他说出去的那句，眼下在对话里一枚标签一枚标签怎么写（这段对话的头一句）。 */
export const sentTags = (win) => win.locator(`${CANVAS_PANEL} ${USER_BUBBLE}`).first().locator('[data-thing-tag]').allInnerTexts()

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const grey = (input, filter) => execFileSync(ffmpeg, ['-v', 'error', '-i', typeof input === 'string' ? input : 'pipe:0', '-frames:v', '1', '-vf', `${filter}scale=32:32:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], typeof input === 'string' ? {} : { input })
const apart = (a, b) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length
/** 发出去的那张，和他圈的那一块差多少、和整张图差多少（0–255，越小越像）。 */
export function likeness(sent, shot, { x, y, width, height }) {
  const file = pictureFile(shot)
  const mine = grey(sent, '')
  return { area: apart(mine, grey(file, `format=rgb24,crop=iw*${width}:ih*${height}:iw*${x}:ih*${y}:exact=1,`)), whole: apart(mine, grey(file, '')) }
}

/** 一条请求里的画面：原样取出字节。 */
export const picturesIn = (messages) => messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []))
  .flatMap((part) => (part.type === 'image_url' ? [Buffer.from(String(part.image_url.url).split(',')[1], 'base64')] : []))

/** 留底用：一条真请求里的对话原样留着，画面换成大小和指纹，系统提示和工具表只写有多长、有几个。 */
export function readable(body) {
  const words = (value) => JSON.parse(JSON.stringify(value), (key, inner) => {
    if (typeof inner !== 'string' || !inner.startsWith('data:image/')) return inner
    const [head, data] = inner.split(',')
    const bytes = Buffer.from(data, 'base64')
    return `<${head.slice(5).split(';')[0]} ${bytes.length} bytes sha256:${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}>`
  })
  return {
    model: body.model, tools: `<${body.tools?.length ?? 0} tools>`,
    messages: body.messages.map((message) => (message.role === 'system' || message.role === 'developer'
      ? { role: message.role, content: `<${JSON.stringify(message.content).length} characters>` } : words(message))),
  }
}
