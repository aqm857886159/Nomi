// gates:contracts（CI 的 Contracts job）里每一道门，在推送前钩子这边的去向：只有两种，必须明说——
//   · 推送前跑：它的名字在本表的 PRE_PUSH_GATES 或 pre-push-contracts.mjs 的 SCAN_TESTS 里（或在下面 PRE_PUSH_ALIASES 里写明由哪个推送前门岗覆盖）；
//   · 只在 CI 跑：必须出现在下面 CI_ONLY，并写明理由。每道门恰好声明一次。
//
// 原则（2026-10-09 协调会话定）：推送前钩子是加速器，CI 才是最终裁判。
//   推送前的目标是「常见改动在本机就红，不用等 40 分钟 CI」；故意绕过不在范围内，靠评审抓。
//   所以这里不追求「语义等价证明」，追求的是：不许有「悄悄只在 CI 跑」的门、选择范围必须从正本派生、部分覆盖必须明说。
//
// 为什么要这张表（2026-10-09 实证）：#1135 / #1133 / #1137 三个 PR 推送前钩子全绿、CI 才红（icon-semantics、store-lifetime、整库 typecheck），
// 每次多一轮约 40 分钟——这些门当时「悄悄只在 CI 跑」，没人声明过。新登记进 gates:contracts 的门若没在这里表态，
// scripts/pre-push-structure.node-test.mjs 的结构测试直接红（解析 gates:contracts 的完整门列表，不做名字前缀过滤）。
//
// 理由里的耗时来自 2026-10-09 在 Windows 本机逐项实测（pnpm run 单项，机器有其它负载时偏高）。

import { touchesGateInputs } from './pre-push-gate-inputs.mjs'
import { SOURCE_FILE } from './pre-push-related-tests.mjs'

/**
 * 放进推送前的门岗。name 必须是 package.json gates:contracts 里的 check，命令取它的 package.json 脚本（见 pre-push-contracts.mjs 的 gateCommands）。
 * when: 什么改动才需要跑（null = 总跑）。选的依据是「这道门看哪片地」：
 *   filesize / self-written / prior-art 看的是登记表与全仓体积，改什么都可能碰到 → 总跑；
 *   test-waits / ipc-sender-binding 只看代码，且各自只看一片地 → 该片地没动就不跑。
 */
export const PRE_PUSH_GATES = Object.freeze([
  { name: 'check:filesize', when: null, draftWhen: (files) => touchesGateInputs('check:filesize', files) },
  { name: 'check:board-parity', when: null },
  { name: 'check:no-evidence-binaries', when: null },
  { name: 'check:self-written', when: null, draftWhen: (files) => touchesGateInputs('check:self-written', files) },
  { name: 'check:test-waits', when: (files) => files.some((file) => SOURCE_FILE.test(file)) },
  { name: 'check:ipc-sender-binding', when: (files) => files.some((file) => file.startsWith('electron/')) },
  // 2026-10-09 加：10-09 上午 #1133 / #1135 / #1128 / #1137 推送前全绿、CI Contracts 各红好几处，全是下面这几道（本机 Windows 实测 7–13 秒）
  // 2026-11-23 T-8 与 2026-11-28 SM-gates-B2 收口：纯语法 / 模块边门岗已迁入 eslint.config.mjs 与 .dependency-cruiser.mjs，推送前由 lint:changed 覆盖。
  { name: 'check:tokens', when: (files) => touchesGateInputs('check:tokens', files) },
  { name: 'check:vocabularies', when: (files) => touchesGateInputs('check:vocabularies', files) },
  { name: 'check:controls', docsToo: true, when: (files) => touchesGateInputs('check:controls', files) },
  { name: 'check:store-lifetime', when: (files) => touchesGateInputs('check:store-lifetime', files) },
  { name: 'check:icon-semantics', when: (files) => touchesGateInputs('check:icon-semantics', files) },
  { name: 'check:error-registries', when: (files) => touchesGateInputs('check:error-registries', files) },
  { name: 'check:error-surface', when: (files) => touchesGateInputs('check:error-surface', files) },
  { name: 'check:heavy-path', when: (files) => touchesGateInputs('check:heavy-path', files) },
  { name: 'check:read-path-writes', when: (files) => touchesGateInputs('check:read-path-writes', files) },
  { name: 'check:no-default-overwrite', when: (files) => touchesGateInputs('check:no-default-overwrite', files) },
  { name: 'check:storyboard-owner', when: (files) => touchesGateInputs('check:storyboard-owner', files) },
  { name: 'check:walkthroughs', when: (files) => touchesGateInputs('check:walkthroughs', files) },
  // 全仓登记一致性类的小门岗（本机 Windows 实测每项 1–5 秒、main 上是绿的）：它们看的是登记表 / 文档 / 工作流 / 清单，几乎任何改动都可能碰到 → 总跑（和 filesize / self-written 同一口径）
  { name: 'check:gates-chain', when: null },
  { name: 'check:desktop-rc-workflow', when: null },
  { name: 'check:workflow-script-refs', when: null },
  { name: 'check:icons', when: null },
  { name: 'check:supply-chain-pins', when: null },
  { name: 'check:escape-ledger', when: null },
  // 2026-10-11：性能场景登记表结构（纯 node，亚秒级）
  { name: 'check:perf-scenarios', when: null },
  { name: 'check:skills-format', when: null },
  { name: 'check:model-facts', when: null },
  { name: 'check:rule-aliases', when: null },
  { name: 'check:push-bypass', when: null },
  { name: 'check:full-walk-catalog', when: null },
  { name: 'check:real-media-fixture', when: null },
  { name: 'check:framework-boundary', when: null, draftWhen: (files) => touchesGateInputs('check:framework-boundary', files) },
  { name: 'check:tikhub-search', when: null },
  { name: 'check:nul-bytes', when: null },
  { name: 'check:git-path-quoting', when: null },
  { name: 'check:boundaries', when: (files) => touchesGateInputs('check:boundaries', files) },
  // 2026-12-17：下面几道是大门里本机十几秒内能跑完的「检查本体」，按改动碰到的输入挑（输入范围见 GATE_INPUTS）。
  // check:i18n-visible-text 是从 check:i18n 拆出的整库可见文案扫描（1–2 秒）；概念登记的单测套件照 gateCommands 的规矩，改到它们自己的文件才带。
  // docsToo：登记本身就是 docs 下的 json，纯文档 diff 也要跑（#2026 是纯文档 diff 在 CI 才红）
  { name: 'check:i18n-visible-text', when: (files) => touchesGateInputs('check:i18n-visible-text', files) },
  { name: 'check:concept-owners', docsToo: true, when: (files) => touchesGateInputs('check:concept-owners', files) },
])

