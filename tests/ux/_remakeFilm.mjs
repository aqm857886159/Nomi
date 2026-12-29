// 「照着一条片子拍」两条走查共用的几样：客户甩来的那条片子、三张产品图、把文件拖进画布、替读图模型回话。
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'

import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { DEFAULT_TIMEOUT_MS, expect, waitForVisualQuiescence } from './_assert.mjs'
import { deriveFastCutClip } from './_deconstructRealSteps.mjs'
import { canvasFitView, newProjectEntry } from './_shell.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { uiText } from './full-walk/invariants.mjs'

export const walkLocale = () => (process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh-CN')

/** 核对界面真的切到了指定语言（`document.documentElement.lang` 和可见按钮文案一起对，不对当场红）。 */
export async function assertWalkLocale(win, locale) {
  await expect.poll(() => win.evaluate(() => document.documentElement.lang), {
    message: `界面 lang 应为 ${locale}`, timeout: DEFAULT_TIMEOUT_MS,
  }).toBe(locale)
  await expect(newProjectEntry(win), `项目库可见按钮应为 ${locale} 文案`).toContainText(uiText(locale, 'appShell.library.newProject'), { timeout: DEFAULT_TIMEOUT_MS })
}

/** 那条快剪片切出来就是 8 镜：≤ 30 次读图，按 12-16 定的规矩短片直接拆、不弹报价。 */
export const FILM_SHOTS = 8
export const ASK = '照这个给我的产品拍一条'

const ffmpeg = () => createRequire(import.meta.url)('ffmpeg-static')

/** 片子和三张产品图都从登记过的真素材里切出来，落在同一个临时目录。 */
export function customerFiles() {
  const dir = makeTempDir('nomi-remake-film-')
  const film = deriveFastCutClip({ dir })
  const source = requireRealMediaAssets(['video-ai-shot-640x360']).assets.get('video-ai-shot-640x360').file
  const products = [0.2, 1.2, 2.2].map((second, index) => {
    const file = path.join(dir, `product-${index + 1}.png`)
    const cut = spawnSync(ffmpeg(), ['-v', 'error', '-y', '-ss', String(second), '-i', source, '-frames:v', '1', file])
    if (cut.status !== 0) throw new Error(`从登记真素材切产品图失败：${String(cut.stderr).slice(0, 300)}`)
    return file
  })
  return { film, products }
}

/** 成片有多长（秒）。 */
export function filmSeconds(file) {
  const read = spawnSync(ffmpeg(), ['-hide_banner', '-i', file], { encoding: 'utf8' })
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(read.stderr) ?? []
  if (s === undefined) throw new Error(`读不出成片时长：${read.stderr.slice(0, 300)}`)
  return Number(h) * 3600 + Number(m) * 60 + Number(s)
}

/** 从访达拖一个或多个文件到画布上的某一点（和真拖放走同一个 drop 事件）。 */
async function dropFiles(win, files, point) {
  await win.evaluate(() => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })
    input.dataset.remakeDrop = '1'
    input.style.display = 'none'
    document.body.appendChild(input)
  })
  await win.locator('input[data-remake-drop="1"]').setInputFiles(files)
  await win.evaluate(({ x, y }) => {
    const input = document.querySelector('input[data-remake-drop="1"]')
    const dataTransfer = new DataTransfer()
    for (const file of input.files) dataTransfer.items.add(file)
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer }
    const target = document.elementFromPoint(x, y)
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, init))
    input.remove()
  }, point)
}

const PRICE_WORDS = /\$\s?(?<usd>[\d.]+)|(?<credits>[\d.]+)\s*(?:积分|credits?)/gi

/** 界面上印着的几个价，按出现的次序。只读他看得见的字：「约 3.32 积分」「$0.33」。 */
export const printedPrices = async (scope) => [...(await scope.allInnerTexts()).join('\n').matchAll(PRICE_WORDS)]
  .map(({ groups }) => ({ unit: groups.credits ? 'credits' : 'usd', amount: Number(groups.credits ?? groups.usd) }))

export const canvasNodes = async (win, projectId) => (await readProject(win, projectId)).payload.generationCanvas.nodes

/** 他做的头一件事：原片放上面，三张产品图一起拖进来排在下面，互不叠压。 */
export async function dropCustomerFiles(win, projectId, { film, products }) {
  const box = await win.locator('.generation-canvas-v2__stage').boundingBox()
  const x = box.x + box.width * 0.28
  const landed = async () => (await canvasNodes(win, projectId)).filter((node) => node.result?.url).length
  await dropFiles(win, [film], { x, y: box.y + box.height * 0.24 })
  await expect.poll(landed, { message: '片子落进画布', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await dropFiles(win, products, { x, y: box.y + box.height * 0.78 })
  await expect.poll(landed, { message: '三张产品图也落进画布', timeout: DEFAULT_TIMEOUT_MS }).toBe(1 + products.length)
  await canvasFitView(win, '摆好原片和三张产品图')
}

/** 替读图模型回话。`gate(第几次)` 可以回一个 promise，把这一次压住。 */
export function readFilmFrames(fixture, { gate } = {}) {
  let asked = 0
  return fixture.respond({
    label: 'reads one shot of the film',
    match: (body) => !body?.tools?.length && JSON.stringify(body).includes('shotSize'),
    reply: async () => {
      asked += 1
      const nth = asked
      await gate?.(nth)
      return { type: 'text', text: JSON.stringify({
        shotSize: '近景', mood: '安静', visual: `第 ${nth} 次读到的画面：一个人站在镜前`, onScreenText: '',
        imagePrompt: 'a person in front of a mirror', motionPrompt: 'slow push in',
      }) }
    },
  })
}

/** `look_at_canvas` 的回执里：那条片子的节点、拆解表的节点、每一行的行号。 */
export function readCanvasReceipt(text) {
  const receipt = String(text ?? '')
  return {
    filmNodeId: /^- (\S+) \| asset \| \S+\.mp4 \|/m.exec(receipt)?.[1],
    tableNodeId: /^- (\S+) \| shot_table \|/m.exec(receipt)?.[1],
    rowIds: [...receipt.matchAll(/^镜 \d+ \((fact-\d+)\)/gm)].map((match) => match[1]),
  }
}

/** `look_at_canvas` 的回执里：这几镜（方案里的镜号）各是画布上哪个节点。 */
export const readShotNodeIds = (text, shotIds) => shotIds.map((shotId) => new RegExp(`^- (\\S+) \\| video \\|.*\\| shotId: ${shotId} \\|`, 'm').exec(String(text ?? ''))?.[1])

/** `search_media` 的回执里：素材库里都有什么。 */
export const libraryNames = (text) => JSON.parse(String(text)).media.map((item) => item.name)

/** 其中他给的三张产品图。 */
export const productAssetIds = (text) => JSON.parse(String(text)).media.filter((item) => item.name.startsWith('product-')).map((item) => item.id)

/** 把视口对准拆解表，近到每一格都看得清（远看它是另一张小卡），回它的定位器。 */
export async function lookAtTable(win, nodeId) {
  await win.evaluate((id) => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), nodeId)
  const table = win.locator(`[data-testid="shot-table-node"][data-node-id="${nodeId}"]`)
  await expect(table, '拆解表近看').toHaveAttribute('data-density', 'full', { timeout: DEFAULT_TIMEOUT_MS })
  await waitForVisualQuiescence(win)
  return table
}
