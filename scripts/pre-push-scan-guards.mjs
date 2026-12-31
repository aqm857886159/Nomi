// 「扫全仓 / 扫目录的守卫测试」在推送前钩子这边的去向（2026-10-10，同一天漏 4 个：#1156 offLedgerEgress.structure、#1142 fileIdentity /
// mcpClientRegistry / check-network-entry）。
//
// 为什么会漏：推送前的「相关单测」只挑「引用了改动文件」的测试（见 pre-push-related-tests.mjs）。类守卫自己遍历源码、对全集做断言，
// 不引用具体文件——有人在 electron/ 里新增一个违规文件，守卫红，可是没有任何测试「引用」那个新文件，所以本机全绿、到 CI 才红（每次白耗约 40 分钟）。
// 补法不是逐个把漏掉的登记上（只修这一处），而是：
//   · 本表是这类测试的唯一登记处；每条写明「它扫哪些目录」，改到这些目录才跑（SCAN_GUARDS → pre-push-contracts.mjs 的批量门岗 test:scan-guards）；
//   · 跑不进推送前的写进 SCAN_GUARD_CI_ONLY（附理由）；识别器的误判写进 NOT_SOURCE_SCANS（附理由）；
//   · 识别（语法树，scripts/lib/scanGuardDetect.mjs）+ 核对（scanGuardProblems）：以后新写的扫全仓测试，既没进本表、也没被别的门岗覆盖，核对直接红——不靠记性。
//     核对本身是推送前独立的一道几秒门 check:scan-guard-census（scripts/check-scan-guard-census.mjs），新增 / 改名 / 删除任何测试文件都触发（2026-10-16 之前它只挂在整份结构测试上、
//     只在改到钩子自己的输入时才跑，一天 6 个 PR 到 CI 才红：登记类核对必须由「新增被登记对象」触发，见 docs/lessons/registry-checks-must-fire-on-the-registered-object-being-added.md）；CI 里结构测试仍整份跑同一个函数。
//
// 单跑耗时来自 2026-10-10 在 Windows 本机逐个 `vitest run <文件>` 的实测（含 vitest 起进程的 2–3 秒）；> 20 秒的不进推送前。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { gitPaths } from './lib/gitPaths.mjs'
import { scanEvidence, TEST_FILE, walkSites } from './lib/scanGuardDetect.mjs'
import { implementationFiles, touchesCachedImplementation } from './pre-push-gate-inputs.mjs'

/** 默认只看代码类扩展名；扫非代码文件（技能 md、站点 html、json 夹具）的守卫在条目里写 exts: '*'。 */
const CODE_EXTS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']
const ELECTRON = ['electron']
/** 测试样式文件（.test. / .spec.）与 vitest 配置：scripts/vitest-lanes.test.ts 遍历全仓找它们。 */
const TEST_STYLE_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$|^vitest(?:\.\w+)?\.config\.[cm]?[jt]s$/

/**
 * 推送前跑的扫描型守卫（Bucket-1 底线守卫精简至 <= 9 条，< 4s 总耗时；其余全仓扫描守卫在 Cloud CI Unit/Contracts 完整运行）。字段：
 *   file   测试文件（唯一键）；.node-test.mjs 用 node:test 跑，其余用 vitest；
 *   roots  它实际遍历的目录；改到这些目录下的文件就跑；
 *   exts   这些目录里哪些扩展名算输入（默认代码类；'*' = 任意）；
 *   files  额外读的固定文件；match 额外的路径正则；all 为 true = 扫整个仓库（git grep），除 docs/ 外任何改动都跑。
 * 测试自己和它的相对 import 闭包被改，也会选中它（pre-push-contracts.mjs 的 touchesImplementation，不用在这里写）。
 */
