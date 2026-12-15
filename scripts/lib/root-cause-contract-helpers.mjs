import path from 'node:path'

const HIGH_RISK_PREFIXES = [
  '.github/workflows/',
  // 花钱确认面（2026-09-03 加）：决定「这次花钱要不要问人、问在哪、谁的同意算数」的三处。
  // 加它们的理由是一次真事故：签发点无条件要求客户端凭证、而验证凭证的回调在两个生产装配点都没接——
  // 两件事分开看都不像 bug，合起来把「弹在调用方」的主确认面整个堵死：用户在 Claude Code 里点了同意
  // 也不算数，每次都被赶回 Nomi 应用，Nomi 没开就直接拒绝。这类改动必须写清「这一类的入口集在哪、
  // 防线是什么」才放行，不能只靠单点 review。
  'electron/capabilityCore/mcpGateConfirmation.ts',
  'electron/capabilityCore/generationDispatcher.ts',
  'electron/capabilityCore/runOwnedGenerationGateAuthority.ts',
  'electron/catalog/',
  'electron/assets/',
  'electron/comfyui/',
  'electron/image/',
  'electron/productionRun/',
  'electron/protocol/',
  'electron/providerAdapter/',
  'electron/tasks/',
  'electron/vendor/',
  'src/workbench/generationCanvas/runner/',
]

const HIGH_RISK_EXACT = new Set([
  'electron/ai/antigravityArtifacts.ts',
  'electron/hardenedFetch.ts',
  'electron/ipcSenderGuard.ts',
  'electron/workspace/workspaceRegistry.ts',
  'scripts/check-root-cause-contracts.mjs',
  'scripts/root-cause-contracts.mjs',
  'scripts/lib/root-cause-contract-helpers.mjs',
  'scripts/lib/context-attribution.mjs',
  // —— 交付闸门的执行体（2026-09-02 加）——
  // 收的是同一个风险形状：**静默失效**。它们坏掉时不会报错，只会安静地放行——
  // 一次没过门的 push、一份没扫过的凭据、一个压根没装上的钩子，和正常放行长得一模一样，
  // 只有事后在远端才看得见。当天实测：push 闸的戳只认「固定路径 + mtime」，主仓里一枚别处
  // 盖的旧戳把 gates 实际 exit=1 的分支放上了远端（docs/lessons/gate-stamps-must-be-keyed-to-tree-and-head.md）。
  // 进这张表 = 改它必须带根因合同 + 本次变化中的类级回归测试。
  //
  // 蓄意**不**收 self-check.sh / handoff-*.sh / model-doc-check.sh / stack-currency-check.sh：
  // 那些是提醒型（salience）hook，失效顶多少一层提示，不会把未验证的代码送出去；
  // 把它们也收进来，等于让改一句提示文案都要写合同——门岗一旦开始拦无辜的人，人就会开始绕过门岗。
  'scripts/claude-hooks/pre-push-check.sh', // R11 push 闸：跳过 git 快检的推送必须记进那棵树的绕口日志
  'scripts/claude-hooks/secret-guard.sh', // R25 提交前敏感数据扫描
  'scripts/install-claude-hooks.cjs', // 装配器：坏了 = 上面这些根本没装上
  'scripts/install-git-hooks.cjs',
])

export function normalized(file) {
  return String(file || '')
    .replaceAll(path.sep, '/')
    .replace(/^\.\//, '')
}

export function isTestFile(file) {
  return (
    /(?:^|\/)(?:tests?|__tests__)(?:\/|$)/i.test(file) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file) ||
    /\.node-test\.[cm]?js$/i.test(file)
  )
}

export function isHighRiskProductionFile(file) {
  const name = normalized(file)
  if (isTestFile(name) || name.endsWith('.md') || name.endsWith('.json')) return false
  return (
    HIGH_RISK_EXACT.has(name) ||
    name.startsWith('electron/runtime') ||
    HIGH_RISK_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    (name.startsWith('electron/') && /(?:ipc|store|repository)\.ts$/i.test(name))
  )
}

