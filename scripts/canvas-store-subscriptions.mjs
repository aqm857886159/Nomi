// 画布 store 的「整表订阅」名单：只减不增（10-16 P-canvas，方向检查 docs/engineering/direction-checks/2026-10-16-canvas-shell-subscriptions.md）。
//
// 整表订阅 = 组件里 `useGenerationCanvasStore((s) => s.nodes)` / `s.edges`：画布上任何一张卡写一次（生成进度、拖完落位置、改标题），
// 订阅它的组件就整个重渲。React Flow 官方性能指南点名的头号反模式（https://reactflow.dev/learn/advanced-use/performance
// 「Avoid accessing nodes in components」）；该用的是按 id 的选择器（store/canvasNodeGenerationIndex.ts）、位置无关的稳定投影
// （store/canvasNodeProjection.ts）、只取一个标量的选择器，或在事件回调里 `useGenerationCanvasStore.getState()`。
//
// 两道门共用这一份名单：
// - eslint.config.mjs 的 no-restricted-syntax：名单外的文件写出整表订阅，lint 当场红（ESLint 自带能力，不自写扫描器）；
// - scripts/canvas-store-subscriptions.test.mjs：名单内每个文件的处数必须**等于**这里记的数——多了红（只减不增），
//   少了也红（改完记得把数降下来 / 把文件从名单删掉，名单不留虚数）。
//
// 只收 nodes / edges 两张表。选区 `selectedNodeIds` 不是表（几个 id），由真正画选区的组件订阅是对的；
// 画布壳不许订阅选区另有一条规则（SHELL_SELECTION_SELECTORS，覆盖壳及壳直接调用的 reactFlow 钩子）。

export const CANVAS_SHELL_FILE = 'src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx'

/** 画布壳及其直接调用的 reactFlow 钩子：任何一处订阅 selectedNodeIds 都会让整个画布壳重渲。 */
export const CANVAS_SHELL_FILES = Object.freeze([
  CANVAS_SHELL_FILE,
  'src/workbench/generationCanvas/reactFlow/useCanvasArrivalHint.ts',
  'src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.ts',
  'src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowMenus.ts',
  'src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowPointer.ts',
  'src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.ts',
  'src/workbench/generationCanvas/reactFlow/useStableCategoryNodes.ts',
  'src/workbench/generationCanvas/reactFlow/useReactFlowViewportAnimation.ts',
  'src/workbench/generationCanvas/reactFlow/useCanvasPastePlacement.ts',
])

/** 文件 → 允许的整表订阅处数（2026-10-16 普查冻结；只许往下改）。 */
export const WHOLE_TABLE_SUBSCRIPTION_BASELINE = Object.freeze({
  // 设计实验室：样张页，不上生产画布。
  'src/devlab/designLab/canvasHandles/canvasHandlesLabKit.tsx': 1,
  'src/devlab/designLab/nodeQuickActions/nodeQuickActionsLabKit.tsx': 1,
  'src/devlab/designLab/versionCards/versionCardsFlowLabKit.tsx': 1,
  'src/devlab/designLab/versionCards/versionCardsLabKit.tsx': 1,
  // 画布壳：投影链的源头，nodes / edges 两处是它本职（卡片按 id 自取数据之前，见方向检查第 6 节）。
  [CANVAS_SHELL_FILE]: 2,
})

const WHOLE_TABLE_MESSAGE = '别整表订阅画布 nodes / edges：任何一张卡写一次，这个组件就整个重渲。用按 id 的选择器（canvasNodeGenerationIndex）、位置无关的稳定投影（canvasNodeProjection）、只取一个标量的选择器，或在回调里 useGenerationCanvasStore.getState()。存量名单在 scripts/canvas-store-subscriptions.mjs，只减不增。'

// 按语法树认「选择器的结果就是整张表」，不按字面写法认（V-1211：块体 return、解构参数、方括号取值三种等价写法曾同时绕过）。
// 选择器 = 传给 useGenerationCanvasStore（或其内层 useShallow）的箭头函数 / 函数表达式；它的「结果位置」= 表达式体，或函数体里任一 return 的值；
// 结果位置上出现下面任一形状就算整表订阅：
//   - 取 nodes / edges 成员：`s.nodes`、`s['edges']`，外面可以再包 `as` / `!` / `??` / `||` / 三元的两支；
//   - 解构参数里取了 nodes / edges，结果位置是个裸标识符：`({ nodes }) => nodes`、`({ edges: e }) => { return e }`。
// 认不出的：把选择器先存成具名函数再传进来（`useGenerationCanvasStore(selectX)`），语法树看不到函数体——这种写法今天只用于
// 已登记的稳定投影 / 按 id 索引（selectStableCanvasNodes、selectCanvasNodeById 一类），写新的具名整表选择器要过评审，记在方向检查残余风险里。
const TABLE = '/^(nodes|edges)$/'
const SELECTOR_FNS = [
  "CallExpression[callee.name='useGenerationCanvasStore'] > :matches(ArrowFunctionExpression, FunctionExpression).arguments:first-child",
  "CallExpression[callee.name='useGenerationCanvasStore'] > CallExpression.arguments:first-child[callee.name='useShallow'] > :matches(ArrowFunctionExpression, FunctionExpression).arguments:first-child",
]
const TABLE_MEMBER = `MemberExpression:matches([property.name=${TABLE}], [property.value=${TABLE}])`
const RESULT_WRAPPERS = [
  '',
  'TSAsExpression > ', 'TSNonNullExpression > ', 'TSSatisfiesExpression > ',
  'LogicalExpression > ',
  'ConditionalExpression > ',
]
const resultSlots = (inner) => SELECTOR_FNS.flatMap((selectorFn) => [
  ...RESULT_WRAPPERS.map((wrap) => `${selectorFn} > ${wrap ? `${wrap.replace(' > ', '.body > ')}` : ''}${inner}${wrap ? '' : '.body'}`),
  ...RESULT_WRAPPERS.map((wrap) => `${selectorFn} > BlockStatement.body ReturnStatement > ${wrap ? `${wrap.replace(' > ', '.argument > ')}` : ''}${inner}${wrap ? '' : '.argument'}`),
])
// 三元只认两支（test 位置上的 s.nodes 是在判断，不是结果）。
const notConditionalTest = (selector) => selector.includes('ConditionalExpression') ? `${selector}:not(.test)` : selector
const destructuredFns = (propPattern) => SELECTOR_FNS.map((selectorFn) => `${selectorFn}:has(ObjectPattern.params > Property[key.name=${propPattern}])`)
const DESTRUCTURED_TABLE_FNS = destructuredFns(TABLE)

