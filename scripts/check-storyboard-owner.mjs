import fs from 'node:fs'
import path from 'node:path'
import { repoRelativePosix } from './lib/repoPaths.mjs'
import { findStoryboardDesignMapWrites, findWholePlanWriters } from './lib/storyboardDesignWrites.mjs'
import { checkStoryboardEditParity } from './lib/storyboardEditParity.mjs'

const root = process.cwd()
const sourceRoot = path.join(root, 'src', 'workbench')
const forbidden = [
  /\bstoryboardPlans\b/,
  /(?:^|[.{])\s*storyboardPlan\s*:/,
  /(?:^|[.{])\s*storyboardPlanCommitted\s*:/,
]
const files = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(file)
    else if (/\.(?:ts|tsx)$/.test(entry.name)) files.push(file)
  }
}
walk(sourceRoot)
const violations = []
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8')
  for (const pattern of forbidden) {
    if (pattern.test(source)) violations.push(`${path.relative(root, file)} matches ${pattern}`)
  }
}

// ── 第二段：整片默认 → 逐镜生成参数 的**贯通普查**（2026-09-12 根因合同）──
//
// 这一族 bug 的形状不是"少写了一个 if"，而是「整片级设置」在四段链路上各有一处可以静默掉队：
//   ① UI 能设   ② 方案 schema 留得住（zod 默认丢未知键 / 工具 envelope 是 .strict()）
//   ③ 落地路径读的是 resolver 而不是裸 `shot.params`   ④ 供应商没有该控件时诚实缺席
// 前两段可以机器验，第三段可以机器验（禁止裸铺），第四段由档案层保证（buildPlannedNodeMeta 丢未知键）。
// 普查表与逐格证据：docs/plan/2026-09-12-storyboard-plan-defaults-passthrough.md
const scopeOwner = path.join(root, 'electron', 'shared', 'storyboard', 'storyboardShotScope.ts')
const scopeSource = fs.readFileSync(scopeOwner, 'utf8')

// 登记表是唯一真相源：从 FILM_DEFAULTS 里把 (paramKey, planKey) 对抽出来，不在这里手抄一份。
const registry = [...scopeSource.matchAll(/paramKey:\s*'([^']+)'\s*,\s*planKey:\s*'([^']+)'/g)]
  .map(([, paramKey, planKey]) => ({ paramKey, planKey }))
if (registry.length === 0) {
  violations.push('storyboardShotScope.ts: FILM_DEFAULTS registry is empty or no longer parseable (paramKey/planKey pairs)')
}

// ② 每个登记的整片级键必须在两处 schema 里都有落脚点，否则规划师写的整片值会被静默丢掉：
//    渲染层 parseStoryboardPlan（zod 默认丢未知键）与主进程工具 envelope（`.strict()` 直接拒收）。
const schemaSurfaces = [
  ['electron/shared/storyboard/storyboardPlanSchema.ts', 'storyboardPlanSchema (parseStoryboardPlan)'],
  ['electron/shared/agentCapabilities/canvasWrite.ts', 'storyboardPlanActionInputSchema (propose_storyboard_plan)'],
]
for (const [relative, label] of schemaSurfaces) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8')
  for (const { planKey } of registry) {
    if (!new RegExp(`\\b${planKey}\\s*:`).test(source)) {
      violations.push(`${relative}: ${label} has no "${planKey}" key — a planner-emitted film-level value would be dropped on parse`)
    }
  }
}

// ③ 落地/投影路径不许绕过 resolver 直接铺 `shot.params`（那正是 2026-09-12 那个 bug 的两个出口）。
//    允许直接碰 `shot.params` 的只有：作用域 owner 自己、纯编辑层、工具 patch 写入、逐镜参数 UI、
//    以及只读展示。这份清单是**行为判据**，不是白名单豁免——新增一处必须先说清它为什么不是落地路径。
const rawParamsPattern = /shot\.params|keyframe\??\.params/
const rawParamsAllowed = new Set([
  'src/workbench/generationCanvas/agent/storyboardShotScope.ts',      // owner
  'src/workbench/generationCanvas/agent/storyboardPlanEdits.ts',      // 纯编辑（新增/复制镜头）
  'src/workbench/generationCanvas/agent/storyboardPatchShots.ts',     // 工具 patch 写入
  'src/workbench/generationCanvas/agent/storyboardPlan.ts',           // 注释引用（代码走 resolver）
  'src/workbench/creation/storyboard/shotRow/ShotComposerBar.tsx',    // 逐镜参数编辑 UI
  'src/workbench/creation/storyboard/shotRow/shotRowModel.ts',        // 逐镜字段只读投影
  'src/workbench/creation/storyboard/shotPresentation.ts',            // 只读展示
  'src/workbench/creation/storyboard/exec/storyboardOverrideActions.ts', // 行覆盖写入
  'src/workbench/creation/storyboard/exec/storyboardProjection.ts',   // 注释引用（代码走 resolver）
  'src/workbench/creation/storyboard/StoryboardShotTable.tsx',        // 逐行「参数应用到全部」命令
  'src/workbench/ai/resident/residentToolDisplay.ts',                 // 工具调用的人话展示
])
for (const file of files) {
  const relative = repoRelativePosix(file, root)
  if (rawParamsAllowed.has(relative) || /\.test\.tsx?$/.test(relative)) continue
  const source = fs.readFileSync(file, 'utf8')
  if (rawParamsPattern.test(source)) {
    violations.push(
      `${relative} reads shot.params directly — film-level defaults would not reach it. `
      + 'Call resolveShotParams/resolveKeyframeParams (storyboardShotScope.ts) instead.',
    )
  }
}

