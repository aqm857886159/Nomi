// 能力核 · headless host（见 docs/plan/2026-06-20-capability-core-headless-exposure.md §S5）。
//
// 「Nomi 关着」时的执行体：一个**无窗口的 Electron 进程**（不是纯 node——生成链路要 safeStorage 解密
// vendor key、app.getPath 取数据根，纯 node 够不着）。CLI 探测到 app 没开 → spawn `electron host.js`，
// 经 stdin/argv 收一条命令，调能力核（B 模式直写 project.json），把结果打到 stdout(JSON) 后退出。
//
// 关键：host **不取单实例锁**（它是 worker 不是 app），也不开窗、不起 RPC、不写实例广告——它是一次性
// 短命进程。app 关着时它就是工程文件的唯一写者（安全）；app 开着时 CLI 走 RPC 不会 spawn 它（无并发写）。
import path from 'node:path'
import { app, session } from 'electron'

import { dispatch } from './dispatcher'
import { createProjectGateway } from './gateway'
import { ensureBuiltinModelSeeds } from '../catalog/catalogStore'
import { logWarn } from '../logging/logger'
import { runTask, fetchTaskResult } from '../runtime'
import { verifyToken } from './security'
import { installIntegrationSessionRuntime } from '../integrationCertification/integrationSessionRuntimeInstall'
import { applySystemProxy } from '../systemProxy'
import { readProxyPrefs } from '../proxySettings'
import { getProductionRunService } from '../productionRun/productionRunRuntime'
import { rpcErrorWirePayload } from './mcpRpcError'
import { assertLocalBearerProjectSessionRoute } from './localProjectSessionTransportPolicy'
import { createHeadlessCanvasReadExecutionRuntime, resolveProductionCanvasReadProjectIdentity } from './canvasReadExecutionRuntime'
import { createInternalCanvasReadTransportAdapter } from './canvasReadTransportAdapters'
import { createInternalCanvasReadVerifiedInvocationFactory } from './verifiedCapabilityInvocation'
import { canvasReadRpcError } from './canvasReadPublicError'

const productionRuns = getProductionRunService()

// 身份对齐（解密 vendor key 的前提）：CLI 用 `electron host.js` spawn 时 getName 默认 "Electron"，与主 app
// 加密 safeStorage key 时的身份不符 → 解不开 key（真机实测「API key missing」根因）。spawner 经 NOMI_APP_NAME
// 传入主 app 身份（= package.json name），setName 对齐 keychain + 默认 userData 才能读到真 catalog 并解密。
// 必须在 app ready 前调。生产（host 在打包 app 内、getName 已是产品名）spawner 不传此 env → 不覆盖。
// setName 只对齐 keychain 身份（safeStorage 解密）；userData 路径却**不一定**跟着改——实测 dev host
// 偶发 userData 仍解析到 "Electron"（getPath 缓存 / setName 时机），导致读到空目录 → 项目/目录/密钥全
// 「不存在」（接入测试踩到的 headless 偶发坑）。故显式 setPath 钉死 userData=<appData>/<name>，与主 app
// 同源、确定不漂。getPath('appData') 在 ready 前可用，setPath 在 ready 前调生效。
if (process.env.NOMI_APP_NAME) {
  app.setName(process.env.NOMI_APP_NAME)
  try {
    app.setPath('userData', path.join(app.getPath('appData'), process.env.NOMI_APP_NAME))
  } catch {
    /* setPath 失败 → 退回 setName 默认行为 */
  }
}

type HostCommand = { token?: string; method?: string; params?: Record<string, unknown> }

function readCommandFromArgv(): HostCommand {
  // electron host.js --cmd '<json>'
  const flagIndex = process.argv.indexOf('--cmd')
  if (flagIndex >= 0 && process.argv[flagIndex + 1]) {
    try {
      return JSON.parse(process.argv[flagIndex + 1]) as HostCommand
    } catch {
      return {}
    }
  }
  return {}
}

