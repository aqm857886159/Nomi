import { describe, expect, it } from 'vitest'
import { modelText } from './modelText'

describe('modelText', () => {
  it('与不带标签的模板串逐字节相同（换行转义、多段插值、非字符串值）', () => {
    const doc = '正文\n第二行'
    const n = 3
    const none = undefined
    const obj = { toString: () => '自定义' }
    expect(modelText`请接着往下写${n ? `，要求：${doc}` : ''}。\n"""\n${doc}\n""" ${none} ${obj} ${null} ${12.5}`).toBe(
      `请接着往下写${n ? `，要求：${doc}` : ''}。\n"""\n${doc}\n""" ${none} ${obj} ${null} ${12.5}`,
    )
  })

  it('没有插值时原样返回', () => {
    expect(modelText`只有一句 ${''}`).toBe(`只有一句 ${''}`)
  })
})
