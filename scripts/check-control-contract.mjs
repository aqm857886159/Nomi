#!/usr/bin/env node
// 控件交互契约门岗 —— 设计系统 §4.1 C1：「可点即有效，否则禁用并说明为什么」。
//
// 缘起（2026-08-03）：剪辑页那个「显示」下拉写成
//     onChange={(value) => { if (framingClipId) setTimelineClipFraming(framingClipId, ...) }}
// 却没有 disabled。播放头停在片段空隙上时目标为空 → if 短路 → 用户点了完全没反应、界面也不解释。
// 它活过了七道门岗、3634 个单测、多轮人眼走查——因为「语法对、语义错」：纯函数全对
// （空隙正确返回 []、mutator 正确 no-op），错的只有「UI 承诺可点、实际什么都不做」这层契约。
// 同类在本仓至少第 5 次（3D 空态启动器 / 连线参考图 / 死的 + 图标 / 确认落画布…）。
//
// 用 TypeScript AST 而不是正则：先写过一版正则，对真实代码报了 11 条**全是误报**
// （遮罩的 `event.target === event.currentTarget`、`event.button !== 0` 鼠标键过滤、
// 多语句 handler——本项目不写分号，正则根本切不开语句）。会瞎叫的门岗不如没有，很快就被绕过去。
//
// 判据（四条同时成立才算违规，刻意收窄到零误报）：
//   1. JSX 元素上有 onClick/onChange/onPointerDown/onSubmit，值是箭头函数
//   2. 函数体**只有一条语句**且是无 else 的 if；或首句是**裸** `return` 的早退守卫
//   3. 守卫条件**不来自 handler 自己的参数**——排除「点的是不是遮罩自己」「是不是左键」这类事件判定
//   4. 守卫的那个变量**被当参数传给了动作**——这条把「目标守卫」和「模式守卫/锁复检」分开：
//      `if (framingClipId) setFraming(framingClipId, …)` 拿不到目标就做不了事 = 真违规；
//      而 `if (splitMode) return` / `if (!connectable) return` 是「这个模式下本来就不做事」，
//      另一个模式自有它的处理，不是静默失效
//   5. 同一元素上没有 disabled / aria-disabled
//
// 规则二（2026-09-06 加）：**空 handler**。`onClick={() => undefined}` / `() => {}` / `() => null`
// 画得像能点、点下去恒定什么都不做，比规则一那种「有时不做」还直白。加这条的由头是剪辑面属性
// 面板的「转场 · 入 / 出」两颗按钮——它们带着「转场选择器将在下一阶段打开」的 title 上线了，
// 用户点半天以为坏了。判据只有一条、零解释空间：handler 是箭头函数，body 是空块或
// undefined/null 字面量。真要占位就别渲染这个控件，或者 disabled + 说明为什么。
//
// 规则三（2026-09-06 加）：**被静默丢弃的命令**。前两条看的是「handler 没做事」，这条看的是
// 「做了事、事失败了、用户什么都看不到」——`onClick={() => void someHostCommand(id)}`，命令被
// Host 拒绝，裸 `void` 把拒绝丢进 unhandled rejection，界面一个字都不说。判据和它是怎么从
// 121 处 `void` 收窄到个位数真问题的，都写在 control-contract-discarded-commands.mjs 里。
//
// 规则四~六（2026-09-10 加）：**控件文案契约**。前三条看的是「控件做不做事」，这三条看的是
// 「控件把话说清楚了没有」——标签超过 4 个字、写成客服话术（「请…」「…一下」）、
// 或者同一个动作在另一个面上换了个说法（「确定」之于「确认」）。判据、GLOSSARY 动作词表的读法
// 和诚实边界都住在 control-contract-copy.mjs；规则本体在设计系统 §1.8。
//
// 抓不到的（诚实标注，别把它当万能）：
//   · 守卫藏在具名函数里、JSX 上只写 onClick={handler} → 需要跨函数数据流，留给 R13 走查断言
//   · disabled 了但没说明原因（契约 C4）→ 全仓 100+ 处 disabled={readOnly} 语境自明，做成硬门必成噪音
//   · 「这个控件该不该存在」「分组好不好看」→ 永远是人的判断，任何门岗都测不了
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { discardedCommandOffenders } from './control-contract-discarded-commands.mjs'
import { copyOffenders } from './control-contract-copy.mjs'
import { repoRelativePosix } from './lib/repoPaths.mjs'
import {
  DESIGN_BYPASS_WRITE_COMMAND,
  judgeDesignBypassSection,
  loadDesignBypassBaseline,
  scanDesignBypassRepo,
} from './lib/designBypassScan.mjs'