export const WHOLE_TABLE_SUBSCRIPTION_SELECTORS = [
  ...resultSlots(TABLE_MEMBER).map(notConditionalTest).map((selector) => ({ selector, message: WHOLE_TABLE_MESSAGE })),
  ...DESTRUCTURED_TABLE_FNS.flatMap((fn) => [
    { selector: `${fn} > Identifier.body`, message: WHOLE_TABLE_MESSAGE },
    { selector: `${fn} > BlockStatement.body ReturnStatement > Identifier.argument`, message: WHOLE_TABLE_MESSAGE },
  ]),
  {
    // React Flow 自己的整表钩子：同一个反模式，今天零处。
    selector: "CallExpression[callee.name=/^use(Nodes|Edges)$/]",
    message: WHOLE_TABLE_MESSAGE,
  },
]

const SHELL_SELECTION_MESSAGE = '画布壳（含其直接调用的 reactFlow 钩子）不订阅选区（数组、张数或单选 id）：选中一张卡不许让整个画布壳重渲。画选区的组件（视口层、浮层）自己订阅；壳及钩子在回调或 useEffect subscribe 里读 useGenerationCanvasStore.getState().selectedNodeIds；壳真要的派生值用只在结果变时才变的选择器（例：selectedGroupId）。'
const SELECTION = "'selectedNodeIds'"
const SELECTION_MEMBER = `MemberExpression:matches([property.name=${SELECTION}], [property.value=${SELECTION}])`
const SELECTION_PROP_ON_MEMBER = `MemberExpression:has(> ${SELECTION_MEMBER}.object)`
const SELECTION_METHOD_ON_MEMBER = `CallExpression:has(> MemberExpression.callee > ${SELECTION_MEMBER}.object)`
const DESTRUCTURED_SELECTION_FNS = destructuredFns(SELECTION)

const SHELL_RESULT_WRAPPERS = [
  '',
  'TSAsExpression > ', 'TSNonNullExpression > ', 'TSSatisfiesExpression > ',
  'LogicalExpression > ',
]
const shellResultSlots = (inner) => SELECTOR_FNS.flatMap((selectorFn) => [
  ...SHELL_RESULT_WRAPPERS.map((wrap) => `${selectorFn} > ${wrap ? `${wrap.replace(' > ', '.body > ')}` : ''}${inner}${wrap ? '' : '.body'}`),
  ...SHELL_RESULT_WRAPPERS.map((wrap) => `${selectorFn} > BlockStatement.body ReturnStatement > ${wrap ? `${wrap.replace(' > ', '.argument > ')}` : ''}${inner}${wrap ? '' : '.argument'}`),
])

export const SHELL_SELECTION_SELECTORS = [
  ...shellResultSlots(SELECTION_MEMBER).map((selector) => ({ selector, message: SHELL_SELECTION_MESSAGE })),
  ...shellResultSlots(SELECTION_PROP_ON_MEMBER).map((selector) => ({ selector, message: SHELL_SELECTION_MESSAGE })),
  ...shellResultSlots(SELECTION_METHOD_ON_MEMBER).map((selector) => ({ selector, message: SHELL_SELECTION_MESSAGE })),
  ...SELECTOR_FNS.flatMap((selectorFn) => [
    { selector: `${selectorFn} > BinaryExpression.body:has(${SELECTION_MEMBER})`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${selectorFn} > BlockStatement.body ReturnStatement > BinaryExpression.argument:has(${SELECTION_MEMBER})`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${selectorFn} > ConditionalExpression.body:has(${SELECTION_MEMBER})`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${selectorFn} > BlockStatement.body ReturnStatement > ConditionalExpression.argument:has(${SELECTION_MEMBER})`, message: SHELL_SELECTION_MESSAGE },
  ]),
  ...DESTRUCTURED_SELECTION_FNS.flatMap((fn) => [
    { selector: `${fn} > Identifier.body`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > BlockStatement.body ReturnStatement > Identifier.argument`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > MemberExpression.body`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > BlockStatement.body ReturnStatement > MemberExpression.argument`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > BinaryExpression.body`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > BlockStatement.body ReturnStatement > BinaryExpression.argument`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > ConditionalExpression.body`, message: SHELL_SELECTION_MESSAGE },
    { selector: `${fn} > BlockStatement.body ReturnStatement > ConditionalExpression.argument`, message: SHELL_SELECTION_MESSAGE },
  ]),
]
