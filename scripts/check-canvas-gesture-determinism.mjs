#!/usr/bin/env node
// 画布 benchmark 手势确定性门岗（2026-09-05）。
// 抓的是一整类**本机偶尔红、CI 经常红，但两边都不是回归**的写法：
// 让拖拽手势跑进 React Flow 的自动平移带，然后拿一个写死的数去判它扫出来的结果。
//
// 起因（完整根因见 docs/fixes/2026-09-05-canvas-perf-marquee-autopan.root-cause.json）：
// marquee-select 场景把框选终点钉在「stage 边缘 - 10px」，而 React Flow 的
// `calcAutoPan(pos, bounds, speed = 15, distance = 40)` 在指针进入边缘 40px 带内时
// 会**按 requestAnimationFrame 每帧平移一点视口**。于是这一笔扫过多大区域，取决于
// 这台机器在手势期间画了多少帧：darwin 上实测同一份代码在 9 和 12 之间跳，
// Linux CI 上在 8 和 12 之间跳。而判据写的是「必须 ≥ 12」——一个在 darwin 上调出来的常数。
// 结果是 main 上不碰画布的提交也能红（run 33967545326 / 33956782546），
// 每次都要有人重新查一遍才敢说「这不是回归」。
//
// 规矩都是硬零（没有棘轮基线，新增当场红）：
//   ① 拖拽手势的坐标不许自己贴着 stage 边缘算，必须过 clampIntoAutoPanSafeArea；
//   ② 框选这种「扫过一片区域」的判据不许和数字字面量比，必须和从那块区域 derive 出来的期望值比。
// 缺一不可：只做 ② 的话扫过的区域还在随帧率变，derive 出来的期望值一样在跳。
//
// **边界说明（诚实标注，别把这门岗当成比它实际更宽的保险）**：
// 自动平移只在「选框进行中」或「拖节点进行中」才跑，光挪鼠标不按键**不触发**——
// 所以规则 ① 只认拖拽手势的坐标（dragPath 调用里的、或先算进变量再传出去的），
// 不认 video-hover 结尾那种把指针挪开的裸 mouse.move。
// 规则 ② 只认框选这一族：multi-node-drag 的选中数来自逐个点击、不是扫出来的，
// 它和帧率无关，不在这个类里，所以这里不动它。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { AUTO_PAN_SAFE_MARGIN_PX } from '../tests/ux/canvas-perf/gestureGeometry.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 仅 benchmark 专用的自动平移与框选计数规则仍限定在 canvas-perf 这一族；
// 节点命中归属（coordinate-only-node-click / coordinate-only-node-drag-start）同步覆盖核心冒烟走查。
const BENCHMARK_SCAN_TARGETS = ['tests/ux/canvas-performance-benchmark.e2e.mjs', 'tests/ux/canvas-perf']
const HIT_OWNER_SCAN_TARGETS = [...BENCHMARK_SCAN_TARGETS, 'tests/ux/canvas-drag-pan-gestures.walk.mjs']

function collectFiles(targets = BENCHMARK_SCAN_TARGETS) {
  const files = []
  const walk = (full) => {
    if (!fs.existsSync(full)) return
    if (fs.statSync(full).isFile()) {
      if (/\.mjs$/.test(full) && !/\.test\.mjs$/.test(full)) files.push(full)
      return
    }
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) walk(path.join(full, entry.name))
  }
  for (const target of targets) walk(path.join(repoRoot, target))
  return [...new Set(files)].sort()
}

// 注释里必然会出现被禁的写法（这个文件自己就是例子），所以先把注释抹成等长空白：
// 抹成等长而不是删掉，是为了让后面算出来的偏移量仍然对得上原文的行号。
function blankComments(source) {
  const blanked = source.split('')
  let index = 0
  let state = 'code'
  while (index < source.length) {
    const two = source.slice(index, index + 2)
    if (state === 'code' && two === '//') state = 'line'
    else if (state === 'code' && two === '/*') state = 'block'
    else if (state === 'line' && source[index] === '\n') state = 'code'
    else if (state === 'block' && two === '*/') {
      blanked[index] = ' '
      blanked[index + 1] = ' '
      index += 2
      state = 'code'
      continue
    }
    if (state !== 'code' && source[index] !== '\n') blanked[index] = ' '
    index += 1
  }
  return blanked.join('')
}