const require = createRequire(import.meta.url)
const ts = require('typescript')

// fileURLToPath 而非 new URL().pathname：后者在 Windows 上给出 `/E:/…`，
// path.resolve 会把它当相对路径拼成 `E:\E:\…`，门岗在 Windows 机器上直接 ENOENT 崩掉。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const HANDLERS = new Set(['onClick', 'onChange', 'onPointerDown', 'onSubmit'])

/** 例外必须写清理由；不写理由不许加。 */
// 2026-09-05：唯一一条例外（TextClipStyleControls 的字体下拉）随该组件一起删除——
// 字号/字体已迁进属性面板的 TextClipFields，那里拿到的是一个必然存在的 clip，无守卫可言。
const ALLOWLIST = new Map([])

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (entry.name.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(entry.name)) out.push(full)
  }
  return out
}

/** 收集箭头函数形参里出现的标识符名（含解构），用于判定「守卫是不是在判事件参数」。 */
function parameterNames(fn) {
  const names = new Set()
  for (const param of fn.parameters) {
    const walk = (node) => {
      if (ts.isIdentifier(node)) names.add(node.text)
      else node.forEachChild(walk)
    }
    walk(param.name)
  }
  return names
}

/** 守卫条件里是否引用了 handler 自己的参数（是 → 这是事件判定，不是「拿不到目标」）。 */
function referencesParams(condition, paramNames) {
  let hit = false
  const walk = (node) => {
    if (hit) return
    if (ts.isIdentifier(node) && paramNames.has(node.text)) { hit = true; return }
    node.forEachChild(walk)
  }
  walk(condition)
  return hit
}

/**
 * 收集一棵子树里引用到的**变量名**。
 * 属性访问只取最左边那个真变量（`navigationLockedRef.current` → 只收 navigationLockedRef），
 * 否则满仓 ref 都带个 `.current`，会被当成「同一个变量」而误判成目标守卫。
 */
function identifiersIn(node) {
  const names = new Set()
  const walk = (n) => {
    if (ts.isPropertyAccessExpression(n)) { walk(n.expression); return } // 只走左侧，跳过属性名
    if (ts.isIdentifier(n)) { names.add(n.text); return }
    n.forEachChild(walk)
  }
  walk(node)
  return names
}

/** 函数体是不是「整体就是一条目标守卫」；是则返回 { condition, action }。 */
function wholeBodyGuard(fn) {
  if (!fn.body || !ts.isBlock(fn.body)) return null
  const statements = fn.body.statements
  if (statements.length === 0) return null
  const first = statements[0]
  if (!ts.isIfStatement(first) || first.elseStatement) return null

  // 形状一：整个 body 就只有这一条 if（本次 bug 的形状）——守卫为假时什么都不做。
  if (statements.length === 1) return { condition: first.expression, action: first.thenStatement }

  // 形状二：首句是**裸** return 的早退守卫（`if (!x) return`）。
  // 带参数的 return（如 `return event.stopPropagation()`）不算——那是有效果的，不是静默失效。
  const thenPart = first.thenStatement
  const bare =
    (ts.isReturnStatement(thenPart) && !thenPart.expression) ||
    (ts.isBlock(thenPart) &&
      thenPart.statements.length === 1 &&
      ts.isReturnStatement(thenPart.statements[0]) &&
      !thenPart.statements[0].expression)
  if (!bare) return null
  // 早退守卫的「动作」= 守卫之后的全部语句。
  const rest = statements.slice(1)
  if (rest.length === 0) return null
  return { condition: first.expression, action: rest }
}

