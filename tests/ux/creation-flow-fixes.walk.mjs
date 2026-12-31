import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 2026-08-17 创作链路五修的真机走查（R13：截图 + 人眼判断，不是只跑 expect）。
//
// 覆盖用户实测反馈的五条：
//   A（已退役）分镜方案「全部镜头」批量条——分镜页瘦身（#1505）把批量条连同类型 / 模型 / 时长的整片入口一起删了，没有现役对应物
//   B 素材库「智能分组」tab 已删干净
//   C（已退役）分镜方案卡锚在对话消息上——方案卡与「直达分镜」入口已从对话里移除（805096d41），方案改从左栏「文稿」抽屉进入，没有现役对应物
//   D（已退役）选了「素材规划」专职模式 → 不再被拆分镜劫持——拆分镜浮现卡（StoryboardNudge）在 Agent 宿主迁移时就没人挂了，没有现役对应物
//   E Agent 面板 → 档位弹层 → 系统提示词：全文可见、可改、可恢复默认（不再是 64px 小框）
import { launchNomiApp } from './_launchApp.mjs'
import { expect, expectVisible, expectCount, expectAbsent, proveProbe, screenshotSettled, clickOrFail } from './_assert.mjs'
import { openSystemPromptEditor } from './_systemPromptEditor.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { leaveProjectIfOpen, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = makeTempDir('nomi-creation-flow-')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'creation-flow-fixes'
const projectRoot = path.join(projectsDir, `creation-flow-${projectId}`)
const shotsDir = path.join(repoRoot, 'tests/ux/shots/creation-flow-fixes')

fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(shotsDir, { recursive: true })

const project = {
  id: projectId,
  name: '创作链路五修走查',
  version: 2,
  createdAt: 1,
  updatedAt: 1,
  savedAt: 1,
  revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocument: {
      version: 1,
      title: '雨夜追逐',
      contentJson: {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{
            type: 'text',
            text: '林薇在雨夜的老码头被人追赶，她穿过一条又一条积水的巷子，霓虹灯牌在水面上碎成一片一片。她知道对方要的是那只旧铁盒，可她还没想明白，铁盒里那张照片究竟意味着什么。',
          }],
        }],
      },
      updatedAt: 1,
    },
    timeline: null,
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
    storyboardPlan: null,
    storyboardPlanCommitted: false,
  },
}

for (const target of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) {
  fs.writeFileSync(target, JSON.stringify(project, null, 2))
}

const { app, win } = await launchNomiApp({
  name: 'creation-flow-fixes',
  tempRoot,
  settingsDir,
  projectsDir,
  settleMs: 1200,
})

const findings = []
function record(name, ok, detail) {
  findings.push({ name, ok, detail })
  console.log(`${ok ? '✅' : '❌'} ${name} — ${detail}`)
}

async function shot(name) {
  await screenshotSettled(win, { path: path.join(shotsDir, `${name}.png`) })
}

async function closeApp() {
  const child = app.process()
  await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
  if (child.exitCode === null) child.kill('SIGKILL')
}

async function dismissOnboarding() {
  await win.evaluate(() => {
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
      localStorage.setItem(key, 'seen')
    }
  })
  await win.reload()
  await win.waitForTimeout(1400)
  for (let i = 0; i < 5; i += 1) {
    await win.keyboard.press('Escape').catch(() => {})
    const skip = win.locator('button,[role="button"],a', { hasText: /跳过|完成|知道了|开始创作/ }).first()
    if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 1000 }).catch(() => {})
  }
}

async function openProject(name) {
  // 已经在某个项目里 → 先回项目库，再开目标项目。
  if (await leaveProjectIfOpen(win)) await win.waitForTimeout(1400)
  const card = win.locator('[data-project-card]', { hasText: name }).first()
  await expectVisible(card, `项目库里找不到项目卡「${name}」`)
  await card.hover()
  const continueButton = card.getByText('继续创作', { exact: false }).first()
  if (await continueButton.isVisible().catch(() => false)) await continueButton.click()
  else await card.dblclick()
  // 「项目开好了」的真信号 = 顶部导航出现，不是等够 1.8 秒。
  await switchWorkspace(win, 'creation', `进「${name}」的创作页`)
  await expectVisible(win.getByLabel('创作区', { exact: true }), '点了「创作」但创作区没出现')
}

