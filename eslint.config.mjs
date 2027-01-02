import path from 'node:path'
import { URL } from 'node:url'
import { isMotionSource, scanMotionTokens } from './scripts/lib/motionTokenScan.mjs'
// ESLint flat config —— 宽松起步策略：
//   真能抓 bug 的规则设 error（红牌，阻断 CI）；风格 / any / 未用变量等存量问题
//   设 warn（黄牌，只提示不阻断）。目标是「挡住新增的脏东西」，存量债逐步还，
//   而不是一上来一片红把人吓退。详见 docs/audit/2026-06-04-full-codebase-review-6role.md。
import { modelStatusOneHomeRule } from './scripts/model-status-one-home.mjs'
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import prettier from 'eslint-config-prettier'
import fs from 'node:fs'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import {
  CANVAS_SHELL_FILES,
  SHELL_SELECTION_SELECTORS,
  WHOLE_TABLE_SUBSCRIPTION_BASELINE,
  WHOLE_TABLE_SUBSCRIPTION_SELECTORS,
} from './scripts/canvas-store-subscriptions.mjs'
import {
  FORMAT_MONEY_IMPORTERS,
  FORMAT_MONEY_IMPORT_PATTERN,
  FORMAT_MONEY_MODULE,
  MONEY_FORMAT_EXITS,
  MONEY_FORMAT_SELECTORS,
  UI_MONEY_FILES,
  UI_MONEY_TEST_FILES,
} from './scripts/ui-money-format.mjs'
import {
  FOCUS_BY_INPUT_IMPL_EXITS,
  FOCUS_BY_INPUT_IMPL_SELECTORS,
  FOCUS_LOOKUP_FILES,
  FOCUS_LOOKUP_TEST_FILES,
  WALK_FOCUS_BY_TAG_EXITS,
  WALK_FOCUS_BY_TAG_SELECTORS,
  WALK_FOCUS_FILES,
} from './scripts/focus-by-tag-lookup.mjs'
import { PARAM_VALUE_DOOR_FILES, PARAM_VALUE_DOOR_IGNORES, paramValueDoorPlugin } from './scripts/param-value-door-rule.mjs'
import {
  RESIDENT_SELECTION_FILES,
  RESIDENT_SELECTION_OWNER_FILES,
  RESIDENT_SELECTION_SELECTORS,
  RESIDENT_SELECTION_TEST_FILES,
} from './scripts/resident-selection-owner.mjs'
import {
  TEXT_ENTRY_FILES,
  TEXT_ENTRY_IGNORES,
  TEXT_ENTRY_SELECTORS,
} from './scripts/text-entry-owner.mjs'
import { t8StructuralGuardBlocks } from './scripts/t8-structural-guards.mjs'
import { remoteTristateGuardBlocks } from './scripts/eslint-rules/remote-tristate-guards.mjs'
import { modelFactsSingleSourceBlocks } from './scripts/eslint-rules/model-facts-single-source.mjs'
import { testWaitBlocks } from './scripts/eslint-rules/test-waits.mjs'
import { w2FoldedGuardBlocks } from './scripts/eslint-rules/w2-folded-guards.mjs'
import { oneHomeBlocks } from './scripts/eslint-rules/one-home.mjs'

// 用例 / 钩子不许单独设比 vitest 全局更短的超时（全局值见 vitest.config.ts 的 testTimeout / hookTimeout，都是 30_000；
// 两处同值由 scripts/vitest-timeout-floor.test.mjs 核对）。超时被放弃的用例仍在后台跑完，把任务或半初始化模块留给下一个用例
// ——2026-10-10 exportJobIpc：第一个用例 15 秒超时，后面 9 个全被「已有导出在进行」拖红。见 docs/lessons/timed-out-tests-keep-running-and-poison-the-next-one.md。
export const VITEST_TIMEOUT_FLOOR_MS = 30_000
const SHORTENED_TIMEOUT_MESSAGE = 'Do not pass a timeout shorter than the vitest global (vitest.config.ts testTimeout / hookTimeout); a timed-out test keeps running in the background and leaks into the next test. Drop the argument.'
const TEST_CALL = "CallExpression:matches([callee.name=/^(it|test)$/], [callee.object.name=/^(it|test)$/], [callee.callee.object.name=/^(it|test)$/], [callee.callee.name=/^(it|test)$/])"
const HOOK_CALL = "CallExpression[callee.name=/^(before|after)(Each|All)$/]"
const shortenedTimeoutSelectors = [TEST_CALL, HOOK_CALL].flatMap((call) => [
  { selector: `${call}[arguments.length>=2] > Literal.arguments:last-child[value<${VITEST_TIMEOUT_FLOOR_MS}]`, message: SHORTENED_TIMEOUT_MESSAGE },
  { selector: `${call}[arguments.length>=2] > ObjectExpression.arguments:last-child > Property[key.name='timeout'] > Literal.value[value<${VITEST_TIMEOUT_FLOOR_MS}]`, message: SHORTENED_TIMEOUT_MESSAGE },
])

/**
 * Store 选择器里禁止 JSON.stringify（2026-10-16 卡顿波）：选择器每次 store 写都会跑，序列化防抖等于
 * 「每一次别的卡的生成进度都把整份派生值重算 + 序列化一遍」。要稳定引用，用依赖面签名
 * （src/workbench/generationCanvas/nodes/composerGraphSnapshot.ts）或在组件里 useContentStable 逐字段比。
 */
const storeSelectorSerializeSelectors = [
  {
    selector: "CallExpression[callee.name=/^use[A-Z][A-Za-z0-9]*Store$/] > :function CallExpression[callee.object.name='JSON'][callee.property.name='stringify']",
    message: '不要在 store 选择器里 JSON.stringify：它在每次 store 写都会跑。用 composerGraphSnapshot 的依赖面快照，或在组件里 useContentStable 逐字段比。',
  },
]

// 用例体 / 钩子里不许 `await import(...)`：冷转换一大片生产模块的那几秒记在用例或钩子的 30 秒超时里，
// 机器一忙（并行推送前钩子 / CI 满载）就超时——单跑都能过、满载必红。静态 import 在收集阶段加载，不占用例超时，
// vi.mock 会被提升、静态 import 照样吃到。2026-10-15：tryModelSubmitBudget「Hook timed out in 30000ms」、readTaskTarget 单跑 35 秒、
// runtime.fallback-path 等。确需在用例里重新加载（重启模拟 / 每例换模块状态）的，在该行上方写
// `// eslint-disable-next-line no-restricted-syntax -- <理由>`；存量见下面的基线文件，改好一个删一个，不往里加。
export const COLD_IMPORT_BASELINE_PATH = 'docs/engineering/test-cold-import-baseline.json'
const COLD_IMPORT_MESSAGE = 'Do not await import() inside a test or hook body: the cold transform counts against the 30s test/hook timeout and times out under load. Use a static import (vi.mock is hoisted), or for a restart simulation add // eslint-disable-next-line no-restricted-syntax -- <reason>.'
const coldImportSelectors = [TEST_CALL, HOOK_CALL].map((call) => ({ selector: `${call} ImportExpression`, message: COLD_IMPORT_MESSAGE }))
const coldImportBaselineFiles = Object.keys(JSON.parse(fs.readFileSync(new URL(COLD_IMPORT_BASELINE_PATH, import.meta.url), 'utf8')).files)

const testFileRestrictedSyntax = [
  ...shortenedTimeoutSelectors,
  {
    selector: "AssignmentExpression[left.type='MemberExpression'][left.object.type='MemberExpression'][left.object.object.name='process'][left.object.property.name='env']",
    message: 'Use vi.stubEnv(name, value) so Vitest restores process.env after each test.',
  },
  {
    selector: "UnaryExpression[operator='delete'][argument.type='MemberExpression'][argument.object.type='MemberExpression'][argument.object.object.name='process'][argument.object.property.name='env']",
    message: 'Use vi.stubEnv(name, undefined) so Vitest restores process.env after each test.',
  },
  {
    selector: "CallExpression[callee.name='beforeAll'] CallExpression[callee.object.name='vi'][callee.property.name='stubEnv']",
    message: 'unstubEnvs: true restores env after each test; put vi.stubEnv in beforeEach.',
  },
  {
    selector: "CallExpression[callee.object.name='vi'][callee.property.name='hoisted'] CallExpression[callee.object.name='vi'][callee.property.name='stubEnv']",
    message: 'unstubEnvs: true restores env after each test; put vi.stubEnv in beforeEach.',
  },
  {
    selector: "Program > ExpressionStatement > CallExpression[callee.object.name='vi'][callee.property.name='stubEnv']",
    message: 'unstubEnvs: true restores env after each test; put vi.stubEnv in beforeEach.',
  },
]

// Main-process synchronous waits freeze IPC while waiting. Existing debt uses
// ESLint bulk suppressions (file x rule counts); new calls fail and deleted calls
// require --prune-suppressions. The independent core-rule id survives overrides.
// 主窗口的去留只有一个主人（electron/mainWindowPresence.ts；方向检查 docs/engineering/direction-checks/2026-11-09-app-reopen-owner.md）。
// 以前 8 个入口各自拿一个窗口对象再调 show，窗口在「正在关 / 退出中」时照样被 show，崩溃或没反应。
// 主进程里对窗口零参数调 show / focus / restore / showInactive / moveTop（点号、计算属性、取成值再调），以及 app.focus，
// 只许出现在主人文件和自管子窗的白名单文件里；入口要叫回主窗就调 revealMainWindow(入口名)。app.dock.show 不是窗口，不拦。
const windowPresencePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WINDOW_PRESENCE_METHOD = '/^(show|focus|restore|showInactive|moveTop)$/'
const WINDOW_PRESENCE_MESSAGE = 'Only electron/mainWindowPresence.ts may show / focus / restore the main window: call revealMainWindow(entry). A file that owns its own child window must be listed in WINDOW_PRESENCE_EXEMPT_FILES (eslint.config.mjs).'
const windowPresenceSelectors = [
  { selector: `CallExpression[arguments.length=0] > MemberExpression.callee[computed=false][property.name=${WINDOW_PRESENCE_METHOD}]:not([object.property.name='dock'])`, message: WINDOW_PRESENCE_MESSAGE },
  { selector: `CallExpression[arguments.length=0] > MemberExpression.callee[computed=true][property.value=${WINDOW_PRESENCE_METHOD}]`, message: WINDOW_PRESENCE_MESSAGE },
  { selector: `MemberExpression[computed=false][property.name='bind'] > MemberExpression.object[property.name=${WINDOW_PRESENCE_METHOD}]`, message: WINDOW_PRESENCE_MESSAGE },
  { selector: `CallExpression > MemberExpression.callee[object.name='app'][property.name='focus']`, message: WINDOW_PRESENCE_MESSAGE },
]
// 自管子窗的文件（浏览器 chrome 菜单、截图选区、浮层）和系统通知（Notification.show 不是窗口）。
export const WINDOW_PRESENCE_EXEMPT_FILES = [
  'electron/mainWindowPresence.ts',
  'electron/desktopNotification.ts',
  'electron/browser/chrome/browserViewChromeMenu.ts',
  'electron/browser/media/browserPromptScreenshotSelection.ts',
  'electron/browser/overlay/browserViewOverlay.ts',
]

// 发送前守卫拒发要说得出原因：这几份文件里新写的拒发用 PreSendError（原因码 + 插值），裸 Error 到卡上只剩「没发出去」。
// 保留裸 Error 的那几处（按字面另认的老话术）逐行写明。
const PRE_SEND_GUARD_FILES = [
  'electron/catalog/executableModel.ts',
  'electron/catalog/referenceReachability.ts',
  'electron/catalog/taskParamsGuard.ts',
  'electron/catalog/modeInputRefusal.ts',
  'electron/catalog/multipartOperation.ts',
]
const preSendReasonPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const PRE_SEND_REASON_MESSAGE = 'Refuse before sending with PreSendError(code, message, params) so the card can name the reason; a bare Error only shows "not sent".'

