import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

// 核心流程冒烟（2026-09-22 用户拍板，docs/plan/2026-09-22-core-flow-smoke-three-defenses.md）：
// 除 docs_only 和 PR 的 static_checks_only（H4）外，两种夹具各跑一遍。09-22 那次回归坏在共享的 CSS 开关上，
// 画布套件因为「没改到 generationCanvas」被分类器跳过，核心流程三件事全坏、CI 全绿。
// 夹具清单的唯一 owner 在这里（CI matrix、合后收据要的 check 名都从它派生，check-quality-gate-workflow 钉死）。
export const CORE_SMOKE_FIXTURES = Object.freeze(['empty', 'used'])
// 阻断门只有 empty（2026-09-22 用户拍板）。used 照跑、照传证据，但**不判**：
// 实测同一份代码连跑 5 次只有 1 次全绿，三种失败都出自还没修的小窗布局问题
// （批量栏压住缩放条 / 托盘贴边被 clamp / toast 盖住弹窗钮），
// 实测见 9b5f715cd 的 2026-09-22-core-smoke-negative-control 记录。把一条 5 次绿 1 次的检查
// 装成必过门 + 合后收据的 success-only，等于把假红制度化，这正是本防线要根除的东西。
// **升阻断的条件**：那三条布局 bug 修完，且 used 连跑 5 次全绿——届时把 'used' 加进下面这行即可，
// CI 的 continue-on-error 与合后收据都从它派生，不必再改别处。
export const CORE_SMOKE_BLOCKING_FIXTURES = Object.freeze(['empty'])
export const CORE_SMOKE_ADVISORY_FIXTURES = Object.freeze(CORE_SMOKE_FIXTURES.filter((f) => !CORE_SMOKE_BLOCKING_FIXTURES.includes(f)))
export const coreSmokeCheckName = (fixture) => `Core Flow Smoke (${fixture})`
export const CORE_SMOKE_CHECK_NAMES = Object.freeze(CORE_SMOKE_FIXTURES.map(coreSmokeCheckName))
export const CORE_SMOKE_BLOCKING_CHECK_NAMES = Object.freeze(CORE_SMOKE_BLOCKING_FIXTURES.map(coreSmokeCheckName))
export const CORE_SMOKE_ADVISORY_CHECK_NAMES = Object.freeze(CORE_SMOKE_ADVISORY_FIXTURES.map(coreSmokeCheckName))

const FULL_POLICY = Object.freeze({
  coreSmoke: true,
  unit: 'full',
  desktop: true,
  journeys: true,
  spendWalks: true,
  disclosureWalks: true,
  canvas: 'full',
  performance: true,
  package: true,
  visual: true,
  popup: true,
  orphan: true,
  hooks: true,
  evals: true,
})

// Validation infrastructure changes exercise the gate itself. They still run
// the full functional lanes, but performance and packaging are separate risk
// surfaces and must not turn runner variance into an unrelated merge blocker.
const VALIDATION_INFRASTRUCTURE_POLICY = Object.freeze({
  coreSmoke: true,
  unit: 'full',
  desktop: true,
  journeys: true,
  spendWalks: false,
  disclosureWalks: false,
  canvas: 'full',
  performance: false,
  package: false,
  visual: false,
  popup: false,
  orphan: false,
  hooks: false,
  evals: false,
})

const VALIDATION_INFRASTRUCTURE_PATTERNS = [
  /^\.github\/(?:actions|workflows)\//,
  /^scripts\/(?:validation-policy|select-quality-gate-profile|check-quality-gate-workflow|real-user-test-gates|test-system|test-focused|check-test-waits|git-delivery|canvas-performance-verdict|eval-journey|check-board-parity|check-error-registries|.*walkthrough)(?:\.|$)/,
  /^tests\/system(?:\/|$)/,
  // 核心冒烟的清单 / 夹具 / 跑法：改它等于改每个 PR 都要过的那道闸。
  /^tests\/ux\/core-smoke\//,
  /^tests\/ux\/(?:canvas-real-suite|canvas-performance-(?:benchmark|verdict))(?:\.|$)/,
  // 走查的**共享 harness**（下划线前缀那一族：_launchApp / _assert / _canvasHit / _feel …）。
  // 它们是所有 Electron 走查的启动器、断言库和命中判据——改一行等于改全部走查的地基，
  // 可此前没有任何 pattern 认领它们，会被判成 isolated_change 走 focused（2026-09-12 补，
  // 判据与先红后绿的证据见 scripts/run-gates-tests.node-test.mjs）。下划线前缀是判据的一部分：
  // 具名走查脚本（tests/ux/smoke.e2e.mjs 等）只是单个场景，不该把整台机器拖进全量。
  /^tests\/ux\/_[^/]+\.(?:mjs|cjs|js|ts|mts)$/,
  /^(?:eslint|playwright|vitest)\.config\.(?:ts|mts|cts|js|mjs|cjs)$/,
]

// 上面那张表里，合并请求上只由静态检查和单测自己判的：检查脚本本身、它们的测试、代码风格和单测的配置。
// 改它们动不了应用的任何一屏，不开走查和画布；合入主干那一遍照旧全开。来由：30 天里 60 轮只因为这几样多开了 7 台，没有一轮是走查或画布抓到的。
const CONTRACTS_ONLY_INFRASTRUCTURE_PATTERNS = [
  /^scripts\/[^/]+\.node-test\.mjs$/,
  /^scripts\/(?:git-delivery|check-(?:quality-gate-workflow|test-waits|board-parity|error-registries))\.mjs$/,
  /^(?:eslint|vitest)\.config\.(?:ts|mts|cts|js|mjs|cjs)$/,
]
const isValidationInfrastructure = (path, pullRequest) =>
  matchesAny(path, VALIDATION_INFRASTRUCTURE_PATTERNS) && !(pullRequest && matchesAny(path, CONTRACTS_ONLY_INFRASTRUCTURE_PATTERNS))

