import { assertAndConsumeQuotedSpend } from '../spendGrant'
import { quoteSpendLine } from '../spendQuote'
import { requestRendererDecision } from '../capabilityCore/rendererBridge'
import type { TaskAdmission, TaskCharge } from '../productionRun/runApprovedAdmission'

/** Last paid-submit boundary of the token road. */
export async function consumeTaskSpend(input: TaskCharge): Promise<void> {
  const charge = quoteSpendLine(input)
  // 价目主人说「本机跑、已知不要钱」（本地 ComfyUI 跑在用户自己的显卡上）：没有要守的钱，不核令牌（发动机收敛第一刀第 3–4 步：
  // 画布不再铸令牌，本地 ComfyUI 节点照常从画布直接跑）。附属付费口铸给它的令牌在这里不再被消费，这是有意的。
  // 只认主人的 `kind: "local"`，不认「金额是 0」：用户在目录里填 0 的付费模型照样要核令牌。
  if (charge.price?.kind === 'local') return
  await assertAndConsumeQuotedSpend(input.grantId, input.nodeId, charge, async (quote) => {
    // 等的是人，不是渲染层：没有墙钟期限（2026-09-11 拍板，审批卡永不因空闲超时）。
    const reply = await requestRendererDecision('spend.confirm', {
      projectId: input.projectId,
      nodeId: input.nodeId,
      vendor: input.vendorKey,
      modelKey: input.modelKey,
      quote,
      intent: 'generation',
    }) as { confirmed?: boolean } | null
    return reply?.confirmed === true
  })
}

/** 令牌路：只剩视频拆解与转写，搬进 Run 之后和这份文件一起删。 */
export const TOKEN_ADMISSION = { spendGate: consumeTaskSpend } as TaskAdmission
