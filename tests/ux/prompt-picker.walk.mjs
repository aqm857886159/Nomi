import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 2026-08-18 提示词选择器的真机走查（R13），已按 2026-10-24 拍板图 LibraryPointers（及 3f5ca19e5 删旧面板）对齐：
//   1 旧 `data-creation-prompt-picker` 已彻底下线，Agent 提示词与技能统一走 `/` 菜单 / 底栏 `Skill` 钮；
//   2 `/` 菜单「提示词」分段列出内置与公开库条目，点选后在输入框上方挂上提示词芯片（IconBulb），点 `×` 可移除；
//   3 提示词库抽屉新建自定义提示词 → 同步出现在 `/` 菜单「提示词 · 我的」→ 点选挂芯片，点 `×` 可移除。
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expectVisible, expectCount, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { closeRailDrawer, openRailDrawer, switchWorkspace } from './_shell.mjs'
import { COMPOSER, COMPOSER_INPUT, COMPOSER_SKILL, CREATION_PANEL, SKILL_POPOVER, expectComposerText } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = makeTempDir('nomi-prompt-picker-')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/prompt-picker')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const projDir = path.join(projectsDir, 'promptpicker-0001')
fs.mkdirSync(path.join(projDir, '.nomi'), { recursive: true })
const project = {
  id: 'promptpicker-0001', name: '提示词选择器走查', version: 2,
  createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projDir,
  payload: {
    workbenchDocument: {
      version: 1, title: '走查', updatedAt: 1,
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '林薇在雨夜的老码头被人追赶，她穿过一条又一条积水的巷子，霓虹灯牌在水面上碎成一片一片。她知道对方要的是那只旧铁盒，可她还没想明白，铁盒里那张照片究竟意味着什么。' }] }] },
    },
    timeline: null,
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
    storyboardPlan: null, storyboardPlanCommitted: false,
  },
}
for (const t of [path.join(projDir, 'project.json'), path.join(projDir, '.nomi', 'project.json')]) {
  fs.writeFileSync(t, JSON.stringify(project, null, 2))
}

const zh = (key) => uiText('zh-CN', key)
const { app, win } = await launchNomiApp({
  name: 'prompt-picker',
  tempRoot,
  settingsDir,
  projectsDir,
  settleMs: 0,
  viewportSize: { width: 1280, height: 800 },
  mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
  env: { NOMI_TEST_NETWORK_GUARD: '1' },
  initialLocalStorage: {
    'nomi:locale:v1': 'zh-CN',
    'nomi-color-scheme': 'light',
    'nomi:splash:v1': 'seen',
    'nomi:journey-tour:v1': 'seen',
    'nomi:canvas-gesture-hint:v1': 'seen',
  },
})

const findings = []
const record = (name, ok, detail) => {
  findings.push({ name, ok, detail })
  console.log(`${ok ? '✅' : '❌'} ${name} — ${detail}`)
}
const snap = async (n) => { await screenshotSettled(win, { path: path.join(shotsDir, `${n}.png`) }) }
async function closeApp() {
  const child = app.process()
  await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 8000))])
  if (child.exitCode === null) child.kill('SIGKILL')
}

const legacyPicker = () => win.locator('[data-creation-prompt-picker="true"]')
const composer = () => win.locator(`${CREATION_PANEL} ${COMPOSER}`).first()
const composerInput = () => composer().locator(COMPOSER_INPUT).first()
const skillButton = () => composer().locator(COMPOSER_SKILL).first()
const skillPopover = () => composer().locator(SKILL_POPOVER).first()
const promptChip = () => composer().locator('[data-v4-chip="prompt"]').first()