// 纯文档判据（docs_only）的唯一 owner。docs/ 与 marketing/ 是整棵子树；根目录另有三族
// 不进桌面端打包产物、也不需要起 Electron 核心冒烟的文件：README*（含 README.zh-CN.md）、
// 以及根目录的 AGENTS.md / CLAUDE.md。注意：它们仍会被多条单测直接读取以核对公开口径与契约
//（如 nomiMcpProductionRuns.test.ts 读 README.md / docs/guide/capability-core-cli-mcp.md /
// docs/integrate-with-your-agent.md、telemetryClaims.test.ts 读 README*.md、
// gen-agents-md.node-test.mjs 读 CLAUDE.md），因此 docs_only 仍保留 unit: 'focused'，
// 由 scripts/test-focused.mjs 按字面仓库相对路径选中读这些文档的单测。
// 后两个此前不在名单里，于是「只改一份 Agent 说明」的 PR 被判成 isolated_change 而不是 docs_only，
// 两格核心冒烟在纯文档 diff 上照跑（2026-09-22 #843 实测）。**只认根目录**：src/**/CLAUDE.md
// 那二十来份贴着代码住，继续走 fail-safe 的常规判定，不在本条放宽范围内。
// 根目录其余 .md（CHANGELOG / CLA / Design / CODEX-REPORT / MARKET-RESEARCH）性质相同但
// 本次不放宽——漏判只是多跑一遍冒烟（安全方向），加进来才需要逐个论证没有门岗挂着它们。
const DOCS_ONLY_PATTERN = /^(?:docs\/|marketing\/|README[^/]*$|AGENTS\.md$|CLAUDE\.md$)/

// H4 (#7881188806) 只豁免已核过的静态检查及其同名单测。不能凭 check- 前缀猜：
// 同目录还有浏览器、打包、走查和验证基础设施。新增入口默认保留冒烟，改这份表本身走全量功能与性能。
const STATIC_CHECK_FILES = new Set([
  'agent-facing-tool-names.mjs', 'announced-card-rendered.mjs', 'boundaries.mjs',
  'canvas-edge-writers.mjs', 'canvas-gesture-determinism.mjs', 'capability-lifecycle.mjs',
  'concept-owners.mjs', 'control-contract.mjs', 'dangling-tailwind.mjs', 'dangling-tokens.mjs',
  'design-tokens.mjs', 'director-asset-catalog.mjs', 'dispatch-brief.mjs', 'doc-status.mjs',
  'docs-index.mjs', 'error-surface.mjs', 'escape-ledger.mjs', 'file-sizes.mjs', 'framework-boundary.mjs',
  'framework-surface.mjs', 'gates-chain.mjs', 'generation-entrances.mjs', 'git-path-quoting.mjs',
  'heavy-path.mjs', 'i18n-fragile-match.mjs', 'i18n-key-parity.ts', 'i18n-key-refs.ts',
  'i18n-no-cost-claims.mjs', 'i18n-visible-text.mjs', 'icon-semantics.mjs', 'ipc-sender-binding.mjs',
  'main-guard.mjs', 'media-import-owner.mjs', 'mockup-contracts.mjs', 'model-certification-coverage.mjs',
  'network-entry.mjs', 'no-default-overwrite.mjs', 'no-machine-symlinks.mjs', 'no-secrets.mjs',
  'platform-archetypes.mjs', 'read-path-writes.mjs',
  'retired-ui-terms.mjs', 'rule-aliases.mjs', 'scan-guard-census.mjs',
  'self-written.mjs', 'site-attribution.mjs', 'site-descriptions.mjs', 'site-editorial.mjs',
  'site-links.mjs', 'site-locales.mjs', 'site-no-lang-redirect.mjs', 'site-pricing.mjs',
  'site-schema.mjs', 'site-works.mjs', 'skill-ipc-coverage.mjs',
  'skills-format.mjs', 'source-nul-bytes.mjs', 'store-lifetime.mjs', 'storyboard-owner.mjs',
  'supply-chain-pins.mjs', 'test-copy-literals.mjs', 'vocabularies.mjs',
  'workflow-protected-writes.mjs', 'workflow-script-refs.mjs',
].flatMap(file => {
  const script = `scripts/check-${file}`
  return [script, script.replace(/\.(?:mjs|ts)$/, '.node-test.mjs')]
}))

// 认得出的路径（2026-10-02，复盘 fixes 行 52、133：新路径悄悄落进「孤立改动 → focused」而漏跑该跑的档）。
// 默认值反过来：**认不出的路径一律跑全量**，再按事故顺序逐个加性质测试；认得出 = 下面这几类里的某一类。
// 往这里加一类之前先问「这类路径的改动真的只会影响同目录 sibling 测试吗」，不确定就别加。
const RECOGNIZED_ROOT_PATTERNS = [
  /^(?:src|electron|scripts|tests|evals|skills|agent-skills|public|assets|infra|worker|workers|experiments|artifacts|\.claude|\.agents|\.codex|\.superpowers|\.design-sync)\//,
  /^(?:index|design-lab|director-lab)\.html$/,
  /^[^/]+\.md$/,
  /^(?:LICENSE|\.gitignore|\.gitattributes|\.prettierignore|\.prettierrc\.json|\.mcp\.json)$/,
]