/**
 * 目标守卫 = 守卫的那个变量**被当参数传给了动作**（`if (id) doSomething(id, …)`）——
 * 拿不到它就做不了这件事，所以拿不到时控件必须禁用。
 *
 * 只认「call 的实参」这一种用法，是为了区分开另一类：在动作里**再判一次同一把锁**
 * （3D 视口那个 `if (navigationLockedRef.current) return … setTimeout(() => { if (!navigationLockedRef.current) … })`）
 * ——那是锁的复检，不是「用目标」，控件也不该因此禁用。
 */
function isTargetGuard(condition, action) {
  const guarded = identifiersIn(condition)
  if (guarded.size === 0) return false
  const nodes = Array.isArray(action) ? action : [action]
  let hit = false
  const walk = (n) => {
    if (hit) return
    if (ts.isCallExpression(n)) {
      for (const arg of n.arguments) {
        // 不跨进嵌套函数体：`setTimeout(() => { if (!lockRef.current) … })` 传的是回调、不是目标。
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) continue
        for (const name of identifiersIn(arg)) if (guarded.has(name)) { hit = true; return }
      }
    }
    n.forEachChild(walk)
  }
  for (const node of nodes) walk(node)
  return hit
}

/** 空 handler：`() => undefined` / `() => null` / `() => {}` / `() => { }`。 */
function isEmptyHandler(fn) {
  const body = fn.body
  if (!body) return false
  if (ts.isBlock(body)) return body.statements.length === 0
  return body.kind === ts.SyntaxKind.NullKeyword
    || (ts.isIdentifier(body) && body.text === 'undefined')
    || (ts.isVoidExpression(body) && ts.isNumericLiteral(body.expression))
}

/** 规则二的守卫描述。判定与报错文案共用一个常量——两处各写一份字符串就会漂。 */
const EMPTY_HANDLER_GUARD = '空 handler（恒定什么都不做）'

const SCANNED = sourceFiles(SRC)
const offenders = []
for (const file of SCANNED) {
  const text = fs.readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const rel = repoRelativePosix(file, ROOT)

  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attrs = node.attributes.properties
      const hasDisabled = attrs.some(
        (a) => ts.isJsxAttribute(a) && (a.name.getText() === 'disabled' || a.name.getText() === 'aria-disabled'),
      )
      for (const attr of attrs) {
        if (!ts.isJsxAttribute(attr) || !HANDLERS.has(attr.name.getText())) continue
        const init = attr.initializer
        if (!init || !ts.isJsxExpression(init) || !init.expression) continue
        const fn = init.expression
        if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) continue
        const line = sf.getLineAndCharacterOfPosition(attr.getStart(sf)).line + 1
        if ([...ALLOWLIST.keys()].some((k) => k.startsWith(`${rel}:`))) continue
        // 规则二不看 disabled：一个「有时能点、点了永远不做事」的控件，disabled 也救不了它。
        if (isEmptyHandler(fn)) {
          offenders.push({ where: `${rel}:${line}`, handler: attr.name.getText(), guard: EMPTY_HANDLER_GUARD })
          continue
        }
        if (hasDisabled) continue
        const guard = wholeBodyGuard(fn)
        if (!guard) continue
        const { condition, action } = guard
        if (referencesParams(condition, parameterNames(fn))) continue // 事件判定，不是目标守卫
        if (!isTargetGuard(condition, action)) continue // 模式守卫，不是「拿不到目标」
        offenders.push({
          where: `${rel}:${line}`,
          handler: attr.name.getText(),
          guard: condition.getText(sf).replace(/\s+/g, ' ').slice(0, 70),
        })
      }
    }
    node.forEachChild(visit)
  }
  visit(sf)
}