function emit(payload: unknown): void {
  process.stdout.write(JSON.stringify(payload))
}

async function run(): Promise<number> {
  // 一次性 host 也要自己装接入会话服务：dispatch 的 integration.* 全经过它，
  // 而 GUI 的 registerIpc 在这个进程里根本不跑（根因合同 2026-09-11-comfyui-certification-wiring）。
  installIntegrationSessionRuntime()
  const command = readCommandFromArgv()
  // 即便本机直连，host 仍要求 token——外部进程想驱动它必须证明拿到了用户机器上的 token（S6）。
  if (!verifyToken(command.token)) {
    emit({ ok: false, error: '鉴权失败：token 无效' })
    return 1
  }
  const method = String(command.method || '')
  const params = command.params && typeof command.params === 'object' ? command.params : {}
  try {
    const canvasReadExecutionRuntime = createHeadlessCanvasReadExecutionRuntime()
    const adapter = createInternalCanvasReadTransportAdapter({
      factory: createInternalCanvasReadVerifiedInvocationFactory({
        verifyBearer: (bearer) => verifyToken(bearer),
        resolveProjectIdentity: resolveProductionCanvasReadProjectIdentity,
      }),
      executor: canvasReadExecutionRuntime.executor,
    })
    const routed = await adapter.tryExecute(method, {
        bearer: String(command.token || ''),
        requestBody: params,
      })
    if (routed.handled) {
      emit({ ok: true, result: routed.result })
      return 0
    }
  } catch (error) {
    emit({ ok: false, error: rpcErrorWirePayload(canvasReadRpcError(error)) })
    return 1
  }
  // The one-shot host has only a local bearer. It cannot invent an MCP
  // principal/session or accept a bare projectId for project-session routes.
  assertLocalBearerProjectSessionRoute(method)
  // 这个进程没有窗口：登记永远是空的，网关每次都走盘。
  try {
    const result = await dispatch(method, params, {
      runTask,
      fetchTaskResult,
      makeGateway: (projectId) => createProjectGateway(projectId),
      productionRuns,
      // 裸令牌到不了 canvas.write（上面那道 assert 已拒），这个进程也没有生成装配。
      admitCanvasNodes: null,
      origin: { host: 'external' },
    })
    emit({ ok: true, result })
    return 0
  } catch (error) {
    emit({ ok: false, error: rpcErrorWirePayload(error) })
    return 1
  }
}

app.whenReady().then(async () => {
  let code = 1
  try {
    // 与 GUI 共用持久化偏好；公共请求等已确认路由，本机/私网不依赖公共代理就绪。
    try {
      await applySystemProxy(session.defaultSession, readProxyPrefs())
    } catch (error) {
      /* 初始化失败不退出 host；appFetch 阻止未经确认的公共请求，不隐式直连。 */
      logWarn('proxy', 'headless-host-proxy-init-failed', undefined, error)
    }
    // 内置种子对账（与主 app 启动 main.ts 同一步）：headless 此前从不调它 → 代码改了 curated mapping 后只有
    // 开过 GUI 才同步，纯 MCP/CLI 用户跑旧目录。幂等：无变化不写盘、atomic 写。userData 由顶部 setPath 钉死同源。
    try {
      ensureBuiltinModelSeeds()
    } catch (error) {
      process.stderr.write(`seed reconcile failed: ${error instanceof Error ? error.message : String(error)}\n`)
    }
    code = await run()
  } catch (error) {
    emit({ ok: false, error: rpcErrorWirePayload(error) })
  } finally {
    // ESLint exemption (eslint.config.mjs directQuitExemptionFiles): this is a separate one-shot
    // Electron entry. main.ts never runs here, so the GUI quit owner is never installed; the
    // dispatch above already settled, and this finally block is the whole process lifecycle.
    app.exit(code)
  }
})
