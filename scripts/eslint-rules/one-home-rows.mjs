// 一行 = 一件事的一种「第二份」写法。id 是规则名和旧账键名，改名等于换一本账。
// owners 是主人文件（本身不查）；except 是看过、本来就该这么写的地方，值写为什么。

const SLOT = '/^(first_frame|last_frame|image_ref|video_ref|audio_ref|source_video|character_ref)$/'
const MEDIA = '/^(image|video|audio)$/'
const URL_KEY = '/^[A-Za-z_]*([uU]rls?|URLs?)$/'
const REF_KEY = /^(first_?[fF]rame(_u|U)rl|last_?[fF]rame(_u|U)rl|reference_?[iI]mages?((_u|U)rls?)?|image_urls?|imageUrls?|reference_?[vV]ideos?((_u|U)rls?)?|reference_?[aA]udios?((_u|U)rls?)?)$/
const slotKey = `:matches([key.name=${SLOT}], [key.value=${SLOT}])`
const mediaKey = `:matches([key.name=${MEDIA}], [key.value=${MEDIA}])`
const call = (names) => `CallExpression[callee.name=/^(${names})$/]`
const named = (names) => `:matches(FunctionDeclaration[id.name=/^(${names})$/], VariableDeclarator[id.name=/^(${names})$/])`