export const SCAN_GUARDS = Object.freeze([
  // 付费放行只在一个家判（spend.approval-decision）；遍历 src、electron（<1s，node:test）
  { file: 'scripts/concept-owners-approval.node-test.mjs', roots: ['src', 'electron'], files: ['scripts/concept-owners-approval.mjs', 'scripts/concept-owners-scan.mjs'] },
  // 新增工作流必须先恢复外部二进制缓存（<1s，node:test）
  { file: 'scripts/ci-external-download-cache.node-test.mjs', roots: ['.github/workflows', '.github/actions/cache-external-downloads'], exts: '*', files: ['package.json', 'pnpm-lock.yaml'] },
  // electron 出网与付费四道核心底线（单进程批量 <3s）
  { file: 'electron/offLedgerEgress.structure.test.ts', roots: ELECTRON },
  { file: 'electron/capabilityCore/spendDoorSingleOwner.test.ts', roots: ELECTRON },
  { file: 'electron/capabilityCore/reservationAmountSingleExit.structure.test.ts', roots: ELECTRON },
  { file: 'electron/shared/agentCapabilities/directGenerationBrakes.boundaries.test.ts', roots: ELECTRON },
  // 走查与脚本不许误删用户真回收站项目（<1s）
  { file: 'tests/system/walks-never-trash-projects.test.mjs', roots: ['tests/ux', 'tests/system', 'scripts', 'evals', 'docs/evidence'] },
  // 全仓每个测试样式文件都必须被某条车道认领（<1s）
  { file: 'scripts/vitest-lanes.test.ts', match: TEST_STYLE_FILE },
  // 识别器认到的 readdirSync 在它 import 的 Windows 执行器里（列被测的安装目录，只在 Windows 作业里跑），普查本身不遍历仓库目录（<1 秒）
  { file: 'tests/installer/installerScenarios.test.mjs', files: ['build/installer.nsh', 'scripts/packaging/installer-manifest.cjs', 'scripts/after-pack-mac.cjs', 'package.json', 'pnpm-lock.yaml', '.github/workflows/win-installer.yml', '.github/workflows/desktop-rc.yml', '.github/workflows/desktop-release.yml', 'docs/plan/2026-10-29-installer-keep-user-files.md', 'electron/runtimePaths.ts'] },
])

/**
 * 扫描型守卫但不放进推送前的：{ reason, files }。
 */
