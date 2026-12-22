// runTask / runWorkbenchTaskByVendor 的全量入口，由 door-map 计数。
// 每扇门都要有实际准入来源。Run 批准与旧令牌互斥，视频两条调用仍共用 deconstructSpend。
// run-task-grant 的单调用约束已迁至 TaskRequest 类型和 ESLint，IPC 直调另由 task-run-bridge 拦截。

/**
 * @typedef {{ kind: string, path: string, symbol: string }} SpendTokenDoor door-map 数出来的一扇门。
 * @typedef {{
 *   door: string, role: string, why: string,
 *   test?: string, mintIn?: string, gap?: string, owner?: string,
 * }} SpendTokenDoorRow 登记表的一行；各角色要写哪些字段见 judgeSpendTokenDoors。
 */

/** 能发出一次付费调用的门（door-map 的目标符号）。 */
export const SPEND_TOKEN_DOOR_SYMBOLS = ['runTask', 'runWorkbenchTaskByVendor']
/** 铸令牌的门：同一文件里有它的写门，才算「这一路自己铸了令牌」。 */
export const MINT_SYMBOLS = ['mintSpendGrant', 'confirmSpendAndMintGrant']
export const SPEND_TOKEN_DOOR_ROLES = ['mints', 'run-approved', 'free-local', 'test-utility', 'known-gap']

const TRY_MODEL = 'write|electron/capabilityCore/modelOnboarding/tryModel.ts|runTask'
const CERTIFICATION = 'write|electron/integrationCertification/integrationSession.ts|runTask'
const BROWSER_EXTRACTION = 'write|electron/browser/prompt/browserPromptExtractionRun.ts|runTask'

/**
 * 一扇门一行，身份 = door-map 的 `kind|path|symbol`（不带行号）。
 * 这是概念 spend.pending-identity 的例外账的结构化形状（到期日在该概念的 exception_deadlines）：新增一行要协调会话批准。
 * @type {ReadonlyArray<SpendTokenDoorRow>}
 */
