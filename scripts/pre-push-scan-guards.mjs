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

import { scanEvidence, TEST_FILE, walkSites } from './lib/scanGuardDetect.mjs'
import { implementationFiles } from './pre-push-gate-inputs.mjs'

/** 默认只看代码类扩展名；扫非代码文件（技能 md、站点 html、json 夹具）的守卫在条目里写 exts: '*'。 */
const CODE_EXTS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']
const ELECTRON = ['electron']
const SRC = ['src']
const WORKBENCH = ['src/workbench']
/** 测试样式文件（.test. / .spec.）与 vitest 配置：scripts/vitest-lanes.test.ts 遍历全仓找它们。 */
const TEST_STYLE_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$|^vitest(?:\.\w+)?\.config\.[cm]?[jt]s$/

/**
 * 推送前跑的扫描型守卫。字段：
 *   file   测试文件（唯一键）；.node-test.mjs 用 node:test 跑，其余用 vitest；
 *   roots  它实际遍历的目录（实测：给 fs.readdirSync 打桩记录，不是读代码猜的）；改到这些目录下的文件就跑；
 *   exts   这些目录里哪些扩展名算输入（默认代码类；'*' = 任意）；
 *   files  额外读的固定文件；match 额外的路径正则；all 为 true = 扫整个仓库（git grep），除 docs/ 外任何改动都跑。
 * 测试自己和它的相对 import 闭包被改，也会选中它（pre-push-contracts.mjs 的 touchesImplementation，不用在这里写）。
 */
