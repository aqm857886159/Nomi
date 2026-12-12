// R13 真 App 走查（中英双轨）：故意让一次生成失败，抓**出站**的用量事件，证明
//   ① 失败事件带闭合分类身份 class/code（来自 errorTaxonomy 的 isProblemIdentity），
//   ② 走查启动的进程打了 systemProps.automated 标记（来自启动器钉死的 NOMI_E2E=1），
//   ③ 出站字节里没有提示词、路径、供应商返回体。
// 失败的来源是真实链路：画布节点 → 渲染层 runWorkbenchTaskByVendor → 主进程任务执行 → 连不上的本机 ComfyUI。
// 零额度：目标端口没有任何服务在听。
//
// 用法：先 pnpm run build，再 node tests/ux/telemetry-failure-reason.walk.mjs
//       EVIDENCE_DIR=<目录> 指定截图与抓包落点（默认系统临时目录）
import { launchNomiApp } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { expect, clickOrFail, DEFAULT_TIMEOUT_MS, screenshotSettled } from './_assert.mjs'
import { closeSettings, newProjectEntry, openSettings } from './_shell.mjs'
import { assertOutsideRepo } from './uiDriverOptions.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

const { isProblemIdentity } = tsxRequire('../../electron/shared/observability/errorTaxonomy.ts', import.meta.url)

const repoRoot = process.cwd()
const evidenceDir = process.env.EVIDENCE_DIR
  ? assertOutsideRepo(process.env.EVIDENCE_DIR)
  : makeTempDir('nomi-telemetry-failure-reason-evidence-')
const tempRoot = makeTempDir('nomi-telemetry-failure-reason-')
fs.mkdirSync(evidenceDir, { recursive: true })
process.env.EVIDENCE_DIR = evidenceDir

const SECRET_PROMPT = '独特提示词-蓝鲸穿过霓虹雨夜-绝不能出门'
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const deadPort = await freePort()
const vitePort = await freePort()
const baseUrl = `http://127.0.0.1:${vitePort}`

// ---- 假接收端：只记录 POST /v1/events 的原始字节 ----
const captured = []
const TOKEN = 'walk-token-not-a-secret'
const intake = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8')
    if (req.url === '/v1/events' && req.headers.authorization === `Bearer ${TOKEN}`) captured.push(body)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, ref: 'walk', accepted: 1 }))
  })
})
await new Promise((resolve) => intake.listen(0, '127.0.0.1', resolve))
const intakeUrl = `http://127.0.0.1:${intake.address().port}`

const now = '2026-10-01T00:00:00.000Z'
const MODEL_KEY = 'comfy-fail-walk-001'
const MODEL_CATALOG_SEED = JSON.stringify({
  version: 5,
  vendors: [{ key: 'comfyui-local', name: '本地 ComfyUI', enabled: true, authType: 'none', authHeader: null, baseUrlHint: `http://127.0.0.1:${deadPort}`, createdAt: now, updatedAt: now }],
  models: [{
    modelKey: MODEL_KEY, vendorKey: 'comfyui-local', labelZh: '走查文生视频', kind: 'video', enabled: true, createdAt: now, updatedAt: now,
    meta: {
      parameters: [{ key: 'steps', label: '采样步数', type: 'number', default: 20 }],
      comfyWorkflowImport: { text: '{}', binding: { promptNodeId: '6', promptInputKey: 'text', outputKind: 'video', images: [], params: [] } },
    },
  }],
  mappings: [{
    vendorKey: 'comfyui-local', taskKind: 'text_to_video', modelKey: MODEL_KEY, name: '走查文生视频', enabled: true,
    create: { method: 'POST', path: '/prompt', headers: { 'Content-Type': 'application/json' }, body: { prompt: {}, client_id: 'nomi' }, response_mapping: { task_id: 'prompt_id' }, request_transform: 'comfyui-prompt', defaultParams: { steps: 20 } },
    query: { method: 'GET', path: '/history/{{providerMeta.task_id}}', response_transform: 'comfyui-history', response_mapping: { video_url: 'video_url', error_message: 'error' } },
  }],
  apiKeysByVendor: {},
}, null, 2)

const waitForUrl = (url, timeoutMs = 60_000) => new Promise((resolve, reject) => {
  const deadline = Date.now() + timeoutMs
  const poll = () => {
    const r = http.get(url, (resp) => { resp.destroy(); resolve(true) })
    r.on('error', () => (Date.now() > deadline ? reject(new Error('Vite 未就绪')) : setTimeout(poll, 300)))
    r.setTimeout(1200, () => r.destroy())
  }
  poll()
})
const vite = spawn('node', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(vitePort)], { cwd: repoRoot, env: { ...process.env }, stdio: 'ignore' })

