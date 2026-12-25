import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import i18n from '../../../i18n'
import { runCatalogGenerationTask, type CatalogTaskRunOptions, type GenerationNodeResults } from './catalogTaskActions'
import { docToPlainText, planTextRun, type TextGenMode } from './textGenerationDocument'
import { projectConnectedTextInputs } from './connectedTextPrompt'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { readTextProcessPreset, type TextProcessPreset } from './textProcessPresets'
import { getTextBrain } from '../../api/promptLibraryApi'
import { selectedModelKey, selectedVendor } from './catalogTaskResolve'
import { modelText } from '../../ai/systemPrompt/modelText'
export { docToPlainText, getTextGenMode } from './textGenerationDocument'

export type GenerateTextOptions = CatalogTaskRunOptions

export async function generateText(
  node: GenerationCanvasNode,
  options: GenerateTextOptions,
): Promise<GenerationNodeResults> {
  const userPrompt = (node.prompt || '').trim()
  const docText = docToPlainText(node.contentJson)
  const preset = readTextProcessPreset(node.meta)
  const { mode, into } = planTextRun(node)
  const selText = typeof into === 'object' ? into.text : ''

  // 连进来的文字与图：与「下游引用小签」「画布读」同一个投影（projectConnectedTextInputs / resolveGenerationReferences），
  // 这里不另扫一遍边。
  const graph = options.referenceContext
  const connectedTexts = graph ? projectConnectedTextInputs(node, graph).map((input) => input.text) : []
  const imageCount = graph ? resolveGenerationReferences(node, graph).referenceImages.length : 0
  if (preset?.needsImage && imageCount === 0) throw new Error(i18n.t('generationCommon.textProcess.needImage'))

  const prompt = buildTextPrompt(mode, { userPrompt, docText, selText, preset, connectedTexts })

  // 三种写法都走同一扇文本流式门（可停、不要授权，见 generationNodeLedger）。这里只管问和收：收到的字由 onTextDelta
  // 交给这次运行，什么时候进正文、进到哪由 textGenerationDocument 的 landWriting 定。
  return runCatalogGenerationTask({ ...node, prompt, meta: await withFollowedAgentModel(node.meta) }, options)
}

/**
 * 节点没选文本模型 = 「跟随 Agent 的模型」：用 Agent 同一个文本大脑（getTextBrain，与提示词优化 / 翻译同源）。
 * 只对这一次运行生效，不写回节点——Agent 换了模型，下一次自然跟着换。一个文本模型都没有 → 报
 * 「没有可用的文本模型」，错误卡自带去模型设置的入口（classifyError 的 model-config 签名），不静默失败。
 */
async function withFollowedAgentModel(meta: GenerationCanvasNode['meta']): Promise<GenerationCanvasNode['meta']> {
  const probe = { meta } as GenerationCanvasNode
  if (selectedVendor(probe) && selectedModelKey(probe)) return meta
  const brain = await getTextBrain({ strict: true })
  if (!brain) throw new Error('No usable text model: enable one in Settings → Models.')
  return { ...(meta || {}), modelVendor: brain.vendor, modelKey: brain.modelKey }
}

function buildTextPrompt(
  mode: TextGenMode,
  ctx: { userPrompt: string; docText: string; selText: string; preset?: TextProcessPreset | null; connectedTexts?: readonly string[] },
): string {
  const { userPrompt, docText, selText, preset, connectedTexts = [] } = ctx
  if (preset) {
    return [
      preset.instruction,
      userPrompt ? modelText`补充要求：${userPrompt}` : '',
      docText ? `"""\n${docText}\n"""` : '',
      connectedTexts.length ? modelText`连进来的文字（作为背景）：\n${connectedTexts.map((text) => `"""\n${text}\n"""`).join('\n')}` : '',
    ].filter(Boolean).join('\n')
  }
  if (mode === 'rewrite') {
    return [
      '请改写下面这段文字：',
      `"""\n${selText}\n"""`,
      modelText`要求：${userPrompt || '保持原意，让它更通顺自然'}`,
      '只输出改写后的文字本身，不要解释、不要加引号。',
    ].join('\n')
  }
  if (mode === 'replace') {
    return [
      modelText`请按下面的要求写一篇完整文本：${userPrompt || '自由发挥'}`,
      docText ? modelText`（可参考现有内容：\n"""\n${docText}\n"""）` : '',
      '只输出正文本身，不要解释。',
    ].filter(Boolean).join('\n')
  }
  // append（续写）
  if (docText) {
    return [
      '这是当前文档内容：',
      `"""\n${docText}\n"""`,
      modelText`请接着往下写${userPrompt ? `，要求：${userPrompt}` : ''}。`,
      '只输出新增的正文内容，不要重复已有内容，不要解释。',
    ].join('\n')
  }
  return [
    modelText`请按要求写一段文本：${userPrompt || '自由发挥'}`,
    '只输出正文本身，不要解释。',
  ].join('\n')
}