// 只有静态检查读的清单：Contracts 每轮都跑，它就是判它们的那道门。以前没登记，合并请求一碰就按「不认识」开全套
// （30 天 60 轮只因为 eslint-suppressions.json）。主干不收窄，照旧全开。
const STATIC_ONLY_ROOT_PATTERNS = [
  /^(?:eslint-suppressions\.json|dependency-exceptions\.json|\.dependency-cruiser\.mjs|knip\.jsonc|\.rgignore|release-please-config\.json|\.release-please-manifest\.json|\.github\/(?:pull_request_template\.md|dependabot\.yml))$/,
  // 官网的，进不了桌面应用；官网重建由 shouldRunSiteDeployRebuild 开。
  /^(?:marketing-docs\/|(?:wrangler\.json|site-demo\.html|vite\.siteDemo\.config\.ts)$)/,
  ...CONTRACTS_ONLY_INFRASTRUCTURE_PATTERNS,
  // 只决定样式：弹层位置、短末行、画面对照三样按下面的 APP_STYLE_PATTERNS 和 LAB_GLOBAL_INPUTS 照开。
  /^(?:tailwind\.config\.ts|postcss\.config\.js)$/,
]

const PACKAGE_PATTERNS = [
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.pnpmrc)$/,
  /^electron-builder(?:\.[^/]+)?\.(?:cjs|js|json|ya?ml)$/,
  /^vite\.config\.(?:ts|mts|cts|js|mjs|cjs)$/,
  /^tsconfig[^/]*\.json$/,
  /^electron\/(?:main|preload|runtimePaths|mainProcessLifecycle)\.(?:ts|tsx|js|mjs|cjs)$/,
  /^scripts\/(?:electron-install-identity|release-contract)(?:\.|$)/,
  // 打好的包里那条 MCP 冒烟要对的东西：起服务的整个目录和动作清单。合入主干后碰到就打一次包；
  // 合并请求上只看下面那张表。来由和 2026-12-27 的改动见
  // docs/fixes/2026-09-02-packaged-mcp-smoke-stale-catalog-anchor.root-cause.json。
  /^electron\/capabilityCore\//,
  /^electron\/shared\/agentCapabilities\/(?:verbDeclarations\.ts$|verbs\/)/,
  // The smoke instrument itself: editing the packaged smoke must re-run the packaged smoke
  // (same rule as PERFORMANCE_INSTRUMENT_PATTERNS — instrument edits re-run the instrument).
  /^tests\/ux\/packaged-mcp-smoke/,
]

// 合并请求上只有这些才开那台 Mac：决定包怎么打、里面装哪些二进制、装好以后从哪起的文件。
// 上面那张表多出来的两行（整个 capabilityCore/ 和动作清单）只改包里装的代码，Linux 那几台已经测过，合入后那一遍再打包。
// 来由：30 天 1300 轮合并请求有 505 轮开了打包，真红 6 次，6 次都落在这张表里；托管的 Mac 夜里常常分不到，白等一轮 16 到 20 分钟。
const PULL_REQUEST_PACKAGE_PATTERNS = [
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.pnpmrc|\.npmrc)$/,
  /^electron-builder(?:\.[^/]+)?\.(?:cjs|js|json|ya?ml)$/,
  /^(?:build|patches)\//,
  /^vite\.config\.(?:ts|mts|cts|js|mjs|cjs)$/,
  /^tsconfig[^/]*\.json$/,
  /^scripts\/(?:packaging\/|(?:after-pack-mac|build-electron|package-build-stamp|check-packaged-deps|audit-package|ensure-electron-signature|ensure-ffmpeg-binary|install-electron-runtime|electron-install-identity|release-contract)(?:\.|$))/,
  /^electron\/(?:main|preload|runtimePaths|mainProcessLifecycle|shared\/asarUnpackedPath)\.(?:ts|tsx|js|mjs|cjs)$/,
  // 装好以后，外部助手从包里起的那一串：起动脚本、转发、端口和本机登记。只有真打了包才走得到（12-23 #2246 就红在这）。
  /^electron\/capabilityCore\/(?:mcpNodeLauncher|mcpHttpForwarder|mcpHttpEndpoint|mcpInstanceBoot|mcpConfig|instanceAdvert)\.ts$/,
  /^tests\/ux\/packaged-mcp-smoke/,
]

/** package.json 里决定怎么打包的那部分：除了 scripts 全算，scripts 里只算打包这条路上跑到的。 */
const PACKAGING_SCRIPT = /^(?:build(?::(?:renderer|electron))?|dist(?::.*)?|postinstall|check:electron-install)$/
export function packagingManifest(text) {
  const manifest = JSON.parse(text)
  const scripts = Object.fromEntries(Object.entries(manifest.scripts ?? {}).filter(([name]) => PACKAGING_SCRIPT.test(name)))
  return JSON.stringify({ ...manifest, scripts })
}

const JOURNEY_PATTERNS = [
  /^(?:tests\/agent-runtime|evals\/model-integration)(?:\/|$)/,
  /^skills\/model-integration(?:\/|$)/,
  // The resident Agent shell is the shared UI entry point for real user journeys;
  // keep this boundary explicit instead of relying on the filename's `Agent` token.
  /^src\/workbench\/ai\/ProjectAgentResidentShell\.(?:ts|tsx)$/i,
  // Two Agent-panel walks registered in REAL_USER_TEST_MANIFEST on 2026-09-24, and the display owners
  // they guard: `resident/` decides which pending call is a timeline plan (a hand-copied tool-name
  // list there rotted for ten days after the 2026-09-14 verb rename), `skillDisplay.ts` owns a
  // skill's on-screen name. Neither path name carries the `agent`/`model` token matched below.
  /^src\/workbench\/ai\/resident\//,
  /^src\/workbench\/skillLibrary\/skillDisplay\.ts$/,
  /^tests\/ux\/agent-(?:real-user-conversation|transcript-merge)\.walk\.mjs$/,
  /^electron\/(?:ai|catalog|comfyui|providerAdapter|vendor)(?:\/|$)/,
  // Text-brain protocol selection spans the catalog above, the lane adapter and generated model facts.
  /^electron\/(?:agentLane\/laneModel|shared\/(?:agentLane\/laneModel|catalog\/|modelFacts\.|contracts\/modelAccessCapabilities\.))/,
  /^scripts\/gen-model-facts\./,
  /^tests\/fixtures\/model-request-parity\//,
  /^tests\/ux\/(?:apimart-text-brains-real\.rehearsal\.walk|agent-runtime-fixture)\.mjs$/,
  /^electron\/runtime(?:\.|\/)/,
  /^src\/.*(?:agent|bridge|credential|model|provider|catalog|comfyui|network|security|generationCanvas\/runner).*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i,
  /^electron\/capabilityCore\/mcp.*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i,
  /^tests\/ux\/mcp-(?:l1-handshake|journey|forwarder-cold-start).*\.(?:mjs|js|ts)$/i,
  /^tests\/ux\/(?:resident-composer-receipt-fix|storyboard-agent-canonical-patch|production-mcp-journey|golden-path)\.(?:e2e\.)?mjs$/i,
]