export const SCAN_GUARD_CI_ONLY = Object.freeze([
  {
    reason: '云端整套 node 测试每次都跑，不重复占用推送前的底线守卫。',
    files: [
      'docs/fixes/docs-autosync.node-test.mjs',
      'scripts/build-capability-index.node-test.mjs',
      'scripts/check-full-walk-catalog.node-test.mjs',
      'scripts/check-quality-gate-workflow.node-test.mjs',
      'scripts/check-workflow-script-refs.node-test.mjs',
      'scripts/claude-hooks-anti-drift.node-test.mjs',
      'scripts/claude-hooks/commit-bypass-check.node-test.mjs',
      'scripts/fix-churn.node-test.mjs',
      'scripts/nightly-walk-selection.node-test.mjs',
      'scripts/nightly-walk-summary.node-test.mjs',
      'scripts/pr-body-criteria.node-test.mjs',
      'scripts/pre-push-contracts.node-test.mjs',
      'scripts/validation-policy.node-test.mjs',
      'tests/asset-relay/worker.node-test.mjs',
    ],
  },
  {
    reason: 'Bucket-3 全仓扫描型守卫：由 Cloud CI Unit/Contracts 完整执行；本地 pre-push 仅保留 <=8 条快速底线守卫（<4s）以守住 <=25s 推送预算',
    files: [
      'scripts/model-status-one-home.test.mjs',
      'scripts/check-concept-owners.node-test.mjs',
      'scripts/asset-file-owner.node-test.mjs',
      'tests/world/world.locks.test.mjs',
      'tests/ux/launcherDirs.test.mjs',
      'electron/shared/modelArchetypes/capabilityTables.contract.test.ts',
      'electron/parity/modelCapabilityCeiling.contract.test.ts',
      'src/workbench/generationCanvas/spend/sendCostFormat.test.ts',
      'tests/relay-onboarding/profile-statuses.test.mjs',
      'electron/catalog/upgradeKeepsWorkingModels.test.ts',
      'electron/catalog/referenceLinkDelivery.matrix.test.ts',
      'electron/catalog/multiOutputMapping.test.ts',
      'electron/catalog/selectTaskMapping.test.ts',
      'electron/projects/projectLocation.oldUser.test.ts',
      'src/workbench/generationCanvas/spend/SpendConfirmHost.test.tsx',
      'src/workbench/generationCanvas/agent/applyCanvasToolCall.singleParse.test.ts',
      'src/workbench/generationCanvas/agent/storyboardLauncher.test.ts',
      'src/workbench/skillLibrary/skillDisplay.test.ts',
      'src/workbench/assets/projectLivenessContent.census.test.ts',
      'electron/providerAdapter/declarationOwnership.lint.test.ts',
      'scripts/lib/buildInputRefScan.test.mjs',
      'tests/system/async-signature-migration.test.mjs',
      'scripts/lib/buildGateScan.test.mjs',
      'electron/fileIdentity.test.ts',
      'electron/shared/agentCapabilities/canvasReadShotTable.test.ts',
      'src/vendor/tablerIcons.test.ts',
      'src/workbench/modalInputLayerCensus.test.ts',
      'src/design/dialogAnchorFreeze.test.ts',
      'src/ui/app-shell/windowChrome.test.ts',
      'electron/shared/mcpClientRegistry.test.ts',
      'electron/shared/contracts/ipcInvokeFailure.test.ts',
      'electron/capabilityCore/mcpMigrationEntry.test.ts',
      'electron/shared/generationLowering/referencePlacementOwnership.test.ts',
      'electron/catalog/customRelayWireModel.test.ts',
      'electron/catalog/modelListReconcile.test.ts',
      'electron/catalog/storedApiKeyReaders.test.ts',
      'electron/catalog/vendorAuthSpecReadPaths.test.ts',
      'electron/nativeDialogParent.invariant.test.ts',
      'electron/productionRun/landFirstOneAdmission.test.ts',
      'electron/productionRun/productionRunLockRenewal.test.ts',
      'electron/settings/sideBySideInstallSeed.test.ts',
      'electron/shared/agentCapabilities/modelHandle.structure.test.ts',
      'electron/update/installGate.structure.test.ts',
      'electron/durability.test.ts',
      'electron/providerAdapter/architecture.test.ts',
      'electron/export/exportAssetProbe.test.ts',
      'electron/capabilityCore/projectAgentProposalReceiptStore.test.ts',
      'electron/skills/builtinSkills.test.ts',
      'electron/skills/skillFrontmatter.test.ts',
      'electron/skills/skillRuleConsistency.test.ts',
      'electron/catalog/curatedVideoSharedContracts.test.ts',
      'src/ui/input/resizeSeparatorGesture.structure.test.ts',
      'src/bundleAssetUrlBoundary.test.ts',
      'src/workbench/generationCanvas/canvasPreviewDoors.test.ts',
      'src/workbench/generationCanvas/components/lightweightFallbackCensus.test.ts',
      'src/workbench/generationCanvas/nodes/director/agent/attachDoors.guard.test.ts',
      'src/workbench/generationCanvas/nodes/director/model/actionIds.test.ts',
      'src/workbench/generationCanvas/nodes/textNodeIconSource.test.ts',
      'src/customEventWiring.test.ts',
      'src/design/mediaOverlayInk.test.ts',
      'src/design/menu.structure.test.ts',
      'src/design/outsidePress.structure.test.ts',
      'src/design/popoverTracking.structure.test.ts',
      'src/ui/app-shell/shell/nomiEntryLook.test.ts',
      'src/ui/app-shell/shell/narrowOneThreshold.structure.test.ts',
      'src/ui/browser/assetSurfaceInvariants.test.ts',
      'src/workbench/common/modelSelectStructure.test.ts',
      'src/workbench/common/richTextActions.structure.test.ts',
      'src/workbench/generation/dockCollapsePrefs.test.ts',
      'src/workbench/settings/settingsDialogStructure.test.ts',
      'src/workbench/generationCanvas/model/derivedOutput.test.ts',
      'src/workbench/generationCanvas/nodes/mediaPlaceholderShimmer.test.ts',
      'scripts/viteOptimizeDeps.test.mjs',
      'scripts/build-tailwind.test.ts',
      'scripts/canvas-store-subscriptions.test.mjs',
      'scripts/ui-money-format.test.mjs',
      'scripts/focus-by-tag-lookup.test.mjs',
      'evals/journeys/journeyContracts.test.ts',
      'src/workbench/project/projectActionIssuance.contract.test.ts',
      'src/assets/vendor-logos/vendorLogos.test.ts',
      'src/workbench/sessionCleanupCensus.test.ts',
      'src/workbench/pageLayerCensus.test.ts',
      'src/workbench/promptLibrary/userPromptDoors.guard.test.ts',
      'src/workbench/generationCanvas/nodes/fencedCanvas.invariant.test.ts',
      'src/workbench/generationCanvas/store/canvasReadyOwner.test.ts',
      'src/workbench/generationCanvas/reactFlow/canvasViewportScale.test.ts',
      'src/workbench/generationCanvas/quickActions/deriveFromNode.noMoneyDoor.test.ts',
      'src/workbench/generationCanvas/nodes/director/panels/viewport/PipViewport.test.ts',
      'src/workbench/creation/storyboard/StoryboardShotTable.windowing.test.ts',
      'src/workbench/timeline/timelineGesture.structure.test.ts',
      'scripts/agent-runtime-wiring.test.mjs',
      'scripts/marketing/serving-contract.test.mjs',
      'scripts/marketing/docs-site.node-test.mjs',
      'scripts/marketing/home-features-quickstart-resources.node-test.mjs',
      'scripts/marketing/calculator-changelog.node-test.mjs',
      'scripts/marketing/page-dates.node-test.mjs',
      'scripts/site/released-version.node-test.mjs',
      'scripts/check-site-live-demos.node-test.mjs',
      'tests/ux/_launchApp.test.mjs',
      'tests/ux/_paidRun.test.mjs',
      'tests/ux/_paidEnvKey.test.mjs',
      'tests/ux/storyboard-editor-entry.test.mjs',
      'tests/ux/design-lab/labFailureTriage.test.mjs',
      'tests/ux/design-lab/labPage.test.mjs',
      'tests/ux/full-walk/limitsRegistry.test.mjs',
    ],
  },
  {
    reason: '编译车道（test:agent-runtime：tsc -p tests/agent-runtime → .tmp → node --test）：推送前入口不做 tsc 编译，改用 tsx 直跑实测 lane-open-graph 8 条里 5 条红、skill-catalog-migration 24 条里 2 条红（路径按编译产物目录写死），跑了也只会假红',
    files: ['tests/agent-runtime/lane-open-graph.test.mts', 'tests/agent-runtime/skill-catalog-migration.test.mts'],
  },
  {
    reason: '官网短末行门岗的反例测试要起真 Chromium 排版 222 页之中的页面；单跑远超 20 秒。门岗本体 check-site-orphan-lines 在 check:site 里跑，CI 的 contracts 车道装了 Chromium',
    files: ['scripts/check-site-orphan-lines.node-test.mjs'],
  },
  {
    reason: '官网图文两栏门岗与说明小字门岗的反例测试要起真 Chromium 排版整站页面（layout 的正例 1440 / 1024 两宽、notes 的小字探针全站）；单跑远超 20 秒。门岗本体 check-site-layout / check-site-notes 在 check:site 里跑，CI 的 contracts 车道装了 Chromium',
    files: ['scripts/check-site-layout.node-test.mjs', 'scripts/check-site-notes.node-test.mjs'],
  },
])

