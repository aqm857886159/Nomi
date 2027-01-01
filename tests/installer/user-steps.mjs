// 像用户那样在软件里点：打开项目、生成一张图、看更新弹窗、退出。软件里更新的场景用（windows-installer-scenarios.mjs 的 A17–A19）。
// 只在真起软件时才动态载入：普查测试在 Mac 上也读执行器，不该为它带上整个走查启动器。
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { clickOrFail, expect } from '../ux/_assert.mjs'
import { switchGenerationView } from '../ux/_shell.mjs'
import { useUserWindow } from '../ux/_launchApp.mjs'
import { buildWorld } from '../ux/_world.mjs'
import { uiText } from '../ux/full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const UPDATE_PILL = '[data-update-badge="downloaded"]'
const UPDATE_ACTIONS = '[data-board="release.footer"] [data-decision-group] button'
/** 弹窗里写着「有任务在跑」的那一块。 */
const STILL_RUNNING = '[data-update-running]'

/** 首次打开的开屏和引导：当作早就看过了，不挡着后面点。最后一样让走查能改到画布上的字。 */
const SEEN = { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' }

/** 刚起来的软件，换成老用户眼前的样子：引导都看过了，关窗、退出会问一句并先存盘。返回换好的窗口。 */
export async function openLikeUser({ app, win }) {
  await win.evaluate((seen) => { for (const [key, value] of Object.entries(seen)) globalThis.localStorage.setItem(key, value) }, SEEN)
  return useUserWindow({ app, win })
}

/** 点顶栏的更新胶囊，打开「已经下好」的那个弹窗。 */
export async function openUpdateDialog(win) {
  await clickOrFail(win.locator(UPDATE_PILL).first(), 'open the update dialog')
  await expect(win.locator(UPDATE_ACTIONS).last()).toBeVisible()
}

/** 有镜头在生成：弹窗写明有任务在跑、只给「知道了」一颗按钮；绕过弹窗直接要求重启，也不许走。看完点「知道了」关掉。 */
export async function expectRestartWaits(win, shot) {
  await openUpdateDialog(win)
  await expect(win.locator(STILL_RUNNING), 'the update dialog says a task is still running').toBeVisible()
  await expect(win.locator(UPDATE_ACTIONS), 'the update dialog offers no restart').toHaveCount(1)
  await shot('busy')
  const answer = await win.evaluate(() => globalThis.nomiDesktop.update.install())
  if (answer.ok || answer.reason !== 'busy') throw new Error(`a shot is still being generated, but restarting to update answered ${JSON.stringify(answer)}`)
  await clickOrFail(win.locator(UPDATE_ACTIONS), 'close the update dialog')
  await expect(win.locator(UPDATE_ACTIONS)).toHaveCount(0)
}

/** 正常退出：软件问一句，点「关闭」。 */
export async function quitLikeUser({ app, win }) {
  await app.evaluate(({ app: electronApp }) => { electronApp.quit() })
  const locale = (await win.locator('html').getAttribute('lang'))?.startsWith('en') ? 'en' : 'zh-CN'
  const dialog = win.getByRole('dialog', { name: uiText(locale, 'studio.closeTitle'), exact: true })
  await clickOrFail(dialog.getByRole('button', { name: uiText(locale, 'common.close'), exact: true }).last(), 'confirm quitting')
}

const VENDOR = 'installer-test-vendor'
const MODEL = 'installer-test-image'
const SHOT = 'installer-test-shot'
const PROJECT = { id: 'installer-test-project', name: 'Rainy street' }
const FIRST_PROMPT = '雨夜街口，霓虹灯映在水面上'
const EDITED_PROMPT = '雨夜街口，她抬头，看见屋檐下的灯亮了'

/** 假供应商：开在本机，不花钱。要图的请求先扣着，finish() 以后才交图，「正在生成」要多久就有多久。 */
async function startVendor(picture) {
  const held = []
  let finished = false
  const answer = (res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ url: `data:image/jpeg;base64,${picture.toString('base64')}` }] }))
  }
  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/images/generations') {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end('{"error":{"message":"No route"}}')
      } else if (finished) answer(res)
      else held.push(res)
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    waiting: () => held.length,
    finish() { finished = true; held.splice(0).forEach(answer) },
    stop() { server.closeAllConnections(); return new Promise((resolve) => { server.close(resolve) }) },
  }
}

/**
 * 种一个手上有活的用户：一个项目、一张还没生成的图，模型接在本机的假供应商上。
 * settingsDir / projectsDir 不给就落在一个新的临时世界里（本机排查用）。软件没开着时才能调。
 */
