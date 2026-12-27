import { describe, expect, it } from 'vitest'
import { buildWritePrompt, preparePromptRewrite } from './promptRewrite'
import { encodeMention } from './promptMentions'

// 提示词帮写此前是**纯自由文本改写**——不读任何铁律，模型看到「望向」照样强行出正脸，
// 把用户要的背影镜毁掉（盘点 D#5）。这里钉死「污染词铁律真的进了指令」，不是加了句口号。

describe('buildWritePrompt · 写法要求', () => {
  it('★视频镜：铁律进 prompt，每条都给替代写法', () => {
    const p = buildWritePrompt({ original: '原提示词', idea: '想更有张力', isVideo: true })
    expect(p).toContain('铁律')
    expect(p).toContain('望向') // 视线类——最容易毁掉背影镜的那条
    expect(p).toContain('身体朝向') // 它的替代
    expect(p).toContain('意识') // 抽象概念
    expect(p).toContain('驾驶') // 事件名
  })

  it('名字照原名写：图是按名字连上的，换成外貌描述就对不上了', () => {
    const p = buildWritePrompt({ original: '陈默推门', isVideo: true })
    expect(p).toContain('照原名写')
    expect(p).not.toContain('不要出现角色名')
  })

  it('图片镜不注入（污染词铁律是运镜/动作场景的规则，图片镜无谓加长指令）', () => {
    expect(buildWritePrompt({ original: '原提示词', isVideo: false })).not.toContain('铁律')
  })

  it('原提示词、要求、这一镜写的字都带上', () => {
    const p = buildWritePrompt({ original: '一只橘猫坐在窗台', idea: '换成夜晚', isVideo: true, shot: '林夏推门进来' })
    expect(p).toContain('一只橘猫坐在窗台')
    expect(p).toContain('换成夜晚')
    expect(p).toContain('林夏推门进来')
  })
})

describe('preparePromptRewrite · 接着往下写', () => {
  const cat = encodeMention('local:cat')
  const read = (original: string, raw: string) => preparePromptRewrite(original, '', 'video')!.read(raw)

  it('只要接下去的字；模型把前文抄了一遍也只留后面的', () => {
    expect(read('雨夜，', '街角的霓虹灯亮着。')).toEqual({ text: '街角的霓虹灯亮着。' })
    expect(read(`雨夜${cat}，`, '雨夜⟦1⟧，街角的霓虹灯亮着。')).toEqual({ text: '街角的霓虹灯亮着。' })
  })

  it('英文接在一个词后面，中间补一个空格；已经有空格就不再补', () => {
    expect(read('A rainy street', 'at night.')).toEqual({ text: ' at night.' })
    expect(read('A rainy street ', 'at night.')).toEqual({ text: 'at night.' })
    expect(read('A rainy street', ', wet and dark.')).toEqual({ text: ', wet and dark.' })
  })

  it('写出参考图记号的不收：那不是他连的图', () => {
    expect(read(`雨夜${cat}，`, '⟦1⟧站在街角')).toHaveProperty('error')
    expect(read('雨夜，', `${cat}站在街角`)).toHaveProperty('error')
  })

  it('有要求就是改全文，参考图一张不能少', () => {
    const change = preparePromptRewrite(`雨夜${cat}`, '换成黄昏', 'video')!
    expect(change.read('黄昏⟦1⟧')).toEqual({ text: `黄昏${cat}` })
    expect(change.read('黄昏')).toHaveProperty('error')
  })
})
