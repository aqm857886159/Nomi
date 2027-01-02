import { randomUUID } from 'node:crypto'
import { getDesktopLocale } from '../desktopLocale'
import { uiActionLabel } from '../shared/contracts/uiActionLabels'
import { areaEditSchema, type AreaEdit, type AreaEditRefusal, type AreaEditReply } from '../shared/agentCapabilities/areaEdit'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import { GENERATE_USER_DECISION_KEY, WROTE_INSTEAD_OF_DECIDING, type GenerateUserDecision } from '../shared/agentLane/generateUserDecision'
import { laneNextAction, type LaneToolNextAction } from '../shared/agentLane/laneToolNextAction'
import { LaneDomainFailure, toolArgumentsRejected } from '../shared/agentLane/laneToolContract'
import type { OpenLaneOptions } from './laneRuntimePort'

/**
 * 助手替创作者「改一块」：和他自己在图上框一块走的是同一条路——窗口里的画布主人冻住那一版、画圈图、问价、问他、发。
 * 主进程这半只做三件事：把话递过去、替这一次等他回答、把他真实的决定说给模型。
 */
export interface AreaEditPort {
  ask(requestId: string, area: AreaEdit): Promise<AreaEditReply>
  /** 收回这一问（幂等）：他改口了、停下了。已经发出去的收不回，以 `ask` 的答复为准。 */
  withdraw(requestId: string): Promise<unknown>
}

type AskingHost = NonNullable<Parameters<NonNullable<OpenLaneOptions['toolLifecycle']>['approved']>[2]>

/** 改哪张、发出去没有：回执只认这一格，不从别处猜。 */
export type AreaEditOutcome = Readonly<{ nodeId: string; sent: boolean }>

type GenerateArguments = { operationId?: unknown; shotIds?: readonly unknown[]; change?: unknown; anotherTake?: unknown }

export function areaEditOf(args: unknown): AreaEdit | undefined {
  const { operationId, shotIds, change } = (args ?? {}) as GenerateArguments
  if (operationId || !Array.isArray(shotIds) || shotIds.length !== 1 || change === undefined) return undefined
  const parsed = areaEditSchema.safeParse({ nodeId: shotIds[0], change })
  return parsed.success ? parsed.data : undefined
}

/** `generate` 只有两种用法：生成一份草稿（或画布上的镜头卡），或改一张图上他框好的一块。两个都给、都不给都不知道该花哪一笔。 */
export function requireOneGenerateTarget(args: unknown): void {
  const { operationId, shotIds, change, anotherTake } = (args ?? {}) as GenerateArguments
  const hasChange = change !== undefined && change !== null
  if (anotherTake && (hasChange || !shotIds?.length)) {
    throw new LaneDomainFailure(toolArgumentsRejected('generate', [
      hasChange ? { path: 'anotherTake', kind: 'invalid', expected: 'either change (edit one area he boxed) or anotherTake (redo the whole shot), never both' }
        : { path: 'shotIds', kind: 'missing', expected: 'with anotherTake: the ids of the shots he asked to redo' },
    ]))
  }
  if (hasChange) {
    if (operationId) {
      throw new LaneDomainFailure(toolArgumentsRejected('generate', [
        { path: 'change', kind: 'invalid', expected: 'either operationId (generate drafted shots) or change with one card id in shotIds (edit one area he boxed), never both' },
      ]))
    }
    if (Array.isArray(shotIds) && shotIds.length === 1) return
    throw new LaneDomainFailure(toolArgumentsRejected('generate', [
      { path: 'shotIds', kind: Array.isArray(shotIds) && shotIds.length ? 'invalid' : 'missing', expected: 'with change: exactly one card id from look_at_canvas, the picture to edit' },
    ]))
  }
  const hasShots = Boolean(operationId) || (Array.isArray(shotIds) && shotIds.length > 0)
  if (hasShots) return
  throw new LaneDomainFailure(toolArgumentsRejected('generate', [
    { path: 'operationId', kind: 'missing', expected: 'either operationId / shotIds (generate drafted shots or canvas cards) or change with one card id in shotIds (edit one area he boxed)' },
  ]))
}

function refusalMessage(reason: AreaEditRefusal): string {
  if (reason === 'no-box') {
    const button = uiActionLabel('regionEditSend', getDesktopLocale())
    return `He has not boxed an area on that picture. The one-area editor is now open on it. Ask him to check the edit text, drag a box over the part to change and click "${button}" there; call this again only if he asks you to.`
  }
  return STATIC_REFUSALS[reason]
}

