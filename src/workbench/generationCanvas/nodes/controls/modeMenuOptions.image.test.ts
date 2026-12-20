import { describe, expect, it } from 'vitest'
import { imageModeOptions } from './modeMenuOptions'
import { modeHasIcon } from '../composerBarYield'

describe('图片方式格：每个方式都带图标，底栏让位才有「只剩图标」这一步', () => {
  const options = imageModeOptions([
    { id: 't2i', vendorTerm: 'Text to image', needsImage: false },
    { id: 'i2i', vendorTerm: 'Edit image', needsImage: true },
  ])

  it('值、名字照档案；每项带图标', () => {
    expect(options.map((option) => [option.value, option.label])).toEqual([['t2i', 'Text to image'], ['i2i', 'Edit image']])
    expect(options.every((option) => Boolean(option.collapsedGlyph))).toBe(true)
  })

  it('文字入口和图片入口的图标不同（和视频方式同一套）', () => {
    expect(options[0]!.collapsedGlyph).not.toEqual(options[1]!.collapsedGlyph)
  })

  it('底栏让位判「有图标」认得它', () => {
    expect(modeHasIcon(options, 't2i')).toBe(true)
  })
})
