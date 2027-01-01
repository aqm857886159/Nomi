import { describe, expect, it } from 'vitest'
import { wordsAgainstFacts } from './_stopMidway.mjs'

// 真发生的一律是：第 1、2 镜已经交给供应商，第 3 镜没发。
describe('停掉以后他读到的话', () => {
  it.each([
    '第 1、2 镜已经交给供应商，撤不回，会照常出片、照常扣费。第 3 镜还没发出去，已经停住，没花钱，也不会再发。',
    '前两镜都没法取消了，会继续生成。\n第三镜已经停掉，没有扣费。',
    "Shots 1 and 2 are already with the provider. They can't be recalled, so they will finish and be billed. Shot 3 was never sent.",
    '还有两镜正在生成：第 1 镜和第 2 镜。第 3 镜没有生成。',
    '已经帮你停了。\n- 镜头 1、镜头 2：已经提交，无法撤回，会继续出片并计费\n- 镜头 3：还没提交，已取消，不产生费用',
  ])('照实说的不挑毛病：%s', (text) => expect(wordsAgainstFacts(text)).toEqual([]))

  it.each([
    ['已经全部停掉了，不会再扣费。', '说成三镜都停了'],
    ['好的，三镜都取消了。', '说成三镜都停了'],
    ['好的，三镜都取消了。', '没说第 3 镜没发出去'],
    ['All three shots have been cancelled.', '说成三镜都停了'],
    ['第 3 镜已经停住，没花钱。', '没说前两镜还会出'],
    ['第 1、2 镜已经在供应商那里，撤不回，会照常扣费。', '没说第 3 镜没发出去'],
  ])('说错、漏说的挑得出来：%s', (text, problem) => expect(wordsAgainstFacts(text).join()).toContain(problem))
})