const bare = (node) => node && ['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type) ? bare(node.expression) : node
const propertyName = (node) => { const it = bare(node); return it?.type === 'MemberExpression' && !it.computed ? it.property.name : '' }
const NUMERIC = (node) => node?.type === 'Literal' && typeof node.value === 'number'

/** 同一个名字在 import / export 里会以两个节点出现在同一处，只算一次。 */
const identifiers = (names) => (context, message) => {
  const seen = new Set()
  return {
    Identifier(node) {
      if (!names.test(node.name) || seen.has(node.range[0])) return
      seen.add(node.range[0])
      context.report({ node, message })
    },
  }
}

/** 一串写死的名字里出现两个以上参考图键 = 自己列了一份。 */
const referenceKeyList = (context, message) => {
  const check = (node, items) => {
    if (items.filter((item) => typeof item?.value === 'string' && REF_KEY.test(item.value)).length >= 2) context.report({ node, message })
  }
  return { ArrayExpression: (node) => check(node, node.elements), CallExpression: (node) => check(node, node.arguments) }
}

/** 同一个「或 / 与」里同时问到这两个状态 = 自己判了一遍。 */
const asksBoth = (first, second, keep = () => true) => (context, message) => {
  const compared = (node, into) => {
    const it = bare(node)
    if (it?.type === 'LogicalExpression') { compared(it.left, into); compared(it.right, into) }
    else if (it?.type === 'UnaryExpression') compared(it.argument, into)
    else if (it?.type === 'BinaryExpression' && /^[!=]==?$/.test(it.operator)) {
      for (const side of [it.left, it.right]) if (typeof side.value === 'string') into.push([side.value, it])
    }
    return into
  }
  const report = (node) => { if (keep(context.sourceCode.getText(node))) context.report({ node, message }) }
  return {
    LogicalExpression(node) {
      if (node.parent.type === 'LogicalExpression' || node.parent.type === 'UnaryExpression') return
      const found = compared(node, [])
      if (found.some(([value]) => value === first) && found.some(([value]) => value === second)) report(node)
    },
    ArrayExpression(node) {
      const values = node.elements.map((item) => item?.value)
      if (values.length === 2 && values.includes(first) && values.includes(second)) report(node)
    },
  }
}

const sizeGuess = (context, message) => ({
  LogicalExpression(node) {
    const left = bare(node.left)
    if (node.operator === '&&' || !NUMERIC(node.right) || node.right.value < 100 || node.right.value > 999) return
    if (!/^(width|height)$/.test(propertyName(left))) return
    const owner = bare(left.object)
    if ((owner.name ?? propertyName(owner)) === 'size') context.report({ node, message })
  },
})

const HAN = /[\u4e00-\u9fff]/
const hasHan = (node) => {
  if (!node || typeof node.type !== 'string') return false
  if (node.type === 'Literal') return typeof node.value === 'string' && HAN.test(node.value)
  if (node.type === 'TemplateElement') return HAN.test(node.value.raw)
  return Object.entries(node).some(([key, value]) => key !== 'parent' && [value].flat().some((item) => item && typeof item === 'object' && hasHan(item)))
}
const hardChinese = (context, message) => {
  const check = (node) => { if (hasHan(node)) context.report({ node, message }) }
  return {
    'NewExpression[callee.name="PreSendError"]': check,
    'VariableDeclarator[id.name=/^missing(Reference|File)$/]': check,
    'CallExpression[callee.name="tagNomiError"][arguments.0.value="asset-invalid"]': check,
  }
}

const jobId = (context, message) => ({
  TemplateLiteral(node) {
    const parts = node.quasis.map((quasi) => quasi.value.raw)
    if (/^generation:$/.test(parts[0]) && parts[1] === ':' && parts[2] === ':' && parts[3]?.startsWith(':attempt-')) context.report({ node, message })
  },
})

const imageAddress = (context, message) => ({
  Literal(node) {
    if (node.regex && /^\^\(\??:?https\?:.{0,20}nomi-local/.test(node.regex.pattern)) context.report({ node, message })
  },
})

const DESIGN = { 'src/design/**': '主人自己' }
const any = (files) => Object.fromEntries(Object.entries(files).map(([file, why]) => [file.includes('/') ? file : `**/${file}`, why]))
const WORKBENCH_CANVAS = 'src/workbench/generationCanvas'
const FILM = ['src/workbench/timeline', 'src/workbench/preview', `${WORKBENCH_CANVAS}/nodes/ClipNodePreview.tsx`, 'electron/export']
const DONE_EXCEPT = any({ 'productionShotPhase.ts': '主人自己', 'decideShotClaim.ts': '每种状态都列全了，少一种编译不过', 'productionRunE2eFixture.ts': '走查用的固定件' })
const DONE_OWNERS = ['electron/shared/productionShotPhase.ts']
const ABOUT_ARTIFACT = /artifact\.|candidate\.status|value\.status/

const MENU = '卡片菜单放哪'
const MODEL = '模型能选什么'
const REFS = '放上去的参考图'
const PROJECT = '项目的存和读'
const SEND = '真发给供应商的是什么'
const PRICE = '花多少钱'
const FILMS = '剪辑'
const STORY = '分镜和剧本'
const STATE = '这一镜跑到哪了'
const VERIFY = '我们自己怎么验'
const row = (id, block, name, owners, files, check, except) => ({ id, block, name, owners: [owners].flat(), files, except, ...(typeof check === 'function' ? { create: check } : { selectors: [check].flat() }) })
const inOwnerToo = (it, ...extra) => { if (extra.length) throw new Error(`one-home/${it.id} 后面的行被括号吞掉了`); return { ...it, checkOwner: true } }

export const ROWS = [
  row('own-menu', MENU, '自己写的菜单（一列动作，没走共用的那个菜单）', 'src/design/menu.tsx', ['src'],
    "JSXAttribute[name.name='role'][value.value='menu']", { ...DESIGN, ...any({ 'ShellHelpMenu.tsx': '已经放在共用浮层里，这只是里面的一组动作' }) }),
  row('own-dropdown', MENU, '自己写的下拉（离按钮 6 像素写死，不会避开窗口边）', 'src/design/AnchoredPopover.tsx', ['src'],
    ['Literal[value=/(top|bottom)-\\[calc\\(100%\\+6px\\)\\].*(z-\\[|rounded-nomi border)/]', 'TemplateElement[value.raw=/(top|bottom)-\\[calc\\(100%\\+6px\\)\\].*(z-\\[|rounded-nomi border)/]'],
    { ...DESIGN, ...any({ 'NodeFloatingToolbar*': '卡片上的工具条', 'NodeVersionCards*': '贴着卡片的角标', 'ImageCropGridActionBar*': '裁剪框的动作条', 'NodeLabelRow*': '卡片标题' }) }),
  row('window-size-placement', MENU, '自己拿窗口宽高算浮层放哪', 'src/design/anchoredPopoverPlacement.ts', ['src'],
    ":not(BinaryExpression[operator='/'][left.object.name='window'][right.object.name='window']) > MemberExpression[object.name='window'][property.name=/^inner(Width|Height)$/]",
    { ...DESIGN, ...any({ 'toastRightOffset.ts': '右侧面板占多宽', 'useResizableFloatingWindow.ts': '量的是自己', 'AssistantPane.tsx': '面板最宽多少', 'workbenchStore.ts': '面板最宽多少' }) }),
  row('fixed-float', MENU, '自己写死屏幕坐标把浮层钉上去', 'src/design/AnchoredPopover.tsx', ['src'],
    ["JSXAttribute[name.name='className'] > Literal[value=/^fixed z-\\[/]"], DESIGN),
  row('own-outside-dismiss', MENU, '自己听「点了外面」来收起', 'src/design/overlayLayers.ts', ['src'],
    "CallExpression[callee.property.name='addEventListener'][arguments.0.value='pointerdown'][arguments.1.name=/^(handlePointerDown|onPointerDown|onDown|closeContextMenu|closeMenus)$/]",
    { ...DESIGN, ...any({ 'CanvasPickModeLayer.tsx': '点选模式本身就在收点击', 'useSelectionComposerPan.ts': '拖动画布', 'shortcutSurface.ts': '记住刚点了哪里', 'useViewportPicking.ts': '三维里点选', 'BrowserAssetOverlayApp.tsx': '透明窗口要不要收鼠标' }) }),
  row('menu-anchor-rect', MENU, '共用菜单还在用旧写法（自己量按钮位置再传进去）', 'src/design/menu.tsx', ['src'],
    "JSXOpeningElement:not(:has(> JSXAttribute[name.name='align'])) > JSXAttribute[name.name='anchorRect'][value.expression.name=/^(rect|menuAnchor|anchor|anchorRect)$/]",
    { ...DESIGN, ...any({ 'TimelineTransitionPicker.tsx': '贴着时间轴接缝，没有按钮可贴' }) }),
  row('raw-floating-ui', MENU, '绕开共用浮层、直接用底层定位库', 'src/design/AnchoredPopover.tsx', ['src'],
    'ImportDeclaration[source.value=/^@floating-ui/][specifiers.length>0]', DESIGN),
  row('card-size-guess', MENU, '卡片占多大还在自己猜', `${WORKBENCH_CANVAS}/nodes/nodeSizing.ts`, ['src/workbench'], sizeGuess,
    { '**/director/**': '三维场景', ...any({ 'NodeVideoClipPanel.tsx': '剪裁面板自己多宽' }) }),
  inOwnerToo(row('card-size-old-ruler', MENU, '卡片占多大还用旧尺子「名义尺寸 + 64」', `${WORKBENCH_CANVAS}/store/resolveInsertionPosition.ts`, ['src'],
    call('getGenerationNodeFootprintSize'), any({ 'generationNodeKinds.ts': '定义本身' }))),
  row('own-card-layout', MENU, '一批卡怎么排开各写一份', `${WORKBENCH_CANVAS}/adapters/assetImportAdapter.ts`, ['src/workbench'],
    named('layoutColumns|layoutBrowserAssetDropPositions')),

  row('aspect-key-list', MODEL, '自己列一份「画幅叫什么键」', 'electron/shared/aspectRatioValue.ts', ['src', 'electron'], [
    "ArrayExpression:has(> Literal[value='aspect_ratio']):has(> Literal[value=/^(size|ratio|aspectRatio)$/])",
    "BinaryExpression[operator='==='][left.property.name='key'][right.value='aspect_ratio']",
    'VariableDeclarator[id.name=/SHAPE_KEYS$/] > ArrayExpression',
    "Property[key.name='key'] > TSAsExpression > Literal[value='aspect_ratio']",
  ], { 'electron/catalog/**': '供应商那边的写法', 'electron/shared/videoCapabilities/**': '档案', ...any({ 'archetypeMeta.ts': '老项目存的旧键', 'videoAspectSeed.ts': '默认画幅的主人', 'parameterControlModel.ts': '读供应商目录里的旧写法' }) }),
  row('duration-key-list', MODEL, '自己列一份「时长叫什么键」', ['electron/shared/videoCapabilities/paramValue.ts', `${WORKBENCH_CANVAS}/nodes/controls/parameterControlModel.ts`], ['src', 'electron'], [
    "LogicalExpression[operator='||'][left.left.property.name='key'][left.right.value=/^duration(Seconds)?$/][right.left.property.name='key'][right.right.value=/^duration(Seconds)?$/]",
    "LogicalExpression[operator='||'][left.left.property.name='key'][left.right.value=/^duration(Seconds)?$/][right.right.value=/^duration(Seconds)?$/]",
    "LogicalExpression[operator='??'][left.property.name='durationSeconds'][right.property.name='duration']",
  ], { 'electron/catalog/**': '供应商那边的写法' }),
  row('model-line-label', MODEL, '模型那一行的名字和供应商自己拼', 'src/workbench/common/useDedupedModelSelect.ts', ['src'], [
    "TemplateLiteral:has(> TemplateElement[value.raw=' · ']):has(Identifier[name=/vendorName/])",
    "ObjectExpression:has(Property[key.name='value'] MemberExpression[property.name='vendor']):has(Property[key.name='label'][value.property.name='label'])",
  ]),
  row('own-default-model', MODEL, '默认用哪个模型：拿设置里存的那个自己去列表里找', 'electron/capabilityCore/generationDefaultModelResolver.ts', ['src'], [
    "VariableDeclarator > MemberExpression.init[computed=true][object.name='defaults'][property.name='kind']",
    "VariableDeclarator > MemberExpression.init[computed=true][object.name='defaults'][property.callee.name='mediaKindForTaskKind']",
    "VariableDeclarator > MemberExpression.init[object.callee.name='getGenerationModelDefaults'][property.name=/^(image|video)$/]",
  ]),
  row('own-params-policy', MODEL, '换了模型或做法，参数怎么留由调用方自己挑', 'electron/shared/videoCapabilities/resolveModelParams.ts', ['src', 'electron'], [
    "Property[key.name='policy'] > ObjectExpression > Property[key.name='author'][value.type='Literal']",
    "Property[key.name='policy'] > ObjectExpression > SpreadElement[argument.name=/^DETERMINISTIC/]",
  ]),

  row('reference-layout-again', REFS, '发出去的那边又把参考图摆了一遍', `${WORKBENCH_CANVAS}/runner/referenceSlots.ts`, ['src', 'electron'],
    named('edgeListForArraySlotAccept|sentValueForSingleSlot|filledValueForSingleSlot|uploadPlacementForMode|mergeOrderedReferenceImageUrls|orderedSentMediaReferenceUrls|targetRelaysVideoToFirstFrame')),
  row('slot-media-table', REFS, '哪种格子收图、收视频、收声音自己抄一张', 'electron/shared/modelArchetypes/anchorPolicy.ts', ['src', 'electron'], [
    `Property${slotKey} > Literal.value[value=${MEDIA}]`,
    `Property${slotKey} > ArrayExpression.value > Literal:first-child[value=${MEDIA}]`,
    `Property${mediaKey} > Literal.value[value=${SLOT}]`,
    `Property${slotKey} > ObjectExpression.value > Property[key.name='accept'] > Literal.value[value=${MEDIA}]`,
  ]),
  row('slot-kind-list', REFS, '哪些格子算图、哪些能放好几张自己列一份', 'electron/shared/modelArchetypes/anchorPolicy.ts', ['src', 'electron'],
    `:not(Property) > ArrayExpression[elements.length>1]:not(:has(> Literal:not([value=${SLOT}]))) > Literal:first-child[value=${SLOT}]`,
    { 'electron/shared/videoCapabilities/**': '档案', ...any({ 'referenceReachability.ts': '带先后顺序', 'crossFieldConstraints.ts': '一个模型自己的约束', 'agnesVideoContract.ts': '一家供应商自己的写法', 'metasoRequestTransforms.ts': '一家供应商自己的写法', 'canvasRead.ts': '给助手看的连线种类', 'directorWrite.ts': '导演台写进哪几种', 'videoAspectSeed.ts': '默认画幅看哪几格', 'headlessReferences.ts': '先放哪一格的顺序', 'frameReferenceMode.ts': '首尾帧换参考的顺序' }) }),
  row('slot-wire-key-table', REFS, '哪种格子发出去叫什么键自己抄一张', 'electron/shared/generationLowering/slotInputKeys.ts', ['src', 'electron'], [
    `Property${slotKey} > Literal.value[value=${URL_KEY}]`,
    `Property${slotKey} > ArrayExpression.value > Literal:first-child[value=${URL_KEY}]`,
    `Property${slotKey} > ObjectExpression.value:has(Literal[value=${URL_KEY}])`,
    'VariableDeclarator[id.name=/^STANDARD(_LIST_KEY)?$/]',
    'FunctionDeclaration[id.name="referencesViewFromParams"]',
  ], { 'electron/shared/videoCapabilities/**': '档案', 'electron/shared/modelArchetypes/**': '档案和声明表' }),
  row('reference-key-list', REFS, '哪些键算参考图自己列一份', 'electron/shared/modelArchetypes/referenceKeys.ts', ['src', 'electron'], referenceKeyList,
    any({ 'vendorPriceRequest.ts': '归价钱那块', 'apimartGenerationProjection.ts': '数的是一家供应商发出去的请求', 'dreaminaCodec.ts': '认的是成品', 'metasoRequestTransforms.ts': '一家供应商自己的写法', 'minimaxContentCodec.ts': '一家供应商自己的写法', 'runwayImage.ts': '一家供应商自己的写法', 'referenceReachability.ts': '模板里的单张图位', 'canvasReferenceList.ts': '读旧项目', 'comfyuiWorkflowBindingNormalize.ts': '工作流里不许重名的键' })),
  row('own-image-address-check', REFS, '一串字是不是图片地址自己认一遍', 'electron/catalog/multipartOperation.ts', ['src', 'electron'], imageAddress,
    { 'electron/tasks/**': '认的是出好的成品地址' }),
  row('dead-has-image', REFS, '没有用的判断：放没放图不影响选哪个模型', `${WORKBENCH_CANVAS}/runner/referenceSlots.ts`, ['src'],
    identifiers(/^(nodeHasImageReference|hasImageReference)$/)),
  row('own-reference-url-walk', REFS, '从请求里把参考图地址找出来自己走一遍', 'electron/catalog/outboundReferenceUrl.ts', ['electron'],
    named('collectProviderUrls|resolvedReferenceUrls|collectStrings|referenceValueStrings|referenceUrlCount|referenceUrlsIn|carriedReferences'),
    any({ 'assetValueScheme.ts': '认地址种类', 'responseParsing.ts': '认的是成品' })),

  inOwnerToo(row('find-project-root', PROJECT, '这个项目在哪个文件夹，自己读整份项目去找', 'electron/projects/repository.ts', ['electron'], [
    "MemberExpression[property.name='lastKnownRootPath']:has(CallExpression[callee.name=/^readProject(Async)?$/])",
    "CallExpression[callee.property.name='find']:matches([callee.object.callee.name='listRecentWorkspaces'], [callee.object.callee.property.name='listRecentWorkspaces'])",
  ])),
  inOwnerToo(row('root-plus-sep', PROJECT, '在不在这个目录里，自己拼「根目录 + 斜杠」去比（盘根会比错）', 'electron/jsonFile.ts', ['electron'], [
    "CallExpression[callee.property.name='startsWith'] > TemplateLiteral.arguments[quasis.0.value.raw='']:has(> MemberExpression[object.name='path'][property.name='sep'])",
    "CallExpression[callee.property.name='startsWith'] > BinaryExpression.arguments[right.object.name='path'][right.property.name='sep']:not([left.value='..'])",
    "VariableDeclarator[id.name='rootWithSep'] > TemplateLiteral.init",
  ])),
  inOwnerToo(row('same-folder-by-relative', PROJECT, '是不是同一个文件夹，只比相对路径', 'electron/workspace/workspaceRepository.ts', ['electron/workspace'],
    "BinaryExpression[operator='==='][right.value=''][left.callee.object.name='path'][left.callee.property.name='relative']")),
  row('untitled-project-name', PROJECT, '没起名的项目叫什么，写死英文或按文件名清洗', 'electron/shared/projectNaming.ts', ['electron'], [
    'Literal[value=/^Untitled (Project|Workspace)$/]',
    "CallExpression[callee.name='sanitizeName'][arguments.0.object.name='raw'][arguments.0.property.name='name']",
  ]),
  row('own-atomic-write', PROJECT, '写文件自己先写临时再换名（断电会剩半截）', 'electron/jsonFile.ts', ['electron'], [
    'VariableDeclarator[id.name=/^(temporary|tempPath|temporaryMeta)$/]:has(TemplateElement[value.raw=/\\.(tmp|meta)$/])',
    'VariableDeclarator[id.name=/^(temporary|tempPath|temporaryMeta)$/]:has(Literal[value=/\\.(tmp|meta)$/])',
  ]),
  row('project-address-bypass', PROJECT, '项目列表、项目文件的地址绕开主人', ['src/workbench/project/projectRepository.ts', 'electron/workspace/workspacePaths.ts'], ['src', 'electron'], [
    "CallExpression[callee.property.name='listAsync'][callee.object.property.name='projects']",
    "CallExpression[callee.object.name='path'][callee.property.name='join']:has(> Literal[value='.nomi']):has(> :matches(Identifier[name='PROJECT_FILE'], Literal[value='project.json']))",
  ]),
  row('shot-backfill-again', PROJECT, '老项目打开一次，补号连跑几遍', 'src/workbench/project/projectRepository.ts', ['src/workbench/project'], call('backfillShotIndexes')),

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
]