// 撤销按哪个键只有一处说（laneToolNextAction.undoShortcut 按系统给 Cmd+Z / Ctrl+Z）：手写一个键名，Windows 上就按不出来。
const failureCodePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const undoKeyPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const UNDO_KEY_MESSAGE = 'Do not hand-write the undo key: use undoShortcut(process.platform), or declare undo on laneNextAction (electron/shared/agentLane/laneToolNextAction.ts).'
const undoKeySelectors = [
  { selector: 'Literal[value=/(Cmd|Ctrl)[+]Z/]', message: UNDO_KEY_MESSAGE },
  { selector: 'TemplateElement[value.raw=/(Cmd|Ctrl)[+]Z/]', message: UNDO_KEY_MESSAGE },
]
const hotPathSyncFsPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const HOT_PATH_SYNC_FS_MESSAGE = '保存 / 项目 / 目录这些热路径上不再新增同步文件读写（主进程上一次慢盘 / 杀毒占用就冻住所有 IPC）：改 fs/promises（await），或登记进 eslint-suppressions.json 并写清为什么只能同步。方向检查 2026-11-13-main-thread-sync-wait。'
// 认 6 种写法：fs.xxxSync()（原有）、具名导入、整体导入 / 默认导入换名、解构、方括号取属性、require 直接链式或换名。
// 换名一律红（只许叫 fs / fsp）——这样「谁拿到了 fs」在名字上就看得出，后面的 fs.xxxSync 才拦得住。
const FS_MODULE_SOURCE = '/^(node:)?fs(\\/promises)?$/'
const hotPathSyncFsSelectors = [
  { selector: 'CallExpression[callee.property.name=/Sync$/][callee.object.name=/^(fs|fsp)$/]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: `ImportDeclaration[source.value=${FS_MODULE_SOURCE}] > ImportSpecifier[imported.name=/Sync$/]`, message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: `ImportDeclaration[source.value=${FS_MODULE_SOURCE}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)[local.name!=/^(fs|fsp)$/]`, message: `${HOT_PATH_SYNC_FS_MESSAGE} 整体导入 fs 只许叫 fs 或 fsp（换名会让上面的检查认不出）。` },
  { selector: 'VariableDeclarator[init.name=/^(fs|fsp)$/] > ObjectPattern > Property[key.name=/Sync$/]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: 'VariableDeclarator[init.callee.name="require"] > ObjectPattern > Property[key.name=/Sync$/]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: 'MemberExpression[computed=true][object.name=/^(fs|fsp)$/][property.value=/Sync$/]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: 'MemberExpression[computed=false][property.name=/Sync$/] > CallExpression.object[callee.name="require"]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: 'MemberExpression[computed=true][property.value=/Sync$/] > CallExpression.object[callee.name="require"]', message: HOT_PATH_SYNC_FS_MESSAGE },
  { selector: `VariableDeclarator[init.callee.name="require"][init.arguments.0.value=${FS_MODULE_SOURCE}][id.type="Identifier"][id.name!=/^(fs|fsp)$/]`, message: `${HOT_PATH_SYNC_FS_MESSAGE} require 进来的 fs 只许叫 fs 或 fsp。` },
]
// 同一道写盘守卫补齐异步 writeFile（fs/promises）与流式 createWriteStream，以及热路径之外的 writeFileSync：
// 写到一半盘满或强退会把旧文件截毁，持久文件一律走 electron/jsonFile.ts 或 electron/configFileStore.ts。
const DIRECT_FS_WRITE_MESSAGE = '禁止直接调 fs.writeFile / fs.writeFileSync / fs.promises.writeFile / fs.createWriteStream 写文件（写到一半盘满或强退会截毁原件）：持久 JSON/字节走 electron/jsonFile.ts，用户配置走 electron/configFileStore.ts；确属一次性临时目录、wx 独占暂存或日志的，登记进 DIRECT_FS_WRITE_EXEMPT_FILES 并写明理由。'
const DIRECT_ASYNC_OR_STREAM_WRITE_METHOD = '/^(writeFile|createWriteStream)$/'
const directAsyncAndStreamWriteSelectors = [
  { selector: `CallExpression[callee.property.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}][callee.object.name=/^(fs|fsp)$/]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `CallExpression[callee.property.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}][callee.object.property.name="promises"]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `ImportDeclaration[source.value=${FS_MODULE_SOURCE}] > ImportSpecifier[imported.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.name=/^(fs|fsp)$/] > ObjectPattern > Property[key.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.property.name="promises"] > ObjectPattern > Property[key.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.callee.name="require"][init.arguments.0.value=${FS_MODULE_SOURCE}] > ObjectPattern > Property[key.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.argument.type="ImportExpression"][init.argument.source.value=${FS_MODULE_SOURCE}] > ObjectPattern > Property[key.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=true][object.name=/^(fs|fsp)$/][property.value=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=true][object.property.name="promises"][property.value=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=false][property.name=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}] > CallExpression.object[callee.name="require"][arguments.0.value=${FS_MODULE_SOURCE}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=true][property.value=${DIRECT_ASYNC_OR_STREAM_WRITE_METHOD}] > CallExpression.object[callee.name="require"][arguments.0.value=${FS_MODULE_SOURCE}]`, message: DIRECT_FS_WRITE_MESSAGE },
]
const directSyncWriteSelectors = [
  { selector: 'CallExpression[callee.property.name="writeFileSync"][callee.object.name=/^(fs|fsp)$/]', message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `ImportDeclaration[source.value=${FS_MODULE_SOURCE}] > ImportSpecifier[imported.name="writeFileSync"]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `ImportDeclaration[source.value=${FS_MODULE_SOURCE}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)[local.name!=/^(fs|fsp)$/]`, message: `${DIRECT_FS_WRITE_MESSAGE} 整体导入 fs 只许叫 fs 或 fsp（换名会让写盘检查认不出）。` },
  { selector: 'VariableDeclarator[init.name=/^(fs|fsp)$/] > ObjectPattern > Property[key.name="writeFileSync"]', message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.callee.name="require"][init.arguments.0.value=${FS_MODULE_SOURCE}] > ObjectPattern > Property[key.name="writeFileSync"]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: 'MemberExpression[computed=true][object.name=/^(fs|fsp)$/][property.value="writeFileSync"]', message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=false][property.name="writeFileSync"] > CallExpression.object[callee.name="require"][arguments.0.value=${FS_MODULE_SOURCE}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `MemberExpression[computed=true][property.value="writeFileSync"] > CallExpression.object[callee.name="require"][arguments.0.value=${FS_MODULE_SOURCE}]`, message: DIRECT_FS_WRITE_MESSAGE },
  { selector: `VariableDeclarator[init.callee.name="require"][init.arguments.0.value=${FS_MODULE_SOURCE}][id.type="Identifier"][id.name!=/^(fs|fsp)$/]`, message: `${DIRECT_FS_WRITE_MESSAGE} require 进来的 fs 只许叫 fs 或 fsp。` },
  { selector: `VariableDeclarator[init.argument.type="ImportExpression"][init.argument.source.value=${FS_MODULE_SOURCE}][id.type="Identifier"][id.name!=/^(fs|fsp)$/]`, message: `${DIRECT_FS_WRITE_MESSAGE} 动态 import 进来的 fs 只许叫 fs 或 fsp。` },
]
const HOT_PATH_SYNC_FS_FILES = [
  'electron/workspace/**/*.ts',
  'electron/projects/**/*.ts',
  'electron/productionRun/**/*.ts',
  'electron/jsonFile.ts',
  'electron/catalog/**/*.ts',
  'electron/events/**/*.ts',
  'electron/assets/**/*.ts',
  'electron/export/**/*.ts',
  'electron/capabilityCore/documentSurface.ts',
  'electron/capabilityCore/gateway.ts',
  'electron/configFileStore.ts',
  'electron/durability.ts',
]
// 主进程允许保留直写/独占流写的文件（逐处列明理由，只减不增）：
export const DIRECT_FS_WRITE_EXEMPT_FILES = [
  // ① 底层原子写盘与事务主人本身
  'electron/jsonFile.ts', // 唯一原子写主人（底层调 atomically）
  'electron/workspace/workspaceManifestTransaction.ts', // 清单事务内核（受 manifest-transaction 锁与路径核验保护）
  'electron/capabilityCore/hostConfigWrite.ts', // 外部宿主配置安全事务写者（同目录 wx 备份 + wx 暂存 + fsync + 改名）
  // ② 第一批（electron/assets/**）与 Windows 锁线并行在改，不在此批改动
  'electron/assets/**',
  'electron/agentLane/laneLegacyFiles.ts', // 锁文件（Windows 锁线在改，且仅写 wx 独占打开的 fd）
  // ③ 独占新建（flag: 'wx'）暂存 / 租约 / 来源标记（永不覆写已有文件）
  'electron/agentLane/laneFileSystem.mts', // 独占新建（wx）会话文件与归档暂存；覆写已走 writeJsonBytesAtomicAsync
  'electron/capabilityCore/generationOutputMaterializer.ts', // wx 独占流式暂存生成产物
  'electron/capabilityCore/projectLeaseStore.ts', // wx 独占打开的租约 fd 写入 + fsync
  'electron/providerAdapter/certificationMedia.ts', // wx 独占落盘认证媒体文件
  'electron/workspace/workspaceRegistryOrigins.ts', // wx 独占写入来源标记
  // ④ 日志、追加触碰、只增 sidecar 与存在性标记
  'electron/logging/logFiles.ts', // 崩溃/主进程日志轮转（不可依赖第三方）
  'electron/events/eventLogRepository.ts', // 按递增 seq 命名的只读事件大载荷 sidecar，不覆写已有文件
  'electron/productionRun/productionRunRepository.ts', // 建新 Run 时以 flag: 'a' 触碰空 commands.jsonl，永不截断覆盖
  'electron/workspace/legacyProjectMigration.ts', // .nomi/removed-from-library 存在性空标记
  // ⑤ 单次运行临时目录（mkdtemp / os.tmpdir，用完即删，不覆写用户或项目文件）
  'electron/browser/media/browserMediaVisualCapture.ts', // mkdtemp 一次性视觉截图临时文件
  'electron/browser/media/browserViewMedia.ts', // mkdtemp 一次性 data URL / 选区截图临时文件
  'electron/export/renderFilm.ts', // 导出临时 workDir 内的 ffmpeg 滤镜图、字幕 PNG 与日志
  'electron/export/filmSheet.ts', // mkdtemp 一次性画板合成叠层 PNG
  'electron/video/extractVideoFrame.ts', // os.tmpdir 一次性抽帧源临时视频
  'electron/video/framesToVideo.ts', // mkdtemp 一次性帧序列临时 PNG
  'electron/localSpeech/localSpeechTaskBridge.ts', // os.tmpdir 一次性本地转写输入音频
  'electron/catalog/dreaminaInputFiles.ts', // 单次生图临时 workDir 内的参考图输入文件
  'electron/ai/antigravityProcess.ts', // 单次子进程临时目录内的 agent.md
  'electron/ai/antigravityMedia.ts', // 单次子进程临时插件目录内的只读（0400/wx）钩子文件
  'electron/ai/antigravityMediaHook.ts', // 单次钩子进程写给父进程的 fd 临时文件
  // ⑥ Coding Agent 工具运行器（受 laneCodingPaths 锁在项目根内，按用户指令写任意源码文件）
  'electron/agentLane/laneCodingTools.mts',
]
// 走查 / 脚本里找弹窗不许按版面类名（弹窗迁到共用外壳后 div.fixed.inset-0 悄悄找不到东西、走查假绿过一段时间）。
// 对字符串字面量和模板片段匹配；注释不算。
const walkDialogLocatorPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_DIALOG_LOCATOR_MESSAGE = '找弹窗用 [role=dialog] 或它自己的 data-* 锚点，不要按 fixed.inset-0 这类版面类名（弹窗迁到共用外壳后会悄悄找不到、走查假绿）。'
const walkDialogLocatorSelectors = [
  { selector: 'Literal[value=/fixed[.]inset-0/]', message: WALK_DIALOG_LOCATOR_MESSAGE },
  { selector: 'TemplateElement[value.raw=/fixed[.]inset-0/]', message: WALK_DIALOG_LOCATOR_MESSAGE },
]
// 分组框头「生成全部」的选择器只有一个主人 tests/ux/_groupFrame.mjs：groupFrameGenerateAll(frame) / GROUP_FRAME_GENERATE_ALL_SELECTOR。
// 2026-12-17 夜跑：lock-exit 走查自己写 [data-frame-generate-all] 去点框头，框还选着、组工具条贴进框内压住框头，点击被挡、超时红。
// 主人文件 10-10 起写着「不要各抄一份选择器」，没人拦，所以这里按字面量拦（字符串和模板片段，注释不算）。
const walkGroupGeneratePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_GROUP_GENERATE_MESSAGE = '框头「生成全部」从 tests/ux/_groupFrame.mjs 拿：groupFrameGenerateAll(frame) 或 GROUP_FRAME_GENERATE_ALL_SELECTOR，不手写 [data-frame-generate-all]。框选中时组工具条可能压住框头，这时整组生成点 _groupGenerate.mjs 的 groupGenerateButton(win)。'
const walkGroupGenerateSelectors = [
  { selector: 'Literal[value=/data-frame-generate-all/]', message: WALK_GROUP_GENERATE_MESSAGE },
  { selector: 'TemplateElement[value.raw=/data-frame-generate-all/]', message: WALK_GROUP_GENERATE_MESSAGE },
]
// 走查不替产品写节点进度：在跑的节点，进度归产品自己的轮询 / 供应商的流写，走查直接写会被下一圈整份盖掉。
// 2026-12-17 夜跑（run 50084827270）：generation-idle 往还在被轮询的节点里 setNodeProgress 写 75%，下一圈被盖成只剩「已等 43 秒」，断言超时红。
// 要哪个进度就让回环替身报（tests/ux/process-feedback-real-fixture.mjs 的 job.progress），走产品真实的路。注释不算。
const walkNodeProgressPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_NODE_PROGRESS_MESSAGE = '走查不直接写节点进度（setNodeProgress / applyRunOutcome）：在跑的节点由产品的轮询或供应商的流写进度，直接写会被下一圈盖掉。要百分比就让回环替身报：tests/ux/process-feedback-real-fixture.mjs 的 job.progress。'
const walkNodeProgressSelectors = [
  { selector: 'CallExpression[callee.property.name=/^(setNodeProgress|applyRunOutcome)$/]', message: WALK_NODE_PROGRESS_MESSAGE },
  { selector: 'CallExpression[callee.name=/^(setNodeProgress|applyRunOutcome)$/]', message: WALK_NODE_PROGRESS_MESSAGE },
]
// 走查的证据目录只有一个主人 tests/ux/_walkEvidence.mjs：读用 walkEvidenceDir()，交给驱动或子进程用 ...walkEvidenceArgs(dir)。
// 夜跑不带参数起每条走查；走查自己读 --out 就会各有各的默认、写法和缺值处理（2026-12-17 夜跑红：一条走查没给 --out 直接断言失败）。
// 前四条按字面量拦，名字无关；后几条按常见取参写法的名字形状拦，换个变量名能漏过——兜底是夜跑本身（红了有截图）。
// 性能仪器（tests/perf/scenarios 里 node-json-bench 的 --instrument）的 --out 是测量协议的结果文件，不是证据目录，由场景登记算出来放行。
const walkEvidenceFlagPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_EVIDENCE_FLAG_MESSAGE = '走查的证据目录只从 tests/ux/_walkEvidence.mjs 拿：读用 walkEvidenceDir()，交给驱动或子进程用 ...walkEvidenceArgs(dir)；不要自己读或手写 --out（夜跑不带参数起每条走查）。'
const walkEvidenceFlagSelectors = [
  "Literal[value='--out']",
  'Literal[value=/^--out=/]',
  'TemplateElement[value.raw=/^--out(=|$)/]',
  'Literal[regex.pattern=/--out/]',
  "CallExpression:matches([callee.name='parseArgs'], [callee.property.name='parseArgs']) Property[key.name='out']",
  "MemberExpression[object.name=/^(args|argv|flags|opts|options|values)$/][property.name='out']",
  "VariableDeclarator[init.name=/^(args|argv|flags|opts|options|values)$/] > ObjectPattern > Property[key.name='out']",
  "CallExpression[callee.name=/^(arg|args|option|options|opt|flag|argValue|argValues)$/] > Literal.arguments[value='out']",
].map((selector) => ({ selector, message: WALK_EVIDENCE_FLAG_MESSAGE }))
// 走查把截图和报告放哪，也只问 walkEvidenceDir()：夜跑红了收图（scripts/nightly-walk-summary.mjs）只认它的落点。
// 2026-12-17 修前对照：放系统临时区固定名的收不到图；放检出目录隐藏目录（.tmp/、.xxx-walk/）的弄脏检出目录；放 makeTempDir 的进程一退就删、一张不剩。
// 系统临时区整条禁：证据用 walkEvidenceDir()，资料用 makeTempDir()（带进程号，退出即删，被杀也有人收）。后几条按证据目录的名字形状
// （out / output / shots / evidence / fail… 及 xxxDir、XXX_DIR）拦它的初值，换个名字能漏过；漏了只会在夜跑红了却收不到图时才被发现。
// docs/ 也禁（12-17 第二轮）：走查默认往 docs/evidence、docs/plan、mockups、看板目录写，每跑一次检出目录多一堆没人跟踪的图，
// 红了也收不到（收图不看 docs/）。要刷新留档的人跑时加 --out docs/…，走查代码里不写 docs/ 落点；读 docs/ 下的资料不受影响。
const walkEvidenceDirPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_EVIDENCE_DIR_MESSAGE = '走查的截图和报告放 walkEvidenceDir() 给的目录（tests/ux/_walkEvidence.mjs）；资料目录用 makeTempDir()。不放系统临时区固定名、检出目录的隐藏目录或退出就删的临时目录：夜跑红了收不到图。'
const EVIDENCE_NAME = '/^((out|output|shots?|evidence|fail[A-Za-z]*)(Dir|Root)?|[A-Za-z]+(Out|Output|Shots?|Evidence)(Dir|Root)?|[A-Z_]*(OUT|OUTPUT|SHOTS?|EVIDENCE)(_DIR|_ROOT)?)$/'
const EVIDENCE_ENV = "AssignmentExpression[left.object.property.name='env'][left.property.name=/^(EVIDENCE_DIR|NOMI_WALK_OUT)$/]"
// docs/ 落点：证据名字形状的变量或属性的值、截图路径、写文件 / 建目录的目标、复制的目的地里出现 docs/ 就红（'../../docs/…' 也算）。
const DOCS_PATH = '/(^|\\/)docs\\//'
const WRITE_TARGET = "CallExpression[callee.property.name=/^(writeFileSync|writeFile|mkdirSync|mkdir|rmSync|rm)$/] > .arguments:first-child"
const COPY_TARGET = "CallExpression[callee.property.name=/^(copyFileSync|copyFile|cpSync|cp|renameSync|rename)$/] > .arguments:nth-child(2)"
const WALK_DOCS_MESSAGE = '走查默认不往 docs/ 写：截图和报告放 walkEvidenceDir() 给的目录（tests/ux/_walkEvidence.mjs）。要刷新仓库里的留档，跑时加 --out docs/…；辅助文件的写函数由调用方给目录。'
const walkDocsWriteSelectors = [
  ...[`VariableDeclarator[id.name=${EVIDENCE_NAME}]`, `Property[key.name=${EVIDENCE_NAME}]`, "CallExpression[callee.property.name='screenshot']", WRITE_TARGET, COPY_TARGET]
    .flatMap((scope) => [`${scope} Literal[value=${DOCS_PATH}]`, `${scope} TemplateElement[value.raw=${DOCS_PATH}]`]),
  ...[WRITE_TARGET, COPY_TARGET].map((target) => `${target}[value=${DOCS_PATH}]`),
].map((selector) => ({ selector, message: WALK_DOCS_MESSAGE }))
const walkEvidenceDirSelectors = [
  "CallExpression[callee.property.name='tmpdir']",
  "CallExpression[callee.name='tmpdir']",
  `VariableDeclarator[id.name=${EVIDENCE_NAME}] CallExpression[callee.name='makeTempDir']`,
  `${EVIDENCE_ENV} CallExpression[callee.name='makeTempDir']`,
  // 拼出来的是文件（夹具图、导出包）不算：证据目录是目录。
  `VariableDeclarator[id.name=${EVIDENCE_NAME}] CallExpression[callee.property.name='join'][arguments.0.name=/^(temp|tmp|base|root)/i]:not([arguments.1.value=/^tests\\//]):not([arguments.1.value=/[.][a-z0-9]+$/]):not(:has(TemplateElement[tail=true][value.raw=/[.][a-z0-9]+$/]))`,
  `VariableDeclarator[id.name=${EVIDENCE_NAME}] > LogicalExpression > Identifier[name=/^(temp|tmp|base)/i]`,
  `${EVIDENCE_ENV} > CallExpression[callee.property.name='join'][arguments.0.name=/^(temp|tmp|base|root)/i]`,
  `${EVIDENCE_ENV}[right.name=/^(temp|tmp|base|root)/i]`,
  "CallExpression[callee.property.name='screenshot'] CallExpression[callee.property.name='join'][arguments.0.name=/^(temp|tmp|base)/i]",
  `VariableDeclarator[id.name=${EVIDENCE_NAME}] Literal[value=/(^|\\/)\\.(tmp|[a-z0-9-]+-(walk|lab))(\\/|$)/]`,
  `VariableDeclarator[id.name=${EVIDENCE_NAME}] TemplateElement[value.raw=/(^|\\/)\\.(tmp|[a-z0-9-]+-(walk|lab))(\\/|$)/]`,
  "CallExpression[callee.property.name='screenshot'] Literal[value=/(^|\\/)\\.tmp(\\/|$)/]",
  "CallExpression[callee.property.name='screenshot'] TemplateElement[value.raw=/(^|\\/)\\.tmp(\\/|$)/]",
].map((selector) => ({ selector, message: WALK_EVIDENCE_DIR_MESSAGE })).concat(walkDocsWriteSelectors)
// 测试拿真供应商密钥只有一个主人：付费轨（tests/ux/_paidProviderKey.mjs 的 paidProviderKey，要 NOMI_SPEND_OK=1、非 CI、非演练才给）。
// 免费走查读 process.env 里名字带 KEY / TOKEN / SECRET 的变量，等于 shell 里带着真密钥的机器上每次跑批都可能真花钱
// （2026-12-17 一次 44 条批跑里 pr619-reference-task 读到 TIKHUB_API_KEY，真调了一次第三方计费接口）。
// 放行：*.paid.mjs（已被 openPaidWalk 或例外表的闸管着）与 _paidProviderKey.mjs / _paidRun.mjs / _paidEnvKey.mjs（主人本身）。
// 按字面名字拦；换成变量名间接读能漏过——兜底是启动器 buildNomiLaunchEnv 不让真密钥进被测 App，和付费轨的 paidProviderKey 门。
const walkProviderKeyPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const WALK_PROVIDER_KEY_MESSAGE = '测试不直接读名字带 KEY / TOKEN / SECRET 的环境变量：真供应商密钥只经付费轨拿（tests/ux/_paidProviderKey.mjs 的 paidProviderKey，要 NOMI_SPEND_OK=1）；要花钱的脚本改名 *.paid.mjs。免费走查用夹具密钥。'
const PROCESS_ENV = "MemberExpression[object.name='process'][property.name='env']"
const SECRET_NAME = '/(KEY|TOKEN|SECRET)/'
const walkProviderKeySelectors = [
  `MemberExpression[computed=false][property.name=${SECRET_NAME}] > ${PROCESS_ENV}.object`,
  `MemberExpression[computed=true][property.value=${SECRET_NAME}] > ${PROCESS_ENV}.object`,
  `MemberExpression[computed=true][property.name=${SECRET_NAME}] > ${PROCESS_ENV}.object`,
  `VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > Property[key.name=${SECRET_NAME}]`,
].map((selector) => ({ selector, message: WALK_PROVIDER_KEY_MESSAGE }))
// 走查顺着 import 用到的 tests/ux 里的辅助文件（逐层追）：按引用算出来，不手列；没被走查用到的手动出图脚本不在里面。
const walkHelperFiles = (() => {
  const found = new Set()
  const queue = fs.readdirSync(new URL('./tests/ux/', import.meta.url)).filter((name) => name.endsWith('.walk.mjs')).map((name) => `tests/ux/${name}`)
  while (queue.length) {
    const file = queue.pop()
    for (const [, spec] of fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').matchAll(/(?:from|import\()\s*['"](\.{1,2}\/[^'"]+\.mjs)['"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec))
      if (!target.startsWith('tests/ux/') || target.endsWith('.walk.mjs') || found.has(target)) continue
      found.add(target)
      queue.push(target)
    }
  }
  return [...found]
})()
const PERF_SCENARIO_DIR = new URL('./tests/perf/scenarios/', import.meta.url)
const perfInstrumentFiles = [...new Set(fs.readdirSync(PERF_SCENARIO_DIR).filter((name) => name.endsWith('.json')).flatMap((name) => {
  const { script, args = [] } = JSON.parse(fs.readFileSync(new URL(name, PERF_SCENARIO_DIR), 'utf8'))
  const at = args.indexOf('--instrument')
  return script === 'tests/perf/node-json-bench.mjs' && at >= 0 ? [path.posix.normalize(args[at + 1])] : []
}))]
const nodeLockRemovedPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const NODE_LOCK_REMOVED_MESSAGE = '节点锁已整个删除（2026-11-17）：不要再加锁节点的按钮、字段、事件或「node_locked」拒绝。助手该碰哪个节点由它自己读画布判断，不靠创作者去锁。'
const nodeLockRemovedSelectors = [
  { selector: "Identifier[name=/^(setNodeLocked|NodeLockBadge)$/]", message: NODE_LOCK_REMOVED_MESSAGE },
  { selector: "Literal[value=/^(canvas[.]node[.](un)?locked|node_locked)$/]", message: NODE_LOCK_REMOVED_MESSAGE },
  { selector: "TemplateElement[value.raw=/^(canvas[.]node[.](un)?locked|node_locked)$/]", message: NODE_LOCK_REMOVED_MESSAGE },
]
// 时间轴内容只有内核能改：内核函数的返回值带 KernelTimeline 这个戳，仓库里收时间轴的地方都要这个戳，自己拼的对象编译不过。
// 类型断言是绕开它的唯一写法，所以内核目录以外不许把别的东西说成 KernelTimeline（测试也一样：用 loadTimeline 造）。
const timelineStampPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const timelineStampSelectors = [
  ':matches(TSAsExpression, TSTypeAssertion, TSTypePredicate) > .typeAnnotation Identifier[name="KernelTimeline"]',
  'ImportSpecifier[imported.name="KernelTimeline"][local.name!="KernelTimeline"]',
].map((selector) => ({ selector, message: '时间轴只能由 src/workbench/timeline/kernel/ 造出来或改：改内容走 editTimeline / commitTimelineEdit，读存盘走 loadTimeline，不要用类型断言说「这就是时间轴」。' }))
// 后台（runner、各个 Bridge、回执）写节点不是谁的一步编辑：走 applyRunOutcome 的 writeback（撤销时和出图落地一样叠回）。
// updateNode / updateNodes 是「用户编辑」那一路，会开撤销步、撤销时整份退回。
const backgroundWritebackPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const backgroundWritebackSelectors = [
  'MemberExpression[property.name=/^updateNodes?$/]',
  'ObjectPattern > Property[key.name=/^updateNodes?$/]',
].map((selector) => ({ selector, message: "后台写回不走「用户编辑」那一路：用 applyRunOutcome(nodeId, { kind: 'writeback', patch })（store/nodeWriteback.ts）。" }))

// 导演台节点上的工程只经登记处写（directorSessionRegistry 的 addDirectorOutput / replaceDirectorProject）：编辑器开着时它的 store 才是真相，
// 拿节点 meta 上的旧工程整份写回，会把用户没落盘的手改冲掉、撤销也找不回。
const directorProjectWritePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const directorProjectWriteSelectors = [
  'ObjectExpression > Property[computed=true][key.name="DIRECTOR_PROJECT_META_KEY"]',
  'AssignmentExpression > MemberExpression.left[computed=true][property.name="DIRECTOR_PROJECT_META_KEY"]',
].map((selector) => ({ selector, message: '不要自己往节点上写导演工程：后台产物走 addDirectorOutput，整份换工程走 replaceDirectorProject（directorSessionRegistry.ts）。' }))
const directorProjectReplacePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const directorProjectReplaceSelectors = [
  { selector: 'ImportSpecifier[imported.name="replaceDirectorProject"]', message: '整份换导演工程只给 director.write（applyDirectorWrite.ts）。后台产物走 addDirectorOutput。' },
]
const DIRECTOR_PROJECT_WRITERS = [
  'src/workbench/generationCanvas/nodes/director/directorSessionRegistry.ts',
  // 开着的编辑器自己落盘
  'src/workbench/generationCanvas/nodes/director/DirectorNode.tsx',
  // 建一个还没有编辑器的新节点
  'src/workbench/generationCanvas/nodes/director/agent/createCameraMoveReferenceNode.ts',
  'src/workbench/generationCanvas/nodes/director/agent/createStagingReferenceNode.ts',
  'src/workbench/generationCanvas/components/canvasExampleAssets.ts',
  'src/workbench/generationCanvas/nodes/director/migration/migrateScene3dNode.ts',
]
// 生成底栏「窄了谁先让」只有一个量的人：InlineParameterBar（方向检查 docs/engineering/direction-checks/2026-11-17-bar-yield.md）。
// 以前量的不是屏上画的、何时重量是手写清单；底栏里别的组件再自己量宽来挑样子，就又多一处会量错的地方。
// 两目录内的尺寸读取默认禁止；与底栏无关的存量量法逐个列明用途，只豁免这些文件。
const composerBarMeasurePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const COMPOSER_BAR_MEASURE_MESSAGE = '生成底栏只有 InlineParameterBar 量宽挑样子：底栏组件不要自己 getBoundingClientRect / offsetWidth / ResizeObserver，从 ComposerBarYieldContext 读让级；要多一级让法就给 composerYieldLadder 声明一级。'
const COMPOSER_BAR_MEASURE_PROPS = '/^(offsetWidth|clientWidth|scrollWidth|offsetHeight|clientHeight|scrollHeight)$/'
const composerBarMeasureSelectors = (prefix = '') => [
  { selector: `${prefix}CallExpression > MemberExpression.callee[property.name=/^(getBoundingClientRect|getClientRects)$/]`, message: COMPOSER_BAR_MEASURE_MESSAGE },
  { selector: `${prefix}MemberExpression[property.name=${COMPOSER_BAR_MEASURE_PROPS}]`, message: COMPOSER_BAR_MEASURE_MESSAGE },
  { selector: `${prefix}NewExpression[callee.name=/^(ResizeObserver|IntersectionObserver)$/]`, message: COMPOSER_BAR_MEASURE_MESSAGE },
]
const COMPOSER_BAR_YIELD_IMPORTER = 'Program:has(ImportDeclaration[source.value=/composerBarYield$/]) '
const COMPOSER_BAR_MEASURER = 'src/workbench/generationCanvas/nodes/InlineParameterBar.tsx'
const COMPOSER_BAR_DIRECTORIES = ['src/workbench/generationCanvas/nodes/**/*.{ts,tsx}', 'src/workbench/creation/storyboard/shotRow/**/*.{ts,tsx}']
const NON_COMPOSER_MEASUREMENTS = [
  'src/workbench/generationCanvas/nodes/nodeScrollRegionClassName.ts', // 状态卡说明区「下面还有」提示：量自己这块滚动区放不放得下，和底栏挑样子无关
  'src/workbench/generationCanvas/nodes/parameterPanelPlacement.ts', // 参数浮层点开时的屏幕夹紧定位（从 InlineParameterBar 原样搬出），不是底栏挑样子
  'src/workbench/generationCanvas/nodes/NodeEffectRecommendations.tsx', // 提示词推荐只留完整的前几枚，和底栏挑样子无关
  'src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx', // 节点上方工具条的屏幕夹紧定位
  'src/workbench/generationCanvas/nodes/clipNodeEdgeScroll.ts', // 拖剪辑到滚动区边缘时滚动
  'src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx', // 剪辑时间尺和拖动坐标
  'src/workbench/generationCanvas/nodes/useNodeDragResize.ts', // 节点拖拽跨时间轴的落点坐标
  'src/workbench/generationCanvas/nodes/ProgressRevealCanvas.tsx', // 结果揭幕画布的像素尺寸
  'src/workbench/generationCanvas/nodes/TextNodeComposer.tsx', // 文本框点按光标和滚动定位
  'src/workbench/generationCanvas/nodes/ClipNode.tsx', // 剪辑节点指针坐标
  'src/workbench/generationCanvas/nodes/useComposerPromptExpand.ts', // 提示词区是否需要展开
  'src/workbench/generationCanvas/nodes/VideoTrimFilmstrip.tsx', // 裁剪胶片抽帧密度和指针位置
  'src/workbench/generationCanvas/nodes/PanoramaViewer.tsx', // 全景预览的鼠标/触摸坐标
  'src/workbench/generationCanvas/nodes/ToolbarActionMenu.tsx', // 节点上方工具菜单的锚定
  'src/workbench/generationCanvas/nodes/useNodeMediaMeasurement.ts', // 媒体节点的显示/固有尺寸
  'src/workbench/generationCanvas/nodes/whiteboard/WhiteboardEditingToolbar.tsx', // 白板编辑浮条定位
  'src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardBoxSelection.ts', // 白板框选坐标
  'src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardSelectionActions.ts', // 白板选择操作坐标
  'src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardDrawing.ts', // 白板笔画坐标
  'src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardFrameSize.ts', // 白板画框尺寸
  'src/workbench/generationCanvas/nodes/whiteboard/WhiteboardLeaferCanvas.tsx', // 白板坐标转换
  'src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardCanvasDocument.ts', // 白板文档坐标转换
  'src/workbench/generationCanvas/nodes/render/ImageCropGridOverlay.tsx', // 裁剪格覆盖媒体框的位置
  'src/workbench/generationCanvas/nodes/render/useContainedImageBox.ts', // 卡上那张图实际占哪一块（从 ImageCropGridOverlay 原样搬出）
  'src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx', // 音频条指针位置
  'src/workbench/generationCanvas/nodes/versionCards/NodeVersionCardsHost.tsx', // 结果版本卡和节点对齐
  'src/workbench/generationCanvas/nodes/versionCards/NodeVersionCards.tsx', // 版本视频寻址
  'src/workbench/generationCanvas/nodes/sampleRow/NodeSampleRow.tsx', // 节点下方样片行报自己的高度（生成框接在它下面），和底栏挑样子无关
  'src/workbench/generationCanvas/nodes/director/panels/EditorSplit.tsx', // 导演编辑器分栏拖动
  'src/workbench/generationCanvas/nodes/director/panels/Popover.tsx', // 导演编辑器弹层定位
  'src/workbench/generationCanvas/nodes/director/scene/useViewportPicking.ts', // 3D 场景选取坐标
  'src/workbench/generationCanvas/nodes/director/scene/E2EBridge.tsx', // 3D 视口截图几何
  'src/workbench/generationCanvas/nodes/director/scene/ViewCamera.tsx', // 相机操控和视口坐标
  'src/workbench/generationCanvas/nodes/director/timeline/TimelineRuler.tsx', // 导演时间尺寻址
  'src/workbench/generationCanvas/nodes/director/timeline/TrackLanes.tsx', // 导演轨道指针坐标
  'src/workbench/generationCanvas/nodes/director/timeline/useTimelineViewport.ts', // 导演时间轴可视范围
  'src/workbench/generationCanvas/nodes/director/timeline/TrackList.tsx', // 导演轨道菜单定位
  'src/workbench/generationCanvas/nodes/director/timeline/TimelineContextMenu.tsx', // 导演时间轴菜单定位
  'src/workbench/generationCanvas/nodes/director/timeline/ClipBar.tsx', // 导演剪辑条菜单定位
  'src/workbench/generationCanvas/nodes/director/panels/viewport/AspectGuide.tsx', // 相机画幅辅助线尺寸
  'src/workbench/generationCanvas/nodes/director/panels/viewport/PipViewport.tsx', // 画中画视口尺寸和坐标
  'src/workbench/creation/storyboard/shotRow/PromptSkeletonSegments.tsx', // 提示词骨架插入菜单定位
  'src/workbench/creation/storyboard/shotRow/useElementWidth.ts', // 表级密度由宿主宽决定，底栏只读表级档位
]
const mainSyncWaitPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const mainSyncWaitSelectors = [{
  selector: "MemberExpression[object.name='Atomics'][computed=false][property.name='wait'], MemberExpression[object.name='Atomics'][computed=true][property.value='wait'], VariableDeclarator[init.name='Atomics'] > ObjectPattern > Property[key.name='wait'], VariableDeclarator[init.name='Atomics'] > ObjectPattern > Property[key.value='wait']",
  message: 'Do not add Atomics.wait in the main process: synchronous sleep blocks IPC and window events. Use an asynchronous retry; existing debt may only decrease.',
}]

const chineseTextMatchPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const CHINESE_TEXT_MATCH_MESSAGE = '别按中文字样判断是哪种情况：换个语言、供应商改句话就悄悄失效。供应商的错看 structured.category；自己抛的错带 electron/shared/nomiErrorCodes.ts 的码，按码判。'
const chineseTextMatchSelectors = [
  { selector: "CallExpression[callee.property.name='includes'][arguments.0.value=/[\\u3400-\\u9fff]/]", message: CHINESE_TEXT_MATCH_MESSAGE },
  { selector: "CallExpression[callee.property.name='includes'] > TemplateLiteral > TemplateElement[value.raw=/[\\u3400-\\u9fff]/]", message: CHINESE_TEXT_MATCH_MESSAGE },
]

const windowsPathSelectors = [
  {
    selector: 'MemberExpression[property.name="pathname"][object.type="NewExpression"][object.callee.name="URL"]:has(MetaProperty)',
    message: 'Use node:url fileURLToPath for filesystem paths; URL.pathname is not a Windows filesystem path.',
  },
]

// Event names, not call shapes: an aliased `const on = app.on`, `app["on"]`, `emitter.prependOnceListener`
// or a template literal all still have to spell the event, so the name is the one thing a bypass
// cannot avoid (R-review-1125 #3). Only the owner may spell these.
const quitEventSelectors = (name, message) => [
  { selector: `Literal[value="${name}"]`, message },
  { selector: `TemplateElement[value.cooked="${name}"]`, message },
]
const quitLifecycleSelectors = [
  ...quitEventSelectors('will-quit', 'Subscribe to will-quit only in electron/quitTeardown.ts; register a drain with quitTeardown instead.'),
  ...quitEventSelectors('before-quit', 'Subscribe to before-quit only in electron/quitTeardown.ts; use quitTeardown state instead.'),
  // Windows session end and Linux powerMonitor shutdown bypass before-quit / will-quit.
  ...['query-session-end', 'session-end'].flatMap((name) => quitEventSelectors(name, 'Subscribe to system session end only in electron/quitTeardown.ts; it runs the critical drains before exit.')),
  {
    // "shutdown" is an ordinary word elsewhere; ban it as an event argument of any call.
    selector: 'CallExpression > Literal.arguments[value="shutdown"], CallExpression > TemplateLiteral.arguments > TemplateElement[value.cooked="shutdown"]',
    message: 'Subscribe to system session end only in electron/quitTeardown.ts; it runs the critical drains before exit.',
  },
]

// Any access to app.exit / app.relaunch (call, alias, bind, optional chain, computed key,
// destructuring) and aliasing `app` itself, so the access cannot hide behind another name.
// Scoped to files that take `app` from electron: plain Node files may have their own `app` object.
const appExitMember = '/^(exit|relaunch)$/'
const directQuitMessage = 'Call app.exit / app.relaunch only from electron/quitTeardown.ts or a documented independent-process exemption.'
const appAliasMessage = 'Do not alias Electron app; aliases hide app.exit from the quit-owner guard.'
const electronAppFiles = [
  'Program:has(ImportDeclaration[source.value="electron"] > ImportSpecifier[imported.name="app"])',
  'Program:has(VariableDeclarator[init.callee.name="require"][init.arguments.0.value="electron"] > ObjectPattern > Property[key.name="app"])',
]
const inElectronAppFiles = (selector, message) => electronAppFiles.map((scope) => ({ selector: `${scope} ${selector}`, message }))
const directQuitSelectors = [
  ...inElectronAppFiles(`MemberExpression[object.name="app"][property.name=${appExitMember}]`, directQuitMessage),
  ...inElectronAppFiles(`MemberExpression[object.name="app"][computed=true][property.value=${appExitMember}]`, directQuitMessage),
  ...inElectronAppFiles(`VariableDeclarator[init.name="app"] > ObjectPattern > Property[key.name=${appExitMember}]`, directQuitMessage),
  ...inElectronAppFiles('VariableDeclarator[init.name="app"][id.type="Identifier"]', appAliasMessage),
  ...inElectronAppFiles('AssignmentExpression[right.name="app"]', appAliasMessage),
  { selector: 'ImportDeclaration[source.value="electron"] > ImportSpecifier[imported.name="app"][local.name!="app"]', message: appAliasMessage },
  // `electron.app.exit(...)` / `require("electron").app.exit(...)`.
  { selector: `MemberExpression[object.property.name="app"][property.name=${appExitMember}]`, message: directQuitMessage },
  {
    selector: 'CallExpression[callee.type="MemberExpression"][callee.object.name="autoUpdater"][callee.property.name="quitAndInstall"]',
    message: 'Never call autoUpdater.quitAndInstall: it quits past the save and teardown. Use requestQuit({ reopen: true }) from electron/quitTeardown.ts; the update installs as its last step.',
  },
]

// Playwright 的 isVisible / isHidden 不等待：传进去的 timeout 被忽略、立刻返回（playwright-core types.d.ts 把
// Locator / Page / Frame 上这两个方法的 timeout 都标了 @deprecated）。2026-10-22 三条付费样本按「最多等 N 秒」写，
// 实际一次没等，后面的流程空等 20 分钟。eslint-plugin-playwright 的 no-action-timeout 不管这两个方法、
// typescript-eslint no-deprecated 不报对象字面量里的弃用键，所以用核心选择器（不要类型信息，.mjs 也行）。
// 调研：docs/audit/2026-10-22-gate-family-direction.md。
//
// 两层（V-gates-g1 窄核后补齐）：
//   ① 全仓：调用时带 timeout 就红——点号调用、计算属性调用（page['isVisible'](…, { timeout })）都算；
//   ② scripts / tests / evals：把这两个方法当值取出来（const fn = page.isHidden、const { isVisible } = page、page['isHidden'] 不调用）
//      一律红，不看 timeout——取出来再调就绕过了 ①，而这种写法在走查里本身就可疑。只放在这三片：src 里 isHidden / isVisible
//      是普通的领域字段（例：分类的 isHidden），全仓开会误报。
// 有意接受的缺口：options 先放进变量再传（const o = { timeout }; loc.isVisible(o)）——静态看不出变量里有没有 timeout，不拦。
const PLAYWRIGHT_NO_WAIT = '/^is(Visible|Hidden)$/'
const PLAYWRIGHT_NO_WAIT_MESSAGE = "isVisible / isHidden do not wait: the timeout is ignored and they return immediately (Playwright marks it @deprecated). To wait, use locator.waitFor({ state: 'visible' | 'hidden', timeout }), e.g. await loc.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false)."
export const playwrightNoWaitSelectors = [
  { selector: `CallExpression[callee.property.name=${PLAYWRIGHT_NO_WAIT}] > ObjectExpression > Property[key.name='timeout']`, message: PLAYWRIGHT_NO_WAIT_MESSAGE },
  { selector: `CallExpression[callee.computed=true][callee.property.value=${PLAYWRIGHT_NO_WAIT}] > ObjectExpression > Property[key.name='timeout']`, message: PLAYWRIGHT_NO_WAIT_MESSAGE },
]
const PLAYWRIGHT_ALIAS_MESSAGE = "Call isVisible / isHidden directly on the locator or page; do not take them as values (alias, destructuring, computed access) - that hides whether a timeout is passed, and they never wait anyway. To wait, use locator.waitFor({ state, timeout })."
export const playwrightAliasSelectors = [
  { selector: `MemberExpression[property.name=${PLAYWRIGHT_NO_WAIT}]:not(CallExpression > MemberExpression.callee)`, message: PLAYWRIGHT_ALIAS_MESSAGE },
  { selector: `MemberExpression[computed=true][property.value=${PLAYWRIGHT_NO_WAIT}]:not(CallExpression > MemberExpression.callee)`, message: PLAYWRIGHT_ALIAS_MESSAGE },
  { selector: `ObjectPattern > Property[key.name=${PLAYWRIGHT_NO_WAIT}]`, message: PLAYWRIGHT_ALIAS_MESSAGE },
  { selector: `ObjectPattern > Property[key.value=${PLAYWRIGHT_NO_WAIT}]`, message: PLAYWRIGHT_ALIAS_MESSAGE },
]
// ② 用核心 no-restricted-syntax 的一份**独立注册**（同一个内置规则，换个规则 id）：flat config 里同名规则后面的块会整条覆盖前面的，
// 只在三片目录开的选择器若混进 no-restricted-syntax，就得在每个能匹配到这三片的块里重拼一遍；独立 id 只有下面一个块配置它，不会被覆盖。
const playwrightAliasPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
export const PLAYWRIGHT_ALIAS_FILES = ['scripts', 'tests', 'evals'].map((dir) => `${dir}/**/*.{js,mjs,cjs,ts,tsx,mts,cts}`)
const PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE = "locator.count() is a one-shot snapshot and does not wait; asserting presence with count() flakes on late mount. Use expectVisible / locator.waitFor({ state: 'visible' }) / expect(loc).toBeVisible() (or state: 'attached' for hidden inputs)."
const AWAIT_COUNT_EXPR = 'AwaitExpression:matches([argument.type="CallExpression"][argument.callee.property.name="count"], [argument.type="CallExpression"][argument.callee.property.name="catch"][argument.callee.object.type="CallExpression"][argument.callee.object.callee.property.name="count"])'
const NOT_IN_EXPECT_POLL = ':not(CallExpression[callee.object.name="expect"][callee.property.name="poll"] *)'
const COUNT_IF_FAIL = ':matches([consequent.type="ThrowStatement"], [consequent.type="ExpressionStatement"][consequent.expression.type="CallExpression"][consequent.expression.callee.name=/^(record|fail)$/], [consequent.type="ExpressionStatement"][consequent.expression.type="CallExpression"][consequent.expression.callee.type="MemberExpression"][consequent.expression.callee.object.name=/^(failures|errors|issues)$/][consequent.expression.callee.property.name="push"], :has(BlockStatement.consequent > ThrowStatement), :has(BlockStatement.consequent > ExpressionStatement[expression.type="CallExpression"][expression.callee.name=/^(record|fail)$/]), :has(BlockStatement.consequent > ExpressionStatement[expression.type="CallExpression"][expression.callee.type="MemberExpression"][expression.callee.object.name=/^(failures|errors|issues)$/][expression.callee.property.name="push"]))'
const BARE_ALL_MESSAGE = '裸 locator.all() 不等人：列表还没画出来时拿到 0 个，循环一次不进、走查不报错。要遍历用 tests/ux/_assert.mjs 的 allOf(locator, 确切个数)，勾一排框用 checkEvery(boxes, 个数)。'
export const playwrightCountNoWaitSelectors = [
  { selector: 'CallExpression[arguments.length=0][callee.property.name="all"]', message: BARE_ALL_MESSAGE },
  {
    selector: `IfStatement${NOT_IN_EXPECT_POLL}${COUNT_IF_FAIL} > UnaryExpression.test[operator="!"] > ${AWAIT_COUNT_EXPR}.argument`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `IfStatement${NOT_IN_EXPECT_POLL}${COUNT_IF_FAIL} > BinaryExpression.test:matches([operator=/^(===?|<=)$/][right.value=0], [operator="<"][right.value=1], [operator=/^!==?$/][right.value=1]) > ${AWAIT_COUNT_EXPR}.left`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `VariableDeclaration${NOT_IN_EXPECT_POLL}:has(VariableDeclarator[id.type="Identifier"] > ${AWAIT_COUNT_EXPR}.init) + IfStatement${COUNT_IF_FAIL}[test.type="BinaryExpression"][test.left.type="Identifier"][test.operator=/^(===?|<=)$/][test.right.value=0]`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `CallExpression${NOT_IN_EXPECT_POLL}[callee.name=/^(check|record)$/] > BinaryExpression:matches([operator=">"][right.value=0], [operator=">="][right.value=1], [operator=/^!==?$/][right.value=0]) > ${AWAIT_COUNT_EXPR}.left`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `CallExpression${NOT_IN_EXPECT_POLL}[callee.object.name="assert"][callee.property.name="ok"] > ${AWAIT_COUNT_EXPR}:first-child`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `CallExpression${NOT_IN_EXPECT_POLL}[callee.object.name="assert"][callee.property.name="ok"] > BinaryExpression:first-child:matches([operator=">"][right.value=0], [operator=">="][right.value=1], [operator=/^!==?$/][right.value=0]) > ${AWAIT_COUNT_EXPR}.left`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `CallExpression${NOT_IN_EXPECT_POLL}[callee.object.name="assert"][callee.property.name=/^(strict)?[Ee]qual$/][arguments.1.type="Literal"][arguments.1.value=1] > ${AWAIT_COUNT_EXPR}:first-child`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
  {
    selector: `CallExpression${NOT_IN_EXPECT_POLL}[callee.type="MemberExpression"][callee.object.type="CallExpression"][callee.object.callee.name="expect"]:matches([callee.property.name="toBeGreaterThan"][arguments.0.value=0], [callee.property.name="toBeGreaterThanOrEqual"][arguments.0.value=1]) > MemberExpression.callee > CallExpression.object > ${AWAIT_COUNT_EXPR}:first-child`,
    message: PLAYWRIGHT_COUNT_NO_WAIT_MESSAGE,
  },
]
export const PLAYWRIGHT_COUNT_NO_WAIT_FILES = ['tests/ux', 'tests/perf'].map((dir) => `${dir}/**/*.{js,mjs,cjs,ts,tsx,mts,cts}`)

// ③ vitest 车道的浏览器夹具测试起 vite 开发服务只经 tests/ux/_browserFixture.mjs 的 useBrowserFixture（2026-10-24）。
// 直接 createServer 会让依赖扫描爬仓库里全部 *.html（596 个），并把夹具页一千多个模块的冷编译算进用例里一次 goto 的操作预算，
// 机器一忙就红、各测试只好把 goto 调到 90 / 120 秒（docs/lessons/fixture-first-goto-is-a-cold-build.md）。
// 同 ② 的做法独立注册内置规则：别的块里同名规则的选项会整条覆盖，这一组只在下面一个块里配置。
const browserFixturePlugin = { rules: {
  'no-restricted-imports': builtinRules.get('no-restricted-imports'),
  'no-restricted-syntax': builtinRules.get('no-restricted-syntax'),
} }
const RAW_VITE_SERVER_MESSAGE = '浏览器夹具测试不直接起 vite 开发服务：用 tests/ux/_browserFixture.mjs 的 useBrowserFixture({ entries })——依赖扫描只认入口页，准备阶段先把页面编完，用例里的 goto 只执行页面。'
export const BROWSER_FIXTURE_TEST_FILES = ['tests/**/*.test.{js,mjs,cjs,ts,tsx,mts,cts}']
// 挂产品代码的浏览器单测不开空白页（2026-12-23）：空白页不是安全环境，产品代码一加载就崩，三份单测 29 条一起红，红的不是产品。
const BLANK_PAGE_MESSAGE = '挂产品代码的浏览器单测不用 page.setContent 开空白页（没有 crypto.randomUUID、localStorage）：用 src/design/productPage.testkit.ts 的 bundleProduct / openProductPage。'

// ④ 界面不印金额（2026-10-27）：选择器、出口名单、允许 import 货币格式化函数的名单都住 scripts/ui-money-format.mjs
// （名单只减不增，由 scripts/ui-money-format.test.mjs 按同一组选择器普查全 src 卡死）。同 ② 的做法独立注册内置规则：
// 两张名单的豁免文件不同，各占下面一个块，别的块里同名规则的选项盖不到它们。
const uiMoneyPlugin = { rules: {
  'no-restricted-syntax': builtinRules.get('no-restricted-syntax'),
  'no-restricted-imports': builtinRules.get('no-restricted-imports'),
} }

// ⑤ 聚焦输入框只经它的主人（2026-10-27）：不按输入框的实现（标签名 / contenteditable / 编辑器类名）在页面里找它再 .focus()；
// 走查也不按标签名判焦点、认输入框。选择器与现存名单住 scripts/focus-by-tag-lookup.mjs（名单只减不增，由
// scripts/focus-by-tag-lookup.test.mjs 按同一组选择器普查全 src 卡死）。同 ② 的做法独立注册内置规则：只有下面两个块配置这个规则 id
// （渲染层一块、走查一块，文件范围不重叠），别的块里同名规则的选项盖不到它。
// ⑤b 助手面板里读原始选区字段只经选区主人（2026-11-17）：选择器与范围住 scripts/resident-selection-owner.mjs，测试在 scripts/resident-selection-owner.test.mjs。
// 同 ② 的做法独立注册内置规则，只有下面一个块配置这个规则 id。
const residentSelectionPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const focusOwnerPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }

// 键打给谁、输入法在不在组字只问 design/textEntry（见 scripts/text-entry-owner.mjs）。独立注册，理由同 ⑥。
const textEntryOwnerPlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }

// ⑥ 渲染层直调主进程的任务口 `nomi:tasks:run` 只有一扇门（2026-10-28）：src/workbench/api/taskApi.ts 的 runWorkbenchTaskByVendor。
// 令牌路普查（scripts/spend-token-doors.mjs）按符号名数门，数不到 `desktop.tasks.run(...)` 这种成员调用：渲染层新文件直接调它，
// 普查、check:generation-entrances 全绿（独立验收 R14）；而这个口只放行本机跑的（LOCAL_ONLY_ADMISSION），付费种类
// 会被主进程的闸拒——浏览器「提取提示词」坏了七周就是这个形状。这条规则让「再加一个直调点」当场红。
// 同 ② 的做法独立注册内置规则：src/** 已经有别的块配了 no-restricted-syntax，同名规则后面的块会整条覆盖前面的。
// 拦得住：点号 / 方括号取 run（desktop.tasks.run、desktop['tasks']['run']、可选链、当值取出来、bind），
//   从桥上解构出 tasks 再 tasks.run，解构 run（const { run } = desktop.tasks、const { tasks: { run } } = desktop）。
// 拦不住（明写的缺口）：换了变量名的别名（const t = desktop.tasks; t.run()）、把 desktop.tasks 当参数传出去——静态看不出那个名字是谁。
const taskRunBridgePlugin = { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } }
const TASK_RUN_BRIDGE_MESSAGE = '渲染层直调 nomi:tasks:run 只有一扇门：src/workbench/api/taskApi.ts 的 runWorkbenchTaskByVendor。'
  + '这个口只放行本机跑的，付费种类会被主进程的闸拒（浏览器「提取提示词」就这样坏了七周）；要花钱就走主进程的 Run（claimAppTask / 画布单镜），并在 scripts/spend-token-doors.mjs 登记。'