// 规则四~六：控件文案契约。存量走棘轮（只减不增），基线身份是「规则 | i18n key | 判定详情」，
// 刻意不含行号——文件挪几行不该让门岗翻红，而改了文案本身**应该**重新过一遍这道尺子。
const COPY_BASELINE = path.join(ROOT, 'scripts', 'control-copy-baseline.json')
const copyAll = copyOffenders({ root: ROOT, files: SCANNED })
const copyBaseline = fs.existsSync(COPY_BASELINE)
  ? JSON.parse(fs.readFileSync(COPY_BASELINE, 'utf8')).offenders ?? []
  : []

if (process.argv.includes('--update-copy-baseline')) {
  fs.writeFileSync(
    COPY_BASELINE,
    `${JSON.stringify({
      _comment: [
        '控件文案契约（check:controls 规则四~六）的存量棘轮：只减不增。',
        '身份 = 「规则 | i18n key | 判定详情」。规则本体见 docs/design/nomi-design-system.md §1.8，',
        '动作规范词的 owner 是 docs/GLOSSARY.md「动作词」表。',
        '改好一条就从这里删一行；不许往里加新行。重拍：node scripts/check-control-contract.mjs --update-copy-baseline',
      ],
      offenders: copyAll.map((o) => o.id),
    }, null, 2)}\n`,
  )
  console.log(`✅ 控件文案基线已重拍：${copyAll.length} 条存量。`)
  process.exit(0)
}

const copyBaselineSet = new Set(copyBaseline)
const copyAdded = copyAll.filter((o) => !copyBaselineSet.has(o.id))
const copyFixed = copyBaseline.filter((id) => !copyAll.some((o) => o.id === id))

// 规则三：被静默丢弃的命令。判据和缘起住在 control-contract-discarded-commands.mjs，
// 那份分析要走模块图和 Promise 数据流，塞进本文件会把两种完全不同的判断搅在一起。
const discarded = discardedCommandOffenders({ root: ROOT, files: SCANNED })

// 规则七（2026-11-29）：design 原子之外不许新增原生 <button>。WorkbenchButton / WorkbenchIconButton / NomiSegmented 等原子已经
// 带着三档、禁用说明、加载态与图标档，手写 <button> 等于每处重新发明一遍，且之前没有任何门拦。存量逐文件计数进
// scripts/design-bypass-baseline.json 的 nativeButtons 段，只减不增；扫描器与豁免的原子文件见 scripts/lib/designBypassScan.mjs。
const nativeButtonVerdict = judgeDesignBypassSection(
  scanDesignBypassRepo(ROOT).nativeButtons,
  loadDesignBypassBaseline(ROOT).nativeButtons,
  {
    label: '原生 <button>',
    hint: '用 src/design 的 WorkbenchButton / WorkbenchIconButton（带三档、disabled 说明、loading 态、图标档）或 NomiSegmented / NomiSelect 等现成原子；确实要自造原子，把文件登记进 NATIVE_BUTTON_ATOM_FILES 并写理由',
    writeCommand: DESIGN_BYPASS_WRITE_COMMAND,
  },
)