/** 草稿原本只查公开证据。转正式不会再触发 Git，这里先检查与改动有关的规则。 */
export const DRAFT_GATES = Object.freeze(['check:no-evidence-binaries'])

/** gates:contracts 的项 → 完整覆盖它的推送前门岗名（部分覆盖的不在这里，见 PARTIAL_LOCAL）。 */
export const PRE_PUSH_ALIASES = Object.freeze({
  'check:test-temp-static': { by: 'test:temp-helper', note: '走查 / 测试必须用共享临时目录助手，那条 node test 本身' },
})

/**
 * 只在 CI 跑、但推送前跑了其中一部分的门：{ 门: 推送前跑的那一部分 }。
 * 推送前的输出会把这类门单独点名（「完整版只在 CI 跑，本机只跑了 X」），不用同名别名掩盖只覆盖了一部分。
 */
export const PARTIAL_LOCAL = Object.freeze({
  'check:design-lab': { by: 'check:design-lab-mirrors', note: '完整版要 python 锁 + tsc（本机约 30 秒）；推送前只跑纯 node 的结构 + mirrors 行号检查（2–3 秒）。画面不在这道门里比，主干每天比一次（lab-daily.yml）' },
  'check:site': { by: 'check:site-data', note: '完整 check:site 要整套官网构建产物与链接检查（本机约 150 秒以上）；推送前只跑其中的「官网数据是否过期」一项（单跑约 2 秒），输入范围见 GATE_INPUTS' },
  'lint:ci': { by: 'lint:changed', note: '全库 eslint 总警告数只在 CI 数；推送前只查改动文件（警告数不得比 base 多、错误一律拦）' },
})

