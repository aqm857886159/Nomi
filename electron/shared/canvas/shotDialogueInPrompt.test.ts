import { expect, it } from 'vitest'
import { withShotDialogueInPrompt } from './shotDialogueInPrompt'

const project = (canvas: Record<string, unknown>) => ({ id: 'p', payload: { generationCanvas: canvas } })
const shot = (meta: Record<string, unknown>, prompt = '') => ({ id: 'n', kind: 'video', prompt, meta })

it('存成模板的镜头一起并，用出来的节点不会再带着看不见的那句', () => {
  const template = (node: unknown) => ({ id: 't', nodes: [{ sourceId: 'n', node }], edges: [] })
  expect(withShotDialogueInPrompt(project({ nodes: [], workflowTemplates: [template(shot({ dialogue: ' 走吧 ' }))] })).payload.generationCanvas)
    .toEqual({ nodes: [], workflowTemplates: [template(shot({ subtitle: '走吧' }, '对白：走吧'))] })
})

it('没有老台词的项目原样返回同一个对象；存着空白的只把那一格去掉', () => {
  const plain = project({ nodes: [shot({ subtitle: '字幕' }, '推近'), { id: 'text', kind: 'text' }], workflowTemplates: [] })
  expect(withShotDialogueInPrompt(plain)).toBe(plain)
  expect(withShotDialogueInPrompt(project({ nodes: [shot({ dialogue: '  ' }, '推近')] })).payload.generationCanvas).toEqual({ nodes: [shot({}, '推近')] })
})
