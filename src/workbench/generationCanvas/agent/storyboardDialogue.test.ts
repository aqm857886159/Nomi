import { describe, expect, it } from 'vitest'
import type { ArchetypeMode } from '../../../../electron/shared/modelArchetypes/types'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { sendPromptSuffix } from '../runner/canvasNodeTask'
import { buildDialoguePromptSuffix, modeSpeaksDialogue } from './storyboardDialogue'

const mode: ArchetypeMode = {
  id: 'speaking',
  intent: 'text',
  vendorTerm: '',
  hint: '',
  slots: [],
  params: [{ key: 'audio', label: 'audio', type: 'boolean', options: [], defaultValue: true }],
  promptRequired: true,
}

describe('modeSpeaksDialogue', () => {
  it('有声音开关的看开关，没点过的看默认值', () => {
    expect(modeSpeaksDialogue(mode)).toBe(true)
    expect(modeSpeaksDialogue(mode, { audio: false })).toBe(false)
    expect(modeSpeaksDialogue({ ...mode, params: [{ ...mode.params[0], defaultValue: false }] })).toBe(false)
  })

  it('各家的开关叫不同的名字，认的是同一颗', () => {
    for (const key of ['audio', 'sound', 'generate_audio', 'generateAudio']) {
      const named = { ...mode, params: [{ ...mode.params[0], key }] }
      expect(modeSpeaksDialogue(named), key).toBe(true)
      expect(modeSpeaksDialogue(named, { [key]: false }), key).toBe(false)
    }
  })

  it('一直出声的模型没有开关，对白照样接上，不丢他写的那句', () => {
    expect(modeSpeaksDialogue({ ...mode, params: [] })).toBe(true)
    expect(buildDialoguePromptSuffix({ ...mode, params: [] }, {}, '周子昂：陈姨，是我。')).toBe('对白：周子昂：陈姨，是我。')
  })
})

describe('buildDialoguePromptSuffix', () => {
  it('仅在出声模式提交时附加对白，不改持久化 prompt', () => {
    expect(buildDialoguePromptSuffix(mode, {}, '  你终于来了。 ')).toBe('对白：你终于来了。')
    expect(buildDialoguePromptSuffix(mode, { audio: false }, '你终于来了。')).toBeUndefined()
  })

  it('没有人说话、或只剩一个名字没有话时，一个字都不加', () => {
    for (const none of [undefined, '', '  ', '周子昂：']) expect(buildDialoguePromptSuffix(mode, {}, none)).toBeUndefined()
  })
})

describe('真要发出去的那一句（节点 → 后缀）', () => {
  const node = (kind: string, meta: Record<string, unknown> = {}) => ({
    id: 'n', kind, title: '', prompt: '雨夜', position: { x: 0, y: 0 }, status: 'idle',
    meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', dialogue: '阿泽：走。', ...meta },
  } as unknown as GenerationCanvasNode)
  const graph = { nodes: [], edges: [] }

  it('视频带着对白发；关了声音不带；重试要改的那句照旧在前面', () => {
    expect(sendPromptSuffix(node('video'), graph)).toBe('对白：阿泽：走。')
    expect(sendPromptSuffix(node('video', { generate_audio: false }), graph)).toBe('')
    expect(sendPromptSuffix(node('video'), graph, '别挡脸')).toBe('别挡脸\n\n对白：阿泽：走。')
  })

  it('图片不会说话：对白不进图片的请求', () => {
    expect(sendPromptSuffix(node('image', { modelKey: 'gpt-image-2' }), graph)).toBe('')
    expect(sendPromptSuffix(node('image', { modelKey: 'gpt-image-2' }), graph, '别挡脸')).toBe('别挡脸')
  })
})
