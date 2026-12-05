// 全量体检的一次性 axe 扫描：常驻驱动不把页面对象交出来（`read` 只许读，不许往页面里注入 axe），
// 所以这里另起一个隔离实例，**复用**常驻驱动的起法（uiDriverOptions 的 parseDriverArgs / buildLaunchOptions
// + _launchApp.launchNomiApp；老用户旧数据走 tests/world 的 seedOldUserData）和功能地图的 goto（verifyFeatures.FEATURES），
// 每到一屏只跑一次 axe，不点别的。
// 没有假供应商：只扫新用户 / 老用户两个世界；只在已连接世界走得到的几屏（花钱确认卡、出了图的节点、时间轴）记成缺口。
//
//   node tests/ux/fullcheck/axe-screens.mjs --world new-user|old-user --out <证据目录> [--size 1100x720] [--features a,b]
// 产物：<out>/axe.jsonl（一屏一行：屏、到没到、违规按规则 id 计数 + 前 3 个节点选择器）。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { AxeBuilder } from '@axe-core/playwright'
import { cleanupTempRoot, launchNomiApp, repoRoot } from '../_launchApp.mjs'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { buildLaunchOptions, parseDriverArgs } from '../uiDriverOptions.mjs'
import { FEATURES, describeWhere } from '../verifyFeatures.mjs'
import { seedOldUserData } from '../_world.mjs'
import { screensFor } from './explore.mjs'

const CONNECTED_ONLY = new Set(['spend-confirm', 'canvas-result', 'timeline', 'mode-menu', 'params'])

const { values } = parseArgs({
  options: {
    world: { type: 'string' },
    out: { type: 'string' },
    size: { type: 'string', default: '1100x720' },
    features: { type: 'string' },
  },
})
if (!['new-user', 'old-user'].includes(values.world)) throw new Error('--world 只能是 new-user / old-user（已连接世界要假供应商，这个脚本不起）')
if (!values.out) throw new Error('要 --out <证据目录>')
const out = path.resolve(values.out)
fs.mkdirSync(out, { recursive: true })
const options = parseDriverArgs(['--size', values.size, '--out', out, ...(values.world === 'old-user' ? ['--data', 'v0.24.0-library'] : [])])
// 老用户的旧数据交给世界的主人造（seedOldUserData），启动器只收它发的 world 句柄；
// 手传 settingsDir 会被 launchNomiApp 拒掉（launch_option_removed，2026-12-05 正式试跑实测）。
const world = options.data ? seedOldUserData(options.data) : null
const tempRoot = world ? world.rootDir : makeTempDir('fullcheck-axe-')
const launchOptions = buildLaunchOptions(options, { tempRoot })
if (world) {
  delete launchOptions.tempRoot
  launchOptions.world = world
}
Object.assign(launchOptions.env, { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' })
const file = path.join(out, 'axe.jsonl')
fs.rmSync(file, { force: true })

const launched = await launchNomiApp(launchOptions)
const { app } = launched
const pick = () => {
  const live = app.windows().filter((w) => !w.isClosed())
  return live.find((w) => /projectId=/.test(w.url())) ?? live.find((w) => /studio|library|#\//.test(w.url())) ?? live.at(-1) ?? launched.win
}
app.on('window', (w) => { void app.browserWindow(w).then((bw) => bw.evaluate((window, size) => window.setContentSize(size.width, size.height), options.size)).then(() => w.setViewportSize(options.size)).catch(() => {}) })
try {
  await launched.win.waitForLoadState('domcontentloaded')
  await launched.win.waitForTimeout(800)
  for (const screen of screensFor(values.features)) {
    const row = { world: values.world, screen: screen.id, t: new Date().toISOString() }
    if (CONNECTED_ONLY.has(screen.name)) {
      fs.appendFileSync(file, `${JSON.stringify({ ...row, reached: false, why: '只在已连接世界走得到（axe 缺口）' })}\n`)
      continue
    }
    try {
      await FEATURES[screen.name].goto({ app, win: pick, options, surface: {}, repoRoot, out, args: screen.args, logErr: () => {} })
      await pick().waitForTimeout(400)
      row.reached = true
      row.where = await describeWhere(pick()).catch(() => 'unknown')
    } catch (error) {
      row.reached = false
      row.why = String(error?.message || error).split('\n')[0].slice(0, 300)
    }
    if (row.reached) {
      try {
        // 非 legacy 模式要另开一个空白页汇总结果，Electron 不支持（Target.createTarget: Not supported，2026-12-05 实测），所以用 legacy 模式在本页汇总。
        const result = await new AxeBuilder({ page: pick() }).setLegacyMode(true).analyze()
        row.violations = result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }))
      } catch (error) {
        row.axeError = String(error?.message || error).split('\n')[0].slice(0, 300)
      }
    }
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
    await pick().keyboard.press('Escape').catch(() => {})
  }
} finally {
  await app.close().catch(() => {})
  if (world) world.cleanup()
  else cleanupTempRoot(tempRoot)
}
console.log(`axe 扫描完成：${values.world} → ${file}`)
