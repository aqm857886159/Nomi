// 哪些文件算底线（扣钱、放行权限、改存盘格式、动用户文件）。只有数据和对这份数据的核对，判正文的在 prBodyBlockers.mjs。
// 改这一份本身也算「放行权限」：从名单里划掉一份，等于以后改它不用人看。

export const BOTTOM_LINE_PATHS_FILE = 'scripts/lib/bottomLinePaths.mjs'

const TEST_OR_FIXTURE_RE = /\.(?:test|spec|node-test|e2e)\.[^.]+$|(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__|testSupport)\//i
const PROD_SOURCE_RE = /^(?:src|electron)\/.+\.(?:[cm]?[jt]sx?|json)$/i
const NON_PROD_UI_EXCLUDES = /^src\/(?:devlab|i18n|styles|theme)\//i

// 放行权限按文件点名，不猜文件名：2026-12-27 外部助手进门的五份全漏了，它们的名字里都没有 permission。
// 整个目录都是的写在下面 patterns。只收「做判断」的那一份，不收调用它的大文件（dispatcher、laneHost、main、capabilityApplyHandler），
// 那些天天改，多数改动和权限无关。
export const PERMISSION_FILES = Object.freeze([
  // 谁能进来：验钥匙、验身份、验窗口
  'electron/appWindowRegistry.ts',
  'electron/capabilityCore/mcpConnectionContext.ts',
  'electron/capabilityCore/mcpHttpServer.ts',
  'electron/capabilityCore/rpcServer.ts',
  'electron/capabilityCore/security.ts',
  'electron/director/mobileBridgeServer.ts',
  'electron/integrationCertification/credentialElicitation.ts',
  'electron/integrationCertification/credentialElicitationHttp.ts',
  'electron/ipcSenderGuard.ts',
  // 能动什么：项目钥匙、助手跑命令和读写文件、网页能开什么、密钥能发去哪
  'electron/agentLane/laneCodingPaths.mts',
  'electron/agentLane/laneCodingSandbox.mts',
  'electron/agentLane/laneCodingTools.mts',
  'electron/agentLane/laneNativeDesktop.mts',
  'electron/agentLane/laneToolHooks.mts',
  'electron/agentLane/laneWindowsAcl.mts',
  'electron/agentLane/laneFileSystem.mts',
  'electron/browser/core/browserViews.ts',
  'electron/capabilityCore/importAssetGuard.ts',
  'electron/capabilityCore/localProjectSessionTransportPolicy.ts',
  'electron/capabilityCore/projectLease.ts',
  'electron/capabilityCore/projectLeaseStore.ts',
  'electron/capabilityCore/projectSessionAuthority.ts',
  'electron/capabilityCore/projectSessionRuntime.ts',
  'electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts',
  'electron/capabilityCore/verifiedCapabilityInvocationSessionFactories.ts',
  'electron/contentSecurityPolicy.ts',
  'electron/credentialRedirectPolicy.ts',
  'electron/mainWindowWebPreferences.ts',
  'electron/networkHostPolicy.ts',
  'electron/networkOutboundPolicy.ts',
  'electron/shared/agentCapabilities/codingCommandPolicy.ts',
  'electron/shared/localArtifactPolicy.ts',
  'electron/vendor/vendorOutboundGuard.ts',
  'electron/windowNavigation.ts',
  // 密钥与隐私脱敏：改坏会把密钥或隐私写进日志，收不回来
  'electron/logging/redact.ts',
  'electron/shared/redaction/redactKernel.ts',
  // 要不要真人点头：判要不要问、记下点过的头、把头和那件事绑在一起
  'electron/agentHost/acpHost.ts',
  'electron/agentLane/laneApprovalGate.ts',
  'electron/agentLane/laneNativeApproval.ts',
  'electron/agentLane/turnGenerationHold.ts',
  'electron/capabilityCore/appIntegrationAuthorities.ts',
  'electron/capabilityCore/approvalReceipt.ts',
  'electron/capabilityCore/approvalReceiptDecision.ts',
  'electron/capabilityCore/approvalReceiptRuntime.ts',
  'electron/capabilityCore/canvasApprovedSubmit.ts',
  'electron/capabilityCore/canvasShotApproval.ts',
  'electron/capabilityCore/mcpConfirmationBinding.ts',
  'electron/capabilityCore/mcpCreativeGate.ts',
  'electron/capabilityCore/mcpDocumentConfirmation.ts',
  'electron/capabilityCore/mcpElicitation.ts',
  'electron/capabilityCore/mcpGateConfirmation.ts',
  'electron/capabilityCore/mcpPlanTrust.ts',
  'electron/capabilityCore/mcpTimelineConfirmation.ts',
  'electron/capabilityCore/mcpTrustDowngrade.ts',
  'electron/capabilityCore/productionTrustGrantChallenge.ts',
  'electron/capabilityCore/runOwnedGenerationGateAuthority.ts',
  'electron/settings/agentApprovalPolicyContract.ts',
  'electron/settings/agentApprovalPolicySettings.ts',
  'electron/settings/automationPolicyIpc.ts',
  'electron/settings/automationPolicySettings.ts',
  'electron/shared/agentCapabilities/capabilityApprovalPolicy.ts',
  'electron/shared/agentCapabilities/directGenerationBrakes.ts',
  'electron/shared/agentCapabilities/paidBoundary.ts',
  'electron/shared/agentLane/laneApproval.ts',
  'electron/shared/productionDispatchConsent.ts',
  'src/workbench/ai/v4/useAgentPanelAutoMode.ts',
  'src/workbench/capability/generationGateConfirm.ts',
  'src/workbench/capability/providerRemovalConfirm.ts',
  'src/workbench/settings/AutomationPermissionsSection.tsx',
])