/**
 * 同一份全仓扫描已经由推送前的某道门岗在本机跑了：{ 测试文件: 那道门岗名 }。门岗名必须真在 PRE_PUSH_GATES 里（结构测试核对）。
 */
export const SCAN_GUARD_COVERED_BY_GATE = Object.freeze({
  // 单跑 31 秒；它测的正是 check:nul-bytes 门岗对真仓库的扫描，那道门岗推送前总跑（本机约 3 秒）
  'scripts/check-source-nul-bytes.test.ts': 'check:nul-bytes',
})

/**
 * 识别器认成「扫描型」、其实不是对仓库源码做全集断言的测试：{ 测试文件: 理由 }。每条必须真被识别器认到（否则是陈旧项，结构测试红）。
 */
export const NOT_SOURCE_SCANS = Object.freeze({
  'tests/perf/preview-cut-30fps-bench.node-test.mjs': 'preview-cut-30fps-bench.mjs 只枚举媒体夹具目录。经 _launchApp.mjs 间接引入的 electron-build-artifacts.mjs 用于查找构建产物，单测不启动 Electron，也不遍历仓库源码做全集断言',
  'tests/ux/design-lab/pairedRuntime.test.mjs': '测样张运行包的打包工具：readdirSync 只走测试自建临时目录里的 pnpm 链接，不遍历仓库源码做全集断言',
  'tests/ux/design-lab/localRelative.test.mjs': '测同机比较工具：导入闭包的 readdirSync 只枚举工作树外快照缓存，不遍历仓库源码做全集断言',
  'scripts/eng-metrics.node-test.mjs': '测指标脚本：readContracts 喂的是测试自建的临时 docs/fixes 夹具（运行时实测没有遍历仓库目录）',
  'scripts/build-marketing-site.node-test.mjs': '同 check-site-attribution：validateRetiredPageRedirects 纯函数单测（基线比对的测试在 scripts/site/check-retired-page-redirects.node-test.mjs），不对仓库源码做全集断言；站点整体检查是 CI_ONLY 的 check:site',
  'scripts/site/check-retired-page-redirects.node-test.mjs': '测基线比对的纯判定与基线引用解析：喂测试自建的 sitemap / _redirects 文本与产物集合（导入闭包里的 readdirSync 只在构建主流程运行，测试不遍历仓库源码）；基线比对本身是 CI 里单独跑的 check-retired-page-redirects.mjs',
  'scripts/check-site-attribution.node-test.mjs': '测站点扫描函数：喂测试自建的夹具目录（运行时实测没有遍历仓库目录）；站点整体检查是 CI_ONLY 的 check:site',
  'scripts/check-site-descriptions.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-editorial.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-external-links.node-test.mjs': '同 check-site-attribution：资料卡外链死链检查的本地环回服务器单测，不遍历仓库源码',
  'scripts/check-site-links.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-locales.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-pricing.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-schema.node-test.mjs': '同 check-site-attribution：站点扫描函数的夹具单测',
  'scripts/check-site-no-lang-redirect.node-test.mjs': '同 check-site-schema：站点扫描函数的夹具单测',
  'scripts/site/scaffold-model-seo.node-test.mjs': '测新模型 SEO 脚手架与 --list-missing CLI：生成与校验均只在 makeTempDir 临时夹具目录运行，不对仓库源码做全集断言',
  'tests/ux/feel-policy.test.mjs': '测 feel-nightly 的收集函数：喂 makeTempDir 建的夹具目录',
  'tests/ux/uiDriverOptions.test.mjs': '测常驻驱动启动参数：readdirSync 只拷一份点名的旧项目库夹具进 makeTempDir 建的临时根；electron-build-artifacts 是经 _launchApp 间接 import 进来的，测试里不调用',
  'evals/t-text/t-text.node-test.mjs': '测 T-text Tier 1 消融夹具：arms.mjs 的 globSync 只收集沙箱夹具共用的 A0 指令与 hooks 列表，check-board-parity.mjs 经 scorers -> pr-body-criteria 间接引入且 checkDesignCard 不调用其 readdirSync，不对仓库源码做全集断言',
  'evals/t-text/tier2.node-test.mjs': '测 T-text Tier 2 演练与双熔断：同 t-text.node-test 经 arms.mjs 与 scorers.mjs 间接命中，只在临时沙箱夹具上判分，不对仓库源码做全集断言（单跑约 47s）',
  'scripts/build-delivery-ledger.node-test.mjs': '测交付账本生成器：readdirSync 是 doc-status-lib 列计划文档，不对仓库源码做全集断言',
  'scripts/repair-doc-gates.node-test.mjs': '测文档修复脚本：只在 makeTempDir 建的夹具目录里列文件',
  'scripts/gate-slimming.node-test.mjs': '测 ESLint 规则正反例：readdirSync 是 eslint.config.mjs 列走查和性能场景文件，源码由 lint:ci 扫',
  'scripts/vitest-timeout-floor.test.mjs': '同 gate-slimming：经 eslint.config.mjs 间接命中，只喂现写的片段',
  'evals/lib/causal-chain.node-test.mjs': '测剧本因果链离线评分与格式校验纯函数：仅用 evals/datasets/causal-chain.mjs 内联夹具单测，经 evals/lib/judge.mjs 间接引入 readdirSync，不对仓库源码做全集断言',
})