/** 只在 CI 跑的门及理由。每个门只能出现一次；理由是写给下一个想把它接进来的人看的。 */
export const CI_ONLY = Object.freeze([
  {
    reason: '慢：单项本机 > 15 秒（或 90 秒内跑不完），超出推送前「典型 PR 60 秒内」的预算',
    gates: [
      'check:claude-hooks', // > 90 秒
      'check:generation-entrances', // 约 85 秒
      'check:packaged-deps', // 约 47 秒
      'check:git-delivery', // 约 43 秒
      'check:secrets', // 约 32 秒（提交时 pre-commit 已扫暂存区）
      'check:deadcode-knip', // Knip 全库扫描约 15 秒，含 node-test 约 18 秒；只在 CI 的 gates:contracts 跑
      'check:quality-gate-workflow', // 约 13 秒，且只在改 .github / 校验策略时有意义
      'lint:ci', // 全库 eslint；推送前只查改动文件，见 PARTIAL_LOCAL
    ],
  },
  {
    reason: '要 tsx 运行器；单项 3–15 秒，云端红得少，没接进推送前。要接就照 check:mcp-payload：SCAN_TESTS 里用 `node --import tsx` 起，输入范围登记进 GATE_INPUTS',
    gates: [
      'check:orphan-cables',
      'check:mcp-scope-reachable',
      'check:credential-origin',
      'check:reference-contract',
      'check:model-schema',
      'check:release-notes',
    ],
  },
  {
    reason: '纯 node、亚秒级，本该在推送前跑；暂留 CI 的原因：推送前选择器 pre-push-contracts.mjs 属于「测试与走查的临时目录归属」这个热点概念（近 14 天已有 10 个 fix，方向检查未做完），不往里面加登记。方向检查落地后接进推送前（PRE_PUSH_GATES + GATE_INPUTS，输入范围：workers/nomi-asset-relay/wrangler.toml 与该测试入口的 import 闭包）',
    gates: [
      'check:asset-relay', // 2026-10-31：中转站清理 / 统计 / 假 R2 桶；此前 *.node-test.mjs 不被任何车道认领，从来没人跑
    ],
  },
  {
    reason: '要网络 / 浏览器 / 构建产物 / python 锁 / electron 二进制，或随机器环境而变',
    gates: [
      'check:design-lab',
      'check:feedback-worker',
      'check:site',
      'check:electron-install', // 要 electron 二进制已下载
    ],
  },
  {
    reason: '2026-10-10 Windows 路径问题已修（scripts/lib/repoPaths.mjs，storyboard-owner / transport-assembly / spend-receipt 已接进推送前）；这三道在本机 Windows 实测绿，但要在进程里加载整个 electron/capabilityCore 的 TS 导入闭包并做变异自检（5–43 秒）、输入范围是 electron 全树，每次碰 electron 都跑一遍太贵，留在 CI',
    gates: [
      'check:model-face-frozen',
      'check:verb-host-conformance',
    ],
  },
  {
    reason: '扫描全仓受版本控制的 JS/TS 文件，并核对 nightly 走查清单。为避免每次推送全仓扫描，保留在 CI 的 gates:contracts，待推送前选择器覆盖这两类输入后再迁入',
    gates: [
      'check:security-policy',
    ],
  },
])

/** gates:contracts 脚本里的完整门列表：`run-gates-contracts.mjs` 之后所有不以 `--` 开头的词，不按名字前缀过滤。 */
export function parseContractGates(scriptText) {
  const words = String(scriptText).split(/\s+/).filter(Boolean)
  const runner = words.findIndex((word) => word.endsWith('run-gates-contracts.mjs'))
  if (runner < 0) throw new Error('gates:contracts 里找不到 run-gates-contracts.mjs——解析器需要同步')
  const advisory = words.slice(runner + 1).filter((word) => word.startsWith('--advisory='))
  const gates = words.slice(runner + 1).filter((word) => !word.startsWith('--'))
  return { gates, advisory }
}

/**
 * 声明核对：每道门必须恰好声明一次（推送前 / 别名 / 只在 CI 三选一）。返回问题列表（空 = 通过）。
 * prePushNames：推送前实际会跑的门岗名（PRE_PUSH_GATES + SCAN_TESTS + lint:changed + 正文门岗）。
 */
export function declarationProblems(gates, prePushNames, { aliases = PRE_PUSH_ALIASES, ciOnly = CI_ONLY, partial = PARTIAL_LOCAL } = {}) {
  const problems = []
  const ciOnlyFlat = ciOnly.flatMap((group) => group.gates)
  const unique = [...new Set(gates)]
  for (const gate of unique) {
    const declared = [prePushNames.has(gate), gate in aliases, ciOnlyFlat.includes(gate)].filter(Boolean).length
    if (declared === 0) problems.push(`${gate}：没有声明（加进 PRE_PUSH_GATES / SCAN_TESTS，或在 CI_ONLY 写明理由）`)
    if (declared > 1) problems.push(`${gate}：重复声明（推送前 / 别名 / 只在 CI 只能选一个）`)
  }
  for (const [index, gate] of ciOnlyFlat.entries()) {
    if (ciOnlyFlat.indexOf(gate) !== index) problems.push(`${gate}：在 CI_ONLY 里出现多次`)
    if (!unique.includes(gate)) problems.push(`${gate}：CI_ONLY 里的陈旧项（已不在 gates:contracts）`)
  }
  for (const [gate, { by }] of Object.entries(aliases)) {
    if (!unique.includes(gate)) problems.push(`${gate}：别名里的陈旧项`)
    if (!prePushNames.has(by)) problems.push(`${gate}：别名指向不存在的推送前门岗 ${by}`)
  }
  for (const [gate, { by }] of Object.entries(partial)) {
    if (!ciOnlyFlat.includes(gate)) problems.push(`${gate}：PARTIAL_LOCAL 里的门必须同时是 CI_ONLY（完整版只在 CI 跑）`)
    if (!prePushNames.has(by)) problems.push(`${gate}：PARTIAL_LOCAL 指向不存在的推送前门岗 ${by}`)
  }
  for (const group of ciOnly) if (String(group.reason).length < 10) problems.push(`CI_ONLY 有一组没写理由：${group.gates.join('、')}`)
  return problems
}
