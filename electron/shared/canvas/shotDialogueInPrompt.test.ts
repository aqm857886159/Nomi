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

it('非字符串对白原样保留，不当作空白台词删除', () => {
  const input = project({
    nodes: [null, 0, false, [], { text: '走' }].map(dialogue => shot({ dialogue }, '推近')),
  })
  expect(withShotDialogueInPrompt(input)).toBe(input)
})

it('只有完整对白才去重，不能把画面里的一个字或更长的对白当成已经说过', () => {
  const caption = { subtitle: '灯亮了' }
  const old = { ...caption, dialogue: '走' }
  const repeated = ['走', '推近\r\n对白：走', '他说：「走」', '她说“走”', '他喊 "走"']
  const partial = ['他走进灯光下', '镜头扫过招牌，上面写着「走」', '他喊「快走」', '近景\n\n对白：走吧']
  const input = project({ nodes: [...repeated, ...partial].map(prompt => shot(old, prompt)) })
  expect(withShotDialogueInPrompt(input).payload.generationCanvas.nodes).toEqual([
    ...repeated.map(prompt => shot(caption, prompt)),
    ...partial.map(prompt => shot(caption, prompt + '\n\n对白：走')),
  ])
})

it('图片镜已有另一句字幕时保留两份原文，不能把对白写进画面', () => {
  const image = { ...shot({ subtitle: '灯亮了', dialogue: '走' }, '他走进灯光下'), kind: 'image' }
  const input = project({ nodes: [image] })
  expect(withShotDialogueInPrompt(input)).toBe(input)
  expect(image.meta).toEqual({ subtitle: '灯亮了', dialogue: '走' })
})