/**
 * 按模块登记（2026-11-22）：某个非测试模块里的 walk 点，它遍历的根是已知的，就在模块这一级登记一次：{ 模块路径: { roots, exts, reason } }。
 * 为什么不按文件：走测试世界正门（import tests/world/index.ts）的测试会越来越多，它们的 import 闭包都带进名册里的 readdirSync；
 * 一个个写进 SCAN_GUARDS / NOT_SOURCE_SCANS，名单跟着测试世界一起长。按模块登记后：
 *   · 识别器证据**全部**落在已登记模块里的测试，当作已登记的扫描型守卫，roots / exts 取模块这一条（改到这些目录，推送前才跑它们——新加一份旧数据，用到名册的测试就该先跑）；
 *   · 证据里还有别的（测试自己遍历 src / electron、或闭包里别的扫描器）——不放过，仍要自己登记；
 *   · 每条必须真被识别器认到（模块存在、里面真有 walk 点），否则 scanGuardProblems 红，和 NOT_SOURCE_SCANS 的陈旧项同一个要求；
 *   · 按文件的名单里的测试若已被模块覆盖，也红（多余，删掉那一条）。
 */
export const SCAN_MODULES = Object.freeze({
  'scripts/marketing/library/skill-references.mjs': { roots: ['skills'], exts: '*', reason: '技能附属资料收集器：只遍历 skills/<skill>/references 与 assets 下的参考文档，不遍历仓库源码' },
  'tests/fixtures/skills/repoSkillTruth.ts': { roots: ['skills'], exts: '*', reason: '内置技能数量真源：只数 skills/ 下带 SKILL.md 的目录并读 frontmatter 的 kind，不遍历仓库源码' },
  'tests/world/oldUserData.mjs': { roots: ['tests/fixtures/old-user-data'], exts: '*', reason: '旧用户数据名册：只列旧数据夹具目录（tests/fixtures/old-user-data），不遍历仓库源码' },
})

const FIXTURE_DIR = /(?:^|\/)fixtures\//

/** 一份证据（scanEvidence 的结果）里不属于已登记模块的部分。 */
function unregisteredEvidence(found, modules) {
  return found.filter((item) => !(item.file in modules))
}

