// **动态翻译键前缀注册表**——正向门岗(check-i18n-key-refs)与反向门岗(check-i18n-dead-keys)的**共同真相源**。
//
// 为什么单独成模块:两道门岗对同一份注册表有**相反方向**的需求——
//   · 正向(键引用解析):`t(`P.${x}`)` 的静态前缀 P 必须在册,否则是「裸动态键」= 红。
//   · 反向(死键检测):P 覆盖到的叶子**不能判死**——运行时可能取到,静态看不见引用。
// 抄成两份则必然漂移(删了一条前缀,正向红了改这份、反向那份还留着 → 反向把活键判死、删掉 = 线上白屏)。
// 故此处是唯一定义,两边 import。(R14.1:同一语义只许有一个 owner。)
//
// 每条必须写清 ① 为什么是动态的 ② 运行时可能取到的成员从哪来(枚举来源)。
//
// 两种形态:
//   · **subtree**(默认):`t(`P.${x}`)` —— 点后接插值。P 在 resources 树里必须是「有后代的子树」。
//   · **concat**:`t(`P${x}`)` —— **无点直接拼后缀**(如 `mode${'System'|'Custom'|'Off'}`)。
//     此时 P 是半个词、不是子树,故改为枚举全部字面量后缀,逐个校验 `P+suffix` 是叶子。

import { ASSET_IMPORT_FAILURE_REASONS } from '../../electron/shared/observability/errorTaxonomyDomains'
import { FEEDBACK_EXCLUSION_REASONS, FEEDBACK_MANIFEST_ITEMS } from '../../electron/shared/contracts/feedback'
import { MISSING_CARD_REASONS } from '../../src/workbench/ai/v4/missingInterventionCard'
import { MODEL_STATUS_STATES } from '../../electron/shared/modelStatusPresentation'
import { VISUAL_ANCHOR_KINDS } from '../../electron/shared/visualAnchorKind'
import { AD_OBJECTIVES } from '../../src/workbench/assets/referenceFilters'
import { EDITING_PANEL_PRESETS } from '../../src/workbench/preview/panelLayout'
import { TEXT_FONT_IDS } from '../../electron/shared/agentCapabilities/timelineVisuals'
import { REWRITE_PRESET_INSTRUCTIONS, REWRITE_TONE_INSTRUCTIONS, REWRITE_TRANSLATE_INSTRUCTIONS } from '../../src/workbench/creation/aiRewrite/rewritePrompt'
import { CANVAS_EXAMPLES, CANVAS_EXAMPLE_MEDIA } from '../../src/workbench/generationCanvas/components/canvasExamplesModel'
import { WRITING_EXAMPLES } from '../../src/workbench/creation/writingExamplesModel'
import { EDITING_EXAMPLE_MEDIA, EDITING_EXAMPLES } from '../../src/workbench/preview/editingExamplesModel'

export type DynamicPrefix =
  | { prefix: string; why: string; kind?: 'subtree'; members?: readonly string[] }
  | { prefix: string; why: string; kind: 'concat'; suffixes: string[] }

/**
 * **覆盖整棵顶层命名空间的前缀 = 死键门岗对该命名空间整片失明。**
 *
 * 2026-09-05 实证（`generationCommon`）：一条 `t(`generationCommon.${labelKey}`)` 就让 4965 键里
 * 整个 generationCommon 只报 B 档、永不报死；把注册表那条 umbrella 删掉**一个字都没变**——
 * 因为反向门岗把**源码模板 head** 也当动态前缀，注册表之外自动生效。收窄调用点后当场冒出 180 条 A 档。
 *
 * 故此表是**只减不增的欠账**（check-i18n-dead-keys 强制核对：新增一个整命名空间前缀当场报红；
 * 某条已经不再过宽也报红，逼你把它摘掉）。清账方式**不是**改注册表，是改调用点：
 * 常量存**整键**并 `satisfies TranslationKey`（见 `src/i18n/translationKey.ts`），拼接消失、前缀自然收窄。
 */
export const OVERBROAD_NAMESPACE_DEBT: readonly string[] = []