export const TASK_RUN_BRIDGE_DOOR = 'src/workbench/api/taskApi.ts'
export const TASK_RUN_BRIDGE_FILES = ['src/**/*.{ts,tsx}']
export const TASK_RUN_BRIDGE_IGNORES = ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', TASK_RUN_BRIDGE_DOOR]
/** `tasks` 的几种写法：X.tasks / X['tasks'] / tasks（解构出来的本地名）/ X.tasks! 、(X.tasks as T)、(X?.tasks) 这类外面包了一层的。 */
const TASKS_OWNER = ["property.name='tasks'", "property.value='tasks'", "name='tasks'", "expression.property.name='tasks'", "expression.name='tasks'"]
export const TASK_RUN_BRIDGE_SELECTORS = [
  // X.tasks.run / X.tasks['run'] / tasks.run / tasks['run']：调用、取值、bind 都算。
  ...["[computed=false][property.name='run']", "[computed=true][property.value='run']"]
    .flatMap((run) => TASKS_OWNER.map((owner) => `MemberExpression${run}[object.${owner}]`)),
  // const { run } = X.tasks / tasks、({ run } = X.tasks)、const { tasks: { run } } = X、function f({ tasks: { run } })（键写不写引号都算）。
  ...["VariableDeclarator[init.property.name='tasks']", "VariableDeclarator[init.name='tasks']", "AssignmentExpression[right.property.name='tasks']", "AssignmentExpression[right.name='tasks']", "Property[key.name='tasks']", "Property[key.value='tasks']"]
    .flatMap((from) => ["Property[key.name='run']", "Property[key.value='run']"].map((run) => `${from} > ObjectPattern > ${run}`)),
].map((selector) => ({ selector, message: TASK_RUN_BRIDGE_MESSAGE }))

