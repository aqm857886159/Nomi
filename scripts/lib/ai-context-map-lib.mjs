import { createHash } from 'node:crypto'
import path from 'node:path'
import { hasSymbolDeclaration, validateArchitectureAnchors } from '../docs-index-lib.mjs'
import { gitPaths } from './gitPaths.mjs'

export const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
export const timings = {
  A_RESIDENT: '常驻',
  B_PATH_SCOPED: '按路径',
  C_LINKED_LIVING_DOCS: '被指到才读',
  D_SEARCHABLE_HISTORY: '搜索命中',
  E_CODE_TEMPLATES: '搜索命中',
  F_OUT_OF_REPO: '仓外抽查',
}

const harness = new Set([
  '.codex/config.toml',
  '.claude/settings.json',
  'scripts/git-hooks.json',
  'scripts/claude-hooks-registry.cjs',
  'scripts/install-claude-hooks.cjs',
  'scripts/install-git-hooks.cjs',
])
const injected = new Set([
  'scripts/edit-time-reminder.mjs',
  'scripts/build-capability-index.mjs',
  'scripts/fix-churn.mjs',
  'scripts/main-checkout-follow.mjs',
  'scripts/eng-metrics.mjs',
  'scripts/daily-radar-session.mjs',
  'scripts/check-dispatch-brief.mjs',
])
const design = new Set([
  'Design.md',
  'docs/design/nomi-design-system.md',
  'docs/design/design-process.md',
  'docs/design/page-design-process.md',
  'docs/design/nomi-design-flow-howto.md',
  'docs/design/nomi-design-flow-image2-gate.md',
  'docs/design/nomi-agent-interaction.md',
  'docs/design/nomi-agent-interaction-implementation-contract.md',
  'docs/design/nomi-cards-design-v1.md',
  'docs/design/peers.json',
])
const living = new Set([
  'docs/README.md',
  'docs/coding-standards.md',
  'docs/release-process.md',
  'docs/quickstart.md',
  'docs/user-guide.md',
  'docs/provider-integration.md',
  'docs/skill-pack-format.md',
  'CHANGELOG.md',
  'CLA.md',
  'CODEX-HANDOFF.md',
  'MARKET-RESEARCH.md',
])