// 修改 PR Body 工作流、判据脚本或自动合并入口，相当于修改权限放行门岗本身，必须计入「放行权限」由非作者「通过」。
export const GOVERNANCE_PERMISSION_PATTERNS = Object.freeze([
  /^\.mergify\.yml$/i,
  /^\.github\/workflows\/(?:bottom-line-route|pr-body|pr-veto|quality-gate)\.yml$/i,
  /^scripts\/(?:check-pr-judgement|pr-body-criteria|pr-judgement-lib|perf-scenarios-lib|self-written-lib|check-board-parity|escape-ledger-lib|merge-pr|pr-open|stale-green)\.mjs$/i,
  /^scripts\/ci\/bottomLineRoute\.mjs$/i,
  /^scripts\/lib\/(?:boardApprovalSource|bottomLinePaths|mergifyQueue|prBody|prBodyBlockers|prBodyCheck|prBodyLines|prChanges|prEvidenceInputs|governanceRatchets|statusCheckRollup|uiShortWords)\.mjs$/i,
])

export const BOTTOM_LINE_RULES = Object.freeze([
  {
    category: 'spend',
    label: '扣钱',
    patterns: [
      // 目录优先（重命名/搬家也兜得住）
      /^electron\/(?:tasks|vendor|billing|providerAdapter|productionRun)\//i,
      /^src\/workbench\/generationCanvas\/(?:runner|spend)\//i,
      // 出站队列已在 productionRun 里。目录外的提交账本也决定重试能否再次扣费。
      /^electron\/submissionLedger\.[cm]?[jt]s$/i,
      // 明确入口与通用扣费/报价/外发模式
      /^electron\/capabilityCore\/(?:appIntegrationCanvasShot|canvasResendDecision)\.[cm]?[jt]s$/i,
      /^electron\/shared\/canvas\/canvasResendDecide\.[cm]?[jt]s$/i,
      /^electron\/shared\/productionDispatchConsent\.[cm]?[jt]s$/i,
      /^src\/workbench\/capability\/storyboardPresent\.[cm]?[jt]sx?$/i,
      /^electron\/shared\/contracts\/.*(?:spend|billing|pricing|quote|charge|credit).*\.ts$/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:spend|pricing|price|quote|billing|credits|charge|payment|paywall|generationScheduler|paidOutbound|paid-outbound)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
  {
    category: 'permission',
    label: '放行权限',
    patterns: [
      /^electron\/(?:security|preload|diagnostics|feedback)\//i,
      /^electron\/preload\.[cm]?[jt]s$/i,
    ],
    files: new Set(PERMISSION_FILES),
  },
  {
    category: 'save-format',
    label: '改存盘格式',
    patterns: [
      // 目录优先
      /^electron\/(?:workspace|catalog|agentLane)\//i,
      /^src\/workbench\/generationCanvas\/store\//i,
      /^electron\/(?:jsonFile\.ts$|configFileStore\.[cm]?[jt]s$|shared\/(?:document|catalog)\/)/i,
      /^src\/workbench\/timeline\/timelineTypes\.[cm]?[jt]s$/i,
      /^electron\/projects\/.*(?:schema|migrat|persist|manifest|changelog|repository|open|save|write|repair|version|legacy|format)/i,
      /^electron\/shared\/(?:canvas|timeline|storyboard)\/.*(?:schema|migrat|persist|format|serializ|codec|version)/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:schema|migrat|persist|projectFile|projectStore|projectVersion|saveFormat|storageFormat|canvasChangeLog|workspaceManifest)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
  {
    category: 'user-files',
    label: '动用户文件',
    patterns: [
      // 目录优先
      /^electron\/(?:assets|files|export|downloads)\//i,
      /^src\/workbench\/export\//i,
      /^electron\/(?:projects|workspace)\/.*(?:delete|trash|quarantine|location|file|ipc|overwrite|write)/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:jianying|draftWrite|assetStore|mediaImport|fileDelete|fileOverwrite|fileWrite)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
])

// 修改已锁定的样张文本快照（改已有格或删格），等于改了批过的样子，走与「动用户文件」同一条非作者「通过」路径；只加新格（status=A）不拦。
export const LAB_TILE_SNAPSHOT_RE = /^src\/devlab\/designLab\/.+\/__snapshots__\/[^/]+\.snap$/i
export const APPROVED_APPEARANCE_RULE = Object.freeze({
  category: 'approved-appearance',
  label: '改批过的样子',
  patterns: [LAB_TILE_SNAPSHOT_RE],
})

const isProductFile = (file) => PROD_SOURCE_RE.test(file) && !TEST_OR_FIXTURE_RE.test(file) && !NON_PROD_UI_EXCLUDES.test(file)

/** 一个仓内路径碰到哪几类底线（status 仅用于区分新增样张格 vs 修改/删除已有样张格）。 */
export function bottomLineRulesOf(file, status = 'M') {
  if (!file) return []
  if (LAB_TILE_SNAPSHOT_RE.test(file)) {
    return status === 'A' || status === 'added' ? [] : [APPROVED_APPEARANCE_RULE]
  }
  if (TEST_OR_FIXTURE_RE.test(file)) return []
  if (file === BOTTOM_LINE_PATHS_FILE || GOVERNANCE_PERMISSION_PATTERNS.some((re) => re.test(file))) {
    return BOTTOM_LINE_RULES.filter((rule) => rule.category === 'permission')
  }
  if (!isProductFile(file)) return []
  return BOTTOM_LINE_RULES.filter((rule) => rule.files?.has(file) || rule.patterns.some((re) => re.test(file)))
}

// 代码里只有判权限的地方才写的东西。挑的是全仓命中的每一份都确实在判的写法，所以没有豁免名单。
const PERMISSION_SIGNALS = Object.freeze([
  { what: '验钥匙或签名', re: /\btimingSafeEqual\(/ },
  { what: '定网页能要什么权限、能开什么窗口', re: /\bset(?:Permission(?:Request|Check)|WindowOpen)Handler\(/ },
  { what: '定助手跑命令的沙箱', re: /\bdenyRead\b|\bSandboxManager\b/ },
])

/**
 * 名单有没有跟上这次改动。每个 PR 都跑，所以挪走一份、新长一份，在那个 PR 里就红，不等下次有人想起来补。
 * files：[{ path, status }]；read(path) 取改后的内容，没有返回 null。
 */
export function permissionListDrift(files, read) {
  const problems = []
  for (const { path: file, status } of files) {
    if (status === 'D') {
      if (PERMISSION_FILES.includes(file)) problems.push(`${file} 没了，可它还在权限名单里：判断挪去了哪份，就把名单改成哪份（${BOTTOM_LINE_PATHS_FILE}）`)
      continue
    }
    if (!isProductFile(file) || bottomLineRulesOf(file).length) continue
    const text = read(file) ?? ''
    const signal = PERMISSION_SIGNALS.find(({ re }) => re.test(text))
    if (signal) problems.push(`${file} 在${signal.what}，权限名单里没有它：加进 ${BOTTOM_LINE_PATHS_FILE} 的 PERMISSION_FILES`)
  }
  return problems
}
