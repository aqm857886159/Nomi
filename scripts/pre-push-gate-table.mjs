// gates:contracts（CI 的 Contracts job）里每一道门，在推送前钩子这边的去向：只有两种，必须明说——
//   · 推送前跑：它的名字在 pre-push-contracts.mjs 的 PRE_PUSH_GATES / SCAN_TESTS 里；
//   · 只在 CI 跑：必须出现在下面 CI_ONLY，并写明理由。每道门恰好声明一次。
//
// 原则（2026-10-09 协调会话定）：推送前钩子是加速器，CI 才是最终裁判。
//   推送前的目标是「常见改动在本机就红，不用等 40 分钟 CI」；故意绕过不在范围内，靠评审抓。
//   所以这里不追求「语义等价证明」，追求的是：不许有「悄悄只在 CI 跑」的门、选择范围必须从正本派生、部分覆盖必须明说。
//
// 为什么要这张表（2026-10-09 实证）：#1135 / #1133 / #1137 三个 PR 推送前钩子全绿、CI 才红（icon-semantics、store-lifetime、整库 typecheck），
// 每次多一轮约 40 分钟——这些门当时「悄悄只在 CI 跑」，没人声明过。新登记进 gates:contracts 的门若没在这里表态，
// scripts/pre-push-contracts.node-test.mjs 的结构测试直接红（完整门列表从 package.json 现算，run-gates-contracts.mjs 的 contractGates）。
//
// 理由里的耗时来自 2026-10-09 在 Windows 本机逐项实测（pnpm run 单项，机器有其它负载时偏高）。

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
      'check:generation-entrances', // 约 85 秒
      'check:packaged-deps', // 约 47 秒
      'check:secrets', // 约 32 秒（提交时 pre-commit 已扫暂存区）
      'check:deadcode-knip', // Knip 全库扫描约 15 秒，含 node-test 约 18 秒；只在 CI 的 gates:contracts 跑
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
    ],
  },
  {
    reason: '要网络 / 浏览器 / 构建产物 / python 锁 / electron 二进制，或随机器环境而变',
    gates: [
      'check:design-lab',
      'check:site',
    ],
  },
  {
    reason: '扫描全仓受版本控制的 JS/TS 文件，并核对 nightly 走查清单。为避免每次推送全仓扫描，保留在 CI 的 gates:contracts，待推送前选择器覆盖这两类输入后再迁入',
    gates: [
      'check:security-policy',
    ],
  },
])

/**
 * 声明核对：每道门必须恰好声明一次（推送前 / 只在 CI 二选一）。返回问题列表（空 = 通过）。
 * prePushNames：推送前实际会跑的门岗名（PRE_PUSH_GATES + SCAN_TESTS + lint:changed + 正文门岗）。
 */
export function declarationProblems(gates, prePushNames, { ciOnly = CI_ONLY, partial = PARTIAL_LOCAL } = {}) {
  const problems = []
  const ciOnlyFlat = ciOnly.flatMap((group) => group.gates)
  const unique = [...new Set(gates)]
  for (const gate of unique) {
    const declared = [prePushNames.has(gate), ciOnlyFlat.includes(gate)].filter(Boolean).length
    if (declared === 0) problems.push(`${gate}：没有声明（加进 PRE_PUSH_GATES / SCAN_TESTS，或在 CI_ONLY 写明理由）`)
    if (declared > 1) problems.push(`${gate}：重复声明（推送前 / 只在 CI 只能选一个）`)
  }
  for (const [index, gate] of ciOnlyFlat.entries()) {
    if (ciOnlyFlat.indexOf(gate) !== index) problems.push(`${gate}：在 CI_ONLY 里出现多次`)
    if (!unique.includes(gate)) problems.push(`${gate}：CI_ONLY 里的陈旧项（已不在 gates:contracts）`)
  }
  for (const [gate, { by }] of Object.entries(partial)) {
    if (!ciOnlyFlat.includes(gate)) problems.push(`${gate}：PARTIAL_LOCAL 里的门必须同时是 CI_ONLY（完整版只在 CI 跑）`)
    if (!prePushNames.has(by)) problems.push(`${gate}：PARTIAL_LOCAL 指向不存在的推送前门岗 ${by}`)
  }
  for (const group of ciOnly) if (String(group.reason).length < 10) problems.push(`CI_ONLY 有一组没写理由：${group.gates.join('、')}`)
  return problems
}