// dragPath(...) 的完整实参范围（括号配平，跨行也算）。落在这个范围里的坐标就是拖拽手势的坐标。
function dragCallRanges(source) {
  const ranges = []
  const pattern = /\bdragPath\s*\(/g
  for (const match of source.matchAll(pattern)) {
    let depth = 0
    let index = match.index + match[0].length - 1
    for (; index < source.length; index += 1) {
      if (source[index] === '(') depth += 1
      else if (source[index] === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    ranges.push([match.index, index])
  }
  return ranges
}

const EDGE_HUGGING = /stage\.(?:width|height)\s*-\s*(\d+(?:\.\d+)?)/g
const ASSIGNMENT_LINE = /^\s*(?:const|let|var)\s|^\s*\w+\s*=[^=]/
const LITERAL_MARQUEE_SELECTION = /\bselected\s*(?:<|<=|>|>=|===|!==|==|!=)\s*(\d+)\b/
// 判据归属看**它所在的场景分支**，不看「附近有没有出现 marquee 这个词」：
// 后者会在两个 guard 挨着写时把下一个场景的判据也算进来（multi-node-drag 就这么被误伤过）。
const SCENARIO_BRANCH = /sample\.scenario\s*===\s*'([a-z0-9-]+)'/i
const SWEPT_SELECTION_SCENARIOS = new Set(['marquee-select'])

function lineNumberAt(source, offset) {
  let line = 1
  for (let index = 0; index < offset; index += 1) if (source[index] === '\n') line += 1
  return line
}

function findEdgeHuggingDragPoints(source, lines) {
  const hits = []
  const ranges = dragCallRanges(source)
  for (const match of source.matchAll(EDGE_HUGGING)) {
    if (Number(match[1]) >= AUTO_PAN_SAFE_MARGIN_PX) continue
    const line = lineNumberAt(source, match.index)
    const text = lines[line - 1] ?? ''
    const insideDragCall = ranges.some(([start, end]) => match.index >= start && match.index <= end)
    // 先算进变量再传给 dragPath 的写法，括号范围里看不到，所以赋值行一并认。
    const precomputedPoint = ASSIGNMENT_LINE.test(text)
    if (insideDragCall || precomputedPoint) hits.push({ line, hit: match[0], source: text.trim() })
  }
  return hits
}

function findLiteralMarqueeSelection(lines) {
  const hits = []
  let branch = null
  lines.forEach((text, index) => {
    const scenario = text.match(SCENARIO_BRANCH)
    if (scenario) branch = scenario[1]
    if (!branch || !SWEPT_SELECTION_SCENARIOS.has(branch)) return
    const match = text.match(LITERAL_MARQUEE_SELECTION)
    if (match) hits.push({ line: index + 1, hit: match[0], source: text.trim() })
  })
  return hits
}

// A box offset proves geometry, not the topmost hit target. In particular,
// selection controls can cover that point and turn multi-select into an edit.
export function findCoordinateOnlyClicks(source) {
  return [...source.matchAll(/\bmouse\.click\s*\(([^)]*)\)/g)]
    .filter(match => /[+*/-]/.test(match[1]))
    .map(match => ({ line: lineNumberAt(source, match.index), hit: match[0], source: match[0].trim() }))
}

// 拖拽起手点若直接用外接盒 width/height 算术偏移传给 mouse.move(...) + mouse.down()，
// 在小窗或视口上移时会按进顶部标题栏/浮层导致 Δx=0（2026-12-22 Core Flow Smoke 两次必现）。
// 仅拦起手点（mouse.down() 之前），不误伤拖拽终点（mouse.down() 之后的相对移动），
// 也不误伤先做 elementFromPoint + assert 校验的把手命中点（如 handlePoint）。
export function findCoordinateOnlyDragStarts(source) {
  const hits = []
  const seenOffsets = new Set()
  const addHit = (index, hitText) => {
    if (seenOffsets.has(index)) return
    seenOffsets.add(index)
    hits.push({ line: lineNumberAt(source, index), hit: hitText, source: hitText.trim() })
  }

  // 1) 直接在 mouse.move(<含 .width/.height 的表达式>) 紧跟 mouse.down( 之前算偏移
  for (const match of source.matchAll(/\bmouse\.move\s*\(([^)]*)\)\s*;?\s*(?:await\s+)?[A-Za-z0-9_$.()[\]]*\.?mouse\.down\s*\(/g)) {
    if (/\.(?:width|height)\b/.test(match[1])) addHit(match.index, match[0])
  }

  // 2) 先把 { x: box.x + box.width ..., y: ... } 赋给局部对象，未经 elementFromPoint + assert 校验就 mouse.move(pt.x, pt.y) + mouse.down(
  // 按最近的同名声明取定义，避免不同分支复用 start 等变量名时串台误报。
  const declsByName = new Map()
  for (const decl of source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^\n;]+)/g)) {
    const list = declsByName.get(decl[1]) ?? []
    list.push({ index: decl.index, expr: decl[2] })
    declsByName.set(decl[1], list)
  }
  for (const use of source.matchAll(/\bmouse\.move\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\.x\s*,\s*\1\.y\s*\)\s*;?\s*(?:await\s+)?[A-Za-z0-9_$.()[\]]*\.?mouse\.down\s*\(/g)) {
    const decls = declsByName.get(use[1])
    if (!decls) continue
    const lastDecl = decls.filter(d => d.index < use.index).at(-1)
    if (!lastDecl || !lastDecl.expr.trimStart().startsWith('{') || !/\.(?:width|height)\b/.test(lastDecl.expr)) continue
    const between = source.slice(lastDecl.index, use.index)
    const verified = /\belementFromPoint\s*\(/.test(between) && /\bassert\s*\(/.test(between)
    if (!verified) addHit(use.index, use[0])
  }

  return hits.sort((a, b) => a.line - b.line)
}

const RULES = [
  {
    id: 'coordinate-only-node-click',
    label: '节点点击只按外接盒偏移计算，未核对实际命中目标',
    why: '浮层或卡片按钮可能接住点击并执行别的操作。复用 _canvasHit.mjs 的 findNodeHitPoint，再传入命中点。',
    targets: HIT_OWNER_SCAN_TARGETS,
    find: source => findCoordinateOnlyClicks(source),
  },
  {
    id: 'coordinate-only-node-drag-start',
    label: '拖拽起手点只按外接盒 width/height 偏移计算，未核对实际命中目标',
    why: '节点滑入顶部标题栏或被浮层挡住时，mouse.down 会点空。复用 _canvasHit.mjs 的 findNodeHitPoint（或先 elementFromPoint + assert）。',
    // 仅覆盖节点拖拽走查：canvas-perf/dragScenarios.mjs 里有固定 chrome 缩放滑杆拖拽（非画布节点）。
    targets: ['tests/ux/canvas-drag-pan-gestures.walk.mjs'],
    find: source => findCoordinateOnlyDragStarts(source),
  },
  {
    id: 'edge-hugging-drag-endpoint',
    label: `拖拽手势坐标自己贴着 stage 边缘算，退的距离小于自动平移安全边距 ${AUTO_PAN_SAFE_MARGIN_PX}px`,
    why:
      'React Flow 会在指针进入 pane 边缘 40px 带内时按帧自动平移视口，手势扫过的区域随帧率变化，\n'
      + '    量出来的东西不可复现。改成 clampIntoAutoPanSafeArea(point, stage)（tests/ux/canvas-perf/gestureGeometry.mjs）。',
    targets: BENCHMARK_SCAN_TARGETS,
    find: (source, lines) => findEdgeHuggingDragPoints(source, lines),
  },
  {
    id: 'literal-marquee-selection-count',
    label: '框选结果和数字字面量比大小',
    why:
      '扫过多少节点由窗口尺寸决定，本机和 CI 并不一样，写死的常数在另一台机器上就是掷硬币。\n'
      + '    改成和 expectedFullySelected(boxes, sweptRect) derive 出来的期望值比。',
    targets: BENCHMARK_SCAN_TARGETS,
    find: (_source, lines) => findLiteralMarqueeSelection(lines),
  },
]

function main() {
  const violations = []
  for (const rule of RULES) {
    for (const file of collectFiles(rule.targets)) {
      const relative = path.relative(repoRoot, file)
      const source = blankComments(fs.readFileSync(file, 'utf8'))
      const lines = source.split('\n')
      for (const hit of rule.find(source, lines)) violations.push({ rule, relative, ...hit })
    }
  }

  if (violations.length === 0) {
    console.log(`✓ 画布手势确定性门岗：${RULES.length} 条规则全通过（硬零）`)
    return
  }

  console.error(`✗ 画布手势确定性门岗：${violations.length} 处违规\n`)
  for (const rule of RULES) {
    const own = violations.filter((violation) => violation.rule.id === rule.id)
    if (!own.length) continue
    console.error(`  [${rule.id}] ${rule.label}`)
    console.error(`    ${rule.why}`)
    for (const violation of own) {
      console.error(`      ${violation.relative}:${violation.line}  ${violation.hit}`)
      console.error(`        ${violation.source}`)
    }
    console.error('')
  }
  console.error('这些是硬零规则：没有棘轮基线，也不接受「先记一笔欠账」——')
  console.error('它们拦的是「本机绿、别的机器红，而且每次都得有人重查一遍才敢说不是回归」那一族。')
  process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