// ───────────────────────── B 智能分组已删 ─────────────────────────
async function verifySmartGroupGone() {
  // 智能分组过去住在生成区的素材库面板里 —— 得真的走到那个面才算查过。
  const generation = win.getByRole('button', { name: '生成', exact: true })
  if (await generation.isVisible().catch(() => false)) await generation.click()
  // 生成区是懒挂载的：等素材库入口自己出现，不拿 sleep 赌它已经挂好
  // （赌短了 isVisible() 读到 false，就会**跳过点开素材库**，然后在一片没渲染的地方「没搜到智能分组」= 假绿）。
  const assetEntry = win.getByRole('button', { name: /素材库|素材/ }).first()
  await expectVisible(assetEntry, '切到生成区后没等到素材库入口').catch(() => {})
  if (await assetEntry.isVisible().catch(() => false)) await assetEntry.click().catch(() => {})

  // 智能分组曾是素材库来源 tab 里的一个，所以把探针限定在那条 tablist 上，
  // 而不是全页搜文本（全页搜会把别处偶然同名的字样也算进来）。
  const sourceTabs = win.getByRole('tablist', { name: '素材来源筛选' }).first()
  const smartGroup = sourceTabs.getByText('智能分组', { exact: false })

  // 基线（proveProbe 形式②：目标已被彻底删除、无从证明）——这个功能已经从源码里删干净了，
  // 没有任何现场能让它出现。于是改证「同一套探针在这一屏是活的」：
  // 用同一条 tablist 里必然存在的兄弟 tab「全部素材」。这排除的正是
  // 「素材库压根没渲染出来 / 选择器写错了」这种让「没看到」恒真的情形。
  let ok = true
  let detail = '走到生成区素材库，来源 tab 里搜不到「智能分组」入口'
  try {
    const proof = await proveProbe(
      sourceTabs.getByText('全部素材', { exact: false }),
      '素材库来源 tab 里找得到对照物「全部素材」（证明探针在这一屏是活的）',
    )
    await expectAbsent(smartGroup, { provenBy: proof, message: '素材库来源 tab 里不该还有「智能分组」' })
  } catch (error) {
    ok = false
    detail = String(error).split('\n')[0]
  }
  await shot('B-asset-library-no-smart-group')
  record('B 智能分组已删干净', ok, detail)
}

