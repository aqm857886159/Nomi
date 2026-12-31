#!/usr/bin/env node
// 五件写出第二份就会出事的事，只许各在一处写（R33）：选当前生成任务、失败后再发、花钱批准、认项目身份、判失败原因。
// 前三件多出一份会多扣钱或重复发，第四件会把两个项目弄混，第五件会把失败原因说错。
// 每件怎么认在 concept-owners-*.mjs，正反例在两份 .node-test.mjs。
// docs/engineering/concept-owners/ 是「这件事归谁管」的速查，不登记、没更新都不拦。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findApprovalDecisionBypass } from './concept-owners-approval.mjs'
import { findFailureDecisionBypass, findIdentityDrift, findResendOwnerBypass, findShotJobSelections } from './concept-owners-scan.mjs'
import { PRODUCTION_ROOTS, isScannableSource } from './concept-owners-source.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'

export const RULES = [
  { rule: 'shot-job-selection', find: findShotJobSelections, title: '主人之外自行选择当前生成任务',
    hint: '只传镜号或节点地址给 productionShotJobs，不在消费者筛选、排序或取账本首末项。' },
  { rule: 'resend-owner-bypass', find: findResendOwnerBypass, title: '主人之外自己定「失败后能不能再发一次」',
    hint: '「结果未知」是哪几个状态，问 electron/shared/productionJobOpenAs；替别的 Run 放掉节点占用，只在画布单镜主人的收尾、重发准入和交给观察者那几处。' },
  { rule: 'approval-decision-bypass', find: findApprovalDecisionBypass, title: '付费链上自己写出「已批准」',
    hint: '批没批准只由 runOwnedGenerationGateAuthority 核过收据再说；别处只转交它给的结论，不写恒真的 confirmed。' },
  { rule: 'identity-comparator', find: findIdentityDrift, title: '又长出一份身份比对，或者原来那份比的东西变了',
    hint: '改成 import 已有的那个比对函数；真要改比哪几样，同一次改 concept-owners-scan.mjs 的 IDENTITY_COMPARATOR_HOMES 并说明为什么。' },
  { rule: 'failure-decision-bypass', find: findFailureDecisionBypass, title: '主人之外自己判失败（类别 / 公开码 / 动作）',
    hint: '失败怎么判只归 electron/shared/observability/errorTaxonomy：改成调 decideProblem（或界面投影 classifyGenerationError），出口只做语言 / 受众的呈现；语言、pi 瞬时、任务来源作为输入事实传进去，不在出口对原文做子串 / 正则认码，也不在出口覆盖类别 / 公开码 / 动作。' },
]

function main(repoRoot) {
  const files = trackedFiles({ cwd: repoRoot, roots: PRODUCTION_ROOTS }).filter(isScannableSource)
  const texts = new Map()
  const read = (file) => {
    if (!texts.has(file)) texts.set(file, fs.readFileSync(path.join(repoRoot, file), 'utf8'))
    return texts.get(file)
  }
  let count = 0
  for (const { rule, find, title, hint } of RULES) {
    const hits = find({ files, read })
    if (hits.length === 0) continue
    count += hits.length
    console.error(`\n✖ ${title}（${rule}，${hits.length} 处）`)
    for (const hit of hits) {
      const what = [hit.symbol, hit.value ?? hit.detail].filter(Boolean).join('：')
      console.error(`  - ${hit.path}${hit.line ? `:${hit.line}` : ''}${what ? `  ${what}` : ''}`)
    }
    console.error(`  → ${hint}`)
  }
  if (count > 0) process.exitCode = 1
  else console.log(`✅ 选任务、再发、批准、认项目、判失败：${files.length} 份源码里没有第二份`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
}