export function nonEmptyText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

export function nonEmptyTextArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every(nonEmptyText)
}

export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function scopeCovers(scope, file) {
  const cleanScope = normalized(scope)
  const cleanFile = normalized(file)
  if (cleanScope.endsWith('/**')) return cleanFile.startsWith(cleanScope.slice(0, -3))
  if (cleanScope.endsWith('/')) return cleanFile.startsWith(cleanScope)
  return cleanScope === cleanFile
}

export function pathExists(file, existingFiles) {
  const clean = normalized(file).replace(/\/\*\*$/, '')
  return clean.endsWith('/')
    ? [...existingFiles].some((candidate) => normalized(candidate).startsWith(clean))
    : existingFiles.has(clean) || [...existingFiles].some((candidate) => normalized(candidate).startsWith(`${clean}/`))
}

export function pathIsInScope(file, scopePaths) {
  return scopePaths.some((scope) => scopeCovers(scope, file))
}

export function fileExists(file, existingFiles) {
  return existingFiles.has(normalized(file))
}

function fileContent(file, fileContents) {
  if (fileContents instanceof Map) return fileContents.get(normalized(file))
  if (record(fileContents)) return fileContents[normalized(file)]
  return undefined
}

function hasNamedExport(source, name) {
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const declaration = new RegExp(
    `\\bexport\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|class|const|let|var|interface|type|enum)\\s+${escaped}\\b`,
  )
  if (declaration.test(source)) return true

  const exportLists = String(source).matchAll(/\bexport\s+(?:type\s+)?{([\s\S]*?)}/g)
  for (const match of exportLists) {
    for (const member of match[1].split(',')) {
      const parts = member.trim().split(/\s+as\s+/)
      const exported = (parts.length > 1 ? parts.at(-1) : parts[0]).trim()
      if (exported === name) return true
    }
  }
  return false
}

export function validateStructuralContract(contract, changed, existingFiles, label, fileContents) {
  const errors = []
  const scopePaths = Array.isArray(contract?.scope_paths) ? contract.scope_paths : []
  const regressionTests = Array.isArray(contract?.regression_tests) ? contract.regression_tests : []
  const evidence = contract?.structural_evidence

  if (!record(evidence)) {
    errors.push(`${label}: structural_evidence is required for structural contracts`)
    return errors
  }

  if (!nonEmptyTextArray(evidence.affected_paths)) {
    errors.push(`${label}: structural_evidence.affected_paths must be a non-empty string array`)
  } else {
    for (const affectedPath of evidence.affected_paths) {
      const clean = normalized(affectedPath)
      if (!fileExists(clean, existingFiles))
        errors.push(`${label}: structural affected path does not exist: ${affectedPath}`)
      if (!changed.has(clean))
        errors.push(`${label}: structural affected path was not changed in this diff: ${affectedPath}`)
      if (!pathIsInScope(clean, scopePaths))
        errors.push(`${label}: structural affected path is not covered by scope_paths: ${affectedPath}`)
    }
  }

  if (!nonEmptyText(evidence.behavior_preservation)) {
    errors.push(`${label}: structural_evidence.behavior_preservation is required`)
  }
  if (!nonEmptyText(evidence.verification_limits)) {
    errors.push(`${label}: structural_evidence.verification_limits is required`)
  }

  if (!Array.isArray(evidence.preserved_exports)) {
    errors.push(`${label}: structural_evidence.preserved_exports must be an array`)
  } else {
    for (const preserved of evidence.preserved_exports) {
      if (!record(preserved) || !nonEmptyText(preserved.path) || !nonEmptyText(preserved.name)) {
        errors.push(`${label}: every preserved_exports entry requires path and name`)
        continue
      }
      const cleanPath = normalized(preserved.path)
      if (!fileExists(cleanPath, existingFiles)) {
        errors.push(`${label}: preserved export path does not exist: ${preserved.path}`)
        continue
      }
      if (!changed.has(cleanPath))
        errors.push(`${label}: preserved export path was not changed in this diff: ${preserved.path}`)
      if (!pathIsInScope(cleanPath, scopePaths))
        errors.push(`${label}: preserved export path is not covered by scope_paths: ${preserved.path}`)
      const source = fileContent(cleanPath, fileContents)
      if (typeof source !== 'string') {
        errors.push(
          `${label}: preserved export cannot be verified because file contents are unavailable: ${preserved.path}`,
        )
      } else if (!hasNamedExport(source, preserved.name.trim())) {
        errors.push(`${label}: named export does not exist in ${preserved.path}: ${preserved.name}`)
      }
    }
  }

  for (const testFile of regressionTests) {
    const clean = normalized(testFile)
    if (!isTestFile(clean)) errors.push(`${label}: regression_tests entry is not a test file: ${testFile}`)
    if (!existingFiles.has(clean)) errors.push(`${label}: regression test does not exist: ${testFile}`)
    if (!changed.has(clean)) errors.push(`${label}: regression test was not changed in this diff: ${testFile}`)
  }
  return errors
}