// ⑦ 生成请求的装配与发送资格（2026-11-09，方向检查 docs/engineering/direction-checks/2026-11-09-reference-assembly-boundary.md）：
// 参考放进请求的哪个键只由解析器 lowerGenerationIntent 产出不透明产物、只经 withLoweredReferences 并进参数；能出网的请求体只由
// electron/catalog/profileHttpRequest.ts 渲染时封存、只经 sendProfileJson 发（裸 Record / 预览 / 克隆在运行时被拒，见
// electron/shared/generationLowering/referenceAssemblyBoundary.test.ts）。这里管另一半——**谁拿得到底层写接口**：原始出网
// （vendorHttp 的 requestJson / requestMultipart / requestBinary）、封存体的发送 / 变换口、模板渲染内部、解析器与并入口。
// 名单外的新入口用具名 / 命名空间 / 再导出 / 动态 import / require 任何一种拿它们都当场红（referenceAssemblyBoundary.lint.test.ts）。
// 同 ② 的做法独立注册内置规则，每组一个命名空间、名单各占一个块，别的块里同名规则盖不到它；不给整个目录豁免，名单逐文件写理由。
// 拦不住（明写的缺口）：直接 fetch / appFetch 自己拼请求、scripts/ 下的工具脚本、画布经 IPC 递来的 archetypeInput 在主进程不重新解析。
const GENERATION_BOUNDARY_FILES = ['electron/**/*.{ts,tsx,mts,cts}', 'src/**/*.{ts,tsx,mts,cts}']
const GENERATION_BOUNDARY_TEST_FILES = ['**/*.{test,spec}.{ts,tsx,mts,cts}', '**/__tests__/**']
const moduleSources = (name) => [`**/${name}`, `**/${name}.ts`, `**/${name}.js`]
/** 动态 import 不解构（拿到整个模块）、解构出受限名或剩余元素、require：同一组受限名的另外几种拿法。 */
const dynamicModuleSelectors = (name, importNames, message) => {
  const source = `/${name}(\\.[cm]?[jt]s)?$/`
  const destructured = `VariableDeclarator[init.type='AwaitExpression'][init.argument.type='ImportExpression'][init.argument.source.value=${source}] > ObjectPattern`
  return [
    `ImportExpression[source.value=${source}]:not(VariableDeclarator[id.type='ObjectPattern'] > AwaitExpression > ImportExpression)`,
    `${destructured} > Property[key.name=/^(${importNames.join('|')})$/]`,
    `${destructured} > RestElement`,
    `CallExpression[callee.name='require'][arguments.0.value=${source}]`,
  ].map((selector) => ({ selector, message }))
}
const boundaryPlugin = (...ruleIds) => ({ rules: Object.fromEntries(ruleIds.map((id) => [id, builtinRules.get(id)])) })

const FAILURE_COPY_MESSAGE = '失败人话整表和公开码清单只留在共享层；出口只按确证码调用 toolErrorHint / toolUserActionHint，不遍历原文重判。'
const FAILURE_COPY_MODULES = ['generationFailureCopy', 'generationFailureWire', 'errorTaxonomy', 'errorTaxonomyDomains']
const FAILURE_COPY_NAMES = ['GENERATION', 'TOOL_ERROR_HINT', 'TOOL_USER_ACTION_HINT', 'TASK_FAILED_FALLBACK', 'PUBLIC_ERROR_CODES', 'TOOL_ERROR_CODES']
const FAILURE_TABLE_NAMES = ['actionsOfKind', 'withoutTaskOfKind', 'failureCopyOf']
const FAILURE_TABLE_MESSAGE = '失败的动作表 / 词条键表 / 无任务表只许经界面投影（narrate / classifyError / generationFailureActions）读；要「这类失败说什么、能做什么」调 decideProblem 或 classifyGenerationError，不自己查表。'
const RAW_VENDOR_SEND_NAMES = ['requestJson', 'requestMultipart', 'requestBinary']
const RAW_VENDOR_SEND_MESSAGE = '原始出网（vendorHttp 的 requestJson / requestMultipart / requestBinary）只给装配与传输主人：生成请求经 catalog/profileHttpRequest.ts 渲染封存、用 sendProfileJson 发。新出网口要么走它，要么在 eslint.config.mjs 的 RAW_VENDOR_SEND_OWNERS 登记理由。'
const RAW_VENDOR_SEND_OWNERS = {
  'electron/catalog/profileHttpRequest.ts': 'profile JSON 出网的唯一口 sendProfileJson（只发封存体）与无 mapping 图片兜底',
  'electron/runtime.ts': 'multipart 上传（只许 requestMultipart，下面单独一块）',
  'electron/audioTaskRunner.ts': '音频专用 codec（multipart 上传 / 二进制回包），不在 JSON 封存范围（复盘 R-s3-guard-direction §6 第 4、5 条）',
  'electron/audio/synchronousAudioResponse.ts': '同步音频的二进制回包，音频专用 codec',
  'electron/catalog/customCallRunner.ts': '用户自写调用脚本的沙盒协议边界（复盘 §6 第 5 条：外部用户脚本保持自己的边界）',
}
const rawVendorSendPlugin = boundaryPlugin('no-restricted-imports', 'no-restricted-syntax')
const rawVendorSendRules = (importNames) => ({
  'raw-vendor-send/no-restricted-imports': ['error', { patterns: [{ group: moduleSources('vendorHttp'), importNames, message: RAW_VENDOR_SEND_MESSAGE }] }],
  'raw-vendor-send/no-restricted-syntax': ['error', ...dynamicModuleSelectors('vendorHttp', importNames, RAW_VENDOR_SEND_MESSAGE)],
})