if (offenders.length > 0 || discarded.length > 0 || copyAdded.length > 0 || nativeButtonVerdict.errors.length > 0) {
  console.error('✗ 控件契约门岗未通过（交互契约 §1.6 C1 / 文案契约 §1.8）：')
  // 两条规则的修法完全不同，别合成一段说。规则二在上面明写「不看 disabled」——
  // 对空 handler 说「去加 disabled」会把人指去加一个多半已经在那儿的属性（2026-09-07 实际踩到）。
  const guarded = offenders.filter((o) => o.guard !== EMPTY_HANDLER_GUARD)
  const empty = offenders.filter((o) => o.guard === EMPTY_HANDLER_GUARD)
  if (guarded.length > 0) {
    console.error('\n【点了不做事 · 有守卫】handler 里有目标守卫，拿不到目标就不做事，控件却没有 disabled。')
    console.error('  修法：守卫为假时给控件 disabled，并用 title 说清「为什么现在点不了」。')
    console.error('  禁用的 <button> 自身不触发 title，要用外层 <span title={原因} style={{display:"contents"}}> 包住')
    console.error('  （既有范式见 NodeGenerationComposer.tsx 的生成钮）。\n')
    for (const o of guarded) console.error(`  · ${o.where}  ${o.handler} 守卫: ${o.guard}`)
  }
  if (empty.length > 0) {
    console.error('\n【点了不做事 · 空 handler】handler 恒定什么都不做（空块 / undefined / null）。')
    console.error('  ⚠️ 加 disabled 救不了这条：一个「画得像能点、点下去永远没反应」的控件，')
    console.error('  禁用它只是把没反应换成不能点，用户依然不知道这里本该发生什么。')
    console.error('  修法二选一：① 把它接上真实行为（实验室/陈列场景用有状态的宿主驱动它）；')
    console.error('  ② 干脆别渲染这个控件——占位控件就是承诺了做不到的事。\n')
    for (const o of empty) console.error(`  · ${o.where}  ${o.handler}: ${o.guard}`)
  }
  if (copyAdded.length > 0) {
    const RULE_TITLE = {
      long: '标签超过 4 个字',
      'long-en': '英文标签超过 2 个词',
      banned: '客服话术 / 口语否定词',
      synonym: '同一个动作的第二种说法',
    }
    console.error('\n【文案没说清楚】控件文案契约（设计系统 §1.8，用户 2026-09-10 拍板）：')
    console.error('  · 一屏只有一个主动作，主动作可带文字（≤4 字、动词开头，带后果时带金额）；')
    console.error('    次动作和工具动作一律 icon + hover 名字——文字长了说明它本来就不该是文字按钮。')
    console.error('  · 同一个动作全 app 只准一个词，规范词的 owner 是 docs/GLOSSARY.md「动作词」表。\n')
    for (const o of copyAdded) {
      console.error(`  · ${o.where}  [${RULE_TITLE[o.rule] ?? o.rule}] ${o.key} —— ${o.detail}`)
    }
    console.error('\n  修法三选一：① 改短成动词开头的 ≤4 字；② 改成 icon + hover 名字（图标要有公认图形，')
    console.error('  自造概念别硬造 icon——先问它该不该单独存在）；③ 说明性的话搬进 tooltip 或空态。')
    console.error(`  （存量 ${copyBaseline.length} 条已在 scripts/control-copy-baseline.json，棘轮只减不增。）`)
  }
  if (discarded.length > 0) {
    console.error('\n【点了失败但用户看不到】handler 丢掉了一个会被拒绝的跨进程命令的 Promise，')
    console.error('  拒绝变成 unhandled rejection：控件像是生效了，实际什么都没发生，界面也不解释。')
    console.error('  修法二选一：① 在这里接住并告诉用户（`.catch(…)` 走本面板既有的错误条／toast，')
    console.error('  范式见 ProjectAgentResidentShell.tsx 的 runThreadCommand）；② 让命令自己把失败')
    console.error('  报给用户（像 recoverTaskActions.ts 那样 catch 完写回节点状态），此时它就不再 reject。\n')
    for (const d of discarded) console.error(`  · ${d.where}  ${d.handler}={() => void ${d.discarded}}  → ${d.command}（${d.module}）`)
  }
  if (nativeButtonVerdict.errors.length > 0) {
    console.error('\n【绕开设计系统原子】design 原子之外新增了原生 <button>（设计系统 §1.8，门岗规则七）：\n')
    for (const error of nativeButtonVerdict.errors) console.error(`${error}\n`)
  }
  process.exit(1)
}

for (const warning of nativeButtonVerdict.warnings) console.log(warning)
if (copyFixed.length > 0) {
  console.log(`✓ 顺带清掉了 ${copyFixed.length} 条控件文案存量 —— 跑 --update-copy-baseline 把基线降下来。`)
}
console.log(
  `✓ 控件交互契约门岗通过：无「点了没反应」「点了失败没人说」的控件（例外 ${ALLOWLIST.size} 条，均已写明理由）；` +
    `控件文案契约无新增违规（存量 ${copyAll.length} 条在棘轮里）；原生 <button> 无新增（存量逐文件计数在棘轮里）。`,
)
