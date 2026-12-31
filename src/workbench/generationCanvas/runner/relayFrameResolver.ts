import { localProcessingError } from '../../observability/localProcessingError'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import i18n from '../../../i18n'
import { getDesktopBridge } from '../../../desktop/bridge'
import { awaitedFrameOf, awaitedFrameToken } from '../../../../electron/shared/canvas/approvedRequest'

/**
 * **接力帧解析器（唯一真相源）**：把「first_frame 边的源是视频」这件事，统一收口成
 * 「这条边的接力帧（图片 URL）是什么」一个问题，再回填 references.firstFrameUrl。
 *
 * 策略链（通用，不认识任何 vendor）：
 *   ① 调通用抽帧 IPC，取源视频尾帧；
 *   ② 拿不到 → 抛错（上游标人话错误）。**绝不拿视频 / 封面 / 本镜自己的尾帧（references.lastFrameUrl）冒充首帧**
 *      —— resolver 的「不冒充」不变量靠这里兜住。
 *
 * 接力语义：用**源视频的尾帧**当本镜首帧（前一镜结束画面 → 后一镜开始画面，视觉连贯）。
 */
export async function applyRelayFirstFrame(
  references: Partial<ResolvedGenerationReferences>,
  /** 运行提交时固定的项目身份：接力帧落进这次运行所属的项目，不读「当前项目」。 */
  projectId: string,
  /** 只看这一镜发不发得出去（出卡之前）：尾帧占个位，不真抽、不落素材。 */
  lookOnly = false,
): Promise<void> {
  if (!references.relayFromVideoUrl || references.firstFrameUrl) return
  const relayVideoUrl = references.relayFromVideoUrl

  // 这段视频在同一批里还没出（点头那一刻造请求）→ 尾帧也先占位，轮到这一镜时才真抽。
  const awaited = awaitedFrameOf(relayVideoUrl) ?? (lookOnly ? awaitedFrameToken('look') : null)
  if (awaited) {
    references.firstFrameUrl = awaited
    delete references.relayFromVideoUrl
    return
  }

  // ① 抽帧，素材落进运行所属项目的目录。
  const extractFrame = getDesktopBridge()?.video?.extractFrame
  if (!extractFrame) throw new Error(i18n.t('generationCommon.runner.relayNoExtractor'))

  let url: string
  try {
    const result = await extractFrame({ videoUrl: relayVideoUrl, which: 'last', projectId })
    url = result?.url || ''
  } catch (error) {
    const title = i18n.t('generationCommon.runner.relayFrameFailed')
    throw new Error(localProcessingError([title, describeOpaqueFailure(error)].join('\n')), { cause: error })
  }
  // ② 拿不到 → 抛错，不冒充。
  if (!url) throw new Error(i18n.t('generationCommon.runner.relayNoLastFrame'))

  references.firstFrameUrl = url
  delete references.relayFromVideoUrl
}