export const SCAN_GUARDS = Object.freeze([
  { file: 'src/webDemo/boundary.node-test.mjs', roots: ['src/webDemo', 'resources/onboarding-demo'], files: ['src/webDemo/index.html', 'vite.webdemo.config.ts'] },
  { file: 'scripts/model-status-one-home.test.mjs', roots: ['src', 'electron'], files: ['eslint.config.mjs', 'scripts/model-status-one-home.mjs'] }, // 退役验证入口、状态词出口与第二份可用性判据扫描；与 ESLint 共用 AST 判据
  // 多个概念共用的阳性对照：各概念管什么写在这份测试自己里，这一行不带说明（并行 PR 各往行尾加一句，并主分支就冲突）。
  { file: 'scripts/check-concept-owners.node-test.mjs', roots: ['src', 'electron'], files: ['scripts/concept-owners-scan.mjs', 'scripts/check-error-registries.mjs'] },
  // 2026-11-20：付费放行只在一个家判（spend.approval-decision）；遍历 src、electron 找误导性的恒真「算批准」回执（<1 秒）。
  { file: 'scripts/concept-owners-approval.node-test.mjs', roots: ['src', 'electron'], files: ['scripts/concept-owners-approval.mjs', 'scripts/concept-owners-scan.mjs'] },
  { file: 'scripts/asset-file-owner.node-test.mjs', roots: ['src/workbench/generationCanvas/nodes/versionCards'], files: ['eslint.config.mjs', 'src/workbench/assets/assetFileDeletion.ts', 'src/workbench/assets/removeAssetVersion.ts', 'src/workbench/assets/assetResultMutation.ts'] }, // 两种桥删除及版本面间接绕法片段必须报错，真实owner必须通过
  // 2026-12-24：删 / 加了测试，测试世界的冻结名单（not-yet-migrated/*.json）要对得上；两条线删了测试、名单没跟着改，本机全绿到 CI 才红。
  { file: 'tests/world/world.locks.test.mjs', match: TEST_FILE, files: ['tests/world/not-yet-migrated/fsLock.json', 'tests/world/not-yet-migrated/exportLock.json'] },
  // 2026-11-22：走查启动器手传目录的冻结名单对账；遍历 tests / scripts / evals 找名单外手传目录的走查启动调用（<2 秒）。
  { file: 'tests/ux/launcherDirs.test.mjs', roots: ['tests', 'scripts', 'evals'], files: ['tests/ux/not-yet-migrated/launcherDirs.json'] },
  { file: 'scripts/typecheck.node-test.mjs', roots: ['scripts'], exts: '*' }, // tsc 启动只归统一入口；新增文件也必须检查（<1 秒）。
  { file: 'scripts/ci-external-download-cache.node-test.mjs', roots: ['.github/workflows', '.github/actions/cache-external-downloads'], exts: '*', files: ['package.json', 'pnpm-lock.yaml'] }, // node 批次：新增工作流也必须先恢复外部二进制缓存（<1 秒）。
  // 2026-11-12：模型能力表（docs/models/capabilities/*.md）与档案双向对账；新增一张表或改任一档案都要推送前就跑（<1 秒）。
  { file: 'electron/shared/modelArchetypes/capabilityTables.contract.test.ts', roots: ['docs/models/capabilities', 'electron/shared/modelArchetypes', 'electron/shared/videoCapabilities'], exts: ['md', 'ts'] },
  // 2026-11-17：发送键约价「一个读取处、一处格式化、链上不发生成不授权」——遍历 src / electron 全集，新增第二个问价处 / 格式化处要推送前就红（约 3 秒）。
  { file: 'src/workbench/generationCanvas/spend/sendCostFormat.test.ts', roots: [...SRC, ...ELECTRON] },
  // Reviewed response JSON is data, but changes must still run the status contract in the normal batch.
  { file: 'tests/relay-onboarding/profile-statuses.test.mjs', roots: ['tests/relay-onboarding/fixtures/relay-profile-responses'], exts: '*' },
  // Each release adds a real old catalog here; a new directory must run the upgrade matrix before the push, not first in CI (under 5 s).
  { file: 'electron/catalog/upgradeKeepsWorkingModels.test.ts', roots: ['tests/fixtures/old-user-data/catalogs'], exts: '*' },
  // The matrix reads the real old generated asset (+ its .meta) a past release wrote; a new directory must run the old-user rows before the push (under 10 s).
  { file: 'electron/catalog/referenceLinkDelivery.matrix.test.ts', roots: ['tests/fixtures/old-user-data/assets'], exts: '*' },
  // 2026-11-09：一次出几份就读出几份——每份旧目录（向导存下的、旧内置）造四份假响应都要读出四份；新加一份旧目录推送前就跑（<5 秒）。
  { file: 'electron/catalog/multiOutputMapping.test.ts', roots: ['tests/fixtures/old-user-data/catalogs', 'tests/fixtures/old-user-data/curated'], exts: '*' },
  // 2026-11-27：样片行的出高清方式只归它自己那条映射——每份旧目录升级后只多样片行那一个文生桶；新加一份旧目录推送前就跑（<5 秒）。
  { file: 'electron/catalog/selectTaskMapping.test.ts', roots: ['tests/fixtures/old-user-data/catalogs', 'tests/fixtures/old-user-data/curated'], exts: '*' },
  // 和 catalogs、assets 两行同形：每个版本新增一份真老用户数据（旧版本落盘的项目库），新目录推送前就跑老用户这组，不是到 CI 才红（<2 秒）。
  { file: 'electron/projects/projectLocation.oldUser.test.ts', roots: ['tests/fixtures/old-user-data/projects'], exts: '*' },
  // 付费确认卡和它的挂载点只许静态引入：遍历 src 找按需 import 它们的文件（<1 秒）。
  { file: 'src/workbench/generationCanvas/spend/SpendConfirmHost.test.tsx', roots: ['src'] },
  // 2026-11-07：applyCanvasToolCall 删掉第二次校验的等价证明——applyProposalBatch 与带变量工具名的调用者只有登记的那几个；遍历 src（<2 秒）。
  { file: 'src/workbench/generationCanvas/agent/applyCanvasToolCall.singleParse.test.ts', roots: ['src'] },
  // 2026-11-12：「拆成镜头」那条消息只在分镜启动器一处拼；遍历 src 找自己写 openStoryboardResult / 分镜技能 key 的文件（<2 秒）。
  { file: 'src/workbench/generationCanvas/agent/storyboardLauncher.test.ts', roots: ['src'] },
  // 2026-11-12：渲染层不许再写第二份「key → 技能」查找；遍历 src 找按 name 精确比的手写查找（<2 秒）。
  { file: 'src/workbench/skillLibrary/skillDisplay.test.ts', roots: ['src'] },
  // 2026-11-17：素材文件存活判定的普查——遍历 src 找全部 store 寿命声明，每个「项目寿命」字段都要在存活判定的归类表里（<3 秒）。
  { file: 'src/workbench/assets/projectLivenessContent.census.test.ts', roots: ['src'] },
  // 2026-11-17：新模型调用判断只有一个家——接入目录里不许手抄参考任务清单 / 任务→模型类型表、不许按名字前缀猜；遍历三个接入目录 + 声明登记文件（<1 秒）。
  { file: 'electron/providerAdapter/declarationOwnership.lint.test.ts', roots: ['electron/providerAdapter', 'electron/capabilityCore/modelOnboarding', 'electron/integrationCertification'], files: ['electron/catalog/declaredProviderRegistration.ts'] },
  // ── electron/ 全树（遍历 electron 找违规文件）──
  { file: 'scripts/lib/buildInputRefScan.test.mjs', roots: ['src', 'electron'], files: ['vite.config.ts', 'tailwind.config.ts', 'postcss.config.js', 'scripts/build-tailwind.mjs', 'scripts/build-electron.mjs', 'scripts/write-intake-config.mjs', 'scripts/electron-build-artifacts.mjs', 'scripts/package-build-stamp.mjs'] }, // 构建源码不许引用构建戳排除的路径（NON_INPUTS）；遍历 src + electron（<1 秒）
  { file: 'tests/system/async-signature-migration.test.mjs', roots: ['tests', 'electron', 'src', 'scripts'] }, // V-plibrary F3：同步改异步的函数，调用方（含 tests / 脚本）都要 await；遍历四个目录的源码（<1 秒）
  { file: 'tests/system/walks-never-trash-projects.test.mjs', roots: ['tests/ux', 'tests/system', 'scripts', 'evals', 'docs/evidence'] }, // ⑭：走查 / 脚本不许调产品删除项目口、点确认删除或直接 trashItem（会往用户真回收站塞垃圾）；遍历五个目录的脚本（<1 秒）
  { file: 'scripts/lib/buildGateScan.test.mjs', roots: ['tests'] }, // G-walk-build：tests/ 下起构建产物的入口都先核构建戳；遍历 tests（<1 秒）
  { file: 'electron/offLedgerEgress.structure.test.ts', roots: ELECTRON }, // #1156：新增 child_process 出网口没登记（5 秒）
  { file: 'scripts/check-import-ffmpeg-owner.test.mjs', roots: ELECTRON }, // 2026-10-27：ffmpeg / ffprobe 子进程只经有界运行器起，直接起的旧门冻结只减不增；遍历 electron 非测试源码按语法树找（2 秒）
  { file: 'electron/capabilityCore/reservationAmountSingleExit.structure.test.ts', roots: ELECTRON }, // 2026-10-18：确认卡金额只许从 reservationMaximumForDisplay 出（遍历 electron 源码，1 秒）
  { file: 'electron/fileIdentity.test.ts', roots: ELECTRON }, // #1142：不许手写 dev / ino 比较（2 秒）
  { file: 'electron/shared/agentCapabilities/canvasReadShotTable.test.ts', roots: ['electron/shared/agentCapabilities', 'electron/agentLane', 'electron/capabilityCore'] }, // 2026-10-19：Agent 面只有 canvasReadShotTable.ts 读分镜表文档（遍历三目录，<1 秒）
  { file: 'scripts/check-network-entry.test.mjs', roots: ELECTRON }, // #1142：Node 网络调用必须走共用传输；扫描器 scripts/check-network-entry.mjs 在闭包里（6 秒）
  { file: 'src/vendor/tablerIcons.test.ts', roots: ['src'] }, // 2026-10-18：源码用到的 tabler 图标必须在 src/vendor/tablerIcons.ts 登记（否则只有 build 会炸；遍历 src，<1 秒）
  { file: 'src/workbench/modalInputLayerCensus.test.ts', roots: ['src'] }, // 2026-10-31：模态宿主都登记输入层，全局键盘、粘贴、指针监听都有归属；新增的不进表就红（遍历 src 的语法树，2 秒）
  { file: 'src/design/dialogAnchorFreeze.test.ts', roots: ['src'] }, // 2026-11-22：共用弹窗外壳上挂的 data-* 锚点冻结只减不增（新锚点红、名单里已没人挂的也红；遍历 src 的 .tsx 语法树，<1 秒）
  { file: 'src/ui/app-shell/windowChrome.test.ts', roots: ['src'] }, // 2026-10-28：src 里每个铺满整窗的 fixed inset-0 根都得分类（让开顶栏 / 盖住顶栏但控件在带外 / 独立文档），没分类就红；遍历 src 的 .tsx（<1 秒）
  { file: 'electron/shared/mcpClientRegistry.test.ts', roots: ['src', 'electron'] }, // #1142：不许手抄客户端清单（4 秒）
  { file: 'electron/shared/contracts/ipcInvokeFailure.test.ts', roots: ['electron', 'src'] }, // 2026-10-24：全仓代码里写下的错误类名都要过 isCodeClassName（遍历 electron + src，<1 秒）
  { file: 'electron/capabilityCore/spendDoorSingleOwner.test.ts', roots: ELECTRON }, // 5 秒
  { file: 'electron/capabilityCore/mcpMigrationEntry.test.ts', roots: ['src', 'electron'] }, // #1142 合入后新增：MCP 宿主迁移入口只有登记的调用点（3 秒）
  { file: 'electron/shared/generationLowering/referencePlacementOwnership.test.ts', roots: ['src', 'electron'] }, // 2026-11-08：参考放进哪个键只许降级函数写——删掉的旧拼法与旧值表示的名字不许回来、意图只许「绑定 + 值」（2026-11-09 起不再扫静态写键，新入口改由解析产物 / 封存体 + eslint 模块边界挡）；遍历 electron + src（<2 秒）
  { file: 'electron/catalog/customRelayWireModel.test.ts', roots: ELECTRON }, // 自定义中转站线上模型名只有一个出口：遍历 electron 生产文件（12 秒）
  { file: 'electron/catalog/modelListReconcile.test.ts', roots: ELECTRON }, // 3 秒
  { file: 'electron/catalog/storedApiKeyReaders.test.ts', roots: ELECTRON }, // 3 秒
  { file: 'electron/catalog/vendorAuthSpecReadPaths.test.ts', roots: ELECTRON }, // 5 秒
  { file: 'electron/nativeDialogParent.invariant.test.ts', roots: ELECTRON }, // 4 秒
  { file: 'electron/productionRun/landFirstOneAdmission.test.ts', roots: ELECTRON }, // 6 秒
  { file: 'electron/productionRun/productionRunLockRenewal.test.ts', roots: ELECTRON }, // 手工拿 Run 锁的文件进清单、手写续租不许新增（<1 秒）
  { file: 'electron/settings/sideBySideInstallSeed.test.ts', roots: ELECTRON }, // 3 秒
  { file: 'electron/shared/agentCapabilities/directGenerationBrakes.boundaries.test.ts', roots: ELECTRON }, // 代答付费只剩一个入口：遍历 electron 找直接调 spendDecidedByPolicy 的生产文件（3 秒）
  { file: 'electron/shared/agentCapabilities/modelHandle.structure.test.ts', roots: ['electron', 'src'] }, // 模型完整名字只在 modelHandle.ts 拼和切、写下的名字只在那里认、发送方式只在 modeForInputs 挑：遍历 electron + src 的生产代码（2 秒）
  { file: 'electron/update/installGate.structure.test.ts', roots: ELECTRON }, // 2 秒
  { file: 'electron/durability.test.ts', roots: ['electron', 'src', 'scripts', 'tests'] }, // 只有测试 harness 能翻成 ephemeral：四个根目录都扫（9 秒）
  { file: 'electron/providerAdapter/architecture.test.ts', roots: ['electron/providerAdapter'] }, // 2 秒
  { file: 'electron/export/exportAssetProbe.test.ts', roots: ['electron/export'] }, // 2026-10-24：导出目录里只有 exportAssetProbe.ts 调 ffprobe（probeMediaMetadata / probeMediaBytes）；只遍历 electron/export 一层（<1 秒）
  { file: 'electron/capabilityCore/projectAgentProposalReceiptStore.test.ts', roots: ['electron/capabilityCore/__fixtures__/published-receipts'], exts: '*' }, // 回放已发布收据夹具目录（2 秒）
  { file: 'tests/ux/model-access-journeys/inventory.test.mjs', roots: ['electron/shared/modelArchetypes'] }, // 模型接入生产清单（2 秒）
  { file: 'electron/skills/builtinSkills.test.ts', roots: ['skills'], exts: '*', files: ['package.json'] }, // 4 秒
  { file: 'electron/skills/skillFrontmatter.test.ts', roots: ['skills'], exts: '*' }, // 4 秒
  { file: 'electron/catalog/curatedVideoSharedContracts.test.ts', all: true, exts: '*' }, // git grep 全仓找「已知缺口」豁免记号（docs/ 除外）；记号可以出现在任何文件里
  // ── src/ 全树 ──
  { file: 'src/ui/input/resizeSeparatorGesture.structure.test.ts', roots: SRC }, // 每个拖拽分隔条按下即认领手势（<2 秒）
  { file: 'src/bundleAssetUrlBoundary.test.ts', roots: SRC },
  { file: 'src/workbench/generationCanvas/canvasPreviewDoors.test.ts', roots: ['src', 'electron'] }, // 画布预览入口普查：遍历 src 与 electron 生产代码（9 秒）
  { file: 'src/workbench/generationCanvas/components/lightweightFallbackCensus.test.ts', roots: ['src/workbench'] }, // 兜底节点必须带 loading：遍历 workbench 找 fallback=<LightweightGenerationNode>（<1 秒）
  { file: 'src/workbench/generationCanvas/nodes/director/agent/attachDoors.guard.test.ts', roots: SRC }, // 预演 / 运镜挂接只有一个入口：遍历 src 生产代码，调核的只有 attachCameraMoveForNode、网址标记只有核自己读（5 秒）
  { file: 'src/workbench/generationCanvas/nodes/director/model/actionIds.test.ts', roots: SRC }, // 动作 id 只存正名：遍历 src 生产代码（跳过 src/i18n），写 posePreset / actionPose 的文件必须在名单里（Mac 本机单跑 2.5 秒）
  { file: 'src/workbench/generationCanvas/nodes/textNodeIconSource.test.ts', roots: ['src/workbench/generationCanvas'] }, // 文字节点图标唯一来源：遍历 generationCanvas 找直接引用 IconWriting 的文件（<2 秒）
  { file: 'src/customEventWiring.test.ts', roots: SRC },
  { file: 'src/design/mediaOverlayInk.test.ts', roots: SRC },
  { file: 'src/design/menu.structure.test.ts', roots: SRC },
  { file: 'src/design/loadingMark.structure.test.ts', roots: SRC }, // 加载标不换形象脸：遍历 src 找画 <NomiAgentFace 的文件，只许顶栏 Nomi 入口与聊天身份行（<1 秒）
  { file: 'src/design/outsidePress.structure.test.ts', roots: SRC }, // 「点外面」只有一种听法：遍历 src 找 mousedown / touchstart / 冒泡 pointerdown 监听与 useClickOutside（<1 秒）
  { file: 'src/design/popoverTracking.structure.test.ts', roots: SRC }, // 浮层跟踪不许逐帧轮询：遍历 src 找 autoUpdate 与 animationFrame（<2 秒）
  { file: 'src/ui/app-shell/shell/nomiEntryLook.test.ts', roots: SRC }, // 2026-11-22 没有球（NomiEntryTopbar I1）：遍历 src 生产代码，没人渲染 data-agent-ball（<1 秒）
  { file: 'src/ui/app-shell/shell/narrowOneThreshold.structure.test.ts', roots: SRC }, // 窄窗只有一个阈值：遍历 src 生产代码，按窗口宽的 matchMedia 只许外壳一条、1060 不许写死（<1 秒）
  { file: 'src/ui/app-shell/shell/agentFormShownVsStored.structure.test.ts', roots: SRC }, // Nomi 形态存法边界：遍历 src，两个 store 外不读持久化字段、动作只在名单里调、旧符号 0 处（<1 秒）
  { file: 'src/ui/browser/assetSurfaceInvariants.test.ts', roots: SRC }, // 7 秒
  { file: 'src/workbench/common/modelSelectStructure.test.ts', roots: SRC }, // 7 秒
  { file: 'src/workbench/common/richTextActions.structure.test.ts', roots: SRC }, // 格式钮只有一份定义：遍历 src 找 owner 之外的 isActive / 格式命令（<1 秒）
  { file: 'src/workbench/generation/dockCollapsePrefs.test.ts', roots: SRC }, // 4 秒
  { file: 'src/workbench/settings/settingsDialogStructure.test.ts', roots: ['src/workbench/settings', 'src/ui/onboarding'] }, // 设置栏与模型接入结构守卫：遍历两目录检查无原始 animate-spin / IconLoader（<1 秒）
  { file: 'src/workbench/generationCanvas/model/derivedOutput.test.ts', roots: SRC }, // 12 秒
  { file: 'src/workbench/generationCanvas/nodes/ToolbarActionMenu.structure.test.ts', roots: SRC },
  { file: 'src/workbench/generationCanvas/nodes/mediaPlaceholderShimmer.test.ts', roots: SRC },
  { file: 'scripts/viteOptimizeDeps.test.mjs', roots: SRC }, // 4 秒
  { file: 'scripts/build-tailwind.test.ts', roots: SRC, exts: [...CODE_EXTS, 'css', 'html'], files: ['tailwind.config.ts'] }, // 跑一次 tailwind content 扫描（12 秒）
  { file: 'scripts/canvas-store-subscriptions.test.mjs', roots: SRC, files: ['eslint.config.mjs'] }, // 画布 nodes / edges 整表订阅存量冻结：遍历 src 按语法树数处数（11 秒）
  { file: 'scripts/check-canvas-edge-writers.test.mjs', roots: ['src/workbench/generationCanvas', 'src/workbench/project', 'electron/capabilityCore', 'electron/shared/canvas'], exts: ['ts', 'tsx'] }, // 画布写边入口 AST 扫描（原 check:canvas-edge-writers 独立 CLI 门岗于 2026-11-27 SM-gates-A 退役，由本 Vitest 守卫唯一承接）
  { file: 'scripts/ui-money-format.test.mjs', roots: SRC, files: ['eslint.config.mjs', 'scripts/fixtures/ui-money/ProductionDetails.before.tsx.txt'] }, // 界面不印金额的出口名单只减不增：遍历 src 按语法树数处数（Mac 本机单跑约 5–7 秒）
  { file: 'scripts/focus-by-tag-lookup.test.mjs', roots: ['src', 'tests/ux', 'evals'], files: ['eslint.config.mjs', 'scripts/fixtures/focus-by-tag-lookup/ShellAgentHost.before.tsx.txt'] }, // 按输入框实现找它再聚焦（src）/ 走查按标签名判焦点（tests/ux、evals）的出口名单只减不增：遍历三处按语法树数处数（Mac 本机门岗满载时单跑约 8 秒）
  { file: 'evals/journeys/journeyContracts.test.ts', roots: ['evals/journeys'], files: ['tests/ux/real-media-fixtures.json'] }, // 旅程读了真素材就必须声明 realMedia（CI 不选它）：遍历 evals/journeys 的旅程源码对全集断言，id 对登记表
  { file: 'src/workbench/project/projectActionIssuance.contract.test.ts', roots: ['src', 'electron'] }, // 13 秒
  { file: 'src/assets/vendor-logos/vendorLogos.test.ts', roots: ['src/assets/vendor-logos', 'src/config', 'src/design', 'src/ui', 'src/workbench'] },
  // ── src/workbench 及以下 ──
  { file: 'src/workbench/sessionCleanupCensus.test.ts', roots: [...WORKBENCH, 'docs/engineering/concept-owners'], exts: [...CODE_EXTS, 'json'] }, // 概念登记驱动 effect cleanup 普查：会话业务写入不随组件卸载（Mac 单跑 1.4 秒）
  { file: 'src/workbench/generationCanvas/components/canvasViewportMovers.structure.test.ts', roots: WORKBENCH }, // 5 秒
  { file: 'src/workbench/workspaceRootGrid.structure.test.ts', roots: WORKBENCH }, // 2026-11-08 窄窗 F2：挂 Nomi 栏（<AssistantPane）的工作区根网格都要写 minmax(0,1fr) 行模板；遍历 src/workbench 的 .tsx（<1 秒）
  { file: 'src/workbench/pageLayerCensus.test.ts', roots: WORKBENCH }, // 2026-10-29：src/workbench 里每个挂到 document.body 的 portal（createPortal / <BodyPortal>）都要登记归属与生命周期，页格内的层只经 GenerationPageLayer、藏着时键盘监听要停，按 class 名找画布格只许三处存量；遍历 workbench 生产源码按语法树数（<1 秒）
  { file: 'src/workbench/ai/pointer/pointerDoors.test.ts', roots: ['src/workbench/ai/pointer'] }, // 指向元素目录：不许自己动画布视口（唯一出口 viewNodeInCanvas）、不自带焦点环；只遍历这一个目录，按语法树判（<1 秒）
  { file: 'src/workbench/promptLibrary/userPromptDoors.guard.test.ts', roots: ['src', 'electron'] }, // 2026-10-28：「我的库」提示词列表只有一条写入路——桥的写方法只有 promptLibraryApi 调、publishUserPrompts 只有一个调用方、存储写函数只有 promptLibraryIpc 引用、存盘文件名只在存储与并排安装拷贝里；遍历 src 与 electron 生产源码按语法树数（<1 秒）
  { file: 'src/workbench/generationCanvas/nodes/fencedCanvas.invariant.test.ts', roots: WORKBENCH },
  { file: 'src/workbench/generationCanvas/store/canvasReadyOwner.test.ts', roots: WORKBENCH }, // 12 秒
  { file: 'src/workbench/generationCanvas/components/canvasControlsStructure.test.ts', roots: ['src/workbench/generationCanvas'] }, // 4 秒
  { file: 'src/workbench/generationCanvas/reactFlow/canvasViewportScale.test.ts', roots: ['src/workbench/generationCanvas'] },
  { file: 'src/workbench/generationCanvas/nodes/nodeInnerScrollNoWheel.test.ts', roots: ['src/workbench/generationCanvas/nodes'] },
  { file: 'src/workbench/generationCanvas/quickActions/deriveFromNode.noMoneyDoor.test.ts', roots: ['src/workbench/generationCanvas/quickActions'] },
  { file: 'src/workbench/generationCanvas/nodes/director/model/planOverrides.guard.test.ts', roots: ['src/workbench/generationCanvas/nodes/director/model'] },
  { file: 'src/workbench/generationCanvas/nodes/director/panels/inspector/crowdEntry.structure.test.ts', roots: ['src/workbench/generationCanvas/nodes/director/panels/inspector'] },
  { file: 'src/workbench/generationCanvas/nodes/director/panels/viewport/PipViewport.test.ts', roots: ['src/workbench/generationCanvas/nodes/director/panels/viewport'], files: ['src/workbench/generationCanvas/nodes/director/panels/context/ContextCard.tsx', 'src/workbench/generationCanvas/nodes/director/panels/side/AssetsDrawer.tsx'] }, // 浮在视口之上的面板不写死顶部：遍历 viewport 目录 + 属性卡、资产抽屉两个文件（Mac 本机单跑 1.3 秒）
  { file: 'src/workbench/creation/storyboard/StoryboardShotTable.windowing.test.ts', roots: ['src/workbench/creation/storyboard'] }, // 分镜表窗口化结构：遍历分镜目录找 useElementWidth / useAssetPool 调用点（19 秒）
  { file: 'src/workbench/creation/storyboard/storyboardTableReach.structure.test.ts', roots: ['src/workbench/creation/storyboard'] },
  { file: 'src/workbench/timeline/timelineGesture.structure.test.ts', roots: ['src/workbench/timeline', 'src/workbench/generationCanvas/nodes', 'src/workbench/preview'] },
  // ── 脚本 / 走查 / 站点 / 测试清单 ──
  { file: 'scripts/packaging/onboarding-demo.test.ts', roots: ['resources/onboarding-demo'], exts: '*' },
  { file: 'scripts/agent-runtime-wiring.test.mjs', roots: ['tests/agent-runtime'], files: ['electron/tsconfig.json', 'tests/agent-runtime/tsconfig.json'] }, // 11 秒
  { file: 'scripts/marketing/serving-contract.test.mjs', roots: ['marketing'], exts: '*', files: ['wrangler.json', 'worker/mediaAssetSizes.ts'] },
  { file: 'scripts/marketing/docs-site.node-test.mjs', roots: ['marketing', 'marketing-docs'], exts: '*', files: ['scripts/marketing/content.mjs', 'scripts/marketing/metadata.mjs', 'scripts/seo/seo-audit.mjs'] }, // 全站 12 个教程构建页静态 SEO/OG 与本地化社会化标签对账（<1 秒）
  { file: 'scripts/marketing/home-features-quickstart-resources.node-test.mjs', roots: ['marketing'], exts: '*', files: ['scripts/marketing/content.mjs', 'scripts/marketing/shell.mjs', 'scripts/marketing/styles.mjs', 'scripts/marketing/template.mjs', 'scripts/marketing/features.mjs', 'scripts/marketing/html-scan.mjs'] }, // 中英首页/功能/快速上手 6 页静态字体回退与 WebP 封面/静帧加载门岗（<1 秒）
  { file: 'scripts/marketing/calculator-changelog.node-test.mjs', roots: ['docs/release-notes'], exts: '*', files: ['package.json', 'scripts/marketing/changelog-page.mjs', 'scripts/marketing/calculator-page.mjs', 'scripts/marketing/prices.mjs'] }, // 更新日志从 docs/release-notes 动态计算正式版条数与中英渲染校验（<1 秒）
  { file: 'scripts/site/released-version.node-test.mjs', roots: ['docs/release-notes'], exts: '*', files: ['marketing/data/site-data.json', 'marketing/data/release-dates.json', 'scripts/site/released-version.mjs', 'scripts/site/refresh-releases.mjs', 'scripts/marketing/changelog-page.mjs'] }, // 构建路径禁读 git 标签与正式版更新日志日期全集校验（~2 秒）
  { file: 'scripts/check-site-live-demos.node-test.mjs', roots: ['marketing', 'src/siteDemo/demos'], exts: '*', files: ['scripts/check-site-live-demos.mjs', 'scripts/marketing/html-scan.mjs', 'scripts/marketing/template.mjs'] }, // 官网页面挂的活演示 id 都登记过、入口唯一（committed 首页的正例 + 演示清单）
  { file: 'scripts/vitest-lanes.test.ts', match: TEST_STYLE_FILE }, // 全仓每个测试样式文件都必须被某条车道认领；vitest.config.ts 在闭包里
  { file: 'tests/ux/_launchApp.test.mjs', roots: ['tests/ux', 'scripts'], exts: ['mjs'] }, // 每个字面凭据夹具都显式声明隔离合成存储（3 秒）
  { file: 'tests/ux/_paidRun.test.mjs', roots: ['tests/ux'], exts: ['mjs'] }, // 每个 *.paid.mjs 都走 openPaidWalk 或在例外表里
  { file: 'tests/ux/_paidEnvKey.test.mjs', roots: ['tests/ux'], files: ['electron/catalog/seedBuiltins.ts'], exts: ['mjs'] }, // 2026-10-28：走查脚本不许点名 seedBuiltins.ts 退役名单里的 APIMart 文本模型；退役名单一改也跑（<1 秒）
  { file: 'tests/ux/storyboard-editor-entry.test.mjs', roots: ['tests/ux'], exts: ['mjs'] }, // 走查不许自己点方案行进编辑器，只经 openStoryboardEditor（1 秒）
  { file: 'tests/ux/design-lab/labFailureTriage.test.mjs', roots: ['tests/ux'], exts: ['mjs'] }, // 每份设计实验室走查入口认领角色、不写死端口
  { file: 'tests/ux/design-lab/labPage.test.mjs', roots: ['tests/ux'], exts: ['mjs'] }, // 走打包托管的 design-lab 走查不许在浏览器里动态 import 开发期 /src/ 模块（<1 秒）
  { file: 'tests/ux/full-walk/limitsRegistry.test.mjs', roots: ['tests/ux/full-walk'], exts: ['mjs'] }, // 2026-10-25：全功能走查（监视器 / 动作 / 剧本）读的每一个 limits.<名字> 都在 loadLimits 登记、带出处（<1 秒）
  // 2026-10-29：Windows 安装器普查按路径读这些固定文件（不 import），改到就跑；electron-builder 的 NSIS 模板指纹随 package.json / 锁文件变。
  // 识别器认到的 readdirSync 在它 import 的 Windows 执行器里（列被测的安装目录，只在 Windows 作业里跑），普查本身不遍历仓库目录（<1 秒）
  { file: 'tests/installer/installerScenarios.test.mjs', files: ['build/installer.nsh', 'scripts/packaging/installer-manifest.cjs', 'scripts/after-pack-mac.cjs', 'package.json', 'pnpm-lock.yaml', '.github/workflows/win-installer.yml', '.github/workflows/desktop-rc.yml', '.github/workflows/desktop-release.yml', 'docs/plan/2026-10-29-installer-keep-user-files.md', 'electron/runtimePaths.ts'] },
])

/**
 * 扫描型守卫但不放进推送前的：{ reason, files }。理由只认「推送前真跑不了 / 太慢」，不认「懒得接」。
 */
export const SCAN_GUARD_CI_ONLY = Object.freeze([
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
  'scripts/marketing/try.node-test.mjs': '只校验两种语言的内存渲染结果；从 check-site-notes 只调用 noteCount 和 deniedClasses 字符串函数，不执行目录遍历。',
  'tests/perf/preview-cut-30fps-bench.node-test.mjs': 'preview-cut-30fps-bench.mjs 只枚举媒体夹具目录。经 _launchApp.mjs 间接引入的 electron-build-artifacts.mjs 用于查找构建产物，单测不启动 Electron，也不遍历仓库源码做全集断言',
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