// ③b 两条落地路径必须**确实**调到 resolver（只禁裸铺还不够：整段删掉也会"通过"）。
const resolverCallSites = [
  ['src/workbench/generationCanvas/agent/storyboardPlan.ts', 'resolveShotParams', 'buildShotRowNodes (plan → canvas nodes)'],
  ['src/workbench/generationCanvas/agent/storyboardPlan.ts', 'resolveKeyframeParams', 'buildShotRowNodes (first-frame node)'],
  ['src/workbench/creation/storyboard/exec/storyboardProjection.ts', 'resolveShotParams', 'projectShotNode (plan edits → node meta)'],
  ['src/workbench/creation/storyboard/exec/storyboardProjection.ts', 'resolveKeyframeParams', 'projectShotNode (first-frame node)'],
  ['src/workbench/generationCanvas/agent/storyboardStrategy.ts', 'resolveShotParams', 'storyboardPlanToPlanShotInputs (strategy resolver input)'],
]
for (const [relative, fn, label] of resolverCallSites) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8')
  if (!new RegExp(`${fn}\\(`).test(source)) {
    violations.push(`${relative}: ${label} no longer calls ${fn}() — film-level defaults stop reaching the request there`)
  }
}

// ── 第四段：分镜设计只有 store 的写入口能写（2026-11-13，设计卡 D-main-thread-unblock ★9 A2）──
// `storyboardDesignsByDocumentId` 的写入口自己校验（`storyboardDesignSchema`：存不下的方案不写）。
// 谁在 store 之外直接 set 这个键，就绕过了那道校验，存盘时才被挡——那正是「一处不合格整份存不下」的来路。
// 允许出现这个键的文件 = store 本体 / 项目读写 / 生命周期重置；新增一处必须先说清它为什么不是写入口。
// 四种写法（属性 / 简写 / 计算键 / 取出来原地改）由语法树认，见 scripts/lib/storyboardDesignWrites.mjs；拦不住的写法也写在那里。
const designMapWriteAllowed = new Set([
  'src/workbench/workbenchDocumentSlice.ts',        // store 写入口（editStoryboardPlan / setStoryboardPlan / addStoryboardDesign / restoreStoryboardDesign…）
  'src/workbench/workbenchStore.ts',                // store 初值
  'src/workbench/workbenchStoreLifetime.ts',        // 换项目时的生命周期重置
  'src/workbench/project/workbenchProjectContent.ts', // 存盘 / 存活判定时读出 store 内容（组成载荷的唯一一处，字段归类表也在这里）
  'src/workbench/project/projectRepository.ts',     // 模板 / 新建项目的初始内容
  'src/workbench/project/projectNormalize.ts',      // 存盘 / 读盘逐项判
  'src/workbench/project/projectRecordSchema.ts',   // 载荷类型与骨架
])
for (const file of files) {
  const relative = repoRelativePosix(file, root)
  if (designMapWriteAllowed.has(relative) || /\.test\.tsx?$/.test(relative)) continue
  for (const { line, form } of findStoryboardDesignMapWrites(fs.readFileSync(file, 'utf8'), relative)) {
    violations.push(`${relative}:${line}: writes storyboardDesignsByDocumentId (${form}) outside the store write doors — use editStoryboardPlan / addStoryboardDesign so the draft schema judges it`)
  }
}

// ── 第五段：改一份已有的方案只有一种说法——`editStoryboardPlan(哪一份, 在最新那份上怎么改)`（2026-12-27）──
// 「拿画面上那份改完、整份盖回去」会把中间别人写的冲掉：@ 选一张图是连着两次改（先放进参考、再改字），
// 第二次盖回去的是第一次之前的那份，参考就没了，出片时模型收不到。
// `setStoryboardPlan` 收一整份，只留给「我就是这一份的作者」的几处；新增一处先说清它为什么手上那份不会是旧的。
const wholePlanAuthors = new Map([
  ['src/workbench/workbenchDocumentSlice.ts', '定义它的地方'],
  ['src/workbench/creation/storyboard/agentStoryboardDesign.ts', '助手交来一整份新方案（upsert）'],
  ['src/workbench/generationCanvas/agent/applyCanvasToolCall.ts', '助手提一整份方案；等目录期间目标变了就拒收'],
  ['src/workbench/onboarding/demoCanvasLanding.ts', '示例项目：从无到有放一份'],
  ['src/workbench/onboarding/journeyTourStore.ts', '导览：传 null 清掉当前指向'],
])
for (const file of files) {
  const relative = repoRelativePosix(file, root)
  if (wholePlanAuthors.has(relative) || /\.test\.tsx?$/.test(relative)) continue
  for (const line of findWholePlanWriters(fs.readFileSync(file, 'utf8'), relative)) {
    violations.push(`${relative}:${line}: hands in a whole storyboard plan (setStoryboardPlan) — a plan held across renders or awaits is stale and overwrites newer edits. Use editStoryboardPlan({ documentId, designId }, (latest) => …)`)
  }
}

// ── 第六段：人在分镜表里能做的每一种改法，助手都必须做得到（#464 条 6）──
// 以后分镜表多一种改法、助手工具面没有，门岗当场红。
const editParity = await checkStoryboardEditParity()
violations.push(...editParity.violations)

if (violations.length) {
  console.error('❌ storyboard owner gate')
  for (const violation of violations) console.error(`  - ${violation}`)
  process.exit(1)
}
console.log(
  `✅ storyboard owner gate: ${files.length} renderer files checked; plan owner is storyboardDesignsByDocumentId; `
  + `${registry.length} film-level default(s) [${registry.map((entry) => `${entry.planKey}→${entry.paramKey}`).join(', ')}] `
  + `survive both schemas and reach every materialize path through storyboardShotScope; `
  + `${editParity.discovered.length} storyboard UI edit(s) matched to agent verbs`,
)