/**
 * `invariant_owner_layer` 从这天（含）起必填（2026-09-07）。日期取合同文件名前缀；
 * 没有日期前缀的（fixture / 老命名）不追溯——追溯会把 200 多份历史合同一次性打红。
 */
export const INVARIANT_OWNER_LAYER_SINCE = '2026-09-07'

export function contractFileDate(file) {
  const match = /(?:^|\/)(\d{4}-\d{2}-\d{2})-/.exec(normalized(file))
  return match ? match[1] : null
}

/**
 * 「这条不变量归哪一层管、那一层有没有测试」——修完之后必须答的第三个问题（R21）。
 *
 * 为什么加它：合同已经逼你写清 symptom / direct_cause / class_root / prevention，
 * 但**没有一处逼你说出「这条不变量从此由谁守」**。于是「修在最早共享边界」经常落成
 * 一处补丁 + 一句承诺，而承诺没有 owner。填 `none` 是允许的诚实答案，代价是必须附一份
 * 结构工单——即「我知道没人管，工单在这」，而不是让它无声地变成没人管。
 */
export function validateInvariantOwnerLayer(contract, existingFiles, label) {
  const errors = []
  const owner = contract?.invariant_owner_layer
  if (!record(owner)) {
    errors.push(
      `${label}: invariant_owner_layer is required (which layer owns this invariant, and does that layer have tests); use layer "none" plus structural_ticket if nobody owns it yet`,
    )
    return errors
  }
  if (!nonEmptyText(owner.layer)) {
    errors.push(
      `${label}: invariant_owner_layer.layer must name the owning layer (a path or module), or the literal "none"`,
    )
  } else if (owner.layer !== 'none' && !pathExists(owner.layer, existingFiles)) {
    errors.push(`${label}: invariant_owner_layer.layer does not exist: ${owner.layer}`)
  }
  if (!Array.isArray(owner.tests)) {
    errors.push(
      `${label}: invariant_owner_layer.tests must be an array (empty means that layer has no tests, which requires a structural_ticket)`,
    )
    return errors
  }
  for (const testFile of owner.tests) {
    if (!nonEmptyText(testFile) || !isTestFile(normalized(testFile))) {
      errors.push(`${label}: invariant_owner_layer.tests entry is not a test file: ${testFile}`)
      continue
    }
    if (!fileExists(testFile, existingFiles)) {
      errors.push(`${label}: invariant_owner_layer test does not exist: ${testFile}`)
    }
  }
  const needsTicket = owner.layer === 'none' || owner.tests.length === 0
  if (!needsTicket) return errors
  if (!nonEmptyText(owner.structural_ticket)) {
    errors.push(
      `${label}: invariant_owner_layer requires structural_ticket when the owning layer is "none" or has no tests (an unowned invariant is a structural debt, not a detail)`,
    )
  } else if (!pathExists(owner.structural_ticket, existingFiles)) {
    errors.push(`${label}: invariant_owner_layer.structural_ticket does not exist: ${owner.structural_ticket}`)
  }
  return errors
}

