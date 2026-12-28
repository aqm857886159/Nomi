import { issuesFromToolError, type ToolInputIssue } from './agentLane/toolInputIssues'

/**
 * 窗口替主进程办一件事的结果（窗口 → preload → rendererBridge）。
 *
 * 办没办成是**数据**，不是抛出来的错：窗口和 preload 之间隔着 contextBridge，跨过去的 Error 只剩一句 message，
 * 错误码会丢（Electron 文档 context-bridge「Error」一行）。所以码在窗口这一侧就认完，过桥的只有普通字段。
 */
export type CapabilityApplyOutcome =
  | Readonly<{ ok: true; result: unknown }>
  /** `projectNotOpen`：要改的项目此刻没在窗口里打开，窗口一个字都没动。主进程据此换一条路写，不去认文案。 */
  /** `rejected`：窗口拒收了哪几格、每一格能选哪几个。外部助手只读得到过了桥的，漏了它就只剩一句「参数不合法」。 */
  | Readonly<{ ok: false; error: string; projectNotOpen?: true; rejected?: readonly ToolInputIssue[] }>

// 只有点了明确的否定按钮才是 declined。未显示、关窗、修改、撤回都不替人下决定。
export type GateDismissal = 'unshown' | 'withdrawn' | 'closed' | 'modify' | 'declined'

export function gateDismissal(value: unknown): GateDismissal | undefined {
  if (value === 'unshown' || value === 'withdrawn' || value === 'closed' || value === 'modify' || value === 'declined') return value
  return undefined
}

export type CapabilityApplyReply = Readonly<{ id?: number }> & (
  | CapabilityApplyOutcome
  /** 界面没有挂好处理器：没执行。 */
  | Readonly<{ ok: false; unavailable: true }>
)

/** 窗口拒绝「不是我打开的那个项目」时，错误上带的码。只在窗口这一侧有效。 */
export const PROJECT_NOT_OPEN_IN_WINDOW_CODE = 'project_binding_mismatch'

/** 在窗口这一侧把一次办理收成能过桥的结果。 */
export async function settleCapabilityApply(run: () => unknown): Promise<CapabilityApplyOutcome> {
  try {
    return { ok: true, result: await run() }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
    const rejected = code === 'capability_input_invalid' ? issuesFromToolError(error) : []
    return {
      ok: false, error: message,
      ...(code === PROJECT_NOT_OPEN_IN_WINDOW_CODE ? { projectNotOpen: true as const } : {}),
      ...(rejected.length ? { rejected } : {}),
    }
  }
}