// Paid-path safety walks are loopback/Electron walks (the *.paid.mjs files are
// deliberately excluded). Keep this registration beside the policy data so a
// change to a spending surface selects the same Linux journey lane that runs
// these checks in quality-gate.yml.
const ROUTING_URL = new URL('../docs/engineering/test-routing.json', import.meta.url)
const ROUTING = JSON.parse(fs.readFileSync(ROUTING_URL, 'utf8'))
const SPEND_EVIDENCE = ROUTING.categories.spend.evidence.find((entry) => entry.id === 'spend-walks')
if (!SPEND_EVIDENCE?.walks?.length) throw new Error('test-routing.json must define spend-walks')
export const SPEND_WALKS = Object.freeze(SPEND_EVIDENCE.walks.map((walk) => Object.freeze({ ...walk })))
export const SPEND_WALK_FILES = Object.freeze(SPEND_WALKS.map((walk) => walk.path))
export const SPEND_BLOCKING_WALKS = Object.freeze(SPEND_WALKS.filter((walk) => walk.blocking))
function walkSourceMatcher(category) {
  const rules = ROUTING.pathRules.filter((rule) => rule.category === category).map((rule) => ({
    pattern: new RegExp(rule.pattern, 'i'),
    scope: rule.scope ? new RegExp(rule.scope, 'i') : null,
  }))
  return (path) => rules.some(({ pattern, scope }) => (!scope || scope.test(path)) && pattern.test(path))
}
const matchesSpend = walkSourceMatcher('spend')
const matchesDisclosure = walkSourceMatcher('disclosure')
const disclosure = ROUTING.categories.disclosure.evidence.find((entry) => entry.id === 'disclosure-walks')
const disclosurePaths = disclosure.walks.filter((walk) => walk.blocking).map((walk) => walk.path)
if (!disclosurePaths.length) throw new Error('test-routing.json must define blocking disclosure-walks')

export function isSpendSourcePath(path) {
  return matchesSpend(normalizePath(path))
}
export const SPEND_WALK_PATHS = new Set(SPEND_WALK_FILES)

// 合入后那一遍的短末行跟着它开（合并请求上看 ORPHAN_PATTERNS）：按整个 src/ 认领，再加实验室自己的页面、注册表和量具。
const VISUAL_PATTERNS = [
  /^src\//,
  /^(?:tailwind\.config\.ts|postcss\.config\.js|design-lab\.html)$/,
  /^tests\/ux\/design-lab\//,
  /^scripts\/(?:check-design-lab|lib\/orphanLineProbe)\.mjs$/,
]

// 合并请求只在碰到「被看的东西」时才开的三道检查（2026-12-27，依据
// docs/engineering/direction-checks/2026-12-27-ci-second-cut.md）。收窄只对 pull_request：push / merge_group 仍按原来的宽规矩开
// （见 classifyValidationPolicy 末尾），合并请求没跑到的由合入后那一遍补上，红了合后收据（delivery:verify-merged）点名、停合并。
// 改了「哪种改动开哪几台」本身，三道都要真跑一次，免得开关写坏了要到主干才知道。
const RUN_SELECTION_PATTERNS = [/^(?:\.github\/workflows\/quality-gate\.yml|scripts\/validation-policy\.mjs)$/]

// 设计实验室画面对照（合并请求上的 visual）看的东西。
// 一改就可能每一格都变的：对照据此把全部格都拍一遍（tests/ux/design-lab/pairedSelection.mjs）。
// package.json 只在 scripts 以外变了才算（packagingManifest），两边都这么认。
export const LAB_GLOBAL_INPUTS = [
  /^public\//,
  /^src\/(?:styles|theme)\//,
  /^src\/design\/tokens\./,
  /^src\/.*\.(?:css|woff2?|ttf|otf)$/i,
  /^design-lab\.html$/,
  /^(?:vite|tailwind|postcss)\.config\./,
  /^tsconfig(?:\.app|\.base)?\.json$/,
  /^(?:pnpm-lock\.yaml|package\.json)$/,
  /^scripts\/build-tailwind\./,
  /^tests\/ux\/design-lab\/(?:vite\.lab\.config|labStates|labPage)\./,
]

