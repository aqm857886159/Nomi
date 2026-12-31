import { userFailureText } from '../../observability/userText'
import React from 'react'
import i18n from '../../../i18n'
import { notify } from '../../../ui/notificationPolicy'
import { projectConnectedTextInputs } from '../runner/connectedTextPrompt'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { docToPlainText, planTextRun } from '../runner/textGenerationDocument'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { TEXT_PROCESS_PRESETS, TEXT_PROCESS_PRESET_IDS, type TextProcessPresetId } from '../runner/textProcessPresets'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isCanvasTextEditingContext } from '../components/useCanvasShortcuts'
import { startGenerationFromComposer } from './composerRun'
import { sameFlatRecords, useComposerGraph, useContentStable } from './composerGraphSnapshot'
import { requestNodePromptFocus } from './nodePromptFocus'

export type PresetBlockReason = 'needImage' | 'needText'

type PresetGraph = { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }

/**
 * 这个预设此刻为什么做不了（null = 做得了）：看图写描述要有图；其余要有正文 / 一句话 / 连进来的文字。
 * 加工框、空节点「试试」把它做成「不可点 + 说明原因」（和生成钮缺参考时同一种做法），点击路径里再核一次兜底。
 */
export function presetBlockReason(node: GenerationCanvasNode, graph: PresetGraph, id: TextProcessPresetId): PresetBlockReason | null {
  if (TEXT_PROCESS_PRESETS[id].needsImage) {
    return resolveGenerationReferences(node, { nodes: [...graph.nodes], edges: [...graph.edges] }).referenceImages.length === 0 ? 'needImage' : null
  }
  const hasMaterial = docToPlainText(node.contentJson).length > 0
    || (node.prompt || '').trim().length > 0
    || projectConnectedTextInputs(node, graph).length > 0
  return hasMaterial ? null : 'needText'
}

/**
 * 一个节点的四个预设此刻各自被什么挡着。读图走生成框那一份依赖面快照（composerGraphSnapshot：
 * presetBlockReason 读的引用解析与连进来的文字都在它的依赖面里），内容没变就沿用同一个对象——
 * 不随无关画布写入重渲，也不在选择器里 JSON.stringify。
 */
export function useTextPresetBlocks(nodeId: string): Readonly<Partial<Record<TextProcessPresetId, PresetBlockReason>>> {
  const graph = useComposerGraph(nodeId)
  const blocks = React.useMemo(() => {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId)
    const next: Partial<Record<TextProcessPresetId, PresetBlockReason>> = {}
    if (!node) return next
    for (const id of TEXT_PROCESS_PRESET_IDS) {
      const reason = presetBlockReason(node, graph, id)
      if (reason) next[id] = reason
    }
    return next
  }, [graph, nodeId])
  return useContentStable(blocks, (previous, next) => sameFlatRecords([previous], [next]))
}

/** 被挡住时按钮上的说明（title）。 */
export function presetBlockHint(reason: PresetBlockReason): string {
  return i18n.t(reason === 'needImage' ? 'generationCommon.textProcess.needImageHint' : 'generationCommon.textProcess.needText')
}

/**
 * 创作者自己按下的一次写：发送、预设、空文本节点的「试试」、写失败后的重试，都从这里走。
 *
 * 按下的那颗钮马上变灰或收走，键盘会掉到页面上，这时按退格删的就是整张卡。所以按下那一刻就把键盘放进正文，
 * 从写着到写完，按键都只归正文。他正在要求框里（⌘↵ 发出去的），键盘本来就有地方待，不动。
 * 是否跟到新字后面，按下时交给正文。听写、表情、右键粘贴不一定有按键，接手后都不再跟。
 */
export async function writeFromPress(nodeId: string): Promise<void> {
  const pressed = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
  if (!pressed) return
  const at = typeof planTextRun(pressed).into === 'object' ? 'caret' : 'end'
  const touched = new AbortController()
  const { signal } = touched
  for (const kind of ['keydown', 'pointerdown', 'beforeinput', 'input', 'compositionstart', 'paste', 'drop']) {
    window.addEventListener(kind, () => touched.abort(), { capture: true, signal })
  }
  try {
    requestNodePromptFocus(nodeId, at, {
      signal,
      fromInstruction: isCanvasTextEditingContext(document.activeElement, document.activeElement),
      previousRun: pressed.runs?.[0]?.id,
    })
    await startGenerationFromComposer(pressed, false)
  } finally {
    touched.abort()
  }
}

/**
 * 点一个加工预设（扩写 / 看图写描述 / 翻译 / 拆成多条）之后发生的事——加工框与空文本节点的「试试」共用这一条。
 *
 * 做什么：先看有没有东西可加工（看图写描述要有图；其余要有正文 / 一句话 / 连进来的文字），没有就当场说清缺什么，
 * 不空转；有就把 `meta.textGenPreset` 写到节点上，再走和 ↑ 同一条生成路径。
 */
export function runTextPreset(nodeId: string, id: TextProcessPresetId, present: (message: string) => void): void {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return
  const say = (message: string) => notify({ identity: `text-process:${nodeId}`, reason: 'interaction', level: 'inline', message, present })
  const blocked = presetBlockReason(node, state, id)
  if (blocked) return say(i18n.t(blocked === 'needImage' ? 'generationCommon.textProcess.needImage' : 'generationCommon.textProcess.needText'))
  state.updateNode(nodeId, { meta: { ...(node.meta || {}), textGenPreset: id } })
  void writeFromPress(nodeId).catch((error: unknown) => say(userFailureText('generationCommon.batchPlan.runFailed', error)))
}