/**
 * 「这条不变量碰到的状态，一共有几扇门」——动生产代码之前必须先数的那一问（R21，2026-09-11）。
 *
 * 为什么加它：合同已经逼你写清 class_root 和 same_class_entry_points，但那两项都是**叙述**——
 * 作者说他扫过了，门岗只能核对格式。2026-09-11 一天里连着三簇 bug 是同一个形状：
 * **不变量只在一扇门上实现，另一个入口绕过去**（画布落地的 6 条写入路径、付费收据的两个装配点、
 * `SkillRecord` 的 8 条投影）。三次都被当成独立的一处 bug 单独修了一遍，因为修的人被任务书框在
 * 一个文件里：他看得见症状那扇门，看不见另外几扇——而「去数一遍」这件事在高负载下没有人做。
 *
 * `doors` 把它变成机器能核对的东西：每条 `{kind, path, symbol}` 都要 path 存在、
 * 该文件真的还提到该 symbol（**不钉行号**，理由见 sourceMentionsSymbol）。门表用
 * `node scripts/door-map.mjs <mutator 符号或文件>` 生成，
 * 不是手写——手写的门表和「我扫过了」是同一种东西。
 *
 * `door_reduction` 问的是第二件事：**数完之后你把门合并了没有**。≥2 扇而一扇没减，
 * 必须写 `why_not`——允许不减（有时确实不该减），但不允许无声地不减。
 */
export const DOOR_MAP_SINCE = '2026-09-11'

/**
 * 复发检查字段（2026-10-02）：`detected_by` 记这个问题是谁先发现的，`recurrence_check_on` 记哪天回头查
 * 「同类还有没有回来」（默认合并日 + 30 天，由 scripts/eng-metrics.mjs 补默认）。
 * 新合同属于 recurring、高风险、或逃逸 bug（detected_by 为 user / post-release）时两项必填；
 * 老合同按文件名日期前缀豁免，追溯只会把几百份历史合同一次性打红。
 */
export const RECURRENCE_FIELDS_SINCE = '2026-10-02'
export const DETECTED_BY = ['user', 'post-release', 'walkthrough', 'ci', 'review']

export function validateDetectionFields(contract, changed, label) {
  const errors = []
  const detected = contract?.detected_by
  const checkOn = contract?.recurrence_check_on
  if (detected !== undefined && !DETECTED_BY.includes(detected)) {
    errors.push(`${label}: detected_by must be one of ${DETECTED_BY.join(' / ')}`)
  }
  if (checkOn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(checkOn))) {
    errors.push(`${label}: recurrence_check_on must be a YYYY-MM-DD date`)
  }
  const scopes = Array.isArray(contract?.scope_paths) ? contract.scope_paths : []
  const escaped = detected === 'user' || detected === 'post-release'
  const recurring = contract?.recurrence?.classification === 'recurring'
  const highRisk = [...changed].some(
    (file) => isHighRiskProductionFile(file) && scopes.some((scope) => scopeCovers(scope, file)),
  )
  if (recurring || highRisk || escaped) {
    if (detected === undefined)
      errors.push(`${label}: detected_by is required for recurring / high-risk / escaped-bug contracts`)
    if (checkOn === undefined)
      errors.push(`${label}: recurrence_check_on is required for recurring / high-risk / escaped-bug contracts`)
  }
  return errors
}

const DOOR_KINDS = new Set(['write', 'read'])
/**
 * 门只存在于 App 自己的状态代码里。门岗脚本、文档、测试改了不必进门表——
 * 它们不是「这个状态的入口」，把它们也收进来只会让作者为了过闸往门表里塞无关文件，
 * 而一张塞满无关文件的门表等于没有门表。
 */
const DOOR_ROOTS = ['src/', 'electron/']

