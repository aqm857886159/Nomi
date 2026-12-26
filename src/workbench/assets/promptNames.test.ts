import { describe, expect, it } from 'vitest'
import { calledName, nameEndingAt, namesInText, nameStartedAt, referenceNumberAt } from './promptMentions'

/** 写到名字按 Tab 就连上：字里写到了谁，两侧宿主只问这一处。 */
const CAST = ['陈默', '林夏', '深夜便利店']
const at = (text: string, names = CAST) => nameEndingAt(text, text.length, names)?.name ?? null
const started = (text: string, names = CAST) => nameStartedAt(text, text.length, names)?.name ?? null
const found = (text: string, names = CAST) => namesInText(text, names).map((hit) => [hit.name, text.slice(hit.start, hit.end)])

describe('卡名里被叫到的那一截', () => {
  it.each([
    ['林夏 · 定妆', '林夏'], ['林夏·定妆', '林夏'], ['陈默（雨夜）', '陈默'], ['陈默(雨夜)', '陈默'], ['深夜便利店 - 门口', '深夜便利店'],
    ['Mia | close-up', 'Mia'], ['角色：陈默', '角色：陈默'], ['陈默', '陈默'], ['Spider-Man', 'Spider-Man'], ['· 定妆', '· 定妆'], ['  林夏  ', '林夏'],
    // 从电脑拖进来的图，卡名就是文件名。
    ['林夏.jpg', '林夏'], ['陈默 · 定妆.PNG', '陈默'], ['便利店（夜）.webp', '便利店'], ['第1.5版', '第1.5版'], ['.png', '.png'],
  ])('%s → %s', (title, name) => { expect(calledName(title)).toBe(name) })
})

describe('刚写完一个名字', () => {
  it.each([
    ['全名', '陈默', '陈默'],
    ['前面有别的字', '雨里的陈默', '陈默'],
    ['简称：后半截，只对得上一个', '他走进便利店', '深夜便利店'],
    ['全名写完', '他走进深夜便利店', '深夜便利店'],
    ['前半截不认', '深夜', null],
    ['他、她', '他', null],
    ['错别字', '陈墨', null],
    ['差一个字', '林下', null],
    ['名字后面又写了字', '陈默推', null],
    ['空', '', null],
  ])('%s：「%s」→ %s', (_label, text, name) => { expect(at(text)).toBe(name) })

  it('两张都带「便利店」就不认；写出全名仍然认', () => {
    const two = ['深夜便利店', '清晨便利店']
    expect(at('他走进便利店', two)).toBeNull()
    expect(at('他走进清晨便利店', two)).toBe('清晨便利店')
  })
  it('卡名前面带分类也叫得到', () => { expect(at('雨里的陈默', ['角色：陈默'])).toBe('角色：陈默') })
  it('短名字不认长名字里的那一截', () => {
    expect(at('小张三', ['张三', '小张三'])).toBe('小张三')
    expect(namesInText('小张三来了', ['小张', '小张三']).map((hit) => hit.name)).toEqual(['小张三'])
  })
  it('英文要整词，最后一个词不算简称', () => {
    expect(at('Miami', ['Mia'])).toBeNull()
    expect(at('then Mia', ['Mia'])).toBe('Mia')
    expect(at('the Store', ['Night Store'])).toBeNull()
  })
  it('「阿明的伞」不会被「的伞」叫到', () => { expect(at('他的伞', ['阿明的伞'])).toBeNull() })
})

describe('整段里写到的名字', () => {
  it('按先后各一次；写了全名就落在全名后面，只写了简称落在简称后面', () => {
    expect(found('林夏在便利店门口等陈默，陈默没来')).toEqual([['林夏', '林夏'], ['深夜便利店', '便利店'], ['陈默', '陈默']])
    expect(found('便利店里，深夜便利店的灯亮着')).toEqual([['深夜便利店', '深夜便利店']])
  })
  it('没写到谁就是空的', () => { expect(found('雨夜，空无一人的街')).toEqual([]) })
})

describe('长名字写过一半', () => {
  it.each([['深夜便', '深夜便利店'], ['走进深夜便利', '深夜便利店'], ['深夜', null], ['深夜便利店', null], ['陈', null]])('「%s」→ %s', (text, name) => {
    expect(started(text)).toBe(name)
  })
  it('后面紧跟着字就不补（他在改中间）', () => {
    expect(nameStartedAt('深夜便里', 3, CAST)).toBeNull()
    expect(nameStartedAt('深夜便，他', 3, CAST)?.name).toBe('深夜便利店')
  })
  it('对得上两个就不猜', () => { expect(started('深夜便', ['深夜便利店', '深夜便当摊'])).toBeNull() })
})

describe('「图2」', () => {
  it.each([['看图2', 2], ['图片 2', null], ['图片12', 12], ['image 3', 3], ['Image3', 3], ['地图2', 2], ['图', null], ['图123', null]])('「%s」→ %s', (text, index) => {
    expect(referenceNumberAt(text, text.length)?.index ?? null).toBe(index)
  })
  it('数字还没写完不算', () => { expect(referenceNumberAt('图12', 2)).toBeNull() })
})