export const SPEND_TOKEN_DOORS = [
  { door: BROWSER_EXTRACTION, role: 'run-approved', test: 'electron/browser/prompt/browserPromptExtraction.ipc.integration.test.ts',
    why: '每张图用独立 Run，真实来源、图和模型随待批出价展示，永远问人。' },
  { door: TRY_MODEL, role: 'run-approved', test: 'electron/capabilityCore/modelOnboarding/tryModelIntent.matrix.test.ts',
    why: '本次尝试的 Run 批准后发一次。全自动只可代答非显式新单且上单结果确定的试跑。' },
  { door: CERTIFICATION, role: 'run-approved', test: 'electron/integrationCertification/runtimeComfyReconcile.test.ts',
    why: '认证沿用 ComfyUI 预留的 Run 号和价目主人的 local 判定，不按主机地址另问。' },
  { door: 'write|electron/video/deconstructVideo.ts|runTask', role: 'mints', mintIn: 'electron/video/deconstructSpend.ts',
    test: 'electron/video/deconstructSpend.test.ts',
    why: '视频拆解：开跑前在 deconstructSpend.ts 问人、铸一颗覆盖整批的令牌，逐镜带着发（例外 ③）；整条链的整机演练仍是缺口（文本矩阵 #6）。' },
  { door: 'write|electron/video/understanding.ts|runTask', role: 'mints', mintIn: 'electron/video/deconstructSpend.ts',
    test: 'electron/video/deconstructSpend.test.ts',
    why: '视频语音转写唯一主人（Slice 2B，复用 deconstructSpend.ts 问人与铸令牌）。' },

  // ── 把真 runTask 递下去，最后落到上面某一行 ──
  { door: 'read|electron/browser/prompt/browserPromptExtractionRun.ts|runTask', role: 'run-approved',
    why: 'IPC 那一端把懒加载的 runtime.runTask 交给同文件的提取函数。' },
  { door: 'read|electron/capabilityCore/appIntegration.ts|runTask', role: 'run-approved', why: '能力核装配：把 runTask 递给工具调度。' },
  { door: 'read|electron/capabilityCore/dispatcher.ts|runTask', role: 'run-approved', why: '工具调度把 runTask 递给模型接入工具。' },
  { door: 'read|electron/capabilityCore/host.ts|runTask', role: 'run-approved', why: '能力核宿主持有 runTask 并往下递。' },
  { door: 'read|electron/capabilityCore/mcpStdioServer.ts|runTask', role: 'run-approved', why: 'MCP stdio 服务装配时递 runTask。' },
  { door: 'read|electron/capabilityCore/modelOnboarding/dispatch.ts|runTask', role: 'run-approved', why: '模型接入工具分派到试跑。' },
  { door: 'read|electron/capabilityCore/rpcServer.ts|runTask', role: 'run-approved', why: 'RPC 服务装配时递 runTask。' },
  { door: 'write|electron/main.ts|runTask', role: 'run-approved', why: '启动能力核时传递试跑 Run 的准入和幂等键。' },
  { door: 'read|electron/integrationCertification/integrationSession.ts|runTask', role: 'run-approved', why: '认证服务从注入里取出 runTask。' },
  { door: 'write|electron/integrationCertification/integrationSessionRuntimeInstall.ts|runTask', role: 'run-approved',
    why: '把批准准入与幂等键一起传给认证运行时。' },

  // ── 不核令牌的：批准住在 Run 的门上 / 本地 ComfyUI 不花钱 ──
  { door: 'write|electron/capabilityCore/canvasTransportProvider.ts|runTask', role: 'run-approved',
    why: '画布单镜 Run 的传输：RUN_APPROVED_ADMISSION，批准住在单镜 Run 的门上（主进程手势收据）。' },
  { door: 'write|electron/tasks/comfyCandidateTest.ts|runTask', role: 'free-local',
    why: 'ComfyUI 候选试跑沿用 local 报价。新手页的工作流试生成走这条（nomi:tasks:comfy-candidate-test），不经 nomi:tasks:run。' },

  // ── 渲染层经 nomi:tasks:run 的门：没有调用方带令牌，所以只有本地 ComfyUI 能真跑起来 ──
  // 生产渲染层没有铸令牌接口，给 nomi:tasks:run 的请求不带 grantId。
  // 付费种类过不了主进程的闸：electron/tasks/taskSpend.ts 的 consumeTaskSpend 只对 ComfyUI 放行，其余走
  // assertAndConsumeQuotedSpend，没有令牌直接抛 SpendNotAuthorizedError（electron/spendGrant.ts），走不到「问人」那一步。
  { door: 'write|electron/tasks/taskIpcHandlers.ts|runTask', role: 'free-local',
    why: 'nomi:tasks:run 的主进程那一端：只转发渲染层的 payload，不铸令牌。渲染层没有任何调用方给它带令牌，所以付费种类在 electron/spendGrant.ts 被拒（SpendNotAuthorizedError），只有本地 ComfyUI（electron/tasks/taskSpend.ts 放行）能真跑起来。' },
  { door: 'write|src/workbench/generationCanvas/runner/catalogTaskActions.ts|runTask', role: 'free-local',
    why: '画布节点 runner 的局部函数（不是 runtime 的 runTask）：Run 路走 canvasRunSubmitter，非 Run 路落到 runWorkbenchTaskByVendor（nomi:tasks:run），那条路上没有人带令牌：付费种类在 electron/spendGrant.ts 被拒，本地 ComfyUI 放行。' },
  { door: 'read|src/workbench/generationCanvas/runner/catalogTaskActions.ts|runTask', role: 'free-local', why: '同上，选哪个提交函数的那一行。' },
  { door: 'read|src/workbench/generationCanvas/runner/catalogTaskActions.ts|runWorkbenchTaskByVendor', role: 'free-local',
    why: '画布非 Run 路，经 nomi:tasks:run：渲染层没有调用方带令牌，付费种类在 electron/spendGrant.ts 被拒（SpendNotAuthorizedError），本地 ComfyUI 放行。runWorkbenchTaskByVendor 只剩这一扇门；渲染层直调 desktop.tasks.run 由 eslint.config.mjs 的 task-run-bridge 规则拦。' },

  // ── 测试工具 ──
  { door: 'write|electron/parity/generationParityTestUtils.ts|runTask', role: 'test-utility', why: '对等矩阵的测试工具，自己铸令牌、不进产品路径。' },
  { door: 'read|electron/capabilityCore/externalAgentGateTestUtils.ts|runTask', role: 'test-utility', why: '外部 Agent 过门测试的装配工具：照宿主把 runTask 递给工具调度，测试只走到门回确认，不铸令牌、不进产品路径。' },
]

