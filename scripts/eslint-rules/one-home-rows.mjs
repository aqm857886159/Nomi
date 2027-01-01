// 一行 = 一件事的一种「第二份」写法。id 是规则名和旧账键名，改名等于换一本账。
// owners 是主人文件（本身不查）；except 是看过、本来就该这么写的地方，值写为什么。
// 这一份是界面、模型、参考图、项目四块；其余在 one-home-rows-flow.mjs。
import {
  SLOT, MEDIA, URL_KEY, slotKey, mediaKey, call, named, identifiers, referenceKeyList, sizeGuess, imageAddress, DESIGN, any, WORKBENCH_CANVAS, MENU, MODEL, REFS, PROJECT, row, inOwnerToo,
} from './one-home-matchers.mjs'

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

]