// 再加画面会读到的其余文件。具体影响哪几格由打包出来的真实依赖图算；图里有哪个文件这里没认领，
// 对照当场点名判红（localRelative.mjs 的 unclaimedInputs），所以漏一处不会变成「没跑所以没红」。
const LAB_PICTURE_INPUTS = [
  ...RUN_SELECTION_PATTERNS,
  ...LAB_GLOBAL_INPUTS,
  /^\.github\/workflows\/design-lab-pair\.yml$/,
  /^tests\/ux\/(?:design-lab|fixtures\/b3-refs)\//,
  /^(?:src|electron\/(?:shared|catalog))\/(?!.*\.md$)/,
  /^electron\/(?:assets\/mediaTypes|connectors\/(?:referenceSearch|__fixtures__\/[^/]+)|desktopLocale|desktopStrings|jsonUtils)\.(?:ts|json)$/,
  /^electron\/productionRun\/(?:budgetLedger|productionPolicyReadiness|productionRunTypes)\.ts$/,
  /^evals\/director\/(?:cardSchema\.ts|cards\/all\.json|s1OraclePlans\.ts)$/,
  /^resources\/onboarding-demo\//,
  // 界面直接把这几类文档的正文印出来。
  /^docs\/release-notes\/v[^/]+\.(?:md|showcase\.json)$/,
  /^agent-skills\/nomi-add-model\/SKILL\.md$/,
]

export function isLabPictureInput(path) {
  // 拍图的那份叫 .spec，却不是普通测试：它决定每一格怎么拍。
  return matchesAny(path, LAB_PICTURE_INPUTS) && (path === 'tests/ux/design-lab/design-lab.visual.spec.mjs' || !PURE_TEST_PATTERN.test(path))
}

// 应用样式：任何一条都可能挪动弹层的位置，或盖掉根上的换行规则。
const APP_STYLE_PATTERNS = [
  /^src\/.*\.css$/,
  /^src\/(?:styles|theme)\//,
  /^(?:tailwind\.config\.ts|postcss\.config\.js|design-lab\.html)$/,
]

// 弹层几何普查：设计件（弹层都长在 src/design 的壳上）、名字里带弹层的组件、依赖与打包配置、普查自己。
const POPUP_PATTERNS = [
  ...RUN_SELECTION_PATTERNS,
  ...APP_STYLE_PATTERNS,
  /^src\/design\//,
  /^src\/.*(?:Dialog|Popover|Menu|Dropdown|Tooltip|Modal)[^/]*\.tsx$/,
  /^(?:pnpm-lock\.yaml|vite\.config\.ts)$/,
  /^tests\/ux\/design-lab\/popup/,
  /^scripts\/(?:e2e-shards|lib\/e2eShardPlan)\.mjs$/,
]

// 短末行：量的是「根上的换行规则有没有被盖掉」，不是某一格的字；所以只认样式、放行名单、量具自己。
const ORPHAN_PATTERNS = [
  ...RUN_SELECTION_PATTERNS,
  ...APP_STYLE_PATTERNS,
  /^src\/design\/unbalancedText\.json$/,
  /^scripts\/(?:check-design-lab|lib\/orphanLineProbe)\.mjs$/,
  /^tests\/ux\/design-lab\/(?:[^/]*orphan-lines[^/]*|lab(?:Budget|Bundle|Page|Server|States)\.mjs|vite\.lab\.config\.mjs)$/,
]

// 钩子真入口测试（scripts/pre-push-contracts.node-test.mjs）起真的 pre-push / pre-commit。
// 它的 import 闭包不在这里猜：validation-policy.node-test.mjs 用 implementationFiles() 现读，漏一个就红。
const HOOK_ENTRY_PATTERNS = [
  ...RUN_SELECTION_PATTERNS,
  /^scripts\/(?:lib|ci)\//,
  /^scripts\/(?:pre-push|git-|install-git-hooks|typecheck|concept-registry-lib|_test-temp)/,
  /^scripts\/check-(?:board-parity|fresh-base|supply-chain-pins|vocabularies)/,
  /^scripts\/dependency-audit\.mjs$/,
  /^scripts\/vocabularies-baseline\.json$/,
  /^docs\/engineering\/supply-chain-pins\.json$/,
  /^src\/design\/brandPlaces\.mts$/,
  /^(?:package\.json|tsconfig[^/]*\.json|electron\/tsconfig[^/]*\.json|vitest\.config\.ts)$/,
]

// 规矩文字评测的离线演练（evals/t-text 的 node 测试）：30 天在合并请求上真抓到 0 件、拦错 3 次，碰到它或它判分用的脚本才跑，合入主干那一遍带着。
const EVAL_REHEARSAL_PATTERNS = [
  /^evals\/t-text\//,
  /^scripts\/(?:pr-body-criteria|pr-judgement-lib|check-direction-trailer|run-node-test-suites)\.mjs$/,
]

// 官网与模拟无标签浅克隆部署重建的触发范围：覆盖官网产物、教程站、生成器、技能、发版说明、导出用到的模型/提示词目录及部署配置。
export const SITE_REBUILD_PATTERNS = Object.freeze([
  /^marketing(?:-docs)?\//,
  /^scripts\/(?:site|marketing|covers|seo)\//,
  /^scripts\/(?:build-marketing-(?:docs|site|sitemap)|check-site[^/]*)(?:\.|$)/,
  /^skills\//,
  /^docs\/release-notes\//,
  /^electron\/(?:catalog|promptLibrary)\//,
  /^electron\/agentLane\/laneSkillCatalog\.mts$/,
  /^electron\/shared\/modelArchetypes\//,
  /^src\/config\/model(?:Identity|OptionMappers)\.ts$/,
  /^public\//,
  /^worker\//,
  /^(?:wrangler\.json|package\.json|pnpm-lock\.yaml)$/,
  /^\.github\/workflows\/(?:site-data-sync|quality-gate)\.yml$/,
  /^scripts\/validation-policy(?:\.|$)/,
])

export function shouldRunSiteDeployRebuild(changedFiles, options = {}) {
  const files = normalizeEntries(changedFiles)
  const eventName = options.eventName || 'pull_request'
  const requestedMode = options.requestedMode || ''
  if (requestedMode === 'full' || eventName === 'workflow_dispatch' || files.length === 0) return true
  if (files.some(({ path }) => matchesAny(path, SITE_REBUILD_PATTERNS))) return true
  const policy = classifyValidationPolicy(files, options)
  if (policy.failClosed && !files.every(({ path }) => matchesAny(path, VALIDATION_INFRASTRUCTURE_PATTERNS))) return true
  return false
}