/** @param {SpendTokenDoor} door */
export function spendTokenDoorIdentity(door) {
  return `${door.kind}|${door.path}|${door.symbol}`
}

const pathOf = (identity) => String(identity).split('|')[1] ?? ''
const text = (value) => typeof value === 'string' && value.trim().length > 0

/**
 * 纯判定：`doors` = door-map 数出来的 runTask / runWorkbenchTaskByVendor 门，`mintDoors` = 铸令牌符号的门，
 * `exists(path)` = 仓库里有没有这个文件。返回 findings（空数组 = 全部登记、全部配对）。
 * @param {{ doors: SpendTokenDoor[], mintDoors: SpendTokenDoor[], table?: ReadonlyArray<SpendTokenDoorRow>, exists?: (path: string) => boolean }} input
 * @returns {Array<{ kind: string, door: string, message: string }>}
 */
export function judgeSpendTokenDoors({ doors, mintDoors, table = SPEND_TOKEN_DOORS, exists = () => true }) {
  const findings = []
  const live = new Set(doors.map(spendTokenDoorIdentity))
  const minting = new Set(mintDoors.filter((door) => door.kind === 'write' && MINT_SYMBOLS.includes(door.symbol)).map((door) => door.path))
  const rows = new Map()
  for (const row of table) {
    if (rows.has(row.door)) findings.push({ kind: 'invalid-row', door: row.door, message: '同一扇门登记了两行' })
    rows.set(row.door, row)
  }
  for (const identity of live) {
    if (!rows.has(identity)) findings.push({ kind: 'unregistered', door: identity, message: '令牌路上多了一扇付费门，表里没说令牌从哪来' })
  }
  for (const row of table) {
    if (!live.has(row.door)) findings.push({ kind: 'stale', door: row.door, message: '表里登记的门在代码里已经没了（删掉这一行）' })
    if (!SPEND_TOKEN_DOOR_ROLES.includes(row.role)) {
      findings.push({ kind: 'invalid-row', door: row.door, message: `不认识的角色：${row.role}` })
      continue
    }
    if (!text(row.why)) findings.push({ kind: 'invalid-row', door: row.door, message: '每一行都要写 why' })
    if (row.role === 'mints') {
      const mintIn = text(row.mintIn) ? row.mintIn : pathOf(row.door)
      if (!minting.has(mintIn)) findings.push({ kind: 'mints-without-mint', door: row.door, message: `${mintIn} 里没有铸令牌的写门（${MINT_SYMBOLS.join(' / ')}）` })
      if (!text(row.test) || !/\.test\.[cm]?[jt]sx?$/.test(row.test) || !exists(row.test)) {
        findings.push({ kind: 'invalid-row', door: row.door, message: `mints 行必须点名一份存在的真入口测试：${row.test ?? '（没写）'}` })
      }
    }
    if (row.role === 'run-approved' && minting.has(pathOf(row.door))) {
      findings.push({ kind: 'dual-admission', door: row.door, message: 'Run 批准口不得再铸令牌' })
    }
    if (row.role === 'run-approved' && row.test && !exists(row.test)) {
      findings.push({ kind: 'invalid-row', door: row.door, message: 'Run 准入测试不存在' })
    }
    if (row.role === 'known-gap' && (!text(row.gap) || !text(row.owner))) {
      findings.push({ kind: 'invalid-row', door: row.door, message: 'known-gap 行必须写缺什么（gap）、谁跟（owner）' })
    }
  }
  // Also catch a mint hidden behind a helper which never calls runTask itself.
  const sources = new Set(['electron/spendConfirmGrant.ts'])
  for (const row of table) {
    if (row.role === 'mints') sources.add(row.mintIn ?? pathOf(row.door))
    if (row.role === 'test-utility' || row.role === 'run-approved') sources.add(pathOf(row.door))
  }
  for (const path of minting) {
    if (!sources.has(path)) findings.push({ kind: 'unregistered-mint', door: path, message: '未登记的铸令牌入口' })
  }
  return findings
}