const STATIC_REFUSALS: Readonly<Record<Exclude<AreaEditRefusal, 'no-box'>, string>> = {
  'no-node': 'No card with that id is on the canvas. Read the canvas again and use the id it shows now.',
  'no-picture': 'That card has no finished picture yet, so there is no area to edit. Generate the picture first, or pick a card that has one.',
  'no-model': 'None of the image models he has connected can edit one area. Tell him which model he could add; do not regenerate the whole picture unless he asks for that.',
  'too-large': 'That picture has too many pixels for the models that can edit one area. Tell him to crop it smaller first.',
  'too-small': 'That picture has too few pixels for the models that can edit one area. Tell him; do not regenerate the whole picture unless he asks for that.',
  busy: 'That card is still generating, or he is already being asked about another edit on it. Wait for that to finish, then ask again if he still wants the change.',
}

const notStarted = (message: string): RuntimeToolDecision => ({ ok: false, code: 'generation_not_started', message })

/** 全部等待都在这里（`before_tool`，不计工具超时），与付费卡那条路同一个闸。 */
export async function decideAreaEdit(
  area: AreaEdit, host: AskingHost, port: AreaEditPort, onRedirected: (said: string) => void,
): Promise<RuntimeToolDecision> {
  if (!host.canAskUser) {
    return { ok: false, code: 'generation_approval_unavailable', message: 'This session has no window where the user could approve the spend, so nothing was generated.' }
  }
  const requestId = `area-${randomUUID()}`
  const asked = port.ask(requestId, area).then((reply) => reply, () => undefined)
  const wait = host.waitForUser()
  void asked.then(() => { wait.settle({ kind: 'card-closed' }) })
  const outcome = await wait.outcome
  const decided = (userDecision: GenerateUserDecision, sent: boolean): RuntimeToolDecision => ({ ok: true, result: {
    areaEdit: { nodeId: area.nodeId, sent } satisfies AreaEditOutcome, [GENERATE_USER_DECISION_KEY]: userDecision,
  } })
  if (outcome.kind === 'cancelled') {
    // 停下 / 关窗：不等收回做完就把钩子还给 pi（同付费卡那条路）。
    void port.withdraw(requestId).catch(() => undefined)
    return { ok: false, code: 'generation_cancelled', message: 'generation_cancelled', denied: true }
  }
  if (outcome.kind === 'redirected') {
    onRedirected(outcome.text)
    await port.withdraw(requestId).catch(() => undefined)
  }
  const reply = await asked
  const sent = reply?.status === 'decided' && reply.decision === 'started'
  if (outcome.kind === 'redirected') return decided({ outcome: 'redirected' }, sent)
  if (!reply) return notStarted('Nomi\'s window closed or reloaded before he answered.')
  if (reply.status === 'refused') return notStarted(refusalMessage(reply.reason))
  if (sent) return decided({ outcome: 'approved' }, true)
  if (reply.decision === 'declined') return decided({ outcome: 'declined' }, false)
  return notStarted('The edit did not go out: that picture changed first, or the request could not be sent. Nothing was generated. Read the canvas again, then ask again if he still wants the change.')
}

/** 回执：这一次没有草稿、没有镜头，不许讲付费卡那套「草稿还在、用 update_shots 改」。 */
export function areaEditReceipt(result: unknown, decision: GenerateUserDecision | undefined): LaneToolNextAction | undefined {
  const edit = (result as { areaEdit?: AreaEditOutcome } | null)?.areaEdit
  if (!edit || !decision) return undefined
  const running = 'The edit was sent and is being charged. The new version will appear on the same card by itself, the old one stays and he can switch back. Do not call generate again for it and do not tell him to go and check.'
  const nothingSent = 'Nothing was sent and nothing was spent. The picture is unchanged; the box and the sentence stay on it.'
  if (decision.outcome === 'redirected') {
    return laneNextAction({ kind: edit.sent ? 'job_running' : 'none', outcome: edit.sent ? 'started' : 'not_started',
      userSees: `${WROTE_INSTEAD_OF_DECIDING} ${edit.sent ? running : nothingSent}` })
  }
  if (decision.outcome === 'approved') return laneNextAction({ kind: 'job_running', outcome: 'started', userSees: `The user approved. ${running}` })
  return laneNextAction({ outcome: 'not_started', userSees: `The user did not approve the edit. ${nothingSent} Acknowledge it briefly and wait for what he wants; do not ask again on your own.` })
}
