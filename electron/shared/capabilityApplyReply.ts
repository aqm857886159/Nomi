/** 主进程交给窗口做的一件事，窗口回的那一条（preload → rendererBridge）。 */
export type CapabilityApplyReply = Readonly<{
  id?: number
  ok?: boolean
  /** 界面没有挂好处理器：没执行。 */
  unavailable?: boolean
  /** 要改的项目此刻没在窗口里打开：没执行，窗口一个字都没动。主进程据此换一条路写，不去认文案。 */
  projectNotOpen?: boolean
  result?: unknown
  error?: string
}>

/** 窗口拒绝「不是我打开的那个项目」时，错误上带的码。 */
export const PROJECT_NOT_OPEN_IN_WINDOW_CODE = 'project_binding_mismatch'

export function capabilityApplyFailure(error: unknown): Pick<CapabilityApplyReply, 'error' | 'projectNotOpen'> {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(code === PROJECT_NOT_OPEN_IN_WINDOW_CODE ? { projectNotOpen: true } : {}),
  }
}