try {
  const card = win.locator('[data-project-card]', { hasText: project.name }).first()
  await expectVisible(card, `项目库里找不到项目卡「${project.name}」`)
  await card.click()
  await switchWorkspace(win, 'creation', '切换到创作区')
  await expectVisible(win.locator('[data-creation-editor]').first(), '创作区编辑器未渲染')
  await expectVisible(composerInput(), 'Agent composer 输入框未渲染')

  // ① 旧 data-creation-prompt-picker 已随 3f5ca19e5 删除，Agent 提示词统一经 `/` 菜单调用。
  const composerProof = await proveProbe(skillButton(), 'Agent 底栏 Skill 按钮存在')
  await expectAbsent(legacyPicker(), { provenBy: composerProof, message: '旧 data-creation-prompt-picker 不应再渲染' })
  await expect(skillButton()).toHaveAttribute('aria-pressed', 'false')
  record('① 旧选择器已退役、底栏 Skill 入口就绪', true, 'data-creation-prompt-picker=0 且底栏 Skill 钮可见')

  // ② 输入 `/` 打开命令弹层并切到「提示词」分类，验证内置/公开库条目可选。
  await composerInput().click()
  await win.keyboard.type('/')
  await expectVisible(skillPopover(), '输入 `/` 后命令弹层未打开')
  const categoryButtons = skillPopover().locator('button[aria-pressed]')
  await expectCount(categoryButtons, 3, '命令弹层应有 3 个分类（全部/技能/提示词）')
  await clickOrFail(categoryButtons.nth(2), '切换到「提示词」分类')
  const promptRows = skillPopover().locator('[data-v4-command^="prompt:"]:visible')
  await expectVisible(promptRows.first(), '「提示词」分类下应当列出库条目')
  await snap('01-slash-prompts-open')
  const promptRowCount = await promptRows.count()
  record('② `/` 菜单「提示词」段列出库条目', promptRowCount > 0, `共列出 ${promptRowCount} 条提示词条目`)

  // ③ 从 `/` 搜索并选中库条目 → 挂上提示词芯片（IconBulb），点 × 可移除。
  await skillPopover().locator('[data-library-search]').fill('人物三视图')
  const builtinRow = skillPopover().locator('[data-v4-command="prompt:effect-character-three-view"]').first()
  await expectVisible(builtinRow, '`/` 搜索「人物三视图」应当出现对应提示词条目')
  await clickOrFail(builtinRow, '点选内置提示词「人物三视图」')
  await expect(skillPopover()).toBeHidden()
  await expectComposerText(composerInput(), '', '选中后应清空 `/` 草稿')
  await expectVisible(promptChip(), '选中后输入框上方应挂上提示词芯片')
  await expect(promptChip().locator('[data-v4-chip-icon="prompt"]')).toBeVisible()
  await expect(promptChip()).toContainText('人物三视图')
  await expect(skillButton()).toHaveAttribute('aria-pressed', 'true')
  await snap('02-library-prompt-chip')
  record('③ 点选库条目后挂上提示词芯片', true, '芯片显示「人物三视图」且带有提示词图标')

  const builtinChipProof = await proveProbe(promptChip(), '移除前提示词芯片存在')
  await clickOrFail(promptChip().locator('button'), '点芯片 × 移除「人物三视图」')
  await expectAbsent(promptChip(), { provenBy: builtinChipProof, message: '点 × 后提示词芯片应被移除' })
  await expect(skillButton()).toHaveAttribute('aria-pressed', 'false')
  await snap('03-chip-removed')
  record('④ 点击芯片 × 成功移除', true, '芯片消失且 Skill 钮恢复未选中态')

  // ④ 在「提示词」抽屉新建自定义提示词 → 同步出现在 `/` 菜单「提示词 · 我的」中。
  const promptDrawer = await openRailDrawer(win, 'prompts', '打开左栏提示词库抽屉')
  await clickOrFail(win.locator('[data-prompt-new]').first(), '点提示词库新建按钮')
  const titleInput = promptDrawer.locator(`input[placeholder="${zh('libraries.prompt.composer.titlePlaceholder')}"]`).first()
  const bodyInput = promptDrawer.locator(`textarea[placeholder="${zh('libraries.prompt.composer.promptPlaceholder')}"]`).first()
  await expectVisible(titleInput, '新建提示词表单标题框未出现')
  await titleInput.fill('口播带货体')
  await bodyInput.fill('本轮任务：写口播带货脚本。前三秒必须给钩子，中段讲一个具体痛点场景，结尾给促单理由。')
  await clickOrFail(promptDrawer.getByRole('button', { name: zh('libraries.prompt.composer.saveToMine'), exact: true }).first(), '保存自定义提示词到我的库')
  await expectVisible(promptDrawer.getByText('口播带货体', { exact: false }).first(), '保存后「口播带货体」应出现在提示词库列表')
  await snap('04-user-prompt-created')
  await closeRailDrawer(win, 'prompts', '关闭提示词库抽屉')
  record('⑤ 提示词库新建自定义提示词成功', true, '「口播带货体」已保存到我的库')

  // ⑤ 回到 `/` 菜单选中刚建的自定义提示词 → 挂芯片 + 移除验证。
  await composerInput().click()
  await win.keyboard.type('/口播带货体')
  await expectVisible(skillPopover(), '输入 `/口播带货体` 后命令弹层未打开')
  const customRow = skillPopover().locator('[data-v4-command^="prompt:"]', { hasText: '口播带货体' }).first()
  await expectVisible(customRow, '新建的「口播带货体」应当出现在 `/` 菜单里')
  await snap('05-slash-with-custom')
  await clickOrFail(customRow, '点选自定义提示词「口播带货体」')
  await expect(skillPopover()).toBeHidden()
  await expectVisible(promptChip(), '选中自定义提示词后应挂上提示词芯片')
  await expect(promptChip().locator('[data-v4-chip-icon="prompt"]')).toBeVisible()
  await expect(promptChip()).toContainText('口播带货体')
  await expect(skillButton()).toHaveAttribute('aria-pressed', 'true')
  await snap('06-custom-chip-selected')
  record('⑥ `/` 选中自定义提示词并挂上芯片', true, '芯片显示「口播带货体」')

  const customChipProof = await proveProbe(promptChip(), '移除前自定义提示词芯片存在')
  await clickOrFail(promptChip().locator('button'), '点芯片 × 移除「口播带货体」')
  await expectAbsent(promptChip(), { provenBy: customChipProof, message: '点 × 后自定义提示词芯片应被移除' })
  await expect(skillButton()).toHaveAttribute('aria-pressed', 'false')
  await snap('07-custom-chip-removed')
  record('⑦ 自定义提示词芯片点 × 成功移除', true, '芯片移除且状态复位')

  console.log('\n──────── 小结 ────────')
  const failed = findings.filter((f) => !f.ok)
  await closeApp()
  if (failed.length > 0) {
    console.error(`${failed.length} 项未通过：${failed.map((f) => f.name).join('、')}`)
    process.exit(1)
  }
  console.log(`全部 ${findings.length} 项通过。截图在 ${shotsDir}`)
} catch (error) {
  console.error(error)
  await win.screenshot({ path: path.join(shotsDir, 'failure.png') }).catch(() => {})
  console.log(JSON.stringify(findings, null, 2))
  await closeApp()
  process.exit(1)
}
