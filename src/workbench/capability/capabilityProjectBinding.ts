import i18n from '../../i18n'
import { PROJECT_NOT_OPEN_IN_WINDOW_CODE } from '../../../electron/shared/capabilityApplyReply'
import { HAND_OVER_SHOTS_OP } from '../../../electron/shared/contracts/canvasHandOver'

/**
 * MCP 能力路由的**项目身份**边界（单一定义处）。
 *
 * 背景（2026-09-06 根因，`docs/fixes/2026-09-06-mcp-lease-project-binding.root-cause.json`）：
 * 主进程在校验 project-session lease 之后，已经把 `lease.projectId` 放进发往渲染层的 payload
 * （`electron/capabilityCore/rpcServer.ts` 的 rendererPayload）。但渲染层这一族适配器把它丢了，
 * 转头去读「GUI 当前打开的项目」——于是外部宿主只能操作「人正好开着的那个项目」，它自己刚建的
 * 项目一律 `project_scope_required`，而且这句错误没有下一步。
 *
 * 规则只有一条，**默认拒**：主进程点名了一个项目，这扇窗口只办它自己正打开着的那个。开着别的项目不算，
 * **停在项目库、什么都没打开也不算**。拒绝点名两个项目、给出下一步；画布和剧本被拒之后由主进程接着办
 * （改走盘，或等打开 / 离开结束再判，见 electron/capabilityCore/projectOutsideAccess）。
 *
 * 2026-12-23 以前这里反过来：只有列出来的「实时面」在没打开项目时拒，其余默认放行，理由写的是「`document.write`
 * 不读当前项目，读的是 activeDocumentId，跟这次根因不同族」。这句不成立：没打开项目时 activeDocumentId 指着
 * 一篇不属于任何项目的空白稿，外部加的那一段写进它、回「已应用」，剧本里却没有
 * （docs/fixes/2026-12-23-outside-write-single-entrance.root-cause.json）。窗口里的数据永远属于「正打开的那个项目」，
 * 新加一个操作不用记得登记就是安全的；要放行的写进下面两份名单，各写一句为什么。
 */

/** 不看窗口开着哪个项目：底下按 projectId 去别处取数，或只是弹一张自己带着项目名的确认卡。 */
const ANY_PROJECT_OPS: ReadonlySet<string> = new Set([
  'asset.read', // 素材库在主进程，按 projectId 取
  'export.read', // 导出作业登记在主进程，按 projectId 取
  'spend.confirm', // 花钱确认：停在项目库也必须弹得出来，钱批给哪个项目由主进程的凭据定
  'generation.gate.withdraw', // 原确认可能还在项目库的排队列表中
  'generation.gate.confirm', // 同上，卡上带着项目名
  'plan.confirm', // 落方案前的确认：不是打开的那个项目就在卡上标出来
  'provider.remove.confirm', // 连接与模型属于整个应用，不属于某个项目
])

/** 什么项目都没打开时照办；开着**别的**项目时仍然拒，免得读到或写进那一个。 */
const NO_PROJECT_OPEN_OPS: ReadonlySet<string> = new Set([
  'production.plan-directions', // 只拿简报去拟方向，结果交回主进程写进 Run，不碰窗口里的项目
  'production.plan-script', // 同上，拟脚本
  'production.revise-script', // 同上，改脚本
  'production.revise-storyboard', // 同上，改分镜
  'production.verify-shots', // 自己答「没有可看的镜头，跳过」；抛错会让已经生成好的整单停成「需要处理」
  'production.materialize-shots', // 自己等项目接手，接手的不是它就不落
  HAND_OVER_SHOTS_OP, // 自己答「项目没打开，一镜都没交」，主进程据此退回没花的钱
  'director.preview-blocks', // 自己答挡没挡住；认不得的回答在主进程按挡处理
  'storyboard.has-design',
  'storyboard.upsert-design',
  'storyboard.patch-design',
  'storyboard.extend-design', // 四个分镜设计操作各自核对来源文稿，今天的行为没有核完，先不动
])

/** 这扇窗口现在能不能替这个项目办这件事；不能就抛点名的拒绝。没点名项目的操作不归这里管。 */
export function assertWindowServesProject(op: string, leaseProjectId: string, openProjectId: string | null): void {
  if (!leaseProjectId || leaseProjectId === openProjectId || ANY_PROJECT_OPS.has(op)) return
  if (!openProjectId && NO_PROJECT_OPEN_OPS.has(op)) return
  throw capabilityProjectBindingError(leaseProjectId, openProjectId)
}

/** 点名 lease 绑的项目、现在打开的项目和下一步——不是裸 `project_scope_required`。 */
export function capabilityProjectBindingError(leaseProjectId: string, openProjectId: string | null): Error {
  const error = new Error(i18n.t('runtime.capability.projectBindingMismatch', {
    leaseProject: leaseProjectId,
    openProject: openProjectId || i18n.t('runtime.capability.noProjectOpen'),
  })) as Error & { code?: string }
  error.code = PROJECT_NOT_OPEN_IN_WINDOW_CODE
  return error
}

/**
 * 项目身份的唯一解析处：只认**显式**项目——MCP 路是已校验的 lease，应用内 Surface 端口是
 * coordinator 按已验证 binding 下发的 projectId。没有「回退到 GUI 当前项目」这一支：
 * 需要当前项目的调用者必须在动作起点经 withProjectAction 签发，再把它显式传进来。
 */
export function requireCapabilityProjectId(explicitProjectId: unknown, missingProjectMessage: string): string {
  const projectId = typeof explicitProjectId === 'string' ? explicitProjectId.trim() : ''
  if (!projectId) throw new Error(missingProjectMessage)
  return projectId
}