const DESKTOP_PATTERNS = [/^src\/desktop\/bridge\.(?:ts|tsx|js|jsx)$/]

// 「谁决定画布上显示什么」——改它们等于改画布上用户看得见的状态，必须跑 full 画布验收
// （canvas-landing / canvas-reconcile / batch-production 只在 full 档里）。
// 来历：#934 改了制作镜头占位的状态判定、#940 / #937 也碰了这一类，只拿到 critical，
// S5 回归就这样进了 main（画布显示归属那次回归）。清单对着 docs/engineering/concept-owners/ 里
// 画布显示相关概念的 owner 与写口列的（production.shot-phase / shot-jobs / shot-generation-ownership /
// run-stop-reason / run-lifecycle-settle / node-run-record），再加画布子树里产出显示的目录。
// generationCanvas 的每个子目录必须在 scripts/validation-policy.node-test.mjs 里表态
// （产出显示 → 这里；只管手势 / 样式 → critical），新目录没表态测试就红——
// 不再靠「想起来再补一个文件名」。
const CANVAS_DISPLAY_OWNER_PATTERNS = [
  // 主进程 / 共享层：一镜的阶段、批次成员、认领、停下原因、节点状态
  /^electron\/shared\/(?:productionShot[^/]*|productionRunStop|decideShotClaim|generationShotEnvelope)(?:\.|$)/,
  /^electron\/shared\/canvas\//,
  // 主进程画布落地投影与 Run 状态机（谁写节点运行记录、谁收尾）
  /^electron\/productionRun\/(?:canvasLandingHost|canvasShotClaim|multiShotCanvasLanding|productionRunCanvasLandingReducer|productionRunLifecycle|productionRunState|productionRunReducer|productionRunProjections|batchScheduleDerivation|batchSchedulerKick|multiShotBatchScheduler)(?:\.|$)/,
  // 渲染层：落地投影写入点与制作侧的镜头认领 / 动作
  /^src\/workbench\/capability\/multiShotCanvasLanding(?:\.|$)/,
  /^src\/workbench\/production\/(?:ProductionCanvasLandingHost|productionCanvasLandingStore|productionShotOwnership|productionShotActions|reportDetachedShotNodes|watchDeletedProductionNodes)(?:\.|$)/,
  // 画布子树里产出显示的目录（reactFlow 另有自己的 full 规则）
  /^src\/workbench\/generationCanvas\/(?:nodes|spend|store|runner|model|agent|events|adapters|quickActions)\//,
  /^src\/workbench\/generationCanvas\/[^/]+\.(?:ts|tsx)$/,
]

const CANVAS_PATTERNS = [
  ...CANVAS_DISPLAY_OWNER_PATTERNS,
  /^src\/workbench\/generationCanvas(?:\/|$)/,
  /^src\/workbench\/settings\/CanvasGestureSection\.tsx$/,
  /^src\/utils\/canvasGesturePreference(?:\.test)?\.ts$/,
  /^tests\/ux\/.*(?:canvas|react-flow|group-(?:ports|baseline|reference)|selection-toolbar).*(?:\.mjs|\.js|\.ts)$/,
]

const FULL_CANVAS_PATTERNS = [
  ...CANVAS_DISPLAY_OWNER_PATTERNS,
  /^src\/workbench\/generationCanvas\/reactFlow(?:\/|$)/,
  /^tests\/ux\/(?:canvas-real-suite|react-flow|canvas-drag-pan|group-ports|canvas-shortcuts|canvas-node-context|canvas-context-menu|canvas-batch|canvas-magnetic-handle|canvas-open-fit|selection-toolbar|group-baseline|group-reference).*/,
]

const PERFORMANCE_PATTERNS = [
  /^src\/workbench\/generationCanvas\/reactFlow(?:\/|$)/,
  /^src\/workbench\/generationCanvas\/nodes\/(?:DeferredNodeMedia|deferredNodeMediaQueue|renderRegistry|BaseGenerationNode|ClipNode(?:Preview)?|NodeVideoPlaybackGuard|useNodeVideoHoverPreview|nodeSizing|versionCards)(?:\.|\/)/,
  /^tests\/ux\/(?:canvas-performance|fixtures\/canvas-performance).*/,
  // 真实素材登记表与它的执行层（R13「四件真实」第④件，2026-09-14）。改登记表 = 改这条 lane 的输入：
  // 素材换一份、覆盖面动一类，画布与性能两条腿量到的东西就变了，必须当场重量一次，不能等下一个 PR。
  /^tests\/ux\/real-media-fixtures(?:\.|$)/,
  /^tests\/ux\/fixtures\/realMedia\.mjs$/,
]

// Files that define the performance gate's own instrument: the benchmark that
// holds PERFORMANCE_BUDGETS and the platform calibration, the verdict applier,
// and this policy (which decides whether the perf lane runs at all). Editing the
// instrument must re-run the instrument on main code so a budget/calibration
// change is validated against a known baseline before it can merge — otherwise a
// mis-tuned ceiling ships unverified. These override the general validation-
// infrastructure carve-out (which normally suppresses the perf lane to keep
// runner variance from blocking unrelated infra changes).
const PERFORMANCE_INSTRUMENT_PATTERNS = [
  /^tests\/ux\/canvas-performance-benchmark(?:\.|$)/,
  /^scripts\/(?:canvas-performance-verdict|validation-policy)(?:\.|$)/,
]