/**
 * 被模块登记带出来的「派生守卫」：证据全部落在已登记模块里的测试 → { file, roots, exts, via }，形状同 SCAN_GUARDS 一条，touchesScanGuard 直接可用。
 * 要扫全部被跟踪的测试的 import 闭包（和登记核对同一份识别），所以只在需要时才算（scanGuardsToRun 里按改动路径先过一道）。
 */
export function moduleScanGuards(root, testFiles, modules = SCAN_MODULES, detect = scanEvidence) {
  const derived = []
  for (const file of testFiles) {
    if (FIXTURE_DIR.test(file)) continue // 夹具测试（如 tests/world/fixtures/*.node-test.ts）由元测试用自己的配置起子进程跑，不是能单独批量跑的守卫
    const found = detect(file, root)
    if (found.length === 0) continue
    const hit = [...new Set(found.map((item) => item.file))].filter((item) => item in modules)
    if (hit.length === 0 || unregisteredEvidence(found, modules).length > 0) continue
    const roots = [...new Set(hit.flatMap((item) => modules[item].roots ?? []))]
    const exts = hit.some((item) => modules[item].exts === '*') ? '*' : undefined
    derived.push({ file, roots, ...(exts ? { exts } : {}), via: hit })
  }
  return derived
}

/** 推送前里这一项的名字（pre-push-contracts.mjs 的 SCAN_TESTS 里有它）：所有登记的守卫在一个 vitest 进程里批量跑。 */
export const SCAN_GUARDS_GATE = 'test:scan-guards'