async function runLocale(locale) {
  captured.length = 0
  const localeDir = path.join(tempRoot, locale)
  const settingsDir = path.join(localeDir, 'settings')
  fs.mkdirSync(settingsDir, { recursive: true })
  fs.writeFileSync(path.join(settingsDir, 'model-catalog.json'), MODEL_CATALOG_SEED)

  let app
  const launchOpts = {
    userDataDir: path.join(localeDir, 'user-data'),
    settingsDir,
    projectsDir: path.join(localeDir, 'projects'),
    hostConfigDir: path.join(localeDir, 'host-config'),
    env: { NOMI_DESKTOP_DEV: '1', VITE_DEV_SERVER_URL: baseUrl, NOMI_INTAKE_ENDPOINT: intakeUrl, NOMI_INTAKE_TOKEN: TOKEN },
    initialLocalStorage: {
      __nomiE2E: '1',
      'nomi:locale:v1': locale,
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
    },
  }
  try {
    let win
    ;({ app, win } = await launchNomiApp({ name: `telemetry-failure-reason-${locale}`, ...launchOpts, settleMs: 1800 }))
    const snap = (name) => screenshotSettled(win, { path: path.join(evidenceDir, `${locale}-${name}.png`) })

    // 用户同意数据反馈：走设置页 #1850 后的真实双开关（「基础使用数据」），显式开启以解锁 T7 disclosedAt 门。
    await openSettings(win, { tab: 'general', label: `${locale} 打开设置通用` })
    const section = win.locator('[data-settings-section="telemetry"]')
    await section.scrollIntoViewIfNeeded()
    const basicSwitch = section.getByRole('switch', { name: uiText(locale, 'settings.general.telemetry.basicLabel'), exact: true })
    const clickBasicSwitch = () => clickOrFail(section.locator('[data-telemetry-slot="basic"] .mantine-Switch-track').first(), `${locale} 点击基础使用数据开关`)
    if (await basicSwitch.isChecked()) {
      await clickBasicSwitch()
      await expect(basicSwitch).not.toBeChecked()
    }
    await clickBasicSwitch()
    await expect(basicSwitch).toBeChecked()
    await expect(section).toHaveAttribute('data-telemetry-state', 'configured', { timeout: DEFAULT_TIMEOUT_MS })
    await snap('01-consent-on-configured')

    await closeSettings(win, `${locale} 关闭设置`)
    await clickOrFail(newProjectEntry(win), `${locale} 新建空白项目`, { noWaitAfter: true })
    await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(win.locator('[data-mode="generation"]'), `${locale} 生成 tab`)
    await win.waitForTimeout(1200)

    await win.evaluate(async ({ modelKey, prompt }) => {
      const m = await import('/src/workbench/generationCanvas/store/generationCanvasStore.ts')
      const store = m.useGenerationCanvasStore.getState()
      const node = store.addNode({ kind: 'video', title: '镜头 1', position: { x: 600, y: 200 } })
      store.updateNode(node.id, { prompt, meta: { modelKey, modelVendor: 'comfyui-local', vendor: 'comfyui-local', videoModel: modelKey, videoModelVendor: 'comfyui-local' } })
      store.selectNode(node.id)
    }, { modelKey: MODEL_KEY, prompt: SECRET_PROMPT })
    await win.waitForTimeout(1200)
    const generateLabel = uiText(locale, 'generationCommon.composer.generateAsset')
    await clickOrFail(win.getByRole('button', { name: generateLabel, exact: true }).first(), `${locale} 生成按钮`)

    const errorCard = win.locator('[role="alert"][data-model-access-entry]').first()
    await expect(errorCard, `${locale} 失败卡没出来——这次生成没有真的失败`).toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
    await snap('02-generation-failed-card')

    // 出站事件：等到抓到一条 generation.completed
    const deadline = Date.now() + 60_000
    let events = []
    while (Date.now() < deadline) {
      events = captured.flatMap((b) => JSON.parse(b).events ?? [])
      if (events.some((e) => e.eventName === 'generation.completed')) break
      await win.waitForTimeout(500)
    }
    fs.writeFileSync(path.join(evidenceDir, `${locale}-outbound-events.json`), JSON.stringify(JSON.parse(captured[0] ?? '{}'), null, 2))
    fs.writeFileSync(path.join(evidenceDir, `${locale}-outbound-raw-bytes.txt`), captured.join('\n---\n'))
    const gen = events.find((e) => e.eventName === 'generation.completed')
    expect(gen, `${locale} 没抓到出站的 generation.completed`).toBeTruthy()
    expect(gen.props.result).toBe('failure')
    expect(isProblemIdentity(gen.props), `${locale} 失败事件没有带合法的闭合问题身份 class/code：${JSON.stringify(gen.props)}`).toBe(true)
    expect(gen.props.code).toMatch(/^generation\.[a-z][a-z0-9_-]{0,47}$/)
    expect(gen.systemProps.automated, `${locale} 走查进程没打自动化标记`).toBe(true)
    const raw = captured.join('\n')
    for (const leak of [SECRET_PROMPT, tempRoot, 'nomi-telemetry-failure-reason', String(deadPort), '127.0.0.1', 'ECONNREFUSED', 'Users']) {
      if (raw.includes(leak)) throw new Error(`${locale} 出站字节里出现了不该出门的内容：${leak}`)
    }
    console.log(`✅ (${locale}) 出站失败事件：class=${gen.props.class}，code=${gen.props.code}，automated=${gen.systemProps.automated}，无提示词 / 路径 / 端口 / 供应商返回体 → ${evidenceDir}`)
  } finally {
    await app?.close().catch(() => {})
  }
}

let failed = null
try {
  await waitForUrl(baseUrl)
  for (const locale of ['zh-CN', 'en']) {
    await runLocale(locale)
  }
} catch (error) {
  failed = error
} finally {
  vite.kill('SIGTERM')
  intake.close()
}
if (failed) { console.error(`❌ ${failed.message}`); process.exit(1) }