const PROFILE_SEND_NAMES = ['sendProfileJson', 'transformProfileBody', 'transformProfileBodySync', 'sendNoMappingImageFallback']
const PROFILE_SEND_MESSAGE = '封存请求体的发送 / 变换口只给两台生成引擎：新入口交声明与意图给已有引擎，不自己发；确实要新引擎就在 eslint.config.mjs 的 PROFILE_SEND_OWNERS 登记理由。'
const PROFILE_SEND_OWNERS = {
  'electron/runtime.ts': '引擎 A：渲染一次、经受控变换阶段、发封存体',
  'electron/capabilityCore/apimartGenerationProvider.ts': '引擎 B：批准时封存、提交时按批准哈希取回封存体再发',
}
const TEMPLATE_INTERNAL_NAMES = ['buildHttpRequest', 'renderTemplateValue', 'renderTemplateString', 'buildTemplateContext']
const TEMPLATE_INTERNAL_MESSAGE = '模板渲染内部只给装配主人和列明的适配阶段：生成请求用 catalog/profileHttpRequest.ts 的 buildProfileHttpRequest（产出封存体）；新适配阶段在 eslint.config.mjs 的 TEMPLATE_INTERNAL_OWNERS 登记理由。'
const TEMPLATE_INTERNAL_OWNERS = {
  'electron/catalog/profileHttpRequest.ts': '生成请求的装配主人',
  'electron/catalog/multipartOperation.ts': 'multipart 适配：受控内部阶段（复盘 §6 第 4 条）',
  'electron/catalog/processOperation.ts': 'CLI 进程适配：受控内部阶段（复盘 §6 第 4 条）',
  'electron/catalog/directKeyCredential.ts': '直连 key 的凭据校验请求，不是生成请求',
  'electron/integrationCertification/httpConnector.ts': '接入认证的探测请求，不是生成请求',
  'electron/ai/onboarding/modelListProbe.ts': '接入时拉模型列表的探测请求，不是生成请求',
}
const REFERENCE_LOWERING_MESSAGE = '参考放进请求的哪个键只由解析器回答：新入口把声明与意图交给已有的放置主人（runReferences / headlessReferences / 画布 archetypeMeta），不自己调解析器、不自己并参数；名单在 eslint.config.mjs 的 REFERENCE_RESOLVER_CALLERS / REFERENCE_MERGE_CALLERS。'
const REFERENCE_RESOLVER_CALLERS = {
  'electron/shared/generationLowering/runReferences.ts': 'Run 路（引擎 B）：合同里的参考 → 意图',
  'electron/shared/generationLowering/headlessReferences.ts': 'headless 路（引擎 A）：按 body 推声明 → 意图',
  'src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts': '画布：只取冻结快照做预览参数，不拿产物发送',
}
const REFERENCE_MERGE_CALLERS = {
  'electron/shared/generationLowering/runReferences.ts': 'Run 路把产物并进合同参数',
  'electron/catalog/taskParams.ts': 'headless 默认参数里并入产物（applyHeadlessParamDefaults）',
}
// ⑧ 新模型「怎么调、对不对」只有一个家（2026-11-17，设计卡 docs/plan/2026-11-17-declaration-one-home.md）：三条接入路（设置向导 /
// 接入会话 / 整卡提交）只消费结果。草稿从哪来、身份怎么锁只由 serviceCompilation 判；模式语义与中性参数键只由 validator 判
// （外部卡唯一收件口 validateProviderAdapterDraft，编译器专用口 validateCompiledAdapterDraft）；selfCheck 只转述 validator 的结论。
// 下面每组一个命名空间、名单逐文件写理由：名单外的新文件用具名 / 命名空间 / 再导出 / 动态 import / require 拿这些判断都当场红
// （electron/providerAdapter/declarationOwnership.lint.test.ts）。测试文件不在范围内（要替身）。
const DECLARATION_HOME_GROUPS = [
  {
    namespace: 'declaration-standard-draft', module: 'builtinOpenAiCompatibleDraft', names: ['buildOpenAiCompatibleDraft'],
    owners: {
      'electron/providerAdapter/serviceFallback.ts': '内置模板草稿的唯一产出口（genericCompilation），草稿来源由 serviceCompilation 选',
      'electron/parity/generationParityTestUtils.ts': '生成一致性探针的测试工具（不进产品路径）',
    },
    message: '内置模板草稿只由 serviceFallback.genericCompilation 产出、由 serviceCompilation.prepareRunCompilation 选用；新入口交连接给 ProviderAdapterService，不自己拼草稿。确实要新产出口就在 eslint.config.mjs 的 DECLARATION_HOME_GROUPS 登记理由。',
  },
  {
    namespace: 'declaration-generic-compilation', module: 'serviceFallback', names: ['genericCompilation'],
    owners: { 'electron/providerAdapter/serviceCompilation.ts': '草稿来源的唯一判断（交来的卡 / 私有地址 / 编译 / 内置模板）' },
    message: '草稿来源只由 serviceCompilation.prepareRunCompilation 判；新入口不自己选内置模板。确实要新口就在 eslint.config.mjs 的 DECLARATION_HOME_GROUPS 登记理由。',
  },
  {
    namespace: 'declaration-compiled-intake', module: 'validator', names: ['validateCompiledAdapterDraft'],
    owners: { 'electron/providerAdapter/compiler.ts': '内置编译器的卡走内置上传注册表，可省 assetIngestion（validator.ts 里写了理由）' },
    message: '外部交来的卡只走 validateProviderAdapterDraft（assetIngestion 必填、中性键必查）；可省 assetIngestion 的专用口只给内置编译器。确实要新口就在 eslint.config.mjs 的 DECLARATION_HOME_GROUPS 登记理由。',
  },
  {
    namespace: 'declaration-neutral-keys', module: 'promotionMeta', names: ['assertNeutralDeclarationParameters'],
    owners: { 'electron/providerAdapter/validator.ts': '收件口：参数键是不是中性键只在这里判' },
    message: '参数键是不是 Nomi 中性键只由收件口（validator.ts）判，登记 / 发布只投影；已登记的数据不重判（老用户的模型照旧能用）。',
  },
  {
    namespace: 'declaration-mode-defect', module: 'validator', names: ['adapterModeDefect'],
    owners: { 'electron/providerAdapter/selfCheck.ts': '自检只转述 validator 的模式结论' },
    message: '模式语义（通道、任务与模型类型、参考槽、异步查询）只由 validator.adapterModeDefect 判；新入口调 validateProviderAdapterDraft 或交给 selfCheck，不自己判。',
  },
]
const declarationHomeBlocks = DECLARATION_HOME_GROUPS.map(({ namespace, module, names, owners, message }) => ({
  files: GENERATION_BOUNDARY_FILES,
  ignores: [...GENERATION_BOUNDARY_TEST_FILES, `electron/providerAdapter/${module}.ts`, ...Object.keys(owners)],
  plugins: { [namespace]: boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
  rules: {
    [`${namespace}/no-restricted-imports`]: ['error', { patterns: [{ group: moduleSources(module), importNames: names, message }] }],
    [`${namespace}/no-restricted-syntax`]: ['error', ...dynamicModuleSelectors(module, names, message)],
  },
}))

const REFERENCE_LOWERING_NAMES = ['lowerGenerationIntent', 'withLoweredReferences']
const referenceLoweringPlugin = { rules: { ...boundaryPlugin('no-restricted-imports', 'no-restricted-syntax').rules, 'narrow-imports': builtinRules.get('no-restricted-imports') } }
const referenceLoweringOnly = (importName) => ({ 'reference-lowering-owner/narrow-imports': ['error', { patterns: [{ group: moduleSources('lowerGenerationIntent'), importNames: [importName], message: REFERENCE_LOWERING_MESSAGE }] }] })

/**
 * 每个 no-restricted-syntax 都经这里拼：flat config 里后面的对象会**整条覆盖**前面同名规则的选项，
 * 某个块漏写一组选择器，那组在该块的文件上就静默失效。全仓都该成立的选择器（目前是 Playwright 不等待）放在这里，
 * 新加的块只要走这个函数就自动带上（scripts/eslint-script-coverage.test.mjs 按代表路径核）。
 */
const restrictedSyntax = (...selectors) => ['error', ...selectors, ...playwrightNoWaitSelectors]

/** 脚本、走查、评测、传输探针：2026-10-22 起进 ESLint（2026-11-28 SM-gates-B2 补入 tests/transport-spike/*.{mjs,cjs}）。存量错误冻结在 eslint-suppressions.json，只减不增。 */
export const SCRIPT_LIKE_FILES = ['scripts/**/*.{mjs,cjs,js}', 'tests/ux/**/*.{mjs,cjs,js}', 'evals/**/*.{mjs,cjs,js}', 'tests/transport-spike/**/*.{mjs,cjs}']

// ── SM-gates-B2 迁入规则导出常量（供 gate-slimming.node-test.mjs 锁死白名单不扩散与正反变异测试）──────────
export const LLM_STREAM_OWNER_FILES = Object.freeze([
  'electron/agentLane/laneModelCall.mts',
  'electron/agentLane/laneModelProvider.mts',
  'electron/agentLane/laneProviderGuard.mts',
])
const LLM_SDK_BAN_MESSAGE =
  'ai 与 @ai-sdk/* 已于 2026-10-21 整体卸载；要调一次模型请统一经 callModelOnce（electron/agentLane/laneModelCall.mts / CJS 侧 electron/ai/modelCallBridge.ts）。'
const LLM_STREAM_OWNER_MESSAGE =
  '直接对模型发单次请求（.streamSimple / .completeSimple）只允许出现在 electron/agentLane/laneModelCall.mts 及其两层传输包装（laneModelProvider.mts / laneProviderGuard.mts）中；业务请经 callModelOnce。'
const LLM_SDK_MODULE_PATTERN = '/^(?:ai(?:\\/|$)|@ai-sdk\\/)/'
export const LLM_SDK_BAN_SELECTORS = [
  { selector: `ImportExpression > Literal.source[value=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.cooked=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `CallExpression[callee.name='require'] > Literal.arguments:first-child[value=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `CallExpression[callee.name='require'] > TemplateLiteral.arguments:first-child[expressions.length=0] > TemplateElement[value.cooked=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `TSImportEqualsDeclaration > TSExternalModuleReference.moduleReference > Literal.expression[value=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `TSImportType > Literal.source[value=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
  { selector: `:matches(ExportNamedDeclaration, ExportAllDeclaration) > Literal.source[value=${LLM_SDK_MODULE_PATTERN}]`, message: LLM_SDK_BAN_MESSAGE },
]
export const LLM_STREAM_OWNER_SELECTORS = [
  { selector: "MemberExpression[computed=false][property.name=/^(streamSimple|completeSimple)$/]", message: LLM_STREAM_OWNER_MESSAGE },
  { selector: "MemberExpression[computed=true][property.value=/^(streamSimple|completeSimple)$/]", message: LLM_STREAM_OWNER_MESSAGE },
  { selector: "MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked=/^(streamSimple|completeSimple)$/]", message: LLM_STREAM_OWNER_MESSAGE },
  { selector: "ObjectPattern > Property:matches([key.name=/^(streamSimple|completeSimple)$/], [key.value=/^(streamSimple|completeSimple)$/])", message: LLM_STREAM_OWNER_MESSAGE },
]

export const ADOPTION_BRIDGE_EXEMPT_FILES = Object.freeze([
  'src/workbench/timeline/addAssetToTimeline.ts', // 素材库用户自有文件落轴唯一出口，不碰生成节点
])
const ADOPTION_BRIDGE_MESSAGE =
  '生成画布 / 时间轴 / 预览不得绕过 Adoption Proposal 直接调用或解构 addTimelineClipAtFrame：请改走 adoption/adoptGenerationNode 或 adoption/adoptStoryboardBatch。'
export const ADOPTION_BRIDGE_SELECTORS = [
  { selector: "CallExpression[callee.name='addTimelineClipAtFrame']", message: ADOPTION_BRIDGE_MESSAGE },
  { selector: "CallExpression > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression).callee :matches(Identifier[name='addTimelineClipAtFrame'])", message: ADOPTION_BRIDGE_MESSAGE },
  { selector: "MemberExpression:matches([computed=false][property.name='addTimelineClipAtFrame'], [computed=true][property.value='addTimelineClipAtFrame'])", message: ADOPTION_BRIDGE_MESSAGE },
  { selector: "MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked='addTimelineClipAtFrame']", message: ADOPTION_BRIDGE_MESSAGE },
  { selector: "ObjectPattern > Property:matches([key.name='addTimelineClipAtFrame'], [key.value='addTimelineClipAtFrame'])", message: ADOPTION_BRIDGE_MESSAGE },
]

export const PRIVATE_HOST_IMPORT_OWNERS = Object.freeze([
  'electron/networkHostPolicy.ts',
  'electron/networkOutboundPolicy.ts',
  'electron/integrationCertification/httpConnector.ts',
  'electron/systemProxy.ts',
])
const OUTBOUND_ENV_ESCAPE_PATTERN = '/(?:ALLOW_LOCALHOST|ALLOW_PRIVATE|DISABLE_SSRF)/'
const OUTBOUND_ENV_ESCAPE_MESSAGE =
  '生产代码严禁读取 ALLOW_LOCALHOST / ALLOW_PRIVATE / DISABLE_SSRF 类出站安全逃生口 env 开关；实验室 loopback 请在 !app.isPackaged 时通过 setLabTrustedPrivateOrigins 报精确 origin。'
export const OUTBOUND_ENV_ESCAPE_SELECTORS = [
  { selector: `MemberExpression[computed=false][property.name=${OUTBOUND_ENV_ESCAPE_PATTERN}]`, message: OUTBOUND_ENV_ESCAPE_MESSAGE },
  { selector: `MemberExpression[computed=true][property.value=${OUTBOUND_ENV_ESCAPE_PATTERN}]`, message: OUTBOUND_ENV_ESCAPE_MESSAGE },
  { selector: `MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked=${OUTBOUND_ENV_ESCAPE_PATTERN}]`, message: OUTBOUND_ENV_ESCAPE_MESSAGE },
  { selector: `ObjectPattern > Property:matches([key.name=${OUTBOUND_ENV_ESCAPE_PATTERN}], [key.value=${OUTBOUND_ENV_ESCAPE_PATTERN}])`, message: OUTBOUND_ENV_ESCAPE_MESSAGE },
]
const PRIVATE_HOST_OWNER_MESSAGE =
  '目的地私网分类只允许唯一 owner（electron/networkOutboundPolicy.ts 及已登记的系统代理/认证探测入口）使用 isPrivateHost；抓取外部文本进模型请走 hardenedFetch 的 textEntersModelContext。'
const LAUNDERED_FAILURE_LITERAL =
  '/^\\s*(?:生成失败|未知错误|出错了|失败了|拉取结果失败|请求失败|操作失败|Generation failed|Unknown error|Something went wrong|Request failed)\\s*$/'
const OUTBOUND_ERROR_LAUNDERING_MESSAGE =
  '严禁在 || / ?? / ?: 错误兜底位硬编码「生成失败 / 未知错误 / Generation failed」等洗白文案（吞掉机器码与原错）；请改用 src/workbench/observability/opaqueFailure.ts 的 describeOpaqueFailure(error)。'
export const OUTBOUND_ERROR_LAUNDERING_SELECTORS = [
  { selector: `LogicalExpression[operator=/^(\\|\\||\\?\\?)$/] > Literal.right[value=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `LogicalExpression[operator=/^(\\|\\||\\?\\?)$/] > TemplateLiteral.right[expressions.length=0] > TemplateElement[value.cooked=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `LogicalExpression[operator=/^(\\|\\||\\?\\?)$/] > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression).right Literal[value=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `LogicalExpression[operator=/^(\\|\\||\\?\\?)$/] > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression).right TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `ConditionalExpression > :matches(Literal.alternate, Literal.consequent)[value=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `ConditionalExpression > :matches(TemplateLiteral.alternate, TemplateLiteral.consequent)[expressions.length=0] > TemplateElement[value.cooked=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `ConditionalExpression > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression):matches(.alternate, .consequent) Literal[value=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
  { selector: `ConditionalExpression > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression):matches(.alternate, .consequent) TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${LAUNDERED_FAILURE_LITERAL}]`, message: OUTBOUND_ERROR_LAUNDERING_MESSAGE },
]

export const E2E_LAUNCH_OWNER = 'tests/ux/_launchApp.mjs'
const E2E_LAUNCH_MESSAGE =
  '走查 / 评测 / 脚本严禁直接调用 electron.launch（易漏 NOMI_E2E 隔离环境导致静默挂死）：请统一调用 tests/ux/_launchApp.mjs 的 launchNomiApp()。'
export const E2E_LAUNCH_SELECTORS = [
  { selector: "MemberExpression[computed=false][object.name=/^_?electron$/][property.name='launch']", message: E2E_LAUNCH_MESSAGE },
  { selector: "MemberExpression[computed=true][object.name=/^_?electron$/][property.value='launch']", message: E2E_LAUNCH_MESSAGE },
  { selector: "MemberExpression[computed=true][object.name=/^_?electron$/] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked='launch']", message: E2E_LAUNCH_MESSAGE },
  { selector: "VariableDeclarator[init.name=/^_?electron$/] > ObjectPattern > Property:matches([key.name='launch'], [key.value='launch'])", message: E2E_LAUNCH_MESSAGE },
]

export const RUN_GENERATION_NODE_HOMES = Object.freeze([
  'src/workbench/generationCanvas/runner/generationRunController.ts',
  'src/workbench/generationCanvas/agent/generationCanvasTools.ts',
  'src/workbench/capability/capabilityApplyHandler.ts',
])
export const PRODUCTION_GENERATE_NODE_HOMES = Object.freeze([
  'electron/productionRun/productionRunE2eFixture.ts',
])
const BATCH_RENDERER_SUBMIT_MESSAGE =
  '禁止在白名单外调用 runGenerationNode() 新造渲染层批量循环：新批量能力走一台发动机：画布逐边波次（planCanvasGenerationScope → runGenerationNodesByPlan）。'
const BATCH_DURABLE_SUBMIT_MESSAGE =
  "禁止在白名单外请求已退役的 'production.generate-node'：主进程批量提交统一经 createProductionGenerationSubmission（由 multiShotBatchScheduler 驱动）。"
const RETIRED_SCOPE_NAMES_PATTERN =
  '/^(?:buildDependencyWaves|eligibleGenerationNodeIds|groupEligibleNodeIds|nodesInCanvasProductionScope|dependencyWaves)$/'
const SECOND_SCOPE_HOME_MESSAGE =
  '「生成这一组」的成员、默认勾选、顺序与依赖分波只在 electron/shared/agentCapabilities/generationShotScope.ts 算一份：禁止重定义已退役范围函数或手写 waves.push 分波。'

// ── Meta-Rules Wave A：禁用静默空 catch（异步 try/await、Promise .catch(() => {})、设置/配置/遥测目录全部空 catch，及全仓无注释空块）──
const SILENT_EMPTY_CATCH_MESSAGE =
  '禁止静默空 catch：不得用空块（哪怕带注释）吞掉异步/Promise/设置/遥测失败——请改用 logRendererWarn / logWarn 上报、显式切入失败态，或对已确认的无害收尾/已接管拒绝显式调用 ignoreExpectedError(reason, error)。'
export const SILENT_EMPTY_CATCH_ASYNC_SELECTORS = Object.freeze([
  {
    selector: 'TryStatement:has(AwaitExpression) > CatchClause[body.body.length=0]',
    message: SILENT_EMPTY_CATCH_MESSAGE,
  },
  {
    selector:
      "CallExpression[callee.property.name='catch'] > :matches(ArrowFunctionExpression, FunctionExpression).arguments:first-child[body.type='BlockStatement'][body.body.length=0]",
    message: SILENT_EMPTY_CATCH_MESSAGE,
  },
])
export const SILENT_EMPTY_CATCH_STRICT_SELECTORS = Object.freeze([
  {
    selector: 'CatchClause[body.body.length=0]',
    message: SILENT_EMPTY_CATCH_MESSAGE,
  },
])
export const SILENT_EMPTY_CATCH_STRICT_FILES = Object.freeze([
  'src/workbench/settings/**/*.{ts,tsx,mts,cts}',
  'src/config/**/*.{ts,tsx,mts,cts}',
  'src/workbench/ai/v4/**/*.{ts,tsx,mts,cts}',
  'electron/settings/**/*.{ts,tsx,mts,cts}',
  'electron/telemetry/**/*.{ts,tsx,mts,cts}',
])

// Reviewed exemptions; each call site carries the same reason in a comment.
const directQuitExemptionFiles = [
  // Separate one-shot headless Electron entry (spawned as "electron host.js"); the GUI owner is
  // never installed in that process and its finally block is the whole lifecycle.
  'electron/capabilityCore/host.ts',
]

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      // 教程站（marketing-docs，Astro）的构建产物与生成类型：check:site 先构建、lint:ci 后扫，顺序依赖会误扫到它们。
      'marketing-docs/.astro/**',
      'marketing-docs/dist/**',
      'dist-electron/**',
      'release/**',
      // R0 历史兼容探针产物保留；正式 pi 源码在 electron/harness/runtime/pi 参加 lint。
      'experiments/pi-agent-runtime/dist/**',
      'experiments/pi-agent-runtime/release/**',
      'node_modules/**',
      // Vite 预打包依赖缓存（vite.config cacheDir = .tmp/vite）——第三方 bundle，非源码，不 lint。
      '.tmp/**',
      // 根目录 `wrangler dev` 的本地状态与打包产物（与 .gitignore 的 /.wrangler/ 同一件事）。
      '.wrangler/**',
      'build/**',
      'public/**',
      // TypeScript compiler spillover in the renderer tree (the source of truth is .ts/.tsx;
      // these CommonJS files/maps are rebuildable and must not become product source or lint input).
      'src/**/*.js',
      'src/**/*.js.map',
      'marketing/**',
      'coverage/**',
      // 本地走查/探针输出目录（gitignored，含临时诊断 .mjs）——非源码，不 lint。
      '.pose-lab/**',
      'tests/transport-spike/**/*.ts',
      // 3D 预设动作校准台：仅 dev 工具（vite 不打包，独立 Three.js 渲染页），非产品源码，不纳入 lint/token 门禁。
      'src/devlab/**',
      // 技能(Claude Skill)安装产物:脚本是独立运行体(require/window/node 全局),非本项目源码,不纳入 lint。
      '.agents/**',
      '.claude/**',
      '.hermes/**',
      'skills/**',
      // 研究产物中的原型脚本（可独立运行的 ESM 采集/校验器）——非产品源码，不 lint。
      'docs/research/**/prototype/**',
      // 归档的实测证据（docs/evidence/<日期>-<主题>/）：当时那次测量的**原件**，含可独立运行的
      // .mjs 计时脚本（Node 全局、自带未用变量）。它们在仓库里的唯一价值是可核对——
      // 按 lint 改一个字，它就不再是「当时那次运行的记录」了。非产品源码，不 lint。
      'docs/evidence/**',
      // design-sync（组件库同步）：.ds-sync 是外部技能暂存的转换器脚本、ds-bundle 是它的构建产物、
      // .design-sync/support 是本地构建脚本+压平后的 CSS——三者都 gitignored，是构建工具不是产品源码，不 lint。
      // （.design-sync/previews/ 是手写的预览组合，走 tsx，保持被 lint。）
      '.ds-sync/**',
      'ds-bundle/**',
      '.design-sync/support/**',
      '**/*.config.{js,ts,mjs,cjs}',
      '!scripts/**/*.config.{js,ts,mjs,cjs}',
      '!.github/**/*.config.{js,ts,mjs,cjs}',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // 脚本、走查、评测：Node 脚本，但走查里 page.evaluate 的回调体是页内代码，两套全局都给（同下面 tests/perf）。
    // 不设 sourceType：.cjs 由 ESLint 默认按 commonjs 解析。
    files: SCRIPT_LIKE_FILES,
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['tests/network/**/*.{cjs,mjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    // agent-runtime 下的 .mjs 是 Node 脚本（实验分析器之类），和 tests/network 同类：
    // 它们用 console / process / URL，不是页内代码。
    files: ['tests/agent-runtime/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // 反馈接收端跑在 Cloudflare Workers 运行时里：`Request`/`Response`/`URL`/`TextEncoder`/
    // `crypto` 在那儿是真的全局，不是我们忘了 import。所以声明环境，而不是在九行上各写一条
    // eslint-disable —— 逐行 disable 会把「这个文件跑在哪个运行时」这条事实藏起来，
    // 下一个人加第十行时还得重新发现一次。
    // 它的测试用 node --test 跑，所以 node 全局也给上。
    files: ['infra/feedback-worker/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.serviceworker, ...globals.node },
    },
  },
  {
    // 画布规模基准（tests/perf/）：Node 脚本，但 page.evaluate 的回调体是**页内**代码，
    // document / window 在那里合法。两套全局都给，而不是把整个目录塞进上面的 ignores——
    // tests/ux/** 当年整体豁免是因为那批文件把页内代码写成字符串，ESLint 根本看不见；
    // 这里的页内代码是真回调，看得见就该继续查 no-undef（少写一个字母仍要红）。
    files: ['tests/perf/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // The regression must enter through Electron CommonJS before loading the
    // native pi ESM island; require is intentional here, not application style.
    files: ['tests/network/**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // SM-gates-B2-1（替代 check:mjs-parse）：放开 tests/transport-spike/**/*.{mjs,cjs} 进入单遍解析、no-redeclare、no-undef 与 unicode-bom，
    // 关闭历史探针脚本的风格项避免制造存量噪音。
    files: ['tests/transport-spike/**/*.{mjs,cjs}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-empty': 'off',
      'no-useless-assignment': 'off',
    },
  },
  {
    // 所有 JS 文件都至少带全仓选择器（Playwright 不等待）；TS 文件由下面的 TS 块带上。
    files: ['**/*.{js,mjs,cjs}'],
    rules: { 'no-restricted-syntax': restrictedSyntax() },
  },
  {
    // windowsPathSelectors 还没作用到 scripts / tests/ux / evals 的 JS（2026-10-22 这三片刚进 ESLint，先只开 Playwright 不等待）；
    // 那里的平台路径问题归门岗换底层线，见 docs/fixes/2026-10-07-windows-local-gates.root-cause.json。
    files: ['docs/design/**/*.mjs'],
    rules: { 'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors) },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // —— 红牌：违反即 bug（会让 React 崩溃 / 行为错乱）——
      'react-hooks/rules-of-hooks': 'error',

      // —— 黄牌：存量债 / 质量建议，先提示不阻断 ——
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-require-imports': 'warn',
      'no-empty': 'warn',
      'no-useless-assignment': 'warn',
      'no-useless-escape': 'warn',
      'no-regex-spaces': 'warn',
      'no-misleading-character-class': 'warn',
      'no-control-regex': 'warn',
      // 全角空格多见于中文文案与净化器正则（promptSanitize 有意匹配）→ 先 warn，非崩溃。
      'no-irregular-whitespace': 'warn',
      'preserve-caught-error': 'warn',
      'prefer-const': 'warn',
      'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors, ...storeSelectorSerializeSelectors),
    },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: ['**/*.{test,spec}.{ts,tsx,mts,cts}', '**/*.d.ts'],
    plugins: { nomi: { rules: { 'model-status-one-home': modelStatusOneHomeRule } } },
    rules: { 'nomi/model-status-one-home': 'error' },
  },
  {
    // 走查夹具（tests/ux/**/*.tsx）是一次性挂载的测试页，不是热更新的产品组件，这条只对产品有意义（放在 TS 块之后才压得住它的 warn）。
    files: ['tests/ux/**/*.{ts,tsx}'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    files: ['**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-syntax': restrictedSyntax(...testFileRestrictedSyntax) },
  },
  {
    // 存量基线之外的测试文件才拦用例体 / 钩子里的 await import；基线里的文件逐个迁完就从 JSON 里删掉。
    files: ['**/*.test.{ts,tsx}'],
    ignores: coldImportBaselineFiles,
    rules: { 'no-restricted-syntax': restrictedSyntax(...testFileRestrictedSyntax, ...coldImportSelectors) },
  },
  {
    // 画布 nodes / edges 整表订阅：名单外的文件一处都不许有；名单内的处数由 scripts/canvas-store-subscriptions.test.mjs 卡死（只减不增）。
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', ...Object.keys(WHOLE_TABLE_SUBSCRIPTION_BASELINE)],
    rules: { 'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors, ...storeSelectorSerializeSelectors, ...WHOLE_TABLE_SUBSCRIPTION_SELECTORS) },
  },
  {
    // 画布壳及其直接调用的 reactFlow 钩子不订阅选区：选中一张卡，壳 0 次重渲（方向检查 2026-10-16-canvas-shell-subscriptions）。
    // 用独立插件命名空间，避免平铺配置里同名 no-restricted-syntax 覆盖前一块的整表订阅与全仓规则。
    files: [...CANVAS_SHELL_FILES],
    plugins: { 'canvas-shell-selection': { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } } },
    rules: { 'canvas-shell-selection/no-restricted-syntax': ['error', ...SHELL_SELECTION_SELECTORS] },
  },
  {
    // 渲染层失败证据只有一个出口：src/desktop/rendererLog.ts（→ 主进程日志 → 诊断包）。
    // console.error/warn 在打包版里没人接——2026-09-24 用户诊断包里看得到「保存失败」、看不到为什么，就是这么丢的。
    // 硬零（存量 54 处已全部迁完）；log/info/debug 不是失败证据，放行。主进程那一半由 check:main-console 守。
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/desktop/rendererLog.ts'],
    rules: { 'no-console': ['error', { allow: ['log', 'info', 'debug'] }] },
  },
  {
    // Alias ESLint's core rule, as above: independent options cannot be overwritten
    // by quit lifecycle exemptions and do not extend those rules to new file types.
    files: ['electron/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}'],
    ignores: ['electron/**/*.{test,spec}.{ts,tsx,mts,cts,js,mjs,cjs,jsx}', 'electron/**/__tests__/**'],
    plugins: { 'main-sync-wait': mainSyncWaitPlugin },
    rules: { 'main-sync-wait/no-restricted-syntax': ['error', ...mainSyncWaitSelectors] },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.{ts,tsx,mts,cts}'],
    // 后两个文件的活就是读供应商回的原话，中文字样是它们的输入。
    ignores: ['**/*.{test,spec}.{ts,tsx,mts,cts}', 'electron/shared/generationFailureDetect.ts', 'electron/catalog/imageRouteFallback.ts'],
    plugins: { 'chinese-text-match': chineseTextMatchPlugin },
    rules: { 'chinese-text-match/no-restricted-syntax': ['error', ...chineseTextMatchSelectors] },
  },
  {
    // 节点锁（2026-11-17 整个删掉）不许回来：创作者不该为防助手乱动而多学一个概念。
    // 拦得住：再把 setNodeLocked / NodeLockBadge / canvas.node.(un)locked 事件 / node_locked 拒绝码写进产品源码。
    // 拦不住：换个名字重做一把锁——那条靠 GenerationCanvasNode 类型里已经没有 locked 字段（node.locked 编译不过）和评审。
    // 旧版事件日志里的 canvas.node.locked 由重放的 default 分支静默跳过，那条在测试里（测试文件不受此限）。
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.{ts,tsx,mts}'],
    ignores: ['**/*.{test,spec}.{ts,tsx,mts}', '**/__tests__/**'],
    plugins: { 'node-lock-removed': nodeLockRemovedPlugin },
    rules: { 'node-lock-removed/no-restricted-syntax': ['error', ...nodeLockRemovedSelectors] },
  },
  {
    files: ['src/**/runner/**/*.{ts,tsx}', 'src/**/*Bridge.{ts,tsx}', 'src/**/*Receipt*.{ts,tsx}', 'src/**/*receipt*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    plugins: { 'background-writeback': backgroundWritebackPlugin },
    rules: { 'background-writeback/no-restricted-syntax': ['error', ...backgroundWritebackSelectors] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...DIRECTOR_PROJECT_WRITERS, '**/*.test.{ts,tsx}', 'src/devlab/**'],
    plugins: { 'director-project-write': directorProjectWritePlugin },
    rules: { 'director-project-write/no-restricted-syntax': ['error', ...directorProjectWriteSelectors] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/workbench/generationCanvas/nodes/director/agent/applyDirectorWrite.ts', '**/*.test.{ts,tsx}'],
    plugins: { 'director-project-replace': directorProjectReplacePlugin },
    rules: { 'director-project-replace/no-restricted-syntax': ['error', ...directorProjectReplaceSelectors] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/workbench/timeline/kernel/**'],
    plugins: { 'timeline-kernel-stamp': timelineStampPlugin },
    rules: { 'timeline-kernel-stamp/no-restricted-syntax': ['error', ...timelineStampSelectors] },
  },
  {
    // 走查 / 脚本 / 测试里不按版面类名找弹窗。
    files: ['tests/**/*.{mjs,cjs,js,ts,tsx}', 'scripts/**/*.{mjs,cjs,js}'],
    plugins: { 'walk-dialog-locator': walkDialogLocatorPlugin },
    rules: { 'walk-dialog-locator/no-restricted-syntax': ['error', ...walkDialogLocatorSelectors] },
  },
  {
    // 走查不手写分组框「生成全部」的选择器：只从 _groupFrame.mjs 拿。
    files: ['tests/ux/**/*.{mjs,cjs,js}'],
    ignores: ['tests/ux/_groupFrame.mjs'],
    plugins: { 'walk-group-generate': walkGroupGeneratePlugin },
    rules: { 'walk-group-generate/no-restricted-syntax': ['error', ...walkGroupGenerateSelectors] },
  },
  {
    // 走查和性能场景不直接写节点进度：进度归产品的轮询 / 供应商的流。
    files: ['tests/ux/**/*.{mjs,cjs,js}', 'tests/perf/**/*.{mjs,cjs,js}'],
    ignores: ['**/*.test.{mjs,cjs,js}', '**/*.node-test.mjs'],
    plugins: { 'walk-node-progress': walkNodeProgressPlugin },
    rules: { 'walk-node-progress/no-restricted-syntax': ['error', ...walkNodeProgressSelectors] },
  },
  {
    // 走查和它的辅助文件不自己读、不手写 --out：证据目录只从 _walkEvidence.mjs 拿。
    files: ['tests/ux/**/*.walk.mjs', 'tests/ux/_*.mjs'],
    ignores: ['tests/ux/_walkEvidence.mjs', ...perfInstrumentFiles],
    plugins: { 'walk-evidence-flag': walkEvidenceFlagPlugin },
    rules: { 'walk-evidence-flag/no-restricted-syntax': ['error', ...walkEvidenceFlagSelectors] },
  },
  {
    // 测试拿真供应商密钥只经付费轨：免费走查、e2e、辅助脚本不直接读 process.env 里的密钥变量。
    files: ['tests/ux/**/*.{mjs,cjs}'],
    ignores: ['tests/ux/**/*.paid.mjs', 'tests/ux/_paidProviderKey.mjs', 'tests/ux/_paidRun.mjs', 'tests/ux/_paidEnvKey.mjs'],
    plugins: { 'walk-provider-key': walkProviderKeyPlugin },
    rules: { 'walk-provider-key/no-restricted-syntax': ['error', ...walkProviderKeySelectors] },
  },
  {
    // 走查的截图和报告只放 walkEvidenceDir() 给的目录。
    files: ['tests/ux/**/*.walk.mjs'],
    plugins: { 'walk-evidence-dir': walkEvidenceDirPlugin },
    rules: { 'walk-evidence-dir/no-restricted-syntax': ['error', ...walkEvidenceDirSelectors] },
  },
  {
    // 走查用到的辅助文件也不定 docs/ 落点：辅助里的写函数由调用方给目录（走查给证据目录，付费脚本给自己的留档目录）。
    files: walkHelperFiles,
    plugins: { 'walk-evidence-dir': walkEvidenceDirPlugin },
    rules: { 'walk-evidence-dir/no-restricted-syntax': ['error', ...walkDocsWriteSelectors] },
  },
  {
    // 性能量具形态的走查：node-json-bench 传进来的 --out 是结果文件，证据目录不能读命令行（不然把结果文件建成目录，量具写不进去）。
    files: perfInstrumentFiles.filter((file) => file.endsWith('.walk.mjs')),
    plugins: { 'walk-evidence-dir': walkEvidenceDirPlugin },
    rules: { 'walk-evidence-dir/no-restricted-syntax': ['error', ...walkEvidenceDirSelectors, {
      selector: "CallExpression[callee.name='walkEvidenceDir']:not(:has(Property[key.name='argv']))",
      message: '这条走查是性能量具，命令行的 --out 是量具的结果文件：证据目录写 walkEvidenceDir({ argv: [] })，不读命令行。',
    }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [COMPOSER_BAR_MEASURER],
    plugins: { 'composer-bar-marker': composerBarMeasurePlugin },
    rules: { 'composer-bar-marker/no-restricted-syntax': ['error',
      { selector: "JSXAttribute[name.name='data-yield-item']", message: COMPOSER_BAR_MEASURE_MESSAGE },
    ] },
  },
  {
    // 目录外加入让法的组件也不得产生第二个测量点（保留原来的 importer 防线）。
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', COMPOSER_BAR_MEASURER],
    plugins: { 'composer-bar-measure': composerBarMeasurePlugin },
    rules: { 'composer-bar-measure/no-restricted-syntax': ['error', ...composerBarMeasureSelectors(COMPOSER_BAR_YIELD_IMPORTER)] },
  },
  {
    files: COMPOSER_BAR_DIRECTORIES,
    ignores: ['src/**/*.test.{ts,tsx}', COMPOSER_BAR_MEASURER, ...NON_COMPOSER_MEASUREMENTS],
    rules: { 'composer-bar-measure/no-restricted-syntax': ['error', ...composerBarMeasureSelectors()] },
  },
  {
    // 保存热路径不新增同步文件操作（存量批量压制，只减不增）；非白名单的热路径文件同时禁异步 writeFile 与流式 createWriteStream。
    files: HOT_PATH_SYNC_FS_FILES,
    ignores: ['electron/**/*.test.{ts,tsx}', 'electron/**/__tests__/**', 'electron/**/tests/**', 'electron/testSupport/**', 'electron/**/*TestUtils.ts', 'electron/**/*.testkit.ts'],
    plugins: { 'hot-path-sync-fs': hotPathSyncFsPlugin },
    rules: { 'hot-path-sync-fs/no-restricted-syntax': ['error', ...hotPathSyncFsSelectors] },
  },
  {
    files: HOT_PATH_SYNC_FS_FILES,
    ignores: ['electron/**/*.test.{ts,tsx}', 'electron/**/__tests__', 'electron/**/__tests__/**', 'electron/**/tests/**', 'electron/testSupport/**', 'electron/**/*TestUtils.ts', 'electron/**/*.testkit.ts', ...DIRECT_FS_WRITE_EXEMPT_FILES],
    plugins: { 'hot-path-sync-fs': hotPathSyncFsPlugin },
    rules: { 'hot-path-sync-fs/no-restricted-syntax': ['error', ...hotPathSyncFsSelectors, ...directAsyncAndStreamWriteSelectors] },
  },
  {
    // 热路径之外的整个 electron/ 同样受同一道规则约束：禁直调 writeFileSync / fs.promises.writeFile / createWriteStream。
    files: ['electron/**/*.{ts,tsx,mts,cts}'],
    ignores: ['electron/**/*.test.{ts,tsx,mts,cts}', 'electron/**/*.spec.{ts,tsx,mts,cts}', 'electron/**/__tests__/**', 'electron/**/tests/**', 'electron/testSupport/**', 'electron/**/*TestUtils.ts', 'electron/**/*.testkit.ts', ...HOT_PATH_SYNC_FS_FILES, ...DIRECT_FS_WRITE_EXEMPT_FILES],
    plugins: { 'hot-path-sync-fs': hotPathSyncFsPlugin },
    rules: { 'hot-path-sync-fs/no-restricted-syntax': ['error', ...directSyncWriteSelectors, ...directAsyncAndStreamWriteSelectors] },
  },
  {
    files: ['electron/**/*.{ts,tsx}'],
    ignores: ['electron/**/*.test.{ts,tsx}', 'electron/**/__tests__/**', ...WINDOW_PRESENCE_EXEMPT_FILES],
    plugins: { 'main-window-presence': windowPresencePlugin },
    rules: { 'main-window-presence/no-restricted-syntax': ['error', ...windowPresenceSelectors] },
  },
  {
    files: ['electron/**/*.{ts,tsx}'],
    ignores: ['electron/**/*.test.{ts,tsx}', 'electron/**/__tests__/**', 'electron/quitTeardown.ts', ...directQuitExemptionFiles],
    rules: { 'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors, ...quitLifecycleSelectors, ...directQuitSelectors) },
  },
  {
    // Exemptions still may not subscribe to the quit lifecycle.
    files: directQuitExemptionFiles,
    rules: { 'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors, ...quitLifecycleSelectors) },
  },
  {
    files: ['electron/quitTeardown.ts'],
    rules: { 'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors) },
  },
  {
    // 付费确认框（`useSpendConfirmStore.requestConfirm`）只有一扇门：「这一笔问不问用户」的 owner
    // `src/workbench/generationCanvas/spend/spendConfirm.ts`（概念 spend.confirmation-requirement）。
    // 2026-10-16 真付费验收：分镜方案整批生成直接调了 requestConfirm，绕过 owner，「直接生成」档对它完全不起作用，
    // 而且没有任何东西会红。下面这几处是允许的调用者——它们只**展示主进程已经做出的决定**，自己不判问不问：
    //   capabilityApplyHandler.ts + generationGateConfirm.ts（MCP 生成闸 / 计划门）、
    //   promptExtractionSpendCard.ts（浏览器提取提示词：主进程每次按 Run 待批出价问人，卡只展示）、
    //   uncertainPriorTrialSpendCard.ts（试跑开新单而上一笔结果不确定：同样由主进程按 Run 待批出价问人，卡只展示）、
    //   useProductionStatus.ts（制作流程门）；SpendConfirmDialog.tsx / NomiStudioApp.tsx 是 E2E 驱动桥。
    // 新增调用者 = 又一处自己决定弹不弹付费框 → 红；要么经 owner，要么先让主进程做决定、再登记进这张表。
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/**/*.test.{ts,tsx}', 'src/**/__tests__/**',
      'src/workbench/generationCanvas/spend/spendConfirm.ts',
      'src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx',
      'src/workbench/NomiStudioApp.tsx',
      'src/workbench/capability/capabilityApplyHandler.ts',
      'src/workbench/capability/generationGateConfirm.ts', // 从 capabilityApplyHandler.ts 拆出的 MCP 生成确认卡：只展示主进程决定的挑战
      'src/workbench/capability/promptExtractionSpendCard.ts',
      'src/workbench/capability/uncertainPriorTrialSpendCard.ts',
      'src/workbench/production/useProductionStatus.ts',
    ],
    rules: {
      'no-restricted-properties': ['error', {
        property: 'requestConfirm',
        message: '付费确认框只经 owner 弹：用 src/workbench/generationCanvas/spend/spendConfirm.ts 的 confirmGenerationSpend / confirmStoryboardPlanBatch；只展示主进程决定的调用者才登记进 eslint.config.mjs 的允许表。',
      }],
    },
  },
  {
    // 渲染层直调 nomi:tasks:run 只有一扇门（见上面 ⑥）：名单外的渲染层文件一处都不许有；只有这一个块配置 task-run-bridge/*。
    files: TASK_RUN_BRIDGE_FILES,
    ignores: TASK_RUN_BRIDGE_IGNORES,
    plugins: { 'task-run-bridge': taskRunBridgePlugin },
    rules: { 'task-run-bridge/no-restricted-syntax': ['error', ...TASK_RUN_BRIDGE_SELECTORS] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/workbench/assets/assetFileDeletion.ts'],
    plugins: { 'asset-file-owner': { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } } },
    rules: { 'asset-file-owner/no-restricted-syntax': ['error',
      { selector: "MemberExpression:matches([property.name='deleteFiles'], [property.value='deleteFiles'], [property.name='deleteAssets'], [property.value='deleteAssets'])", message: 'Physical file trash belongs to assets/assetFileDeletion.ts; UI must use the shared asset deletion command.' },
      { selector: "Property:matches([key.name='deleteFiles'], [key.value='deleteFiles'], [key.name='deleteAssets'], [key.value='deleteAssets'])", message: 'Do not alias the physical file deletion bridge outside assets/assetFileDeletion.ts.' },
    ] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/workbench/assets/assetFileDeletion.ts', 'src/workbench/assets/deleteAssetResult.ts', 'src/workbench/assets/pendingAssetDeletions.ts'],
    plugins: { 'asset-command-owner': { rules: { 'no-restricted-imports': builtinRules.get('no-restricted-imports') } } },
    rules: { 'asset-command-owner/no-restricted-imports': ['error', { patterns: [{ group: ['**/assetFileDeletion'], importNames: ['trashProjectFiles'], message: 'UI must request the asset deletion command; physical trash is private to the deletion domain.' }] }] },
  },
  {
    // 永久删供应商 / 模型：设置页由用户自己点；助手只能走 modelOnboarding/providerRemoval.ts，在 Nomi 里确认过才删。
    files: ['electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/main.ts', 'electron/runtime.ts'],
    plugins: { 'catalog-delete-owner': boundaryPlugin('no-restricted-imports') },
    rules: { 'catalog-delete-owner/no-restricted-imports': ['error', { patterns: [{
      group: ['catalogStore', 'runtime'].flatMap(moduleSources),
      importNames: ['deleteModelCatalogVendor', 'deleteModelCatalogModel', 'deleteModelCatalogModels'],
      message: '助手要删供应商或模型，走 modelOnboarding/providerRemoval.ts：先在 Nomi 里确认，再由主进程核过删。',
    }] }] },
  },
  {
    files: ['src/workbench/generationCanvas/nodes/versionCards/**/*.{ts,tsx}', 'src/workbench/assets/removeAssetVersion.ts', 'src/workbench/assets/assetResultMutation.ts'],
    plugins: { 'asset-version-only': boundaryPlugin('no-restricted-syntax') },
    rules: { 'asset-version-only/no-restricted-syntax': ['error',
      { selector: ":matches(ImportDeclaration,ExportNamedDeclaration,ExportAllDeclaration,ImportExpression)[source.value=/(deleteAssetResult|pendingAssetDeletions|assetFileDeletion|capabilityApplyHandler|useBrowserAssetActions)(\\.[cm]?[jt]sx?)?$/]", message: 'Version removal retains the original file; file deletion belongs to asset-library intent.' },
      { selector: "Identifier[name=/^(deferAssetFileDeletion|trashProjectFiles|deleteAssetResult|requestProjectAssetDeletion|sweepPersistedAssetDeletions|releaseLoadedProjectAssetDeletions|releaseEvictedAssetDeletions)$/]", message: 'Version removal cannot authorize file recycling.' },
    ] },
  },
  {
    // 「这次按哪种方式发」只有一个主人：archetypeMeta.effectiveArchetypeMode（按输入现算）。modeTestHelpers 按存着的偏好取方式，
    // 只给「给定方式、请求体长什么样」的测试用；生产代码拿它会退回「存着什么就发什么」（2026-11-12 方式按输入现算）。
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.ts'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/workbench/generationCanvas/nodes/controls/modeTestHelpers.ts'],
    plugins: { 'mode-owner': { rules: { 'no-restricted-imports': builtinRules.get('no-restricted-imports') } } },
    rules: { 'mode-owner/no-restricted-imports': ['error', { patterns: [{ group: ['**/modeTestHelpers'], message: '这次按哪种方式发走 effectiveArchetypeMode（按输入现算）；modeTestHelpers 只给测试用。' }] }] },
  },
  {
    // 失败怎么判只有一个家：electron/shared/observability/errorTaxonomy。人话整表 / 公开码清单只留共享层，出口只按确证码查询；
    // 共享层的内部表（动作表 / 词条键表 / 无任务表 / 公开码清单）只许经界面投影（narrate / classifyError / generationFailureActions）读，
    // 别处要「这类失败说什么、能做什么」就调 decideProblem 或界面的 classifyGenerationError，不自己查表拼一份。
    // 配套的扫描（出口自己做子串 / 正则认码、覆盖类别 / 动作）在 check:concept-owners 的 failure-decision-bypass。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/shared/observability/errorTaxonomy.ts', 'electron/shared/generationFailureWire.ts', 'electron/shared/generationFailureDetect.ts', 'electron/shared/generationFailureCopy.ts'],
    plugins: { 'failure-copy-owner': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'failure-copy-owner/no-restricted-imports': ['error', { patterns: [{ group: FAILURE_COPY_MODULES.flatMap(moduleSources), importNames: FAILURE_COPY_NAMES, message: FAILURE_COPY_MESSAGE }] }],
      'failure-copy-owner/no-restricted-syntax': ['error', ...FAILURE_COPY_MODULES.flatMap((name) => dynamicModuleSelectors(name, FAILURE_COPY_NAMES, FAILURE_COPY_MESSAGE))],
    },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/shared/observability/errorTaxonomy.ts', 'electron/shared/generationFailureWire.ts', 'electron/shared/generationFailureDetect.ts', 'electron/shared/generationFailureCopy.ts', 'src/workbench/observability/narrate.ts', 'src/workbench/observability/classifyError.ts', 'src/workbench/observability/generationFailureActions.ts'],
    plugins: { 'failure-table-owner': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'failure-table-owner/no-restricted-imports': ['error', { patterns: [{ group: [...moduleSources('errorTaxonomy'), ...moduleSources('generationFailureCopy')], importNames: FAILURE_TABLE_NAMES, message: FAILURE_TABLE_MESSAGE }] }],
      'failure-table-owner/no-restricted-syntax': ['error', ...['errorTaxonomy', 'generationFailureCopy'].flatMap((name) => dynamicModuleSelectors(name, FAILURE_TABLE_NAMES, FAILURE_TABLE_MESSAGE))],
    },
  },
  {
    // TipTap 编辑器只有一扇门：useNomiTiptapEditor（固定 React 19 下的生命周期选项）。
    // 直接用 useEditor 会绕开它——2026-09-28 画布提示词编辑器选区不同步就是两套默认值各自为政。
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/workbench/common/useNomiRichTextEditor.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{ name: '@tiptap/react', importNames: ['useEditor', 'useEditorState'], message: '用 useNomiTiptapEditor / useEditorValue（src/workbench/common/useNomiRichTextEditor.ts）：编辑器的生命周期、换实例以后读谁，只在那里定。' }],
      }],
    },
  },
  {
    // 浏览器夹具测试起开发服务只有一扇门（见上面 ③）；只有这一个块配置这两个规则 id（src 下的单测在下一个块，文件范围不重叠）。
    files: BROWSER_FIXTURE_TEST_FILES,
    plugins: { 'browser-fixture': browserFixturePlugin },
    rules: {
      'browser-fixture/no-restricted-imports': ['error', { paths: [{ name: 'vite', importNames: ['createServer'], message: RAW_VITE_SERVER_MESSAGE }] }],
      'browser-fixture/no-restricted-syntax': ['error', { selector: "ImportExpression[source.value='vite']", message: RAW_VITE_SERVER_MESSAGE }],
    },
  },
  {
    files: ['src/**/*.test.{ts,tsx}'],
    plugins: { 'browser-fixture': browserFixturePlugin },
    rules: { 'browser-fixture/no-restricted-syntax': ['error', { selector: "CallExpression[callee.object.name=/page$/i][callee.property.name='setContent']", message: BLANK_PAGE_MESSAGE }] },
  },
  {
    // 界面不印金额（见上面 ④）：名单外的渲染层源码一处金额格式化都不许有。
    files: UI_MONEY_FILES,
    ignores: [...UI_MONEY_TEST_FILES, ...Object.keys(MONEY_FORMAT_EXITS)],
    plugins: { 'ui-money': uiMoneyPlugin },
    rules: { 'ui-money/no-restricted-syntax': ['error', ...MONEY_FORMAT_SELECTORS] },
  },
  {
    // 界面拿不到格式化成货币的函数：只有名单里的文件能 import 它（见上面 ④）。
    files: UI_MONEY_FILES,
    ignores: [...UI_MONEY_TEST_FILES, FORMAT_MONEY_MODULE, ...Object.keys(FORMAT_MONEY_IMPORTERS)],
    plugins: { 'ui-money': uiMoneyPlugin },
    rules: { 'ui-money/no-restricted-imports': ['error', { patterns: [FORMAT_MONEY_IMPORT_PATTERN] }] },
  },
  {
    // 聚焦输入框只经它的主人（见上面 ⑤）：名单外的渲染层源码一处都不许有。
    files: FOCUS_LOOKUP_FILES,
    ignores: [...FOCUS_LOOKUP_TEST_FILES, ...Object.keys(FOCUS_BY_INPUT_IMPL_EXITS)],
    plugins: { 'focus-owner': focusOwnerPlugin },
    rules: { 'focus-owner/no-restricted-syntax': ['error', ...FOCUS_BY_INPUT_IMPL_SELECTORS] },
  },
  {
    files: TEXT_ENTRY_FILES,
    ignores: TEXT_ENTRY_IGNORES,
    plugins: { 'text-entry-owner': textEntryOwnerPlugin },
    rules: { 'text-entry-owner/no-restricted-syntax': ['error', ...TEXT_ENTRY_SELECTORS] },
  },
  {
    // 助手面板里读原始选区字段只经选区主人（见上面 ⑤b）。
    files: RESIDENT_SELECTION_FILES,
    ignores: [...RESIDENT_SELECTION_TEST_FILES, ...RESIDENT_SELECTION_OWNER_FILES],
    plugins: { 'resident-selection': residentSelectionPlugin },
    rules: { 'resident-selection/no-restricted-syntax': ['error', ...RESIDENT_SELECTION_SELECTORS] },
  },
  {
    // 走查判焦点、认输入框不按标签名（见上面 ⑤）：Agent 输入框经 expectComposerFocused()；名单里的处数由普查卡死。
    files: WALK_FOCUS_FILES,
    ignores: Object.keys(WALK_FOCUS_BY_TAG_EXITS),
    plugins: { 'focus-owner': focusOwnerPlugin },
    rules: { 'focus-owner/no-restricted-syntax': ['error', ...WALK_FOCUS_BY_TAG_SELECTORS] },
  },
  {
    // Playwright isVisible / isHidden 不许当值取出来（见上面 playwrightAliasSelectors 的说明）。
    files: PLAYWRIGHT_ALIAS_FILES,
    plugins: { 'playwright-wait': playwrightAliasPlugin },
    rules: { 'playwright-wait/no-restricted-syntax': ['error', ...playwrightAliasSelectors] },
  },
  {
    // Playwright locator.count() 是瞬时快照不等待：在 tests/ux 与 tests/perf 里不能拿它断言「元素该在」。
    // flat config 同名规则会整条覆盖前面的块，因此必须一并带上 playwrightAliasSelectors。
    files: PLAYWRIGHT_COUNT_NO_WAIT_FILES,
    plugins: { 'playwright-wait': playwrightAliasPlugin },
    rules: { 'playwright-wait/no-restricted-syntax': ['error', ...playwrightAliasSelectors, ...playwrightCountNoWaitSelectors] },
  },
  {
    // 原始出网只给装配与传输主人（见上面 ⑦）；只有下面两个块配置 raw-vendor-send/*，文件范围不重叠。
    files: GENERATION_BOUNDARY_FILES,
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, ...Object.keys(RAW_VENDOR_SEND_OWNERS)],
    plugins: { 'raw-vendor-send': rawVendorSendPlugin },
    rules: rawVendorSendRules(RAW_VENDOR_SEND_NAMES),
  },
  {
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*TestUtils.ts', 'electron/catalog/assetLocalization.ts', 'electron/catalog/assetIngestionRegistry.ts'],
    plugins: { 'hosting-channel-owner': boundaryPlugin('no-restricted-syntax') },
    rules: { 'hosting-channel-owner/no-restricted-syntax': ['error',
      { selector: 'Identifier[name=/^(ANON_UPLOAD_CHAIN|LITTERBOX_INGESTION|TMPFILES_INGESTION)$/]', message: 'Only the asset upload loop may reference third-party hosting channels.' },
      { selector: 'Literal[value=/tmpfiles\\.org|litter(?:box)?\\.catbox\\.moe/]', message: 'Third-party hosting addresses belong to assetIngestionRegistry, used only by the upload loop.' },
    ] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src/workbench/settings/AiModelsSection.tsx'],
    plugins: { 'hosting-setting-owner': boundaryPlugin('no-restricted-syntax') },
    rules: { 'hosting-setting-owner/no-restricted-syntax': ['error',
      { selector: 'Property:matches([key.name="anonymousAssetHosting"], [key.value="anonymousAssetHosting"])', message: 'Only the Settings switch may write anonymousAssetHosting.' },
      { selector: 'AssignmentExpression > MemberExpression.left:matches([property.name="anonymousAssetHosting"], [property.value="anonymousAssetHosting"])', message: 'Only the Settings switch may write anonymousAssetHosting.' },
    ] },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*TestUtils.ts'],
    plugins: { 'hosting-consent-retired': boundaryPlugin('no-restricted-syntax') },
    rules: { 'hosting-consent-retired/no-restricted-syntax': ['error',
      { selector: 'Identifier[name=/^(anonymousAssetHostingConsent|anonymousConsent|hostingAllowed|assetUploadConsent|hostingDisclosure|anonymousHostingDisclosure)$/]', message: 'Per-run hosting consent is retired; the upload loop reads the main-process setting.' },
      { selector: 'JSXAttribute[name.name=/^data-hosting-(disclosure|remember)$/]', message: 'Per-run hosting disclosure is retired.' },
    ] },
  },
  {
    // runtime.ts 只留 multipart 上传；它的 JSON 出网走 sendProfileJson。
    files: ['electron/runtime.ts'],
    plugins: { 'raw-vendor-send': rawVendorSendPlugin },
    rules: rawVendorSendRules(RAW_VENDOR_SEND_NAMES.filter((name) => name !== 'requestMultipart')),
  },
  {
    // 封存体的发送 / 变换口只给两台生成引擎（见上面 ⑦）。
    files: GENERATION_BOUNDARY_FILES,
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/catalog/profileHttpRequest.ts', ...Object.keys(PROFILE_SEND_OWNERS)],
    plugins: { 'profile-send-owner': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'profile-send-owner/no-restricted-imports': ['error', { patterns: [{ group: moduleSources('profileHttpRequest'), importNames: PROFILE_SEND_NAMES, message: PROFILE_SEND_MESSAGE }] }],
      'profile-send-owner/no-restricted-syntax': ['error', ...dynamicModuleSelectors('profileHttpRequest', PROFILE_SEND_NAMES, PROFILE_SEND_MESSAGE)],
    },
  },
  {
    // 模板渲染内部只给装配主人和列明的适配阶段（见上面 ⑦）。
    files: GENERATION_BOUNDARY_FILES,
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/ai/requestPipeline.ts', ...Object.keys(TEMPLATE_INTERNAL_OWNERS)],
    plugins: { 'template-internals': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'template-internals/no-restricted-imports': ['error', { patterns: [{ group: moduleSources('requestPipeline'), importNames: TEMPLATE_INTERNAL_NAMES, message: TEMPLATE_INTERNAL_MESSAGE }] }],
      'template-internals/no-restricted-syntax': ['error', ...dynamicModuleSelectors('requestPipeline', TEMPLATE_INTERNAL_NAMES, TEMPLATE_INTERNAL_MESSAGE)],
    },
  },
  {
    // 解析器与并入口只给名单里的放置主人（见上面 ⑦）；同目录不豁免。只有下面三个块配置 reference-lowering-owner/*，文件范围不重叠。
    files: GENERATION_BOUNDARY_FILES,
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/shared/generationLowering/lowerGenerationIntent.ts', ...Object.keys(REFERENCE_RESOLVER_CALLERS), ...Object.keys(REFERENCE_MERGE_CALLERS)],
    plugins: { 'reference-lowering-owner': referenceLoweringPlugin },
    rules: {
      'reference-lowering-owner/no-restricted-imports': ['error', { patterns: [{ group: moduleSources('lowerGenerationIntent'), importNames: REFERENCE_LOWERING_NAMES, message: REFERENCE_LOWERING_MESSAGE }] }],
      'reference-lowering-owner/no-restricted-syntax': ['error', ...dynamicModuleSelectors('lowerGenerationIntent', REFERENCE_LOWERING_NAMES, REFERENCE_LOWERING_MESSAGE)],
    },
  },
  {
    // 只调解析器、不并参数的主人（画布只取快照；headless 声明推导把产物交回 taskParams 并）。
    files: Object.keys(REFERENCE_RESOLVER_CALLERS).filter((file) => !(file in REFERENCE_MERGE_CALLERS)),
    plugins: { 'reference-lowering-owner': referenceLoweringPlugin },
    rules: referenceLoweringOnly('withLoweredReferences'),
  },
  {
    // 只并参数、不调解析器的主人（taskParams 拿 headlessReferences 交回的产物）。
    files: Object.keys(REFERENCE_MERGE_CALLERS).filter((file) => !(file in REFERENCE_RESOLVER_CALLERS)),
    plugins: { 'reference-lowering-owner': referenceLoweringPlugin },
    rules: referenceLoweringOnly('lowerGenerationIntent'),
  },
  // 新模型调用判断的家（见上面 ⑧），每组一个命名空间，文件范围互不覆盖。
  ...declarationHomeBlocks,
  {
    // 视频推荐只进预览（2026-11-17）：「推荐范围」答的是「还有哪些模型 / 方式可以考虑」，执行路径拿它的首项去定点名模型的方式，
    // 就是「点名别家仍继承默认的方式」那一类的第二个家。发送方式只由 modeForInputs 定。capabilityCore 里只有两处装配把它注入
    // mcpGenerationTools 的预览依赖；别的文件具名 / 动态 import 都当场红。独立注册规则 id，别的块盖不到。
    files: ['electron/capabilityCore/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/capabilityCore/generationDomain.ts'],
    plugins: { 'recommendation-preview-only': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'recommendation-preview-only/no-restricted-imports': ['error', { patterns: [{
        group: [...moduleSources('videoCapabilities'), ...moduleSources('videoCapabilities/index'), ...moduleSources('videoCapabilities/recommendation'), ...moduleSources('modelArchetypes'), ...moduleSources('modelArchetypes/index')],
        importNames: ['recommendVideoGeneration'],
        message: '视频推荐只进预览：执行路径的发送方式由 modeForInputs 定，不取推荐首项。预览经 mcpGenerationTools 的注入依赖拿它（装配只在 generationDomain）。',
      }] }],
      'recommendation-preview-only/no-restricted-syntax': ['error', ...dynamicModuleSelectors('(videoCapabilities|modelArchetypes)(.index|.recommendation)?', ['recommendVideoGeneration'], '视频推荐只进预览：执行路径的发送方式由 modeForInputs 定。')],
    },
  },
  {
    // 生成规划的名单（2026-11-21）：用到规划的位置只认生成装配工厂发的那一个。往名单里记的能力只有工厂拿
    // （`claimGenerationPlanningIssuer`）；测试发放口和两份测试辅助只给测试、`*.testkit.ts`、`*TestUtils.ts` 用。
    // 这一条只算提示——真正拦的是类型上的记号和装上那一刻按名单核（generationPlanningIssue.ts）。独立注册规则 id，别的块盖不到。
    files: ['electron/**/*.{ts,tsx,mts,cts}', 'src/**/*.{ts,tsx}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, '**/*.testkit.ts', '**/*TestUtils.ts', 'electron/capabilityCore/generationDomain.ts', 'electron/capabilityCore/generationPlanningIssue.ts'],
    plugins: { 'generation-planning-issue': boundaryPlugin('no-restricted-imports') },
    rules: {
      'generation-planning-issue/no-restricted-imports': ['error', { patterns: [{
        group: moduleSources('generationPlanningIssue'),
        importNames: ['claimGenerationPlanningIssuer', 'openGenerationPlanningTestIssue', 'issueGenerationPlanningForTest'],
        message: '往「工厂发的规划」名单里记只有 generationDomain.ts 能做；测试发放口只给测试用。生产代码要规划就从 createGenerationDomain() 拿。',
      }, {
        group: [...moduleSources('generationPlanning.testkit'), ...moduleSources('generationFixedCatalog.testkit')],
        message: '这是测试辅助（静态模型表、测试桩的发放口）。生产代码的目录只从 createGenerationDomain() 来。',
      }] }],
    },
  },
  {
    // 项目存读只认草稿；严格面属于模型/Agent 作者入参。测试可验证两面的区别。
    files: ['src/workbench/project/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        group: ['**/storyboardPlanSchema', '**/storyboardPlanSchema.ts'],
        allowImportNames: ['storyboardDraftPlanSchema'],
        allowTypeImports: true,
        message: 'Project persistence must use storyboardDraftPlanSchema; strict content validation belongs to authoring/generation.',
      }] }],
    },
  },
  {
    files: ['electron/shared/storyboard/storyboardPlanSchema.ts'],
    rules: {
      'no-restricted-syntax': restrictedSyntax(...windowsPathSelectors, ...quitLifecycleSelectors, ...directQuitSelectors, {
        selector: "VariableDeclarator[id.name=/^(draftPlanAnchorSchema|storyboardDraftPlanSchema)$/] Property[key.name=/^(name|aspectRatio)$/] CallExpression[callee.property.name=/^(min|max|nonempty|length|regex|refine|superRefine|transform|trim)$/]",
        message: 'Draft content fields must remain editable strings; add content constraints only in the strict schema extension.',
      }),
    },
  },
  {
    // 「生成这一组」的范围只在一处算（2026-11-17）：成员、默认勾选、顺序与依赖分波只由 generationShotScope 的共用主人
    // planGenerationScope / narrowGenerationScope 给。执行计划带品牌，主人之外 as / satisfies / 尖括号断言成它、
    // 手拼带 waves + blocked 的对象，都是在长第二个家——当场红。测试也一样：要一份计划就经主人规划（generationScopeTestPlans）。
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: ['electron/shared/agentCapabilities/generationShotScope.ts'],
    plugins: { 'generation-scope-one-home': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'generation-scope-one-home/no-restricted-syntax': ['error',
        ...['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'].map((node) => ({
          selector: `${node} > TSTypeReference.typeAnnotation[typeName.name='GenerationScopePlan']`,
          message: '执行计划只能由共用主人造：改调 planGenerationScope / planCanvasGenerationScope（缩范围用 narrowGenerationScope），不要断言成 GenerationScopePlan。',
        })),
        {
          selector: "ObjectExpression:has(> Property[key.name='waves']):has(> Property[key.name='blocked'])",
          message: '手拼了一份带 waves + blocked 的执行计划：生成范围只在 generationShotScope 的共用主人里算，入口拿它的结论。',
        },
        {
          selector: `FunctionDeclaration[id.name=${RETIRED_SCOPE_NAMES_PATTERN}]`,
          message: SECOND_SCOPE_HOME_MESSAGE,
        },
        {
          selector: `VariableDeclarator[id.name=${RETIRED_SCOPE_NAMES_PATTERN}]`,
          message: SECOND_SCOPE_HOME_MESSAGE,
        },
        {
          selector: `:matches(MethodDefinition, Property[method=true]):matches([key.name=${RETIRED_SCOPE_NAMES_PATTERN}], [key.value=${RETIRED_SCOPE_NAMES_PATTERN}])`,
          message: SECOND_SCOPE_HOME_MESSAGE,
        },
        {
          selector: "CallExpression > MemberExpression.callee[object.type='Identifier'][object.name='waves']:matches([computed=false][property.name='push'], [computed=true][property.value='push'])",
          message: SECOND_SCOPE_HOME_MESSAGE,
        },
      ],
    },
  },
  {
    // 参数值只在门口规整一次（2026-11-17）：判据、管辖目录与名单都住 scripts/param-value-door-rule.mjs（自写规则，只在这一块配置）。
    files: [...PARAM_VALUE_DOOR_FILES],
    ignores: [...PARAM_VALUE_DOOR_IGNORES],
    plugins: { 'param-value-door': paramValueDoorPlugin },
    rules: { 'param-value-door/no-reparse': 'error' },
  },
  {
    // 素材来源只有一个家（2026-11-21，复盘 docs/engineering/direction-checks/2026-11-21-asset-source-one-home.md）：
    // 落盘的来源只由 finalizeAssetMeta 出、同字节复用只由 reconcileReuse 定，只许素材库自己的写入文件拿；入口只交来源事实
    // （类型 AssetSourceFact 谁都能引）。这里限制定稿函数的导入，不校验磁盘 sidecar 的来源。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/assets/assetSourceEvidence.ts', 'electron/assets/projectAssetStore.ts', 'electron/assets/uploadContentStore.ts', 'electron/assets/generatedAssetStaging.ts'],
    plugins: { 'asset-source-owner': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'asset-source-owner/no-restricted-imports': ['error', { patterns: [{ group: moduleSources('assetSourceEvidence'), importNames: ['finalizeAssetMeta', 'reconcileReuse'], message: '素材来源只由主进程素材库定：入口只交来源事实（AssetSourceFact），经 writeAsset / importLocalFile / importRemoteAsset 的参数给，不自己定稿 meta。' }] }],
      'asset-source-owner/no-restricted-syntax': ['error', ...dynamicModuleSelectors('assetSourceEvidence', ['finalizeAssetMeta', 'reconcileReuse'], '素材来源只由主进程素材库定：入口只交来源事实（AssetSourceFact），不自己定稿 meta。')],
    },
  },
  {
    // B1-3（替代已退役的 check:asset-evidence）：旧字段 rightsStatus 已弃用，不得写入任何素材元数据路径（usageStatus 为唯一取代字段）。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES],
    plugins: { 'asset-rights-status': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'asset-rights-status/no-restricted-syntax': ['error', {
        selector: "Property:matches([key.name='rightsStatus'], [key.value='rightsStatus'])",
        message: '旧字段 rightsStatus 已弃用，不得出现在写入路径；请改用 usageStatus（由 finalizeAssetMeta 按来源事实定稿）。',
      }],
    },
  },
  {
    // B1-3（替代已退役的 check:asset-evidence）：untrustedRendererIpc 豁免仅限渲染层 IPC 转发口 electron/assets/assetsIpc.ts，防止他处复制绕过 sourceEvidence。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/assets/assetsIpc.ts'],
    plugins: { 'asset-untrusted-ipc-owner': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'asset-untrusted-ipc-owner/no-restricted-syntax': ['error',
        {
          selector: "Property:matches([key.name='untrustedRendererIpc'], [key.value='untrustedRendererIpc'])",
          message: 'untrustedRendererIpc 仅限渲染层 IPC 转发口 electron/assets/assetsIpc.ts 使用；主进程调用 importRemoteAsset 请显式传入 sourceEvidence（或生成产物 expectedKind）。',
        },
        {
          selector: "MemberExpression:matches([property.name='untrustedRendererIpc'], [property.value='untrustedRendererIpc'])",
          message: 'untrustedRendererIpc 仅限渲染层 IPC 转发口 electron/assets/assetsIpc.ts 使用；主进程调用 importRemoteAsset 请显式传入 sourceEvidence（或生成产物 expectedKind）。',
        },
      ],
    },
  },
  {
    // `runTask` 凭什么能发（准入，必填）只在 runApprovedAdmission 里造；自己写一个放行的闸，字面量过不了类型，断言在这里红。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/productionRun/runApprovedAdmission.ts'],
    plugins: { 'run-task-admission': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'run-task-admission/no-restricted-syntax': ['error',
        {
          selector: ":matches(TSAsExpression, TSTypeAssertion) > .typeAnnotation:matches([typeName.name=/^(TaskAdmission|RunApprovedAdmission)$/], [typeName.right.name=/^(TaskAdmission|RunApprovedAdmission)$/], [qualifier.name=/^(TaskAdmission|RunApprovedAdmission)$/])",
          message: '准入只在 electron/productionRun/runApprovedAdmission.ts 造：用 admitApprovedRequest（批过的那份请求的指纹），不许拿断言冒充。',
        },
        {
          selector: "CallExpression:matches([callee.name=/^(runTask|runTaskFn)$/], [callee.property.name=/^(runTask|runTaskFn)$/], [callee.property.value=/^(runTask|runTaskFn)$/]) > :matches(TSAsExpression, TSTypeAssertion, TSNonNullExpression).arguments:nth-child(2)",
          message: '准入只在 electron/productionRun/runApprovedAdmission.ts 造：runTask 的第二个参数不许用类型断言塞进去。',
        },
      ],
    },
  },
  // T-8 结构防错规则 + 原独立推送前语法门岗收口（存量入 eslint-suppressions.json 只减不增）
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'nomi-motion': {
        rules: {
          tokens: {
            meta: { type: 'problem', schema: [] },
            create(context) {
              const file = path.relative(import.meta.dirname, context.filename).split(path.sep).join('/')
              if (!isMotionSource(file)) return {}
              return {
                Program(node) {
                  for (const { line, token } of scanMotionTokens(file, context.sourceCode.text)) {
                    context.report({ node, loc: { line, column: 0 }, message: `${token} — use src/design/motion.ts` })
                  }
                },
              }
            },
          },
        },
      },
    },
    rules: { 'nomi-motion/tokens': 'error' },
  },
  {
    // B2-2（替代已退役的 check:llm-stream-owner）：全仓禁引已卸载的 ai / @ai-sdk/*，单次调模型只走 laneModelCall.mts。
    files: [
      'src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'electron/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'workers/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'scripts/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'tests/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
    ],
    ignores: [
      '**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      '**/*.node-test.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      '**/__tests__/**',
    ],
    plugins: { 'llm-sdk-ban': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'llm-sdk-ban/no-restricted-imports': ['error', {
        paths: [{ name: 'ai', message: LLM_SDK_BAN_MESSAGE }],
        patterns: [{ group: ['ai/*', '@ai-sdk/*'], message: LLM_SDK_BAN_MESSAGE }],
      }],
      'llm-sdk-ban/no-restricted-syntax': ['error', ...LLM_SDK_BAN_SELECTORS],
    },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', 'electron/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    ignores: [
      '**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      '**/*.node-test.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      '**/__tests__/**',
      ...LLM_STREAM_OWNER_FILES,
    ],
    plugins: { 'llm-stream-owner': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'llm-stream-owner/no-restricted-syntax': ['error', ...LLM_STREAM_OWNER_SELECTORS],
    },
  },
  {
    // B2-5（替代已退役的 check:adoption-bridge）：生成画布 / 时间轴 / 预览禁绕过 Proposal 直调 addTimelineClipAtFrame。
    files: [
      'src/workbench/generationCanvas/**/*.{ts,tsx,js,jsx}',
      'src/workbench/timeline/**/*.{ts,tsx,js,jsx}',
      'src/workbench/preview/**/*.{ts,tsx,js,jsx}',
    ],
    ignores: [
      '**/*.{test,spec}.{ts,tsx,js,jsx}',
      '**/__tests__/**',
      '**/adoption/**',
      ...ADOPTION_BRIDGE_EXEMPT_FILES,
    ],
    plugins: { 'adoption-bridge': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'adoption-bridge/no-restricted-syntax': ['error', ...ADOPTION_BRIDGE_SELECTORS],
    },
  },
  {
    // B2-6（替代已退役的 check:outbound-policy 规则 1 & 3）：禁出站 env 逃生口、锁死 isPrivateHost 唯一分类主人。
    files: [
      'electron/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'src/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'workers/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'scripts/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
    ],
    ignores: [
      ...GENERATION_BOUNDARY_TEST_FILES,
      '**/*.{test,spec}.{js,mjs,cjs}',
      '**/*.node-test.{ts,tsx,mts,cts,js,mjs,cjs}',
    ],
    plugins: { 'outbound-env-escape': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'outbound-env-escape/no-restricted-syntax': ['error', ...OUTBOUND_ENV_ESCAPE_SELECTORS],
    },
  },
  {
    files: [
      'electron/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'src/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'workers/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'scripts/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
    ],
    ignores: [
      ...GENERATION_BOUNDARY_TEST_FILES,
      '**/*.{test,spec}.{js,mjs,cjs}',
      '**/*.node-test.{ts,tsx,mts,cts,js,mjs,cjs}',
      ...PRIVATE_HOST_IMPORT_OWNERS,
    ],
    plugins: { 'outbound-private-host-owner': boundaryPlugin('no-restricted-imports', 'no-restricted-syntax') },
    rules: {
      'outbound-private-host-owner/no-restricted-imports': ['error', {
        patterns: [{ group: moduleSources('networkHostPolicy'), importNames: ['isPrivateHost'], message: PRIVATE_HOST_OWNER_MESSAGE }],
      }],
      'outbound-private-host-owner/no-restricted-syntax': [
        'error',
        ...dynamicModuleSelectors('networkHostPolicy', ['isPrivateHost'], PRIVATE_HOST_OWNER_MESSAGE),
        { selector: 'TSImportType[source.value=/networkHostPolicy(\\.[cm]?[jt]s)?$/]', message: PRIVATE_HOST_OWNER_MESSAGE },
      ],
    },
  },
  {
    // B2-6（替代已退役的 check:outbound-policy 规则 4）：生产代码禁通用失败文案兜底洗白。
    files: [
      'electron/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'src/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'workers/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
      'scripts/**/*.{ts,tsx,mts,cts,js,mjs,cjs}',
    ],
    ignores: [
      ...GENERATION_BOUNDARY_TEST_FILES,
      '**/*.{test,spec}.{js,mjs,cjs}',
      '**/*.node-test.{ts,tsx,mts,cts,js,mjs,cjs}',
      '**/i18n/**',
      '**/locales/**',
      '**/i18n.ts',
      '**/locales.ts',
    ],
    plugins: { 'outbound-error-laundering': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'outbound-error-laundering/no-restricted-syntax': ['error', ...OUTBOUND_ERROR_LAUNDERING_SELECTORS],
    },
  },
  {
    // B2-7（替代已退役的 check:e2e-launch）：tests / evals / scripts 禁止直接调用 electron.launch，只走 _launchApp.mjs。
    files: [
      'tests/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
      'evals/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
      'scripts/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
    ],
    ignores: [E2E_LAUNCH_OWNER],
    plugins: { 'e2e-launch': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'e2e-launch/no-restricted-syntax': ['error', ...E2E_LAUNCH_SELECTORS],
    },
  },
  {
    // B2-9（替代已退役的 check:batch-machines rogue-renderer-batch）：白名单外禁调 runGenerationNode()。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, ...RUN_GENERATION_NODE_HOMES],
    plugins: { 'batch-renderer-submit': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'batch-renderer-submit/no-restricted-syntax': ['error',
        { selector: "CallExpression[callee.name='runGenerationNode']", message: BATCH_RENDERER_SUBMIT_MESSAGE },
        { selector: "CallExpression > :matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression).callee:has(Identifier[name='runGenerationNode']):not(:has(MemberExpression))", message: BATCH_RENDERER_SUBMIT_MESSAGE },
      ],
    },
  },
  {
    // B2-9（替代已退役的 check:batch-machines rogue-durable-submit）：白名单外禁请求已退役 'production.generate-node'。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, ...PRODUCTION_GENERATE_NODE_HOMES],
    plugins: { 'batch-durable-submit': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'batch-durable-submit/no-restricted-syntax': ['error',
        { selector: "Literal[value='production.generate-node']", message: BATCH_DURABLE_SUBMIT_MESSAGE },
        { selector: "TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked='production.generate-node']", message: BATCH_DURABLE_SUBMIT_MESSAGE },
      ],
    },
  },
  {
    // Meta-Rules Wave A：生产源码升级 no-empty 为 error（零无注释空 catch {}），并阻断全部异步 try/await 空 catch 与空 Promise .catch(() => {})。
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, 'electron/**/tests/**', 'src/devlab/**', '**/*.d.ts'],
    plugins: { 'silent-empty-catch': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'no-empty': 'error',
      'silent-empty-catch/no-restricted-syntax': ['error', ...SILENT_EMPTY_CATCH_ASYNC_SELECTORS],
    },
  },
  {
    // Meta-Rules Wave A：设置 / 模型目录配置 / Agent 同意 / 遥测目录内全面禁止 CatchClause[body.body.length=0]（含同步、含带注释）。
    files: [...SILENT_EMPTY_CATCH_STRICT_FILES],
    ignores: [...GENERATION_BOUNDARY_TEST_FILES, '**/*.d.ts'],
    plugins: { 'silent-empty-catch-strict': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'silent-empty-catch-strict/no-restricted-syntax': ['error', ...SILENT_EMPTY_CATCH_STRICT_SELECTORS],
    },
  },
  {
    files: PRE_SEND_GUARD_FILES,
    plugins: { 'pre-send-reason': preSendReasonPlugin },
    rules: { 'pre-send-reason/no-restricted-syntax': ['error', { selector: ':matches(ThrowStatement, ReturnStatement) > NewExpression[callee.name="Error"]', message: PRE_SEND_REASON_MESSAGE }] },
  },
  {
    files: ['electron/agentLane/**/*.{ts,mts}', 'electron/shared/agentLane/**/*.ts'],
    ignores: ['**/*.test.{ts,mts}', 'electron/shared/agentLane/laneToolNextAction.ts'],
    plugins: { 'undo-key': undoKeyPlugin },
    rules: { 'undo-key/no-restricted-syntax': ['error', ...undoKeySelectors] },
  },
  {
    files: ['electron/**/*.{ts,mts}'],
    ignores: ['**/*.test.{ts,mts}'],
    plugins: { 'failure-code': failureCodePlugin },
    rules: { 'failure-code/no-restricted-syntax': ['error', { selector: 'CallExpression[callee.name="foreignFailureCode"] > Literal', message: '自己写的失败码直接写成字面量，让类型查它登记过、有中英两句话；foreignFailureCode 只收外面传来的值。' }] },
  },
  {
    files: ['**/*.stories.{js,jsx,mjs,cjs,tsx,mts,cts}'],
    rules: { 'no-restricted-syntax': ['error', { selector: 'Program', message: 'Use .stories.ts for Storybook examples.' }] },
  },
  {
    files: ['**/*.stories.ts'],
    rules: {
      'no-restricted-syntax': ['error',
        { selector: 'Program > :not(:matches(ImportDeclaration, VariableDeclaration, ExportDefaultDeclaration, ExportNamedDeclaration, TSTypeAliasDeclaration))', message: 'Story files only declare component metadata and exported args.' },
        { selector: "Program > VariableDeclaration > VariableDeclarator:not([id.name='meta'][init.expression.type='ObjectExpression']), ExportDefaultDeclaration:not([declaration.name='meta'])", message: 'Default-export a typed meta object with the existing component.' },
        { selector: "VariableDeclarator[id.name='meta'] > TSSatisfiesExpression > ObjectExpression > :not(Property[computed=false][key.name=/^(component|args)$/]), Property[key.name='component']:not([value.name=/^[A-Z]/])", message: 'Story metadata accepts the existing component and its args.' },
        { selector: "ExportNamedDeclaration > :not(VariableDeclaration), ExportNamedDeclaration[declaration=null], ExportNamedDeclaration > VariableDeclaration > VariableDeclarator:not([init.type='ObjectExpression']), ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ObjectExpression > :not(Property[computed=false][key.name='args'])", message: 'Export each example as an args object.' },
        { selector: "JSXElement, JSXFragment, :function, NewExpression, TaggedTemplateExpression, CallExpression:not([callee.name=/^(createElement|fn)$/]), CallExpression[callee.name='createElement']:not([arguments.0.name=/^[A-Z]/]), CallExpression[callee.name='fn'][arguments.length>0], Property[key.name='dangerouslySetInnerHTML'], Property[key.value='dangerouslySetInnerHTML']", message: 'Use existing React components in args. Do not create DOM tags or custom rendering.' },
      ],
      'no-restricted-imports': ['error', {
        paths: [{ name: 'react', allowImportNames: ['createElement'] }, { name: 'storybook/test', allowImportNames: ['fn'] }],
        patterns: [{
          regex: '^(?!(?:react|storybook/test|@storybook/react-vite)$|(?:[.][.]/)+src/)',
          message: 'Import existing components and assets from src for story args.',
        }],
      }],
    },
  },
  {
    // 第 2 类防复发（加载圈唯一门岗，已删 designBypassScan / check-icon-semantics 重复段）：
    // src/design/ 以外不许再写 animate-spin、animate-pulse、<progress>、IconLoader*；
    // 统一用 NomiLoadingMark / NomiSkeleton / DesignProgress。存量（等待别线合并的 3 个文件）记在 eslint-suppressions.json，只减不增。
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/design/**',
      'src/vendor/**',
      '**/*.test.{ts,tsx}',
      '**/*.spec.{ts,tsx}',
      '**/__tests__/**',
      '**/testkit/**',
      '**/*.testkit.{ts,tsx}',
      '**/*TestUtils*.{ts,tsx}',
      // 3D 导演台录制红灯（非骨架屏/加载态，一页根明确排除）
      'src/workbench/generationCanvas/nodes/director/panels/viewport/CameraPovHud.tsx',
    ],
    plugins: { 'design-loading-one-home': boundaryPlugin('no-restricted-syntax') },
    rules: {
      'design-loading-one-home/no-restricted-syntax': ['error',
        { selector: 'Literal[value=/(?:^|[\\s:])animate-spin(?:\\s|$)/]', message: 'src/design/ 以外不许手写 animate-spin，改用 src/design 的 NomiLoadingMark（或 WorkbenchButton loading）。' },
        { selector: 'TemplateElement[value.raw=/(?:^|[\\s:])animate-spin(?:\\s|$)/]', message: 'src/design/ 以外不许手写 animate-spin，改用 src/design 的 NomiLoadingMark（或 WorkbenchButton loading）。' },
        { selector: 'Literal[value=/(?:^|[\\s:])animate-pulse(?:\\s|$)/]', message: 'src/design/ 以外不许手写 animate-pulse，改用 src/design 的 NomiSkeleton（底层走 Mantine Skeleton，自动尊重减弱动态效果）。' },
        { selector: 'TemplateElement[value.raw=/(?:^|[\\s:])animate-pulse(?:\\s|$)/]', message: 'src/design/ 以外不许手写 animate-pulse，改用 src/design 的 NomiSkeleton（底层走 Mantine Skeleton，自动尊重减弱动态效果）。' },
        { selector: "JSXOpeningElement[name.name='progress']", message: 'src/design/ 以外不许手写原生 <progress>，改用 src/design 的 DesignProgress。' },
        { selector: 'ImportSpecifier[imported.name=/^IconLoader/]', message: 'src/design/ 以外不许引入 IconLoader*，加载圈统一用 src/design 的 NomiLoadingMark。' },
        { selector: 'JSXOpeningElement[name.name=/^IconLoader/]', message: 'src/design/ 以外不许渲染 <IconLoader*>，加载圈统一用 src/design 的 NomiLoadingMark。' },
      ],
    },
  },
  ...t8StructuralGuardBlocks,
  ...remoteTristateGuardBlocks,
  ...modelFactsSingleSourceBlocks,
  ...testWaitBlocks,
  ...w2FoldedGuardBlocks,
  ...oneHomeBlocks,
  prettier,
  {
    // B2-1（替代已退役的 check:mjs-parse）：拒绝 UTF-8 BOM（Node 遇 \uFEFF + #! 加载即 SyntaxError，ESLint 默认剥离 BOM，须显式开启，置于 prettier 之后防覆盖）。
    rules: { 'unicode-bom': ['error', 'never'] },
  },
)