/** 这次改动要不要跑这个守卫（扫的目录里有改动）。 */
export function touchesScanGuard(guard, changedFiles) {
  const exts = guard.exts === '*' ? null : (guard.exts ?? CODE_EXTS)
  return changedFiles.map((file) => file.split(path.win32.sep).join('/')).some((file) => {
    if (guard.files?.includes(file)) return true
    if (guard.match?.test(file)) return true
    const ext = path.posix.extname(file).slice(1)
    if (exts !== null && !exts.includes(ext)) return false
    if (guard.all) return !file.startsWith('docs/')
    return (guard.roots ?? []).some((dir) => file === dir || file.startsWith(`${dir}/`))
  })
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const VITEST_ENTRY = 'node_modules/vitest/vitest.mjs'

/**
 * 扫全仓 / 扫目录的守卫测试（登记表与理由见上方）：同一个 vitest 进程批量跑，改到哪几个守卫扫的目录（或守卫测试自己 / 它 import 的模块）就只带哪几个。
 * 为什么要有：相关单测只挑「引用了改动文件」的测试，这类测试自己遍历源码，新增违规文件挑不中它（2026-10-10 一天漏 4 个）。
 * 为什么批量：逐个起 vitest 进程，改一个 electron 文件要起 15 个进程（实测总和约 150 秒 CPU、墙钟 +29 秒）；一个进程跑同样 15 个文件 18 秒。
 */
const SCAN_GUARDS_TEST_TIMEOUT = '--testTimeout=180000'

const isNodeTest = (file) => /\.node-test\.[cm]?[jt]s$/.test(file)

/**
 * 按模块登记带出来的守卫（SCAN_MODULES）：import 了已登记模块、且证据全在这些模块里的测试。
 * 要走全部被跟踪测试的 import 闭包，所以只在改动碰到模块的 roots / 模块自己时才算（算不出改动 = 全算），算过缓存。
 */
let derivedGuardsCache = null
function derivedScanGuards(files, nodeTests) {
  const touchesModule = files === null || Object.entries(SCAN_MODULES).some(([file, entry]) => files.includes(file) || touchesScanGuard({ roots: entry.roots, exts: entry.exts }, files))
  if (!touchesModule) return []
  derivedGuardsCache ??= moduleScanGuards(repoRoot, gitPaths(['ls-files'], { cwd: repoRoot }).filter((file) => TEST_FILE.test(file)))
  return derivedGuardsCache.filter((guard) => isNodeTest(guard.file) === nodeTests && !SCAN_GUARDS.some((item) => item.file === guard.file))
}

/** 登记在 SCAN_GUARDS 里的守卫：算不出改动 = 全部（入口 argv 用它，不触发模块派生的整库识别）。 */
export function scanGuardsToRun(files, nodeTests = false) {
  const guards = SCAN_GUARDS.filter((guard) => isNodeTest(guard.file) === nodeTests)
  if (files === null) return guards
  return [...guards, ...derivedScanGuards(files, nodeTests)].filter((guard) => {
    if (touchesScanGuard(guard, files)) return true
    return touchesCachedImplementation(`guard:${guard.file}`, files, () => [guard.file])
  })
}

/** 批量门岗真正要跑的：登记的 + 模块派生的；算不出改动时派生的也全带。 */
function scanGuardBatch(files, nodeTests = false) {
  return files === null ? [...scanGuardsToRun(null, nodeTests), ...derivedScanGuards(null, nodeTests)] : scanGuardsToRun(files, nodeTests)
}

export const SCAN_GUARD_BATCHES = Object.freeze([
  // 扫全仓 / 扫目录的守卫测试（单跑 2–13 秒，批量一个进程）：入口文件 = 全部登记的守卫（给「实现闭包被改 → 选中」和相关单测排除用），实际要跑的由 argvFor 按改动挑
  {
    name: SCAN_GUARDS_GATE,
    // 扫描型测试的耗时跟着机器负载走（单跑最长约 13 秒，本机同时跑走查 / 构建时同一条超过 30 秒——2026-10-10 #1128 推送被它假红）。超时不是它们要报的信号，放宽到 3 分钟；真卡死由推送前钩子的总时限兜。
    argv: [VITEST_ENTRY, 'run', SCAN_GUARDS_TEST_TIMEOUT, ...scanGuardsToRun(null).map((guard) => guard.file)],
    argvFor: (files) => [VITEST_ENTRY, 'run', SCAN_GUARDS_TEST_TIMEOUT, ...scanGuardBatch(files).map((guard) => guard.file)],
    rerun: 'node node_modules/vitest/vitest.mjs run <上面输出里 FAIL 点名的守卫测试文件>',
    when: (files) => scanGuardsToRun(files).length > 0,
  },
  {
    name: 'test:node-scan-guards',
    argv: ['--import=tsx', '--test', ...scanGuardsToRun(null, true).map((guard) => guard.file)],
    argvFor: (files) => ['--import=tsx', '--test', ...scanGuardBatch(files, true).map((guard) => guard.file)],
    rerun: 'node --import tsx --test <上面输出里点名的 node 守卫测试文件>',
    when: (files) => scanGuardsToRun(files, true).length > 0,
  },
])

/**
 * 核对账：仓库里每个「扫描型守卫测试」都必须有去处。返回问题列表（空 = 通过）。
 * input：
 *   root           仓库根（临时副本里测用）
 *   testFiles      被 git 跟踪的测试文件（相对路径）
 *   scanTests      推送前 SCAN_TESTS 已登记的测试文件集合（含 SCAN_GUARDS 派生的）
 *   gateScripts    gates:contracts 里每道门的 package.json 命令文本（拼成一段）
 *   gateImplFiles  这些门岗命令引用的脚本及其 import 闭包
 *   prePushGates   推送前门岗名集合（核对 COVERED_BY_GATE 指向的门真在推送前）
 *   guards / ciOnly / covered / notScans  本文件四张表（测试里可换成夹具）
 */
export function scanGuardProblems({ root, testFiles, scanTests, gateScripts, gateImplFiles, prePushGates, guards = SCAN_GUARDS, ciOnly = SCAN_GUARD_CI_ONLY, covered = SCAN_GUARD_COVERED_BY_GATE, notScans = NOT_SOURCE_SCANS, modules = SCAN_MODULES, detect = scanEvidence }) {
  const problems = []
  const evidence = new Map()
  for (const file of testFiles) {
    const found = detect(file, root)
    if (found.length > 0) evidence.set(file, found)
  }
  // 模块级登记：条目自己要成立（模块在、里面真有 walk 点、写了理由）
  for (const [file, entry] of Object.entries(modules)) {
    if (!entry.reason || String(entry.reason).length < 8) problems.push(`SCAN_MODULES：${file} 缺理由`)
    if (!(entry.roots?.length)) problems.push(`SCAN_MODULES：${file} 没写它遍历哪些目录（roots）`)
    const full = path.join(root, file)
    if (!fs.existsSync(full)) problems.push(`SCAN_MODULES：${file} 不存在（改名或删除了？）`)
    else if (!walkSites(file, fs.readFileSync(full, 'utf8')).some((site) => site.anchored)) problems.push(`SCAN_MODULES：${file} 里没有遍历点（陈旧项，删掉这一条）`)
  }
  const ciOnlyFiles = ciOnly.flatMap((group) => group.files)
  const declared = [
    ['SCAN_GUARDS', guards.map((guard) => guard.file)],
    ['SCAN_GUARD_CI_ONLY', ciOnlyFiles],
    ['SCAN_GUARD_COVERED_BY_GATE', Object.keys(covered)],
    ['NOT_SOURCE_SCANS', Object.keys(notScans)],
  ]
  // 每个文件至多声明一次
  const counts = new Map()
  for (const [table, files] of declared) for (const file of files) counts.set(file, [...(counts.get(file) ?? []), table])
  for (const [file, tables] of counts) if (tables.length > 1) problems.push(`${file}：同时声明在 ${tables.join(' 和 ')} 里，只能一处`)
  // 陈旧项：声明了却不再是扫描型 / 文件没了
  const tracked = new Set(testFiles)
  for (const [table, files] of declared) {
    for (const file of files) {
      if (!tracked.has(file)) problems.push(`${table}：${file} 不是被跟踪的测试文件（改名或删除了？）`)
      else if (!evidence.has(file)) problems.push(`${table}：${file} 不再被识别为扫描型守卫（陈旧项，删掉这一条）`)
      else if (unregisteredEvidence(evidence.get(file), modules).length === 0) problems.push(`${table}：${file} 已被 SCAN_MODULES 覆盖（证据全在已登记的模块里），这一条多余，删掉`)
    }
  }
  for (const [file, gate] of Object.entries(covered)) if (!prePushGates.has(gate)) problems.push(`SCAN_GUARD_COVERED_BY_GATE：${file} 指向的 ${gate} 不是推送前门岗`)
  for (const group of ciOnly) if (!group.reason || String(group.reason).length < 12) problems.push(`SCAN_GUARD_CI_ONLY：${group.files.join('、')} 缺理由`)
  for (const [file, reason] of Object.entries(notScans)) if (!reason || String(reason).length < 8) problems.push(`NOT_SOURCE_SCANS：${file} 缺理由`)
  for (const guard of guards) {
    if (/\.node-test\.[cm]?[jt]s$/.test(guard.file) && !scanTests.has(guard.file)) problems.push(`SCAN_GUARDS：${guard.file} 是 node:test 文件，必须登记到 SCAN_TESTS 的 node 批`)
    if (!guard.all && !(guard.roots?.length) && !(guard.files?.length) && !guard.match) problems.push(`SCAN_GUARDS：${guard.file} 没写它扫哪些目录（roots / files / match / all）`)
  }
  // 未登记：识别为扫描型、又没有任何去处
  const declaredFiles = new Set(counts.keys())
  for (const [file, all] of evidence) {
    if (declaredFiles.has(file) || scanTests.has(file)) continue
    const found = unregisteredEvidence(all, modules)
    if (found.length === 0) continue // 证据全落在已登记的模块里：模块级登记就是它的去处
    const direct = found.some((item) => item.file === file)
    if (direct && gateScripts.includes(file)) continue // 测试本身就写在某道 gates:contracts 门岗的命令里，那道门岗的去向已在门表声明
    if (!direct && found.every((item) => gateImplFiles.has(item.file))) continue // 间接扫描，扫描器就是某道已声明门岗的实现，同一份扫描由那道门岗在真仓库上跑
    const where = [...new Set(found.map((item) => `${item.file}:${item.line}（${item.kind}）`))].slice(0, 3).join('、')
    problems.push(`${file}：扫描型守卫测试没有去处——它遍历仓库源码并对全集断言（${where}），而推送前的「相关单测」只挑引用了改动文件的测试，新增违规文件挑不中它、CI 才红。` +
      '处理：在 scripts/pre-push-scan-guards.mjs 登记进 SCAN_GUARDS（写明它扫哪些目录，改到才跑）；单跑 > 20 秒或本机跑不了就进 SCAN_GUARD_CI_ONLY（写理由）；识别器误判进 NOT_SOURCE_SCANS（写理由）')
  }
  return problems
}

/** 门岗命令里引用的脚本及其 import 闭包（给 scanGuardProblems 的 gateImplFiles）。 */
export function gateImplementation(scriptTexts, root, exists) {
  const refs = new Set()
  for (const text of scriptTexts) for (const match of String(text).matchAll(/[A-Za-z0-9_./-]+\.(?:mjs|cjs|js|ts)\b/g)) {
    const ref = match[0].replace(/^\.\//, '')
    if (exists(ref)) refs.add(ref)
  }
  return implementationFiles([...refs], root)
}

/** 批量跑红了：失败输出只回放最后几行，会只剩最后一个红的；这里把所有红的守卫测试文件点名，并给出只重跑它们的命令（放在输出末尾，回放时一定看得到）。 */
export function failedGuardSummary(output, ran) {
  const lines = String(output).split('\n').filter((line) => line.includes('FAIL'))
  const failed = ran.filter((file) => lines.some((line) => line.includes(file)))
  if (failed.length === 0) return '[pre-push] 批量守卫红了，但输出里没认出是哪几个（看上面的 FAIL 行）'
  return [`[pre-push] 红的守卫测试 ${failed.length} 个：`, ...failed.map((file) => `  ${file}`), `只重跑它们：node node_modules/vitest/vitest.mjs run ${failed.join(' ')}`].join('\n')
}