export const DYNAMIC_KEY_PREFIXES: DynamicPrefix[] = [
  { prefix: 'feedbackReport.attachItem', members: ['logs', 'catalog', 'trace', 'perf'], why: '动态：反馈卡「附带」行按这次真会带什么拼；枚举来源 FeedbackReportCard.tsx 的 attachItems 字面量。' },
  { prefix: 'feedbackReport.manifestItem', members: Object.keys(FEEDBACK_MANIFEST_ITEMS), why: '动态：清单条目由主进程写，界面按条目名翻译；枚举来源契约 FEEDBACK_MANIFEST_ITEMS。' },
  { prefix: 'feedbackReport.manifestWhy', members: FEEDBACK_EXCLUSION_REASONS, why: '动态：清单「没带的原因」由主进程写，界面按原因码翻译；枚举来源契约 FEEDBACK_EXCLUSION_REASONS。' },
  { prefix: 'storyboardEditor.anchor.kind', members: [...VISUAL_ANCHOR_KINDS], why: '动态：@ 清单在名字后面写它是角色、场景还是道具；枚举来源 electron/shared/visualAnchorKind.ts 的 VISUAL_ANCHOR_KINDS。' },
  { prefix: 'shotTable.columns', members: ['index', 'thumbnail', 'duration'], why: '动态：表头紧凑/完整档遍历固定 leading 列；枚举来源 ShotTableGrid.tsx 的 leading 字面量元组，其余表头用完整键。' },
  { prefix: 'shotTable.facts', members: ['shotSize', 'motion', 'visual', 'dialogue', 'onScreenText', 'mood'], why: '动态：事实表按持久列顺序展示内置列；枚举来源 shotTableFacts.ts 的事实列集，自定义列直接显示用户标签。' },
  { prefix: 'shotTable.status', members: ['ready', 'anchor-ignored', 'missing-required', 'generating', 'failed', 'recoverable', 'done', 'locked'], why: '动态：表投影现役执行状态；枚举来源 storyboardRowStatus.ts 的 ShotRowExec.status，未另建状态机。' },
  // ── timelinePreview ──
  { prefix: 'timelinePreview.previewLayout.presets', members: Object.keys(EDITING_PANEL_PRESETS), why: '动态：「布局」菜单里几种现成的摆法按 id 取名字；枚举来源 panelLayout.ts 的 EDITING_PANEL_PRESETS 的键。' },
  { prefix: 'timelinePreview.textStyle.fonts', members: TEXT_FONT_IDS, why: '动态：文字属性里的五款字体按 id 取名字；枚举来源 electron/shared/agentCapabilities/timelineVisuals.ts 的 TEXT_FONT_IDS。' },
  {
    prefix: 'timelinePreview.examples',
    members: EDITING_EXAMPLES.flatMap(id => [id + '.title', id + '.detail']),
    why: '空剪辑页按 editingExamplesModel 的 EDITING_EXAMPLES 显示三张卡的标题和说明',
  },
  {
    prefix: 'timelinePreview.examples.media',
    members: [...EDITING_EXAMPLE_MEDIA],
    why: '空剪辑页导入自带样片时按 editingExamplesModel 的 EDITING_EXAMPLE_MEDIA 取文件名',
  },
  // ── creationAi ──
  {
    prefix: 'creationAi.editor.examples',
    members: WRITING_EXAMPLES.flatMap(id => [id + '.title', id + '.detail']),
    why: '空文稿按 writingExamplesModel 的 WRITING_EXAMPLES 显示每张卡的标题和说明',
  },
  { prefix: 'creationAi.rewrite.preset', members: Object.keys(REWRITE_PRESET_INSTRUCTIONS), why: '动态: 写作区 AI 编辑条的常用改法按钮（改写 / 缩短 / 扩写）按 id 取标签;枚举来源: rewritePrompt.ts 的 REWRITE_PRESET_INSTRUCTIONS 的键（改语气 / 翻译两个带 ▾ 的标签是静态键）' },
  { prefix: 'creationAi.rewrite.tone', members: Object.keys(REWRITE_TONE_INSTRUCTIONS), why: '动态: 「改语气 ▾」展开的语气选项按 id 取标签;枚举来源: rewritePrompt.ts 的 REWRITE_TONE_INSTRUCTIONS 的键' },
  { prefix: 'creationAi.rewrite.language', members: Object.keys(REWRITE_TRANSLATE_INSTRUCTIONS), why: '动态: 「翻译 ▾」展开的目标语言选项按 id 取标签;枚举来源: rewritePrompt.ts 的 REWRITE_TRANSLATE_INSTRUCTIONS 的键' },
  // ── agentPanelV4 ──
  { prefix: 'agentPanelV4.permission', why: "动态: Agent 面板 v4 的权限两档;枚举来源: PermissionTier = ProjectAgentApprovalPolicy['mode'] 的 request/direct(permission.* 词条)" },
  { prefix: 'agentPanelV4.permissionLine', why: "动态: 权限菜单每行右边那一句;枚举来源: 同上两档 + 「直接生成」带档带价的几种说法(AgentPanelPermissionMenu.tsx)" },
  { prefix: 'agentPanelV4.permissionWhy', why: "动态: 权限两档各自的一行灰字;枚举来源: 同上两档(permissionWhy.* 词条)" },
  { prefix: 'agentPanelV4.toolOutcome', why: '动态: 助手一个动作的结果(不含 done,那一种写「完成」);枚举来源: laneToolNextAction.ts 的 LaneActionOutcome' },
  { prefix: 'creationAi.mode', why: '动态: 创作助手模式 id;枚举来源: listCreationAiModes() 的内置 mode.id(CreationPromptPicker 用 `creationAi.mode.${id}` 再接 .label/.short/.title/.description)' },
  // ── antigravity ──
  { prefix: 'antigravity.state', why: '动态: Antigravity 连接状态;枚举来源: AntigravityConnectionStatus["state"] 六态(antigravity.state.* 词条)' },
  { prefix: 'antigravity.notice', why: '动态: Antigravity 连接状态对应的提示语;枚举来源: 同 state 六态(antigravity.notice.* 词条)' },
  { prefix: 'antigravity.check', why: '动态: Antigravity 能力校验展示态;枚举来源: antigravityDisplayCheckState() 的返回联合(antigravity.check.* 词条)' },
  { prefix: 'antigravity.capability', why: '动态: Antigravity 能力项;枚举来源: 卡片 capabilities 列表(antigravity.capability.* 词条)' },
  { prefix: 'antigravity.issues', why: '动态: Antigravity 失败原因码;枚举来源: 视图 view.issue 联合(antigravity.issues.* 词条)' },
  { prefix: 'antigravity.state', why: '动态: antigravity 连接状态机 state 值;枚举来源: AntigravityViewState.state 联合(state.* 词条)' },
  { prefix: 'antigravity.issues', why: '动态: 校验失败原因码;枚举来源: antigravity 档案的 issue 联合(issues.* 词条)' },
  { prefix: 'antigravity.check', why: '动态: 能力自检状态;枚举来源: antigravityDisplayCheckState() 返回值(check.* 词条)' },
  { prefix: 'antigravity.capability', why: '动态: 能力名;枚举来源: antigravity capabilities 数组(capability.* 词条)' },
  // ── community ──
  // ── modelSetup ──
  { prefix: 'modelSetup.apimartVerification', why: '动态: 接入检查按行名取标签、错误卡按种类取标题与正文；枚举来源: ApimartCheckCard 的四行和 ApimartStatusNotice 的 kind' },
  { prefix: 'modelSetup.kinds', why: '动态: 模型能力种类;枚举来源: DirectScriptDraftForm 的 KINDS 常量(kinds.* 词条)' },
  { prefix: 'modelSetup.existingConnectionError', why: '动态: 既有连接错误码;枚举来源: ExistingConnectionErrorCode 联合(existingConnectionError.* 词条)' },
  // ── browserAssets ──
  { prefix: 'browserAssets.capture.error', why: '动态: 抓取错误码;枚举来源: browserAssetPopoverUtils 的 capture error key(capture.error.* 词条)' },
  // ── onboardingProviders ──
  {
    prefix: 'onboardingProviders.assistedOnboarding.steps',
    members: ['paste.title', 'paste.body', 'pasteAnyHost', 'ask.title', 'ask.body', 'key.title', 'key.body'],
    why: "动态: 「复制指引」之后那三步小示意;枚举来源: AiAssistedOnboardingCard.tsx 里那个 ['paste','ask','key'] as const 字面量元组(steps.*.title/.body 词条)",
  },
  {
    prefix: 'onboardingProviders.assistedOnboarding.progress.steps',
    members: [
      'session.title', 'session.body', 'credential.title', 'credential.body', 'proposal.title', 'proposal.body',
      'certifying.title', 'certifying.body', 'listed.title', 'listed.body',
    ],
    why: "动态: 外部 Agent 接模型时那五步;枚举来源: assistedProgressProjection.ts 的 ASSISTED_PROGRESS_STEPS(它本身是 integrationContract 12 个 stage 的投影)(progress.steps.*.title/.body 词条)",
  },
  { prefix: 'onboardingProviders.knownVendors', why: '动态: 供应商接入卡的界面文字按 vendorKey 取(tagline/promoText/promoCta/credential*/fields.*);枚举来源: src/config/knownVendors.ts 的 KNOWN_VENDORS(目录只放数据,文字全在这棵子树)' },
  { prefix: 'onboardingProviders.modelControls.kind', why: '动态: 模型 chip 类别;枚举来源: isKnownModelChipKind 判定的 kind 集(modelControls.kind.* 词条)' },
  { prefix: 'onboardingProviders.workspace.capability.editor.errors', why: '动态: 能力编辑器表单错误码;枚举来源: ModelCapabilityEditor 的 errors.form/errors.modes(editor.errors.* 词条)' },
  // 模型 / 连接状态词的唯一出处（D-1117-delete-verification）：labelKey 由 modelStatusPresentation 拼出、
  // ModelStatusMark 以变量 t(labelKey) 渲染——静态扫描看不见，所以成员直接取运行时常量，五个词中英都得有叶子。
  { prefix: 'onboardingProviders.modelStatus', members: MODEL_STATUS_STATES, why: '动态：模型 / 连接状态词按档位取；枚举来源 electron/shared/modelStatusPresentation.ts 的 MODEL_STATUS_STATES。' },
  { prefix: 'onboardingProviders.modelStatus.count', members: MODEL_STATUS_STATES.filter((state) => state !== 'notConnected'), why: '动态：连接级与页头的「N 个 X」按档位取（「待接入」不带数）；枚举来源 MODEL_STATUS_STATES 去掉 notConnected。' },
  { prefix: 'onboardingProviders.drawer.network', why: '动态: 网络抽屉 pill;枚举来源: NetworkSection 的 pill.key(drawer.network.* 词条)' },
  {
    prefix: 'onboardingProviders.drawer.network.mode',
    kind: 'concat',
    suffixes: ['System', 'Custom', 'Off'],
    why: '动态-拼接: NetworkSection 的 `network.mode${System|Custom|Off}` 网络代理模式;枚举来源: NetworkSection network mode 三态',
  },
  { prefix: 'onboardingProviders.adapterVerification.mode', why: '动态: 适配器验证任务类型;枚举来源: mode.taskKind / MODE_LABEL_KEYS(adapterVerification.mode.* 词条)' },
  { prefix: 'onboardingProviders.adapterVerification.stage', why: '动态: 适配器验证阶段;枚举来源: run.stage 联合(adapterVerification.stage.* 词条)' },
  { prefix: 'onboardingProviders.adapterVerification.modelState', why: '动态: 适配器验证逐模型状态;枚举来源: model verification state(adapterVerification.modelState.* 词条)' },
  { prefix: 'onboardingProviders.adapterVerification.action', why: '动态: 适配器验证建议动作;枚举来源: AdapterVerificationScreen 的 advice.action(adapterVerification.action.* 词条)' },
  { prefix: 'onboardingProviders.assistant.reason', why: '动态: 助手连接失败原因;枚举来源: REASON_I18N 映射值(assistant.reason.* 词条)' },
  { prefix: 'onboardingProviders.assistant.staleConfig', why: '动态: 已知过时的接入配置形状;枚举来源: STALE_CONFIG_I18N 映射值(McpConfigState 四种 Nomi 自己写过的历史形状 → assistant.staleConfig.* 词条)' },
  { prefix: 'onboardingProviders.assistant.refused', why: '动态: 助手配置写盘被拒原因;枚举来源: REFUSAL_I18N 映射值(mcpConfig.McpWriteRefusal → assistant.refused.* 词条)' },
  { prefix: 'onboardingProviders.assistant.migration.failed', why: '动态: 迁移到本机直连时某个宿主没改成的原因;枚举来源: mcpMigrationFailureKeys 的 FAILURE_I18N 映射值(McpMigrationFailure → assistant.migration.failed.* 词条)' },
  { prefix: 'onboardingProviders.customCall.template', why: '动态: 自定义调用模板 id;枚举来源: CustomCallEditor 的 template tpl.id(customCall.template.* 词条)' },
  { prefix: 'onboardingProviders.customCall.vars', why: '动态: 自定义调用变量名;枚举来源: CustomCallEditor 的变量名集(customCall.vars.* 词条)' },
  // ── runtime ──
  { prefix: 'runtime.export.media', members: [...ASSET_IMPORT_FAILURE_REASONS, 'file-missing', 'notStarted', 'cannotPlay', 'cannotPlayNow', 'checkNetwork', 'freeSpace', 'replace', 'replaceOnCanvas', 'replaceOnTimeline', 'replaceSomewhere', 'anyKind'], why: '动态：素材不在本机时，按「为什么、这次怎么了、怎么办」拼一句；枚举来源 resultAssetLocalization.ts 的 describeMissingMedia，原因是 ASSET_IMPORT_FAILURE_REASONS 加「文件不在本机了」。' },
  { prefix: 'runtime.modelCatalog.kind', members: ['image', 'video', 'audio', 'text', 'model3d'], why: '动态：素材种类的叫法按类型取；枚举来源：时间轴片段的 type（image / video / audio）与模型目录的种类。' },
  { prefix: 'runtime.capability.intent', why: '动态: 能力应用意图;枚举来源: capabilityApplyHandler 归一化后的 intent(capability.intent.* 词条)' },
  // ── generationCommon ──
  { prefix: 'generationCommon.assistant.toolCall', why: "动态: 工具调用的人话摘要;枚举来源: toolCallSummary.ts 的 tt(key)——键先存进 const T 再 `${T}.${key}` 拼,模板 head 为空、正反两道门岗都看不见,故必须在册(该文件里 summarizeToolCall/buildStepDetailLabels 传入的字面量 key)" },
  { prefix: 'generationCommon.canvas.controlsHelp.sections', why: '动态: 画布控件帮助分节;枚举来源: CanvasControlsHelpPopover 的 section.id(controlsHelp.sections.* 词条)' },
  { prefix: 'generationCommon.canvas.controlsHelp.actions', why: '动态: 画布控件帮助动作行;枚举来源: CanvasControlsHelpPopover 的 row.actionKey(controlsHelp.actions.* 词条)' },
  { prefix: 'generationCommon.canvas.controlsHelp.shortcuts', why: '动态: 画布控件帮助快捷键行;枚举来源: CanvasControlsHelpPopover 的 row.shortcutKey(controlsHelp.shortcuts.* 词条)' },
  {
    prefix: 'generationCommon.canvas.examples',
    members: CANVAS_EXAMPLES.flatMap(id => [id + '.title', id + '.detail']),
    why: '空画布根据 canvasExamplesModel 的 CANVAS_EXAMPLES 显示六张卡的标题和说明',
  },
  {
    prefix: 'generationCommon.canvas.examples.media',
    members: CANVAS_EXAMPLE_MEDIA,
    why: '导入示例时按 canvasExamplesModel 的 CANVAS_EXAMPLE_MEDIA 给本地文件取名',
  },
  { prefix: 'generationCommon.canvas.empty.categories', why: '动态: 空画布分类提示;枚举来源: CanvasEmptyState 的 categoryKey(empty.categories.* 词条)' },
  { prefix: 'generationCommon.canvas.edge.modes', why: '动态: 画布连线参考模式;枚举来源: GenerationCanvasReactFlowNodes 的 edge mode(edge.modes.* 词条)' },
  {
    prefix: 'generationCommon.canvas.group.aggregate',
    kind: 'concat',
    suffixes: ['Input', 'Output'],
    why: '动态-拼接: GenerationCanvasReactFlowNodes 的 `group.aggregate${Input|Output}` 聚合方向;枚举来源: data.aggregateDirection 二态',
  },
  { prefix: 'generationCommon.node.extractFrame', why: '动态: 抽帧首尾;枚举来源: extractVideoFrameToNode 的 which(node.extractFrame.* 词条)' },
  { prefix: 'generationCommon.observability.error', why: '动态: 可观测错误叙事;枚举来源: narrate.ts 的 error key(observability.error.${key}.reason/.hint 词条)' },
  { prefix: 'generationCommon.observability.error.shotClaimed', why: '动态：production_shot_claimed 的四个 reason 枚举由 classifyGenerationError 的 claimCopy 提供。' },
  { prefix: 'generationCommon.observability.action', why: '动态: 可观测动作叙事;枚举来源: narrate.ts 的 ACTION_KEY[action](observability.action.${key}.main/.alt 词条)' },
  { prefix: 'generationCommon.production.artifactKind', why: '动态: 产物类型;枚举来源: ProductionRunTaskCard 的 preview.kind(production.artifactKind.* 词条)' },
  { prefix: 'generationCommon.production.batch.frozen', why: '动态: 批次冻结项;枚举来源: SpendConfirmDialog 的 frozen item(production.batch.frozen.* 词条)' },
  { prefix: 'generationCommon.production.contract', why: '动态: 制作契约字段;枚举来源: ProductionContractSummary 的 label(production.contract.* 词条)' },
  { prefix: 'generationCommon.production.contract.trustLevelValue', why: '动态: 契约信任等级值;枚举来源: ProductionContractSummary 的 view.trustLevel(contract.trustLevelValue.* 词条)' },
  { prefix: 'generationCommon.production.origin', why: '动态: 制作发起来源;枚举来源: ProductionRunTaskCard 的 view.originHost 里非内置客户端的两个通用值 nomi / external(内置客户端用注册表 label,不进 i18n)' },
  { prefix: 'generationCommon.production.runAction', why: '动态: 制作运行动作;枚举来源: ProductionRunTaskCard 的 action(production.runAction.* 词条)' },
  { prefix: 'generationCommon.production.runDetails.stageStatus', why: '动态: 制作阶段状态;枚举来源: ProductionDetails 的 stage.status(runDetails.stageStatus.* 词条)' },
  { prefix: 'taskCenter.groups', why: '动态: 任务分组名;枚举来源: taskCenterProjection 的 TASK_CENTER_GROUPS(区段标题与 ProductionRunTaskCard 状态签共用 taskCenter.groups.* 词条)' },
  { prefix: 'generationCommon.spend.cost.units', why: '动态: 花费单位;枚举来源: spendConfirm 的 kind(spend.cost.units.* 词条)' },
  // ── timelineEditor ──
  { prefix: 'timelineEditor.agentPlan', why: '动态: Agent 改完时间轴的那几句;枚举来源: timelinePlanSummary.ts 的 Sentence 类型(由 agentPlan.* 词条推出,写错名字过不了类型检查)' },
  { prefix: 'timelineEditor.transition.types', why: '动态: 转场类型;枚举来源: 时间线转场 type 集(transition.types.* 词条)' },
  { prefix: 'timelineEditor.transition.reasons', why: '动态: 转场放不出来的原因;枚举来源: timelineVisualFeedback.ts 的 TimelineTransitionFeedbackReason(transition.reasons.* 词条)' },
  // ── director(导演台 V2)──
  { prefix: 'director.topbar', why: '动态: 顶栏工具名;枚举来源: TopBar 的 TOOL_KEYS(select/translate/rotate/scale → topbar.* 词条)' },
  { prefix: 'director.cameraPreset', why: '动态: 机位预设 id;枚举来源: model/cameraPresets.ts 的 CAMERA_PRESETS[].id(cameraPreset.* 词条)' },
  { prefix: 'director.lightType', why: '动态: 灯光类型;枚举来源: model/directorTypes.ts 的 LightType 联合(directional/point/spot)' },
  { prefix: 'director.creation.lightName', why: '动态: 新建灯光默认名;枚举来源: LightType 联合(creation.lightName.* 词条,带 {{index}})' },
  { prefix: 'director.primitive', why: '动态: 基础几何体类型;枚举来源: model/directorTypes.ts 的 PRIMITIVE_TYPES(primitive.* 词条)' },
  { prefix: 'director.assets.folder', why: '动态: 资产库文件夹 id;枚举来源: AssetsTab 的目录（linked/uploads/splats/models/lights/primitives）' },
  { prefix: 'director.assets.kind', why: '动态: 资产类型;枚举来源: directorTypes 的 DIRECTOR_ASSET_KINDS(model/splat/panorama/scene)' },
  { prefix: 'director.displayMode', why: '动态: 模型显示模式;枚举来源: ModelDisplayModeSwitch 的 MODES(solid/translucent/clay,含 *Hint 提示)' },
  { prefix: 'director.lens', why: '动态: 焦段预设 id;枚举来源: model/cameraLens.ts 的 LENS_PRESETS[].id(lens.* 词条)' },
  { prefix: 'director.colorPreset', why: '动态: 颜色色板 id;枚举来源: scene/sceneTheme.ts 的 CHARACTER_COLOR_PRESETS 与 model/lights.ts 的 KELVIN_PRESETS(colorPreset.* 词条)' },
  { prefix: 'director.lightOrientation', why: '动态: 灯光快捷朝向 id;枚举来源: model/lights.ts 的 LIGHT_ORIENTATION_PRESETS[].id(lightOrientation.* 词条)' },
  { prefix: 'director.timeline.family', why: '动态: 时间轴副轨家族;枚举来源: model/timelineTracks.ts 的 TrackFamily(trajectory/action/bone/lookat/closeup)' },
  { prefix: 'director.timeline.menu', why: '动态: 时间轴右键菜单项;枚举来源: timeline/DirectorTimeline.tsx buildMenu 的 label(key) 调用(menu.* 词条)' },
  { prefix: 'director.closeup.anchor', why: '动态: 特写锚点;枚举来源: model/directorTypes.ts 的 CloseupAnchor' },
  { prefix: 'director.closeup.facingMode', why: '动态: 特写朝向模式;枚举来源: model/directorTypes.ts 的 CloseupFacingMode' },
  { prefix: 'director.closeup.azimuthName', why: '动态: 特写方位;枚举来源: model/directorTypes.ts 的 CloseupAzimuth' },
  { prefix: 'director.closeup.motionName', why: '动态: 特写运镜预设;枚举来源: model/directorTypes.ts 的 CLOSEUP_MOTION_PRESETS' },
  { prefix: 'director.character.handle', why: '动态: IK 把手名;枚举来源: model/ikChains.ts 的 IkHandleKey' },
  { prefix: 'director.character.joint', why: '动态: FK 关节名（左右各自命名）;枚举来源: model/rigs.ts 的 FK_JOINTS 展开左右' },
  { prefix: 'director.character.jointShort', why: '动态: 2D 人偶端点短名;枚举来源: panels/inspector/PuppetFigure.tsx 的带名关节' },
  { prefix: 'director.character.handleShort', why: '动态: 2D 人偶把手短名;枚举来源: model/ikChains.ts 的 IkHandleKey' },
  { prefix: 'director.joint', why: '动态: 关节三轴语义标签;枚举来源: model/rigs.ts 的 jointAxisLabelKey(FK_JOINTS × xyz)' },
  { prefix: 'director.bodyType', why: '动态: 快捷体形 id;枚举来源: model/rigs.ts 的 BODY_TYPE_PRESETS[].id' },
  { prefix: 'director.action.library', why: '动态: 动作库条目;枚举来源: model/actionLibrary.ts 的 ACTION_LIBRARY[].id' },
  { prefix: 'director.lookAtClip.targetType', why: '动态: 视线目标类型;枚举来源: model/directorTypes.ts 的 LookAtTargetType' },
  // ── runtime.nodeRegistry ──
  { prefix: 'runtime.nodeRegistry.agent-artifact.fileType', why: "动态: 手艺产物类型角标;枚举来源: artifactMeta 的 ARTIFACT_FILE_TYPES(svg/html/markdown/table/text/glb,与 fileType.* 词条同名,故键由 fileType 派生,不另存一份 labelKey)" },
  // ── settings ──
  { prefix: 'settings.general.telemetry', why: '动态: 遥测设置状态标签;枚举来源: TelemetrySettingsView.status 的 configured/unconfigured/disabled 三态映射为 statusConfigured/statusUnconfigured/statusDisabled 词条' },
  { prefix: 'settings.ai.upload.channel.kind', why: '动态: 上传通道类别;枚举来源: AiModelsSection 的 channel.kind(upload.channel.kind.* 词条)' },
  { prefix: 'settings.ai.tikhub.route', why: '动态: TikHub 路由字段;枚举来源: TikhubConnectorCard 的 route 字段(tikhub.route.* 词条)' },
  {
    prefix: 'settings.ai.tikhub.route.mode',
    kind: 'concat',
    suffixes: ['Auto', 'Io', 'Dev'],
    why: '动态-拼接: TikhubConnectorCard 的 `tikhub.route.mode${Auto|Io|Dev}` 路由模式;枚举来源: tikhub route mode 三态',
  },
  // ── libraries ──
  { prefix: 'libraries.sidebar.builtinCategory', why: '动态: 内置分类 id;枚举来源: ProjectCategory.id(builtinCategory.* 词条: shots/cast/scene/prop/audio)' },
  { prefix: 'libraries.sidebar.nodeKindShort', why: '动态: 节点类型短名;枚举来源: 节点 kind(nodeKindShort.* 词条)' },
  { prefix: 'libraries.skill.importReason', why: '动态: 技能导入失败原因;枚举来源: skill import reason 联合(skill.importReason.* 词条)' },
  { prefix: 'libraries.workflow', why: '动态: 流程库字段;枚举来源: WorkflowLibraryContent 的 value(workflow.* 词条)' },
  // ── agentPanelV4.missingCard ──
  {
    prefix: 'agentPanelV4.missingCard.reason',
    members: [...MISSING_CARD_REASONS],
    why: '动态: 「本该有一张确认卡却没渲染」断在哪一环;枚举来源直接 import 自 missingInterventionCard.ts 的 MISSING_CARD_REASONS——那是这一族唯一的 owner,加一种 reason 而忘了配文案会在这里当场红',
  },
  { prefix: 'timelineEditor.shortcuts.rows', why: '动态: 快捷键面板逐行列;枚举来源: timelineShortcuts.ts 的 TIMELINE_SHORTCUT_ROWS(由键表推出,行名类型即词条名)' },
  // ── assetLibrary.findReference ──
  { prefix: 'assetLibrary.findReference.platform', why: '动态: 参考平台名;枚举来源: electron/shared/contracts/referenceSearch.ts 的 REFERENCE_PLATFORMS(douyin/xhs/tiktok),UI 按平台 id 取名而不是让主进程回传中文文案(主进程不产出用户可见文字)' },
  { prefix: 'assetLibrary.findReference.goals', members: AD_OBJECTIVES, why: '动态: 找参考按广告目标筛选，枚举来源: referenceFilters.ts 的 AD_OBJECTIVES，选项按编号取对应名称' },
  // ── timelinePreview.jianying(去剪映接着改的回执)──
  { prefix: 'timelinePreview.jianying.difference', why: '动态: 和成片不一样的地方;枚举来源: electron/shared/contracts/jianyingTypes.ts 的 JianyingDifferenceCode 联合' },
  { prefix: 'timelinePreview.jianying.failure', why: '动态: 没做成的原因;枚举来源: errorTaxonomyDomains.ts 的 jianying 域(JianyingFailureCode;cancelled 不出回执,busy 由按钮挡住)' },
]