/**
 * `@generated` 纯数据文件的 catch-22（2026-09-18，Higgsfield lane 挖出）。
 *
 * 一份机器生成的纯数据表（码表快照、词典、夹具清单）是 `.ts`、住在 door root 下、又在
 * `scope_paths` 里，于是它两头不是人：**不在 scope 里**算「scope 画小了」，**在 scope 里**又被
 * 当成「改了门表之外的文件」——而纯数据文件**不可能有门**：它没有写入口也没有读入口，
 * 它就是被读的那份数据本身。
 *
 * 过去只能靠手写一条假门（随便指一行 + 编个 symbol）糊过去，那比没门岗更糟：门表从此
 * 不可信，而门表正是 R21 用来替代「我扫过了」这句话的东西。
 *
 * 判据要两条同时成立，**不能只看标记**——否则在任何文件顶上写一行 `@generated` 就能免门：
 *   ① 文件头有 `@generated` 标记（生成器写的，人不该改这个文件）；
 *   ② 文件里没有可执行声明（function / class / 箭头函数 / 控制流）——它真的只是数据。
 * 只满足①的（生成出来的**代码**）照常要门表：它有行为，就有入口。
 */
const EXECUTABLE_DECLARATION = /\bfunction\b|\bclass\s+[A-Za-z_$]|=>|\bif\s*\(|\bfor\s*\(|\bwhile\s*\(|\bswitch\s*\(/

function isGeneratedDataFile(file, fileContents) {
  const source = fileContent(normalized(file), fileContents)
  if (typeof source !== 'string') return false
  const header = source.split('\n').slice(0, 10).join('\n')
  if (!/@generated\b/.test(header)) return false
  return !EXECUTABLE_DECLARATION.test(source)
}

function isDoorGovernedFile(file) {
  const name = normalized(file)
  if (isTestFile(name) || name.endsWith('.md') || name.endsWith('.json')) return false
  return DOOR_ROOTS.some((root) => name.startsWith(root))
}

/**
 * 门的身份 =「哪个文件里的哪个符号」，**不含行号**（2026-09-18）。
 *
 * 此前身份里钉着行号（`path:line` 那一行必须提到 symbol）。行号不是这份状态的性质，
 * 是这份状态**在某一刻的排版**：门一扇没增没减，只要有人在同一个文件上面插了两行注释，
 * 门表就报「door does not resolve」。于是 2026-09-11 起长出一整族没有信息量的提交——
 * 「门表的行号跟上 xxx 的瘦身」——批次 3 一次集成就修了 16 处漂移，
 * 而这些提交一次都没有发现过真正的门增删。门岗于是在教人「红了就重跑一下工具」，
 * 这正是 R17 说的把防线建错层：判据要落在**不变量**上，不落在排版上。
 *
 * 改成整文件的**整词**匹配后：门被删掉（那个文件不再提到这个符号）照样红，
 * 门被挪行、被格式化、被别人在上面插几行 —— 不红。
 *
 * 为什么是整词而不是 `includes`：`includes` 让 `applyCanvas` 被 `applyCanvasToolCall` 顶着算数，
 * 于是删掉真正那扇门也不会红——一条永远绿的判据比没有判据更糟。
 */
function sourceMentionsSymbol(source, symbol) {
  const text = String(source)
  const escaped = symbol.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // JS 标识符可以含 $ 与 _，`\b` 认不出它们的边界，所以自己写两侧的前后瞻。
  return new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`).test(text)
}

/** 同一个 {kind, path, symbol} 只可能是同一扇门；出现两条 = 门表是手写/手改的。 */
function doorIdentity(door) {
  return `${door.kind}|${normalized(door.path)}|${String(door.symbol).trim()}`
}

export function validateDoorMap(contract, changed, existingFiles, label, fileContents) {
  const errors = []
  const scopePaths = Array.isArray(contract?.scope_paths) ? contract.scope_paths : []
  const doors = contract?.doors
  const doorPaths = new Set()
  const doorIdentities = new Set()

  if (!Array.isArray(doors) || doors.length === 0) {
    errors.push(
      `${label}: doors is required — 列出这条不变量碰到的状态的全部写入口与读入口` +
        `，每条 {kind:"write"|"read", path, symbol}；用 \`node scripts/door-map.mjs <mutator 符号或文件>\` 生成，别手写`,
    )
  } else {
    for (const door of doors) {
      if (!record(door) || !DOOR_KINDS.has(door.kind) || !nonEmptyText(door.path) || !nonEmptyText(door.symbol)) {
        errors.push(`${label}: every doors entry requires kind "write" or "read", path, and symbol`)
        continue
      }
      // 行号不是门的身份（见 sourceMentionsSymbol 抬头）。留着一份旧形状的门表 = 两套身份并存，
      // 而这正是「行号跟上」那族提交的来源，所以这里硬红，不静默忽略。
      if (door.line !== undefined) {
        errors.push(
          `${label}: doors entry must not carry a line number — 门的身份是 path + symbol` +
            `，行号只是某一刻的排版；重跑 \`node scripts/door-map.mjs <mutator 符号或文件>\` 取当前门表`,
        )
        continue
      }
      const identity = doorIdentity(door)
      if (doorIdentities.has(identity)) {
        errors.push(
          `${label}: duplicate door ${identity} —— 同一个符号在同一个文件里只算一扇门` +
            `（门表用 node scripts/door-map.mjs 生成，别手写）`,
        )
        continue
      }
      doorIdentities.add(identity)
      const clean = normalized(door.path)
      doorPaths.add(clean)
      if (!fileExists(clean, existingFiles)) {
        errors.push(`${label}: door path does not exist: ${door.path}`)
        continue
      }
      const source = fileContent(clean, fileContents)
      if (typeof source !== 'string') {
        errors.push(`${label}: door cannot be verified because file contents are unavailable: ${door.path}`)
      } else if (!sourceMentionsSymbol(source, door.symbol.trim())) {
        errors.push(
          `${label}: door does not resolve — ${door.path} does not mention ${door.symbol}` +
            `（这扇门没了或改了名：重跑 node scripts/door-map.mjs 取当前门表）`,
        )
      }
    }
  }

  const reduction = contract?.door_reduction
  if (
    !record(reduction) ||
    !Number.isInteger(reduction.before) ||
    reduction.before < 0 ||
    !Number.isInteger(reduction.after) ||
    reduction.after < 0
  ) {
    errors.push(`${label}: door_reduction requires integer before/after (修之前几扇门、修之后还剩几扇)`)
  } else {
    if (Array.isArray(doors) && doors.length > 0 && reduction.after !== doors.length) {
      errors.push(
        `${label}: door_reduction.after (${reduction.after}) must equal doors.length (${doors.length})` +
          ` —— doors 记的是修完之后还剩下的门`,
      )
    }
    if (reduction.before >= 2 && reduction.after >= reduction.before && !nonEmptyText(reduction.why_not)) {
      errors.push(
        `${label}: door_reduction.why_not is required — ${reduction.before} 扇门一扇没减` +
          `，允许不减但不允许无声地不减（说清为什么这些入口必须各自存在）`,
      )
    }
  }

  // 本次删掉的文件不可能再有门（门的 path 必须存在）；它只有在 legacy_paths.removed_paths 里明确声明
  // 「这是删掉的旧路径」才不算漏数。没声明的删除照样当门没数全。
  const declaredRemoved = new Set(
    (Array.isArray(contract?.legacy_paths?.removed_paths) ? contract.legacy_paths.removed_paths : []).map(normalized),
  )
  const strays = [...changed]
    .filter(
      (file) =>
        isDoorGovernedFile(file) &&
        !isGeneratedDataFile(file, fileContents) &&
        pathIsInScope(file, scopePaths) &&
        !doorPaths.has(normalized(file)),
    )
    .filter((file) => existingFiles.has(normalized(file)) || !declaredRemoved.has(normalized(file)))
    .sort()
  for (const file of strays) {
    errors.push(
      `${label}: changed production file is not in the door map: ${file}` +
        `（改了门表之外的文件 = 门没数全，或者这份合同的 scope_paths 画大了）`,
    )
  }
  return errors
}