// 有序的首次命中规则。运行时注入优先于 check-*，局部指令优先于所在的源码或评测目录。
const buckets = [
  ['A1_root_instructions', '根目录编码代理指令', /^(?:CLAUDE|AGENTS)\.md$/],
  ['A2_harness_config', '编码代理和钩子的配置与安装入口', harness],
  ['A3_claude_hooks', 'Claude 钩子及其运行时注入脚本', injected],
  ['A3_claude_hooks', 'Claude 钩子及其运行时注入脚本', /^scripts\/claude-hooks\/[^/]+\.sh$/],
  ['B1_subdir_claude_md', '进入子目录时生效的局部指令', /\/CLAUDE\.md$/],
  ['B2_dev_agent_skills', '开发期编码代理技能与配套材料', /^(?:\.agents\/skills|agent-skills)\//],
  ['C1_architecture_now', '现行架构索引', /^docs\/ARCHITECTURE-NOW\.md$/],
  ['C2_design_system', '现行设计系统与交互合同', design],
  ['C3_engineering_rules_and_registries', '工程规则与登记表', /^docs\/engineering(?:-rules\.md$|\/)/],
  ['C4_glossary_and_lessons', '术语表与经验索引', /^docs\/(?:GLOSSARY\.md$|lessons\/)/],
  ['C5_other_living_docs', '使用、接入与发布等现行文档', living],
  [
    'C5_other_living_docs',
    '使用、接入与发布等现行文档',
    /^(?:README[^/]*\.md$|docs\/(?:integrate-with-your-agent[^/]*\.md$|(?:guide|architecture|models|workflow|release)\/))/,
  ],
  ['D1_plan', '历史方案', /^docs\/plan\//],
  ['D2_research', '历史调研', /^docs\/research\//],
  ['D3_audit', '历史审计', /^docs\/audit\//],
  ['D4_fixes', '修复与复盘材料', /^docs\/fixes\//],
  ['D5_superpowers', '历史任务计划与规格', /^docs\/superpowers\//],
  ['D6_design_boards_and_mockups', '设计清单、样张和历史稿', /^docs\/design\//],
  ['D7_other_historical_docs', '其余历史文档与证据', /^docs\//],
  ['E2_tests_and_evals', '测试、夹具与评测', /^(?:tests|evals)\/|\.(?:test|node-test|spec)\.[^/]+$/],
  [
    'A4_git_hooks_and_gate_prompts',
    'Git 钩子、门岗及规则提示',
    /^scripts\/(?:(?:git-hook|pre-push-contracts)\.mjs$|check-[^/]+\.(?:mjs|cjs|ts)$|eslint-rules\/)/,
  ],
  ['E1_product_source', '产品源码和资源', /^(?:src|electron|worker|infra)\//],
  ['E3_scripts_and_ci', '开发脚本与持续集成', /^(?:scripts|\.github)\//],
  ['E4_product_runtime_skills', '产品内置的创作者技能', /^skills\//],
  ['E5_repo_config_and_static', '其余配置和静态资源', /.*/],
]

export function classifyTrackedFile(relPath) {
  const [subBucket, rationale] = buckets.find(([, , rule]) =>
    rule instanceof Set ? rule.has(relPath) : rule.test(relPath),
  )
  const layer = Object.keys(timings).find((name) => name[0] === subBucket[0])
  return { layer, subBucket, loadingTiming: timings[layer], rationale }
}

// SHA-256 哈希链，每个 32 位字用拒绝采样映射到剩余区间，避免取模偏差。
export function sampleTrackedFilesDeterministic(trackedFiles, seedHex, count = 20) {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('sample-count 必须是非负整数')
  const files = [...trackedFiles].sort(compare)
  let block = createHash('sha256').update(seedHex).digest()
  let offset = 0
  function next() {
    if (offset === block.length) {
      block = createHash('sha256').update(block).digest()
      offset = 0
    }
    const result = block.readUInt32BE(offset)
    offset += 4
    return result
  }
  const n = Math.min(count, files.length)
  for (let i = 0; i < n; i++) {
    const range = files.length - i
    const limit = Math.floor(2 ** 32 / range) * range
    let word = next()
    while (word >= limit) word = next()
    const j = i + (word % range)
    ;[files[i], files[j]] = [files[j], files[i]]
  }
  return files.slice(0, n)
}

export function rank(counts, key, limit) {
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || compare(a, b))
    .slice(0, limit)
    .map(([name, count]) => ({ [key]: name, count }))
}

export function targetInfo(files, target) {
  return { exists: files.has(target), lastCommitDate: files.get(target)?.lastCommitDate ?? null }
}

const posix = path.posix
const sourceExt = /\.(?:[cm]?[jt]sx?|json)$/i
const architectureFile = /^[\w./-]+$/
const inline = /^([\w./@+\u4e00-\u9fff-]+)(?:#([\w$-]+)|:(\d+))?$/
const mdLink = /\[[^[\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)[\]"`<>]+))(?:\s+["'][^"'\n]*["'])?\s*\)/g
const codeSpan = /`([^`\n]+)`/g
// 只取仓内路径的完整词，避免从外链域名、glob、占位符和句末标点截出伪文件名。
const explicit =
  /(?<![\w./@\\*-])(?:\.{1,2}\/|[\w.-]+\/)[\w./@\u4e00-\u9fff+-]+\.[a-zA-Z0-9]+(?:#[\w$-]+|:\d+)?(?![\w/*-])/g
const repoDirs = [
  'docs',
  'src',
  'electron',
  'scripts',
  'tests',
  'evals',
  'skills',
  '.agents',
  'agent-skills',
  'worker',
  'infra',
  '.github',
  '.codex',
  '.claude',
]
const gitHooks = new Set([
  'scripts/git-hook.mjs',
  'scripts/pre-push-contracts.mjs',
  'scripts/check-direction-trailer.mjs',
])

function parseReference(raw, link, architecture = false) {
  if (!raw || /^(?:#|\/\/|[a-z][\w+.-]*:\/\/|mailto:|data:)/i.test(raw)) return
  if (link) {
    try {
      raw = decodeURIComponent(raw)
    } catch {
      // 未转义的百分号也可能属于文件名。
    }
    const [file, fragment] = raw.replaceAll('\\', '/').split(/[?#]/)
    if (!file) return
    const numbered = /^(.*):(\d+)$/.exec(file)
    if (numbered) return { file: numbered[1], number: numbered[2] }
    const symbol = sourceExt.test(file) && /^[a-z_$][\w$]*$/i.test(fragment ?? '') ? fragment : null
    return { file, symbol }
  }
  const match = inline.exec(raw)
  if (!match) return
  const [, file, fragment, number] = match
  if (!fragment && !number && !/\.\w+$/.test(file)) return
  const symbol = /^[a-z_$][\w$]*$/i.test(fragment ?? '') ? fragment : null
  // 架构表的 file#symbol 和 file:NNN 一律相对仓库根，与 validateArchitectureAnchors 一致。
  if (architecture && (symbol || number) && architectureFile.test(file)) {
    return { file, symbol, number, architectureAnchor: true }
  }
  return { file, symbol: /\.(?:md|html?)$/i.test(file) ? null : symbol, number }
}

function resolveReference(source, { file, architectureAnchor }, link, known) {
  const rootPath = posix.normalize(file.replace(/^\//, ''))
  const local = posix.join(posix.dirname(source), file)
  if (architectureAnchor || file.startsWith('/')) return rootPath
  if (link || file.startsWith('../')) return local
  if (file.startsWith('./')) return known(local) || !known(rootPath) ? local : rootPath
  return known(rootPath) || !known(local) ? rootPath : local
}

function symbolExists(root, target, symbol, span) {
  // 只把已跟踪的仓内文件传给会读盘的校验器。原格式走架构门岗，扩展格式复用同一声明判据。
  if (span && architectureFile.test(target)) {
    const anchor = '`' + target + '#' + symbol + '`'
    return validateArchitectureAnchors(root, anchor).errors.length === 0
  }
  return hasSymbolDeclaration(path.join(root, target), symbol)
}

// 每份 Markdown 独立维护围栏和注释状态。只遮掉非正文，保留原行号和注释两侧的引用。
function createMarkdownProseFilter() {
  let fence = ''
  let comment = false
  return (row) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(row)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && row.trim() === marker) fence = ''
      return ''
    }
    if (!comment && marker) {
      fence = marker
      return ''
    }
    if (comment) row = '<!--' + row
    return row.replace(/<!--.*?(-->|$)/gs, (_, end) => {
      comment = !end
      return ' '
    })
  }
}

function hasRepoPrefix(file, roots) {
  const slash = file.indexOf('/')
  if (slash < 1) return false
  const prefix = file.slice(0, slash)
  return prefix === '.' || prefix === '..' || roots.has(prefix)
}

function scanLine(text, visit, architecture, hook) {
  const rest = (hook ? text.replace(/\$(?:\{[\w_]+\}|\w+)\//g, '') : text)
    .replace(mdLink, (_, bracket, plain) => {
      visit(parseReference(bracket ?? plain, true), 'link')
      return ' '
    })
    .replace(codeSpan, (whole, raw) => {
      const ref = parseReference(raw, false, architecture)
      if (!ref) return whole
      visit(ref, 'span')
      return ' '
    })
  for (const [raw] of rest.matchAll(explicit)) visit(parseReference(raw, false), 'path')
}

export function createReferenceScan(root, files) {
  const roots = new Set(repoDirs)
  const dirs = new Set(['.'])
  // outputs/ 等被忽略的产物目录可能残留已跟踪的证据。证据本身仍可引用，但不能据此推断整棵目录。
  const ignored = new Set(
    files.has('.gitignore')
      ? gitPaths(['ls-files', '--cached', '--ignored', '--exclude-from=.gitignore'], { cwd: root })
      : [],
  )
  for (const file of files.keys()) {
    if (file.includes('/') && !ignored.has(file)) roots.add(file.split('/', 1)[0])
    for (let dir = posix.dirname(file); !dirs.has(dir); dir = posix.dirname(dir)) dirs.add(dir)
  }
  const known = (file) => files.has(file) || dirs.has(file)
  const inbound = new Map()
  const dead = new Map()
  const hookStalePlanOrResearchRefs = []
  const symbols = new Map()

  function scan({ path: source, subBucket }, text) {
    const hook = subBucket === 'A3_claude_hooks' || gitHooks.has(source) || harness.has(source)
    const architecture = source === 'docs/ARCHITECTURE-NOW.md'
    const prose = /\.md$/i.test(source) ? createMarkdownProseFilter() : null
    const issues = []
    let line = 0
    function visit(ref, format) {
      if (!ref) return
      const { file, symbol, number } = ref
      const target = resolveReference(source, ref, format === 'link', known).replace(/\/$/, '')
      if (target === '..' || target.startsWith('../') || posix.isAbsolute(target)) return
      if (format !== 'link' && !ref.architectureAnchor && !known(target) && !hasRepoPrefix(file, roots)) return
      const exists = files.has(target)
      if (exists && source !== target) {
        if (!inbound.has(target)) inbound.set(target, new Set())
        inbound.get(target).add(source)
      }
      if (hook && /^docs\/(?:plan|research)\//.test(target) && !dirs.has(target)) {
        hookStalePlanOrResearchRefs.push({ source, line, target, ...targetInfo(files, target) })
      }
      if (number) {
        issues.push({ line, kind: 'brittleLineAnchor', target, targetLine: Number(number) })
      } else if (symbol) {
        if (!exists) {
          issues.push({ line, kind: 'missingFileSymbolAnchor', target, symbol })
          return
        }
        const key = target + '#' + symbol
        if (!symbols.has(key)) symbols.set(key, symbolExists(root, target, symbol, format === 'span'))
        if (!symbols.get(key)) issues.push({ line, kind: 'missingSymbolAnchor', target, symbol })
      } else if (!known(target)) {
        issues.push({ line, kind: 'deadPathOrLinkRef', target })
      }
    }
    for (const raw of text.split('\n')) {
      line++
      const row = prose ? prose(raw) : raw
      if (row.includes('/') || row.includes('`') || row.includes('](')) scanLine(row, visit, architecture, hook)
    }
    if (issues.length) dead.set(source, issues)
  }
  return { scan, inbound, dead, hookStalePlanOrResearchRefs }
}

export function referenceStats(rows, { inbound, dead }, full) {
  const incoming = new Map()
  const byKind = { missingFileSymbolAnchor: 0, missingSymbolAnchor: 0, brittleLineAnchor: 0, deadPathOrLinkRef: 0 }
  let totalInboundEdges = 0
  let totalDeadAnchors = 0
  const byFile = []
  for (const { path: file } of rows) {
    const count = inbound.get(file)?.size
    if (count) {
      totalInboundEdges += count
      incoming.set(file, count)
    }
    const issues = dead.get(file)
    if (!issues) continue
    totalDeadAnchors += issues.length
    for (const issue of issues) byKind[issue.kind]++
    byFile.push({ path: file, count: issues.length, anchors: full ? issues : issues.slice(0, 5) })
  }
  byFile.sort((a, b) => b.count - a.count || compare(a.path, b.path))
  return {
    inboundRefs: {
      totalInboundEdges,
      filesWithInboundRefs: incoming.size,
      unreferencedFileCount: rows.length - incoming.size,
      topReferenced: rank(incoming, 'path', 15),
    },
    deadAnchors: {
      totalDeadAnchors,
      byKind,
      filesWithDeadAnchors: byFile.length,
      byFile: full ? byFile : byFile.slice(0, 20),
    },
  }
}
