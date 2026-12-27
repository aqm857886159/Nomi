// 功能地图里每个 `goto` 名字 → 走到那一屏的步骤（常驻驱动 ui-driver.mjs 用；地图正文在 .agents/skills/verify-nomi/features/）。
//
// 规矩（10-15 方向检查「外壳可达操作只有一个出口」）：这里**不写选择器**，每一步只调现成出口——
// `_shell.mjs`（外壳）、`_canvasHit.mjs`（画布落点）、`_creationResourceTree.mjs`（文稿树 / 分镜方案行的唯一入口）、
// `_modeMenu.mjs`（底栏方式格的唯一出口）。缺的出口补进 `_shell.mjs`。每个功能的 `exits` 列出它调到的出口，
// `verify-features.node-test.mjs` 核对：地图里写的名字都在这里、这里列的出口都真实存在、本文件没有自写选择器。
// `guide`（可选）= 清点 features.json 里从这一屏开始走的「新手必会」功能 id；全量体检探查器（tests/ux/fullcheck/explore.mjs --mode steps）
// 按它把功能步骤对到 goto 名字上，`guideArgs` 是那时传给 goto 的参数。这张表就是功能地图唯一的家，新手指南也从这里取步骤。
import * as shell from './_shell.mjs'
import * as creationTree from './_creationResourceTree.mjs'
import * as modeMenu from './_modeMenu.mjs'
import * as lab from './uiDriverLab.mjs'

export const EXIT_MODULES = Object.freeze({
  '_shell.mjs': shell,
  '_creationResourceTree.mjs': creationTree,
  '_modeMenu.mjs': modeMenu,
  'uiDriverLab.mjs': lab,
})

export const describeWhere = (win) => shell.describeShellLocation(win)

const localeOf = (ctx) => ctx.options.locale

/** 没在项目里就新建一个空白项目进去（像人一样点项目库的「新建」）；已在项目里什么也不做。 */
async function ensureProject(ctx) {
  await shell.dismissBlockingSurfaces(ctx.win(), 'goto（先关掉开着的弹层或接入页）')
  if (await shell.isInProject(ctx.win())) return
  await shell.createBlankProject(ctx.win())
}

async function ensureCanvas(ctx) {
  await ensureProject(ctx)
  await shell.switchWorkspace(ctx.win(), 'generation')
  await shell.switchGenerationView(ctx.win(), 'canvas')
}

/** 画布上有一个选中的节点（没有就从加节点条加一个），它的底栏露出来。kind 默认 image。 */
async function ensureSelectedNode(ctx, kind = 'image') {
  await ensureCanvas(ctx)
  await shell.collapseAgentPanel(ctx.win())
  await shell.selectOrAddCanvasNode(ctx.win(), kind)
}

// 全量体检（tests/ux/fullcheck）补的几屏要「出了图」：只在假供应商世界（up --vendor fake-apimart）里走得到，
// 像用户一样写提示词、选模型、点生成、在花钱确认卡上点确认；已经出过图就不再生成。
const FULLCHECK_PROMPT = 'FULLCHECK_image: rooftop after rain, static shot'

async function ensureImageResult(ctx) {
  await ensureCanvas(ctx)
  await shell.collapseAgentPanel(ctx.win())
  // 时间轴开合整窗共用：进过预览页回来它是展开的，盖住生成框底栏（选不到节点）。
  await shell.collapseGenerationTimeline(ctx.win())
  // 画布可能被目录切到了别的分类（角色 / 场景…），出了图的分镜节点不在画布上：先切回分镜再判。
  if (!(await shell.imageResultReady(ctx.win()))) await shell.returnToShotsCategory(ctx.win())
  // 画布上已经有图片节点（比如刚在确认卡上点了生成、图还在路上）：先等它出图，别急着另起一次生成。
  if (await shell.canvasHasNode(ctx.win(), 'image')) await shell.waitImageResult(ctx.win(), { timeout: 20_000 })
  if (!(await shell.imageResultReady(ctx.win()))) {
    await shell.selectOrAddCanvasNode(ctx.win(), 'image')
    await shell.submitSelectedNodeGeneration(ctx.win(), { prompt: FULLCHECK_PROMPT })
    await shell.confirmSpendAndWaitImage(ctx.win())
  }
  await shell.selectImageResultNode(ctx.win())
}