export async function seedWork({ settingsDir, projectsDir } = {}) {
  const bytes = fs.readFileSync(path.join(repoRoot, 'resources', 'onboarding-demo', 'shot-4.jpg'))
  const vendor = await startVendor(bytes)
  const world = buildWorld({
    settingsDir, projectsDir, builtinSeeds: false,
    catalog: {
      vendors: [{ key: VENDOR, name: 'Installer test', enabled: true, baseUrlHint: vendor.url, assetIngestion: { strategy: 'inline-base64', accepts: ['image'] }, authType: 'none', authHeader: null, authQueryParam: null, providerKind: 'openai-compatible' }],
      models: [{ modelKey: MODEL, vendorKey: VENDOR, labelZh: 'Installer test image', kind: 'image', enabled: true, meta: { archetypeId: 'agnes-image' } }],
      mappings: [{
        id: `${MODEL}-text_to_image`, vendorKey: VENDOR, modelKey: MODEL, taskKind: 'text_to_image', name: MODEL, enabled: true,
        create: {
          method: 'POST', path: '/v1/images/generations', headers: { 'Content-Type': 'application/json' },
          body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.size}}', extra_body: { response_format: 'url' } },
          response_mapping: { image_url: 'data.0.url' }, defaultParams: { size: '1024x1024' },
        },
      }],
    },
    projects: [{
      ...PROJECT,
      payload: { generationCanvas: {
        nodes: [{ id: SHOT, kind: 'image', title: 'Shot 1', prompt: FIRST_PROMPT, categoryId: 'shots', position: { x: 80, y: 120 }, size: { width: 360, height: 203 }, status: 'idle', meta: { modelKey: MODEL, modelVendor: VENDOR, aspect_ratio: '16:9' } }],
        edges: [], groups: [], selectedNodeIds: [],
      } },
    }],
  })
  const root = world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath
  const saved = () => JSON.parse(fs.readFileSync(path.join(root, '.nomi', 'project.json'), 'utf8')).payload.generationCanvas.nodes.find((node) => node.id === SHOT)
  const picture = (win) => win.locator('[data-list-detail-preview] img').first()
  return {
    world,
    root,
    stop: () => vendor.stop(),
    /** 从项目库点进这个项目，切到列表，选中那一镜。 */
    async open(win) {
      const card = win.locator(`[data-project-id="${world.projects[0].id}"]`)
      await card.hover()
      await clickOrFail(card.getByRole('button', { name: /继续创作|Continue/ }), 'open the project')
      await switchGenerationView(win, 'list')
      await clickOrFail(win.locator(`[data-list-card="${SHOT}"]`), 'select the shot')
    },
    async startGenerating(win) {
      await clickOrFail(win.locator('[data-inspector-composer] [data-bar-segment="generate"]').first(), 'generate the shot')
      await expect.poll(() => vendor.waiting(), { message: 'the shot reached the vendor and is being generated' }).toBe(1)
    },
    /** 交图；等这张图落进项目、镜头显示出图。 */
    async finishGenerating(win) {
      vendor.finish()
      await expect(picture(win), 'the generated picture shows up').toBeVisible({ timeout: 60_000 })
      await expect.poll(() => saved().status, { message: 'the finished shot is saved', timeout: 30_000 }).toBe('success')
    },
    /** 刚改了字、还没来得及存（自动存盘要等一会儿），就点了弹窗里的「重启」：同一下里做完，中间存不进去。 */
    async editThenRestart(win, shot) {
      await openUpdateDialog(win)
      await expect(win.locator(STILL_RUNNING)).toHaveCount(0)
      await shot('ready')
      await win.evaluate(({ id, prompt, actions }) => {
        const restart = [...globalThis.document.querySelectorAll(actions)].at(-1)
        // 先让这次问话回去再动手：一点下去软件就关，问话会断在半路。
        globalThis.setTimeout(() => {
          globalThis.__nomiCanvasStore.getState().updateNode(id, { prompt })
          restart.click()
        }, 0)
      }, { id: SHOT, prompt: EDITED_PROMPT, actions: UPDATE_ACTIONS })
    },
    /** 盘上那份项目：最后改的那句在，生成的图也在、一个字节不差。 */
    expectSaved(when) {
      const node = saved()
      if (node?.prompt !== EDITED_PROMPT) throw new Error(`${when}: the last edit is not in the project: "${node?.prompt}"`)
      const [, , ...relative] = decodeURIComponent(new URL(node.result.url).pathname).split('/')
      if (node.status !== 'success' || !fs.readFileSync(path.join(root, ...relative)).equals(Buffer.from(bytes))) throw new Error(`${when}: the generated picture is not in the project: ${JSON.stringify(node.result)}`)
    },
    /** 软件里打开看：图显示得出来，字是最后改的那句。 */
    async expectShown(win) {
      await expect(picture(win), 'the generated picture is still there').toBeVisible()
      await expect.poll(() => picture(win).evaluate((element) => element.complete && element.naturalWidth > 0), { message: 'the picture loads' }).toBe(true)
      await expect(win.locator('[data-inspector-composer]').getByText(EDITED_PROMPT, { exact: false }).first(), 'the last edit is still there').toBeVisible()
    },
  }
}