// ───────────────────────── E 系统提示词在设置里能编辑 ─────────────────────────
async function verifySystemPromptSettings() {
  try {
    await openSystemPromptEditor(win)
  } catch (error) {
    await shot('E-settings-missing')
    record('E 系统提示词可达', false, `设置里打不开「系统提示词」：${String(error).split('\n')[0]}`)
    return
  }
  await win.waitForTimeout(500)
  await shot('E-settings-system-prompt')
  record('E 系统提示词可达', true, '设置 → 自动化与权限 → 「系统提示词」打开了编辑器')

  // 量这一节自己的编辑框，不是页面上第一个 textarea。
  const box = win.locator('[data-settings-field="system-prompt"]').first()
  const scoped = await box.isVisible().catch(() => false)
  const height = (await box.boundingBox().catch(() => null))?.height ?? 0
  // 原来那个只读框是 max-h-16 = 64px。要明显比它大，才算真解决「局限在很小的框里」。
  const roomy = height >= 120
  record('E 提示词框够大', roomy && scoped,
    `提示词编辑框高 ${Math.round(height)}px（原来的只读小框 64px）${scoped ? '' : ' · 找不到 data-settings-field="system-prompt"'}`)

  // 换成「参考」那一档再量（它的内置正文比「通用」长，切过去能认出来换没换）。
  // 限定在编辑器弹窗里找：页面左栏也有一个叫「素材」的按钮，排在弹窗前面，不限定会点到它。
  // 认档位的标识、不认按钮上的字（这一档的字改过一次）；点不到就直接红。
  const general = await box.inputValue()
  await clickOrFail(win.locator('[data-system-prompt-editor] [data-settings-prompt-mode="assets"]'), '系统提示词里管素材的那一档')
  // 切档后编辑框内容是异步换的：轮询等它换掉，别拿固定 sleep 赌。
  await expect.poll(() => box.inputValue(), { message: '切到「参考」档后，编辑框应当换成那一档的正文', timeout: stationTimeout() }).not.toBe(general)
  const builtin = await box.inputValue()
  const full = builtin.length
  await shot('E-settings-system-prompt-assets')

  // 「可改 + 可恢复」是这次拍板的核心诉求，光有个大框不算数。
  const reset = win.locator('[data-settings-prompt-reset]').first()
  const resetFallback = win.getByRole('button', { name: '恢复默认' }).first()
  const resetBtn = (await reset.isVisible().catch(() => false)) ? reset : resetFallback
  const disabledBefore = await resetBtn.isDisabled().catch(() => null)
  record('E 未改动时「恢复默认」置灰', disabledBefore === true,
    disabledBefore === true ? '没有覆盖时按钮是 disabled（§1.6 C1 可点即有效）' : `按钮 disabled=${disabledBefore}`)

  // 内置正文现在只有几百字（62 KB 那份迁成了可选技能），「不截断」要自己写进一段超过 360 字的再读回来。
  const longText = `${builtin}\n${'【走查追加的一行】'.repeat(60)}`
  await box.fill(longText)
  // 「已自定义」徽标是 debounce 落盘后才出现的：等徽标本身，不猜落盘要多久。
  // 用 toHaveCount(1) 而不是 toBeVisible()：这一节的 footer 常被滚出设置面板的可视区，
  // 「渲染了但被裁掉」不等于「没渲染」——我们要验的是前者（第一版用 isVisible 在这误报过）。
  const badge = win.locator('[data-settings-prompt-customized]')
  const badgeShown = await expectCount(badge, 1, '改了提示词后应当出现「已自定义」徽标', 8000)
    .then(() => true).catch(() => false)
  const enabledAfter = await expect(resetBtn, '改了提示词后「恢复默认」应可点').toBeEnabled({ timeout: 8000 })
    .then(() => true).catch(() => false)
  const disabledAfter = await resetBtn.isDisabled().catch(() => null)
  await shot('E-settings-prompt-customized')
  record('E 改完标「已自定义」且可恢复', badgeShown && enabledAfter,
    `已自定义徽标 ${badgeShown ? '出现' : '没出现'}，恢复默认按钮 disabled=${disabledAfter}`)

  // 切走再切回来：读回的是落盘那一份，一个字不少（旧的只读小框硬截断在 360 字）。
  await clickOrFail(win.locator('[data-system-prompt-editor] [data-settings-prompt-mode]').first(), '切回第一档')
  await expect.poll(() => box.inputValue(), { message: '切回「通用」', timeout: stationTimeout() }).toBe(general)
  await clickOrFail(win.locator('[data-system-prompt-editor] [data-settings-prompt-mode="assets"]'), '再切到素材那一档')
  await expect.poll(() => box.inputValue(), { timeout: stationTimeout() }).not.toBe(general).catch(() => {})
  const reread = await box.inputValue()
  record('E 提示词不截断', longText.length > 360 && reread === longText,
    `写进 ${longText.length} 字，切走再切回读到 ${reread.length} 字`)

  await resetBtn.click().catch(() => {})
  // 恢复默认是把内容写回内置默认：等「已自定义」徽标从 DOM 里摘掉 = 覆盖真的被清掉了。
  await expectCount(badge, 0, '点了「恢复默认」后，「已自定义」徽标应当消失', 8000).catch(() => {})
  const restored = ((await box.inputValue().catch(() => '')) || '').length
  await shot('E-settings-prompt-reset')
  record('E 恢复默认真的还原', restored === full,
    restored === full ? `恢复后字数回到 ${restored}，与内置默认一致` : `恢复后 ${restored} 字，期望 ${full} 字`)
}

try {
  await dismissOnboarding()
  await openProject(project.name)
  await shot('00-creation-workspace')

  await verifySmartGroupGone()
  await verifySystemPromptSettings()

  console.log('\n──────── 走查小结 ────────')
  console.log(JSON.stringify(findings, null, 2))
  const failed = findings.filter((f) => !f.ok)
  await closeApp()
  if (failed.length > 0) {
    console.error(`\n${failed.length} 项未通过：${failed.map((f) => f.name).join('、')}`)
    process.exit(1)
  }
  console.log(`\n全部 ${findings.length} 项通过。截图在 ${shotsDir}`)
} catch (error) {
  console.error(error)
  await win.screenshot({ path: path.join(shotsDir, 'failure.png') }).catch(() => {})
  console.log(JSON.stringify(findings, null, 2))
  await closeApp()
  process.exit(1)
}