// Pure test files and colocated non-runtime markdown docs cannot change shipped runtime,
// visual rendering, canvas layout, packaging, or Electron main-process behavior.
// They still run in `unit=focused` on pull_request, while push/merge_group keep full
// safety, and explicit harness/instrument dirs, agent-runtime suites, and runtime
// skill/prompt markdown stay on their full risk lanes.
const PURE_TEST_PATTERN = /(?:^|\/)__tests__\/|\.(?:test|spec|node-test)\.[cm]?[jt]sx?$/i
const NON_RUNTIME_DOC_PATTERN = /\.md$/i
const RUNTIME_DOC_OVERRIDE_PATTERNS = [
  /^skills\//,
  /^agent-skills\//,
  /^electron\/promptLibrary\//,
  /^tests\/agent-runtime\//,
  /^tests\/ux\/packaged-mcp-smoke/,
  /^tests\/ux\/canvas-performance/,
  /^tests\/ux\/design-lab\//,
]

function isPureTestOrDocFile(path) {
  if (matchesAny(path, RUNTIME_DOC_OVERRIDE_PATTERNS)) return false
  return PURE_TEST_PATTERN.test(path) || NON_RUNTIME_DOC_PATTERN.test(path)
}

function normalizePath(file) {
  return String(file || '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
}

function normalizeEntries(changedFiles) {
  return changedFiles.map((entry) =>
    typeof entry === 'string'
      ? { status: 'M', path: normalizePath(entry) }
      : {
          status: String(entry.status || 'M'),
          path: normalizePath(entry.path),
          ...(entry.oldPath ? { oldPath: normalizePath(entry.oldPath) } : {}),
          ...(entry.packagingUnchanged ? { packagingUnchanged: true } : {}),
        },
  )
}

function matchesAny(path, patterns) {
  return patterns.some((pattern) => pattern.test(path))
}

// 每条 lane 只许往上抬、不许被后面的文件压回去：分档是「整个 diff 里风险最高的那个文件」决定的，
// 与文件在 diff 里的先后无关。canvas 是唯一的多档 lane（none < critical < full），
// 2026-09-22 之前它是直接赋值——reactFlow/ 文件先抬到 full，排在后面的普通画布文件又把它写回 critical，
// PR #833（改了 reactFlow 把手层级）因此跳过了 Canvas Acceptance，回归在 main 上才被下一个 PR 撞出来。
const CANVAS_LEVELS = Object.freeze(['none', 'critical', 'full'])

function raiseCanvas(policy, level) {
  if (CANVAS_LEVELS.indexOf(level) > CANVAS_LEVELS.indexOf(policy.canvas)) policy.canvas = level
}

function failClosed(files, reason, { release = false } = {}) {
  return {
    ...FULL_POLICY,
    release,
    failClosed: true,
    reason,
    reasons: [reason],
    files,
  }
}

export function classifyValidationPolicy(changedFiles, options = {}) {
  const files = normalizeEntries(changedFiles)
  const eventName = options.eventName || 'pull_request'
  const requestedMode = options.requestedMode || ''

  if (requestedMode === 'full') return failClosed(files, 'explicit_full_validation', { release: true })
  if (eventName === 'workflow_dispatch') {
    return failClosed(files, 'workflow_dispatch_release_boundary', { release: true })
  }
  if (files.length === 0) return failClosed(files, 'empty_diff_fail_closed')
  const pullRequest = eventName === 'pull_request'
  // Prove the whole diff is documentation before exempting deletion uncertainty.
  // Image extensions alone cannot distinguish docs from shipped/test assets.
  const docsOnly = files.every(({ path, status }) =>
    /^(?:A|M|D)$/.test(status) && DOCS_ONLY_PATTERN.test(path),
  )
  const validationInfrastructure = files.filter((entry) => isValidationInfrastructure(entry.path, pullRequest))
  const ambiguousStructuralChange = files.find(
    (entry) =>
      (entry.status.startsWith('D') || entry.status.startsWith('R')) &&
      !docsOnly &&
      !matchesAny(entry.path, VALIDATION_INFRASTRUCTURE_PATTERNS),
  )
  // 合并请求上，删掉和改名也按路径归类：改名看新旧两个路径，说不出原来在哪的照旧全开。
  // 删掉的文件没法顺着依赖找到该跑的单测，所以单测仍全跑。合入后那一遍照旧全开。
  if (ambiguousStructuralChange && (!pullRequest || files.some(({ status, oldPath }) => status.startsWith('R') && !oldPath))) {
    return failClosed(files, 'deletion_or_rename_fail_closed')
  }
  const touched = files.flatMap((entry) => (entry.oldPath ? [entry, { ...entry, path: entry.oldPath }] : [entry]))
  if (!docsOnly) {
    const unrecognized = touched.find((entry) =>
      !DOCS_ONLY_PATTERN.test(entry.path)
      && !matchesAny(entry.path, RECOGNIZED_ROOT_PATTERNS)
      && !matchesAny(entry.path, VALIDATION_INFRASTRUCTURE_PATTERNS)
      && !matchesAny(entry.path, PACKAGE_PATTERNS)
      && !(pullRequest && (matchesAny(entry.path, PULL_REQUEST_PACKAGE_PATTERNS) || matchesAny(entry.path, STATIC_ONLY_ROOT_PATTERNS))))
    if (unrecognized) return failClosed(files, `unrecognized_path_fail_closed:${unrecognized.path}`)
  }
  const policy = validationInfrastructure.length > 0
    ? {
        ...VALIDATION_INFRASTRUCTURE_POLICY,
        release: false,
        failClosed: true,
        reason: `validation_infrastructure:${validationInfrastructure[0].path}`,
        reasons: [`validation_infrastructure:${validationInfrastructure[0].path}`],
        files,
      }
    : {
        coreSmoke: !docsOnly,
        unit: 'focused',
        desktop: false,
        journeys: false,
        spendWalks: false,
        disclosureWalks: false,
        canvas: 'none',
        performance: false,
        package: false,
        visual: false,
        popup: false,
        orphan: false,
        hooks: false,
        evals: false,
        release: false,
        failClosed: false,
        reason: docsOnly ? 'docs_only' : 'isolated_change',
        reasons: [],
        files,
      }

  if (ambiguousStructuralChange) {
    policy.unit = 'full'
    policy.reasons.push(`deletion_or_rename:${ambiguousStructuralChange.path}`)
  }

  for (const { path, packagingUnchanged } of touched) {
    if (matchesAny(path, PERFORMANCE_INSTRUMENT_PATTERNS)) {
      policy.unit = 'full'
      policy.desktop = true
      raiseCanvas(policy, 'full')
      policy.performance = true
      policy.reasons.push(`performance-instrument:${path}`)
    }
    // 钩子入口的实现就是一份测试文件，要在「纯测试跳过」之前判。
    if (matchesAny(path, HOOK_ENTRY_PATTERNS)) policy.hooks = true
    if (matchesAny(path, EVAL_REHEARSAL_PATTERNS)) {
      policy.evals = true
      policy.unit = 'full'
      policy.reasons.push(`evals:${path}`)
    }
    // 画面会印出几份文档的正文，也要在「纯文档跳过」之前判。它是并行的一条，不进 reasons：reason 取 reasons[0]，
    // 下游（核心冒烟的 docs_only 判据等）读它，普通 src 改动的 reason 仍应是 isolated_change。
    if (pullRequest ? isLabPictureInput(path) && !(path === 'package.json' && packagingUnchanged) : matchesAny(path, VISUAL_PATTERNS)) policy.visual = true
    if (pullRequest && isPureTestOrDocFile(path)) continue
    // 这两道和画面对照一样并行，不进 reasons。
    if (matchesAny(path, POPUP_PATTERNS)) policy.popup = true
    if (matchesAny(path, ORPHAN_PATTERNS)) policy.orphan = true
    if (matchesAny(path, VALIDATION_INFRASTRUCTURE_PATTERNS)) {
      // 读这些脚本和配置的单测散在各处，按依赖找不全，所以单测全跑。
      if (!isValidationInfrastructure(path, pullRequest)) {
        policy.unit = 'full'
        policy.reasons.push(`contracts_only:${path}`)
      }
      continue
    }
    if (path.startsWith('electron/')) {
      policy.unit = 'full'
      policy.desktop = true
      policy.reasons.push(`electron:${path}`)
    }
    if (matchesAny(path, JOURNEY_PATTERNS)) {
      policy.unit = 'full'
      policy.journeys = true
      policy.reasons.push(`journey:${path}`)
    }
    if (matchesDisclosure(path) || disclosurePaths.includes(path)) {
      policy.desktop = true
      policy.disclosureWalks = true
      policy.reasons.push(`disclosure:${path}`)
    }
    if (isSpendSourcePath(path) || SPEND_WALK_PATHS.has(path)) {
      policy.unit = 'full'
      policy.journeys = true
      policy.spendWalks = true
      policy.reasons.push(`spend-journey:${path}`)
    }
    if (matchesAny(path, DESKTOP_PATTERNS)) {
      policy.unit = 'full'
      policy.desktop = true
      policy.reasons.push(`desktop:${path}`)
    }
    if (matchesAny(path, CANVAS_PATTERNS)) {
      policy.unit = 'full'
      raiseCanvas(policy, matchesAny(path, FULL_CANVAS_PATTERNS) ? 'full' : 'critical')
      policy.reasons.push(`canvas:${path}`)
    }
    if (matchesAny(path, PERFORMANCE_PATTERNS)) {
      policy.unit = 'full'
      policy.desktop = true
      raiseCanvas(policy, 'full')
      policy.performance = true
      policy.reasons.push(`performance:${path}`)
    }
    if (matchesAny(path, pullRequest ? PULL_REQUEST_PACKAGE_PATTERNS : PACKAGE_PATTERNS)) {
      policy.unit = 'full'
      policy.desktop = true
      policy.package ||= !(pullRequest && packagingUnchanged)
      policy.reasons.push(`package:${path}`)
    }
  }

  // 合入后那一遍不收窄：三道都按收窄之前的规矩开。
  if (!pullRequest) {
    policy.popup = policy.desktop || policy.journeys || policy.canvas === 'critical'
    policy.orphan = policy.visual
    policy.hooks = true
    policy.evals = true
  }

  // 先合并全部风险，再豁免。基础设施、打包、量具、视觉等任何已有选道都优先。
  // 本机 gates 默认按 PR 判；push / merge_group 仍跑冒烟，合后收据不变。
  if (
    pullRequest && !policy.failClosed && !policy.visual && policy.reasons.length === 0 &&
    files.every(({ status, path }) => (status === 'A' || status === 'M') && STATIC_CHECK_FILES.has(path))
  ) {
    policy.coreSmoke = false
    policy.reason = 'static_checks_only'
  }

  policy.reasons = [...new Set(policy.reasons)]
  if (policy.reasons.length > 0) policy.reason = policy.reasons[0]
  return policy
}

export const VALIDATION_POLICY_OUTPUTS = Object.freeze([
  'coreSmoke',
  'unit',
  'desktop',
  'journeys',
  'spendWalks',
  'disclosureWalks',
  'canvas',
  'performance',
  'package',
  'visual',
  'popup',
  'orphan',
  'hooks',
  'evals',
  'release',
  'failClosed',
])

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2] || 'all'
  if (mode === '--print-disclosure-walks') process.stdout.write(disclosurePaths.join('\n') + '\n')
  const walks = mode === '--print-spend-walks' ? (process.argv[3] === 'blocking' ? SPEND_BLOCKING_WALKS : SPEND_WALKS) : []
  if (mode === '--print-spend-walks') process.stdout.write(walks.map((walk) => walk.path).join('\n') + (walks.length ? '\n' : ''))
}
