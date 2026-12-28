import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationNodeResults } from './catalogTaskResultParse'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'
import type { CatalogTaskActionOptions } from './catalogTaskResolve'
import { catalogTaskOf } from './canvasNodeTask'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { generateAudio } from './audioActions'
import { generateImage } from './imageActions'
import { generate3D } from './model3dActions'
import { generateText } from './textActions'
import { generateVideo } from './videoActions'
import type { MediaDimensions } from '../nodes/nodeSizing'

export type GenerationNodeExecutorContext = {
  /** 运行所属项目（提交那一刻签发）：任务 extras.projectId、结果本地化、接力抽帧都落进它。 */
  projectTarget: ProjectBinding
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
  /** One-shot correction appended to the provider prompt for a bounded QA retry. */
  promptSuffix?: string
  /** S2 进度透传:catalog 任务各阶段 → 控制器 → setNodeProgress。 */
  onProgress?: CatalogTaskActionOptions['onProgress']
  /** 文本运行一段一段收到的字。 */
  onTextDelta?: (delta: string) => void
  /** 单镜 Run 路（要花钱的节点：单节点 ↑ 与批量卡上的每一镜）：交 / 查都经主进程这一次运行的单镜 Run。缺省 = 本地 / 文本路。 */
  canvasRun?: CatalogTaskActionOptions['canvasRun']
  /** 提交幂等键（= node run.id）：透传到 extras.idempotencyKey，让同一次意图提交在 electron 侧 at-most-once。 */
  idempotencyKey?: string
  onMediaDimensions?: (dimensions: MediaDimensions) => void
  /** 出高清（样片两步的第二步）：只带样片号和目标清晰度；不解析参考、不并连线提示词、不追加提示词后缀。 */
  sampleFinal?: CatalogTaskActionOptions['sampleFinal']
  /** 改一块：节点、nodes、edges 都已经换成那一次执行的样子，这里只把圈图带到建请求那一步。 */
  regionEdit?: CatalogTaskActionOptions['regionEdit']
}

export type GenerationNodeExecutor = (
  node: GenerationCanvasNode,
  context: GenerationNodeExecutorContext,
) => Promise<GenerationNodeResults>

export const generationNodeExecutor: GenerationNodeExecutor = async (node, context) => {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  const { projectTarget, onProgress, onTextDelta, onMediaDimensions } = context
  if (executionKind === 'text') {
    return generateText(node, { projectTarget, referenceContext: { nodes: context.nodes, edges: context.edges }, ...(onProgress ? { onProgress } : {}), ...(onTextDelta ? { onTextDelta } : {}) })
  }
  if (executionKind !== 'image' && executionKind !== 'video' && executionKind !== 'audio' && executionKind !== 'model3d') {
    throw new Error(`${node.kind} generation is not implemented yet`)
  }
  const task = catalogTaskOf(node, context)
  const options = { ...task.options, ...(onProgress ? { onProgress } : {}) }
  if (executionKind === 'audio') return generateAudio(task.node, options)
  if (executionKind === 'model3d') return generate3D(task.node, options)
  const visual = { ...options, ...(onMediaDimensions ? { onMediaDimensions } : {}) }
  return executionKind === 'image' ? generateImage(task.node, visual) : generateVideo(task.node, visual)
}