export const FEATURES = {
  library: {
    summary: '项目库（新建 / 打开项目的地方）',
    guide: ['library.new-project', 'onboarding.first-tour'],
    exits: ['_shell.mjs#dismissBlockingSurfaces', '_shell.mjs#leaveProjectIfOpen', '_shell.mjs#assertInLibrary'],
    async goto(ctx) {
      await shell.dismissBlockingSurfaces(ctx.win(), 'goto library（先关掉开着的弹层或接入页）')
      await shell.leaveProjectIfOpen(ctx.win(), 'goto library')
      await shell.assertInLibrary(ctx.win())
    },
  },
  storyboard: {
    summary: '创作页的分镜编辑器（镜头行 + 参考卡）；没有项目就新建一个（新项目自带一份空分镜方案）',
    guide: ['storyboard.table'],
    exits: ['_shell.mjs#dismissBlockingSurfaces', '_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#switchWorkspace', '_creationResourceTree.mjs#openStoryboardEditor'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.switchWorkspace(ctx.win(), 'creation')
      await creationTree.openStoryboardEditor(ctx.win(), { pick: 'first' }, 'goto storyboard')
    },
  },
  canvas: {
    summary: '生成画布（加节点条 + 左下缩放簇，可传 fit 适应视图）',
    guide: ['canvas.add-node'],
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#switchWorkspace', '_shell.mjs#switchGenerationView', '_shell.mjs#canvasFitView'],
    async goto(ctx) {
      await ensureCanvas(ctx)
      if (ctx.args[0] === 'fit') await shell.canvasFitView(ctx.win())
    },
  },
  'canvas-node': {
    summary: '画布上选中一个节点，露出它的底栏（参数：image | video | text，默认 image）',
    guide: ['canvas.generate-image'],
    exits: ['_shell.mjs#collapseAgentPanel', '_shell.mjs#selectOrAddCanvasNode'],
    async goto(ctx) {
      await ensureSelectedNode(ctx, ctx.args[0] || 'image')
    },
  },
  params: {
    summary: '选中节点底栏的参数面板，展开高级设置（参数：image | video，默认 image）',
    exits: ['_shell.mjs#selectOrAddCanvasNode', '_shell.mjs#openNodeParams'],
    async goto(ctx) {
      await ensureSelectedNode(ctx, ctx.args[0] || 'image')
      await shell.openNodeParams(ctx.win())
    },
  },
  'model-menu': {
    summary: '选中节点底栏的模型菜单，已点开「更多」露出默认收起的行（参数：image | video，默认 image）',
    exits: ['_shell.mjs#selectOrAddCanvasNode', '_shell.mjs#openNodeModelMenu', '_shell.mjs#expandModelMenuMore'],
    async goto(ctx) {
      await ensureSelectedNode(ctx, ctx.args[0] || 'image')
      await shell.openNodeModelMenu(ctx.win())
      // 走到的是「能选哪些模型」的全集：收起的行只在「更多」里，停在默认那一屏会把它们当成选不到。
      await shell.expandModelMenuMore(ctx.win())
    },
  },
  'mode-menu': {
    summary: '选中视频节点底栏的方式菜单（文生 / 图生 / 首尾帧 / 全能参考）',
    exits: ['_shell.mjs#selectOrAddCanvasNode', '_shell.mjs#selectedNodeComposer', '_modeMenu.mjs#openModeMenu'],
    async goto(ctx) {
      await ensureSelectedNode(ctx, 'video')
      await modeMenu.openModeMenu(ctx.win(), shell.selectedNodeComposer(ctx.win()), localeOf(ctx))
    },
  },
  'model-settings': {
    summary: '设置弹窗的「模型」页签',
    exits: ['_shell.mjs#openModelSettings'],
    async goto(ctx) {
      await shell.openModelSettings(ctx.win(), { label: 'goto model-settings' })
    },
  },
  'agent-panel': {
    summary: 'Agent 面板展开（停靠 / 浮窗）',
    guide: ['agent.chat', 'agent.permission'],
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#ensureAgentPanelOpen'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.ensureAgentPanelOpen(ctx.win(), 'goto agent-panel')
    },
  },
  'agent-collapsed': {
    summary: 'Agent 面板收起（收进顶栏最右的 Nomi 入口，窄窗时也一样）',
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#collapseAgentPanel'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.ensureAgentPanelOpen(ctx.win(), 'goto agent-collapsed（先展开）')
      await shell.collapseAgentPanel(ctx.win(), 'goto agent-collapsed')
    },
  },
  // ── 全量体检补的到达（2026-12-05）。guide = 清点 features.json 里从这一屏开始的「新手必会」功能 id（新手指南按它取步骤）──
  'first-film': {
    summary: '随包片子（第一屏点「改这行字」，库里有项目时点「新手引导」，停在预览）',
    exits: ['_shell.mjs#dismissBlockingSurfaces', '_shell.mjs#leaveProjectIfOpen', '_shell.mjs#openFirstFilm'],
    async goto(ctx) {
      await shell.dismissBlockingSurfaces(ctx.win(), 'goto first-film（先关掉开着的弹层或接入页）')
      await shell.leaveProjectIfOpen(ctx.win(), 'goto first-film')
      await shell.openFirstFilm(ctx.win(), 'goto first-film')
    },
  },
  'apimart-connect': {
    summary: '设置 → 模型 → APIMart 接入页（只在还没接过任何模型时有；假供应商世界里走不到）',
    guide: ['onboarding.connect-apimart'],
    exits: ['_shell.mjs#openApimartConnect'],
    async goto(ctx) {
      await shell.openApimartConnect(ctx.win(), { label: 'goto apimart-connect' })
    },
  },
  creation: {
    summary: '创作页（文稿编辑器 + 文稿切换）；没有项目就新建一个',
    guide: ['creation.write-doc'],
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#switchWorkspace', '_shell.mjs#showCreationDocument'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.switchWorkspace(ctx.win(), 'creation')
      await shell.showCreationDocument(ctx.win(), 'goto creation')
    },
  },
  'view-options': {
    summary: '画布左下缩放簇里点百分比弹出的视图菜单（适应全部 / 100% / 50% / 200% / 缩放比例滑条）',
    guide: ['canvas.view-menu'],
    exits: ['_shell.mjs#switchGenerationView', '_shell.mjs#openCanvasViewOptions'],
    async goto(ctx) {
      await ensureCanvas(ctx)
      await shell.openCanvasViewOptions(ctx.win(), 'goto view-options')
    },
  },
  assets: {
    summary: '左栏「素材」抽屉（素材库：上传 / 导入 / 引用）',
    guide: ['canvas.import-assets'],
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#openRailDrawer'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.openRailDrawer(ctx.win(), 'assets', 'goto assets')
    },
  },
  'spend-confirm': {
    summary: '花钱确认卡（单个节点自己点生成不弹卡；两个写好提示词的图片节点编组 → 组工具条「生成整组」→ 停在卡上；只在假供应商世界里走得到）',
    guide: ['spend.confirm'],
    exits: ['_shell.mjs#collapseAgentPanel', '_shell.mjs#openGroupSpendConfirm'],
    async goto(ctx) {
      await ensureCanvas(ctx)
      await shell.collapseAgentPanel(ctx.win())
      await shell.openGroupSpendConfirm(ctx.win(), { prompt: FULLCHECK_PROMPT, label: 'goto spend-confirm' })
    },
  },
  'canvas-result': {
    summary: '画布上出了图的图片节点（选中，浮条露出；只在假供应商世界里走得到，没出过图就像用户一样生成一张）',
    guide: ['canvas.image-to-video', 'timeline.send-to'],
    exits: ['_shell.mjs#collapseGenerationTimeline', '_shell.mjs#imageResultReady', '_shell.mjs#returnToShotsCategory', '_shell.mjs#canvasHasNode', '_shell.mjs#waitImageResult', '_shell.mjs#selectOrAddCanvasNode', '_shell.mjs#submitSelectedNodeGeneration', '_shell.mjs#confirmSpendAndWaitImage', '_shell.mjs#selectImageResultNode'],
    async goto(ctx) {
      await ensureImageResult(ctx)
    },
  },
  timeline: {
    summary: '预览页底部时间轴上有一个片段（假供应商世界：没有就先出一张图、点节点浮条「加到时间轴」）；参数 menu = 再右键片段开菜单',
    guide: ['timeline.edit'],
    guideArgs: ['menu'],
    exits: ['_shell.mjs#timelineHasClip', '_shell.mjs#addSelectedResultToTimeline', '_shell.mjs#switchWorkspace', '_shell.mjs#openTimelineClipMenu'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.switchWorkspace(ctx.win(), 'preview')
      if (!(await shell.timelineHasClip(ctx.win()))) {
        await ensureImageResult(ctx)
        await shell.addSelectedResultToTimeline(ctx.win(), 'goto timeline')
        await shell.switchWorkspace(ctx.win(), 'preview')
      }
      if (ctx.args[0] === 'menu') await shell.openTimelineClipMenu(ctx.win(), 'goto timeline menu')
    },
  },
  preview: {
    summary: '预览页（播放器、布局预设、顶栏导出）；没有项目就新建一个',
    guide: ['preview.play-layout', 'export.mp4'],
    exits: ['_shell.mjs#isInProject', '_shell.mjs#createBlankProject', '_shell.mjs#switchWorkspace'],
    async goto(ctx) {
      await ensureProject(ctx)
      await shell.switchWorkspace(ctx.win(), 'preview')
    },
  },
  'design-lab': {
    summary: '设计实验室某一屏（参数：<屏> [状态 id]；在仓库外的无头浏览器里开，之后的命令落在实验室页上）',
    lab: true,
    exits: ['uiDriverLab.mjs#openDesignLabScreen'],
    async goto(ctx) {
      const [screen, state] = ctx.args
      if (!screen) throw new Error('要点名一屏：goto design-lab <屏> [状态 id]（屏名见 src/devlab 的登记；例：storyboard）')
      await lab.openDesignLabScreen(ctx.surface, { screen, state, viewport: ctx.options.size, theme: ctx.options.theme })
    },
  },
}
