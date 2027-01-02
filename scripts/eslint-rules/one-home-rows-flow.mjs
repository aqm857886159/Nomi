// 规则行：真发、花钱、剪辑、分镜、这一镜、验证六块。写法说明见 one-home-rows.mjs。
import {
  call, identifiers, asksBoth, hardChinese, jobId, baseUrlCompare, any, WORKBENCH_CANVAS, FILM, DONE_EXCEPT, DONE_OWNERS, ABOUT_ARTIFACT, SEND, PRICE, FILMS, STORY, STATE, VERIFY, CONNECT, row, inOwnerToo,
} from './one-home-matchers.mjs'

export const FLOW_ROWS = [
  row('own-vendor-request', SEND, '绕开唯一的装配入口，自己拼请求自己发', ['electron/catalog/profileHttpRequest.ts', 'electron/vendor/vendorHttp.ts'], ['electron'],
    call('buildProfileHttpRequest|requestBinary|requestMultipart')),
  row('expand-params-again', SEND, '参数自己又展开一遍', 'electron/catalog/taskParams.ts', ['electron'], call('taskTemplateParams'),
    { 'electron/catalog/profileHttpRequest.ts': '唯一该展开的地方' }),
  row('fixed-params-again', SEND, '固定参数自己又盖一遍', 'electron/shared/modelArchetypes/modeParams.ts', ['src', 'electron'], [
    "CallExpression[callee.object.name='Object'][callee.property.name='entries'] MemberExpression[property.name='fixedParams'][object.name=/^(mode|declaration)$/]",
    "ObjectExpression > SpreadElement > MemberExpression[property.name='fixedParams'][object.name='declared']",
    "ObjectExpression:has(> SpreadElement > Identifier[name='params']) > SpreadElement > MemberExpression[property.name='fixedParams'][object.name='mode']",
  ]),
  row('reference-url-regex', SEND, '这串是不是参考图的地址各抄一份', 'electron/catalog/taskParamsReferences.ts', ['electron'], 'VariableDeclarator[id.name=/^REF(ERENCE)?_URL_RE$/]'),
  row('presend-hardcoded-chinese', SEND, '发之前拦下来的话写死中文（英文界面也冒中文）', 'electron/i18n.ts', ['electron/catalog'], hardChinese),
  row('own-job-id', SEND, '同一笔的编号自己又拼一遍', 'electron/productionRun/productionGenerationAuthorization.ts', ['electron'], jobId),
  inOwnerToo(row('no-mapping-fallback', SEND, '没写请求模板时的旧路（张数写死 1）', 'electron/catalog/profileHttpRequest.ts', ['electron'],
    identifiers(/^(sendNoMappingImageFallback|NO_MAPPING_FALLBACK_BODY)$/))),

  row('old-catalog-price', PRICE, '还在用旧的目录价，或把内置价丢掉', 'electron/shared/contracts/vendorPricePreview.ts', ['src', 'electron'],
    call('deriveShotPrice|resolveCatalogShotPrice|ledgerShotPriceOf'),
    { 'electron/shared/contracts/shotPricingRule.ts': '旧主人，最后一起删', 'electron/productionRun/shotPricing.ts': '旧主人，最后一起删', 'electron/productionRun/catalogPricingResolver.ts': '旧主人，最后一起删', 'electron/ai/onboarding/vendorPricePreview.ts': '主人自己' }),
  row('own-price-total', PRICE, '一批合计自己加，把「约」的那几张丢了', `${WORKBENCH_CANVAS}/spend/sendCostFormat.ts`, ['src', 'electron'], call('sumPricesByUnit'),
    { 'electron/shared/contracts/vendorPriceTotals.ts': '主人自己' }),
  row('credits-times-ten', PRICE, '积分和美元怎么换写死乘 10', 'electron/catalog/priceSnapshot.json', ['src', 'electron'],
    "BinaryExpression[operator='*'][right.value=10]:matches([left.name=/^(usd|reportedBalance)$/], [left.property.name=/^(usd|reportedBalance)$/])"),
  row('own-money-format', PRICE, '钱怎么印、印哪种钱自己写一套', `${WORKBENCH_CANVAS}/spend/sendCostFormat.ts`, ['src'], [
    "NewExpression[callee.object.name='Intl'][callee.property.name='NumberFormat']:has(Property[key.name='currency'])",
    call('publicEstimateCny|publicEstimateUsd'),
    'VariableDeclarator > ConditionalExpression.init > Identifier[name=/^publicEstimate(Cny|Usd)$/].consequent',
  ], { 'src/workbench/ai/v4/formatMoney.ts': '主人自己' }),
  row('read-charge-again', PRICE, '真扣了多少又写一个读法', 'electron/tasks/taskResultReading.ts', ['electron'], call('extractProviderCostActual'),
    { 'electron/vendor/cost.ts': '旧主人，最后一起删' }),

  row('own-framing', FILMS, '取景重抄、剪辑节点写死 object-contain、小窗丢画面尺寸', ['src/workbench/timeline/clipFraming.ts', 'src/workbench/preview/previewMediaFraming.ts'], FILM, [
    'FunctionDeclaration[id.name="readManifestFraming"]',
    "CallExpression[callee.property.name='min'][arguments.0.value=4][arguments.1.callee.property.name='max'][arguments.1.arguments.0.value=0.25]",
    "VariableDeclarator[id.name='pick'][init.test.left.name='fit'][init.test.right.value='cover']",
    "JSXAttribute[name.name='className'][value.value='block size-full object-contain']",
    "JSXAttribute[name.name='stageSize'][value.expression.raw='null']",
  ]),
  row('own-transition-rule', FILMS, '转场在导出端另判合法性、另写默认 15 帧', ['src/workbench/timeline/timelineVisualFeedback.ts', 'electron/shared/timeline/transitionTypes.ts'], ['electron/export/ffmpegFiltergraph.ts'], [
    "VariableDeclarator[id.name='DEFAULT_TRANSITION_FRAMES'][init.value=15]",
    'FunctionDeclaration[id.name="collectVisualTransitionGroups"]',
    "VariableDeclarator[id.name='overlayTrackIndices']:has(MemberExpression[object.name='basePlan'][property.name='canConcatSequentially'])",
  ]),
  row('own-clip-default-length', FILMS, '剪辑节点另写默认时长 4 秒 / 6 秒', [`${WORKBENCH_CANVAS}/model/buildClipFromGenerationNode.ts`, 'src/workbench/timeline/buildClipFromAssetRef.ts'],
    ['clipNodeDrop.ts', 'clipNodeModel.ts', 'ClipNode.tsx'].map((file) => `${WORKBENCH_CANVAS}/nodes/${file}`), [
      ':matches(AssignmentPattern, VariableDeclarator)[id.name="imageSeconds"][init.value=4]',
      "AssignmentPattern[left.name='imageSeconds'][right.value=4]",
      "LogicalExpression[operator='||'][left.callee.name='readVideoDurationSeconds'][right.value=6]",
      'ConditionalExpression[consequent.value=4]',
      "CallExpression[callee.name='clipNodeSourceFromGenerationNode'][arguments.1.value=6]",
      'ConditionalExpression[alternate.value=6]',
    ]),
  row('own-frame-rounding', FILMS, '素材可用帧数取整分叉', 'src/workbench/timeline/timelineMath.ts', ['src/workbench/preview/usePreviewBgmPlayback.ts', 'electron/export/jianying/jianyingSpec.ts'], [
    "CallExpression[callee.property.name='floor'][arguments.0.test.name='cut'][arguments.0.consequent.name='pictureSeconds']",
    "CallExpression[callee.property.name='round'][arguments.0.left.object.name='entry'][arguments.0.left.property.name='seconds']",
  ], { 'electron/export/jianying/jianyingSpec.ts': '剪映裁切上限只能向下取整' }),
  row('own-total-frames', FILMS, '片尾总时长自己算', 'src/workbench/timeline/timelineMath.ts', ['src', 'electron'], [
    "CallExpression[callee.property.name='reduce'][arguments.0.body.callee.property.name='max'][arguments.0.body.arguments.1.property.name='endFrame']",
    "Property[key.name='totalFrames'][value.callee.name='lastEndOf'][value.arguments.0.callee.name='itemsOf']",
  ], { 'src/workbench/timeline/kernel/timelineGeometry.ts': 'lastEndOf 的定义' }),
  row('own-db-gain', FILMS, '音频分贝换算自己写', 'src/workbench/timeline/clipAudio.ts', ['src', 'electron'],
    "BinaryExpression[operator='**'][left.value=10][right.left.property.name='gainDb']"),
  row('preview-frame-fork', FILMS, '预览末帧、首镜封面、多层透明口径分叉', ['src/workbench/preview/previewVideoStagePlan.ts', 'src/workbench/timeline/clipFraming.ts'], ['src', 'electron'], [
    "CallExpression[callee.name='resolveActiveClipsAtFrame'][arguments.0.name='timeline'][arguments.1.name='playheadFrame']",
    "CallExpression[callee.name='resolveClipFraming'] > ObjectExpression.arguments[properties.length=1]:has(MemberExpression[object.name='firstReadyShot'][property.name='mediaType'])",
    "VariableDeclarator[id.name='clear'][init.right.value=true][init.left.property.name='over']",
    "Property[key.name='over'][value.operator='!=='][value.left.name='track'][value.right.name='main']",
  ], { 'electron/shared/timeline/transitionRules.ts': '主人自己' }),
  row('swap-version-fork', FILMS, '换版时人手和助手两个入口各写各的', ['src/workbench/timeline/kernel/timelineOperationRules.ts', 'src/workbench/timeline/clipFraming.ts'],
    ['src/workbench/timeline', 'src/workbench/adoption', `${WORKBENCH_CANVAS}/model`], [
      "VariableDeclarator[init.name='operation']:has(Property[key.name='sourceStartFrame'] > AssignmentPattern):has(Property[key.name='clipId'])",
      "Property[key.name='insert'][value.object.name='placement'][value.property.name='insert']",
      "CallExpression[callee.name='keepFilled'][arguments.0.callee.object.name='clips']",
      "ObjectPattern > Property[key.name='thumbnailUrl'][value.name='_oldPoster']",
    ]),

  row('number-for-unboarded', STORY, '没进分镜的也写「镜 0N」', 'electron/shared/canvas/storyboardShotLabel.ts', ['src', 'electron'],
    "Property[key.name='number'][value.object.name='node'][value.property.name='shotIndex']"),
  row('canvas-number-as-order', STORY, '拿画布号当先后（分镜里换了顺序它不跟着变）', 'electron/shared/canvas/shotOrder.ts', ['src', 'electron'], [
    "LogicalExpression[operator='??']:matches([left.property.name=/^[sS]hotIndex$/], [left.expression.property.name=/^[sS]hotIndex$/], [left.name=/^[sS]hotIndex$/]):matches([right.object.name='Number'], [right.name='Infinity'], [right.value=0])",
    "ConditionalExpression[consequent.property.name='shotIndex']:has(CallExpression.test[callee.name='isValidShotIndex'], LogicalExpression.test > CallExpression[callee.name='isValidShotIndex'])",
    "LogicalExpression[operator='??'][right.raw='null'] > ChainExpression.left > MemberExpression[property.name='shotIndex'][object.callee.property.name='get']",
    "LogicalExpression[operator='??'][right.raw='null'] > ChainExpression.left > MemberExpression[property.name='shotIndex'][object.name='identity']",
  ], any({ 'shotNumbering.ts': '发号的主人', 'remadeShots.ts': '重制参考片那张表，先后本来由它定' })),
  row('own-shot-label', STORY, '「镜 03」这行字自己拼', ['src/workbench/generation/list/storyboardLabels.ts', 'electron/shared/canvas/storyboardShotLabel.ts'], ['src', 'electron'], [
    'Literal[value=/(generationList\\.shot(Scoped)?|batch\\.shotNo)$/]',
    'TemplateElement[tail=false][value.raw=/镜 $/]',
  ], any({ 'canvasReadShotTable.ts': '参考片那张表的行号' })),
  row('stale-saved-name', STORY, '把当初存下的旧名字直接交出去', 'src/workbench/generation/list/storyboardLabels.ts', ['src/workbench'], [
    "Property[key.name='label'][value.object.name='clip'][value.property.name='label']",
    "LogicalExpression[operator='||'][left.object.name='clip'][left.property.name='label']",
    "TemplateLiteral:has(> TemplateElement[value.raw=/\\($/]) > MemberExpression[object.name='clip'][property.name='label']",
    "CallExpression[callee.name='displayTitle'][arguments.1.name='id']:matches([arguments.0.object.name='clip'][arguments.0.property.name='label'], [arguments.0.object.name='node'][arguments.0.property.name='title'])",
  ], { '**/director/**': '导演台自己的片段', ...any({ 'timelinePlanSummary.ts': '调用的人会把名字传进来' }) }),
  row('own-untitled-card-name', STORY, '没起名的卡叫什么各写各的', 'src/workbench/generation/list/nodeFallbackName.ts', ['src/workbench'], [
    'Literal[value=/^(nodePointer|generationList)\\.untitled$/]',
    "LogicalExpression[operator='||'][left.object.name='node'][left.property.name='title']:matches([right.object.name='node'][right.property.name=/^(id|kind)$/], [right.object.name='result'][right.property.name='type'])",
  ], any({ 'GenerationListDetail.tsx': '组的名字', 'GenerationListSectionHeader.tsx': '组的名字' })),

  row('shot-busy-again', STATE, '这一镜忙不忙自己问（排队和在跑）',
    [`${WORKBENCH_CANVAS}/components/canvasProductionScope.ts`, 'src/workbench/observability/generationFeedback.ts', `${WORKBENCH_CANVAS}/store/nodeRunOutcome.ts`, 'electron/shared/productionShotPhase.ts',
      `${WORKBENCH_CANVAS}/store/runRecordHelpers.ts`, `${WORKBENCH_CANVAS}/runner/generationQueueStore.ts`],
    ['src', 'electron'], asksBoth('queued', 'running'),
    any(Object.fromEntries(['customCallDispatch.ts', 'useGenerationFeedback.ts', 'generationScopeFacts.ts', 'canvasSnapshotNormalizer.ts', 'comfyuiProgressBridge.ts', 'taskCancelRoute.ts', 'sampleFacts.ts', 'regionEditRuns.ts', 'localImageOpPhase.ts', 'storyboardNodeBinding.ts', 'perfScene.ts', 'generationReceiptFacts.ts', 'buildClipFromGenerationNode.ts', 'useNodeImageEditing.ts', 'NodeStageSurface.tsx', 'generationRunController.ts', 'generationPromptChange.ts', 'taskCenterEntries.ts', 'taskCenterHelpers.ts', 'productionGenerationMaterialization.ts', 'productionRunRuntimeEnvelope.ts', 'comfyCandidateTest.ts', 'responseParsing.ts'].map((file) => [file, '问的是另一件事，12-31 逐处看过'])))),
  row('job-done-again', STATE, '这笔出好了没有自己列一遍', DONE_OWNERS, ['src', 'electron'], asksBoth('ready', 'adopted', (text) => !ABOUT_ARTIFACT.test(text)), DONE_EXCEPT),
  row('artifact-done-again', STATE, '这张成品算好没有自己列一遍', DONE_OWNERS, ['src', 'electron'], asksBoth('ready', 'adopted', (text) => ABOUT_ARTIFACT.test(text)), DONE_EXCEPT),

  row('hand-written-gate-list', VERIFY, '决定「推送前跑哪些」的手写名单', 'scripts/run-gates-contracts.mjs', ['scripts'],
    'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^(GATE_INPUTS|PRE_PUSH_ALIASES|PARTIAL_LOCAL|CI_ONLY|PRE_PUSH_GATES|SCAN_TESTS|SCAN_GUARDS|SCAN_GUARD_CI_ONLY|NOT_SOURCE_SCANS|SLOW_TEST_FILES)$/]',
    { 'scripts/eslint-rules/**': '规则自己' }),
  row('dead-criteria', VERIFY, '该删的判据还留着', 'scripts/run-gates-contracts.mjs', ['scripts'],
    'ExportNamedDeclaration > FunctionDeclaration[id.name=/^(checkSelfWrittenLine|evaluateOwnership|collectDefinitions|evaluateDoorPolicy|collectDoors|evaluateHistory|evaluateExceptionDeadlines)$/]'),

  row('own-base-url-compare', CONNECT, '是不是同一个连接地址自己比（原样 / 去尾斜杠 / origin / 主机名）', 'electron/shared/builtinVendorIdentity.ts', ['src', 'electron'],
    baseUrlCompare,
    any({
      'comfyuiProgressSocket.ts': '同一个字符串做键，比的是自己',
      'builtinVendorSeeds.ts': '内置种子含 local:// 非 http 地址',
      'localTextEndpoints.ts': '本机探测候选地址精确对照',
      'credentialBinding.ts': '凭据去向安全底线',
      'submitDeclaration.ts': '凭据去向安全底线',
      'customCallRunner.ts': '脚本恢复来源安全底线',
      'paidSubmissionReceipt.ts': '付费回执来源安全底线',
      'acceptedTaskResult.ts': '任务回执来源安全底线',
      'apimartGenerationProvider.ts': '凭据去向与出站同源安全底线',
    })),
  row('own-media-type-match', CONNECT, '声明的媒体类型和魔数认出来的算不算一样，自己另写例外', 'electron/assets/mediaTypes.ts', ['electron'], [
    "BinaryExpression[operator=/^[!=]==$/][left.name=/^(declaredType|detectedType)$/][right.value=/^(audio|video)\\//]",
    "BinaryExpression[operator=/^[!=]==$/][right.name=/^(declaredType|detectedType)$/][left.value=/^(audio|video)\\//]",
  ]),
]
