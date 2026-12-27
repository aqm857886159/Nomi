import { describe, expect, it } from 'vitest'
import { readShotDialogue, writeShotDialogue } from './shotDialogue'

describe('一镜的对白：显示和修改的都是原话，谁说的原样留着', () => {
  it.each([
    ['周子昂：陈姨，是我。', '周子昂', '陈姨，是我。'],
    ['Zhou Ziang: It is me.', 'Zhou Ziang', 'It is me.'],
    ['陈阿姨：「小周？你是……周子昂？」', '陈阿姨', '小周？你是……周子昂？'],
    ['您好，外卖到了。', '', '您好，外卖到了。'],
    ['我 2:30 到楼下', '', '我 2:30 到楼下'],
    ['See https://example.com', '', 'See https://example.com'],
  ])('%s', (stored, speaker, words) => {
    expect(readShotDialogue(stored)).toMatchObject({ speaker, words })
  })

  it('没存过和明说没有人说话是两回事', () => {
    expect(readShotDialogue(undefined)).toBeUndefined()
    expect(readShotDialogue('')).toMatchObject({ speaker: '', words: '' })
  })

  it('几个人轮着说时整段照写，不丢掉后面那个人的名字', () => {
    const both = '周子昂：陈姨？\n陈阿姨：进来坐。'
    expect(readShotDialogue(both)).toMatchObject({ head: '', words: both })
  })

  it('改了原话，谁说的还在；清空再写也还在', () => {
    expect(writeShotDialogue('陈阿姨：「你先别走！」', '进来坐会儿。')).toBe('陈阿姨：进来坐会儿。')
    const cleared = writeShotDialogue('Mrs. Chen: Wait!', '')
    expect(readShotDialogue(cleared)).toMatchObject({ speaker: 'Mrs. Chen', words: '' })
    expect(writeShotDialogue(cleared, 'Come in.')).toBe('Mrs. Chen: Come in.')
    expect(writeShotDialogue('', '记得来。')).toBe('记得来。')
  })
})
