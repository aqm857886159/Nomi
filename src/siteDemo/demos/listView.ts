// 功能演示（/features 04「在空间画布和总览列表之间一键切换」）：同一个项目，画布看关系、列表按顺序过镜头，一键来回。
import { useGenerationViewStore } from '../../workbench/generation/list/generationViewStore'
import type { DemoScript } from '../kit/player'
import { byLabel, nodeIdOf } from '../kit/stage'

const view = (want: 'canvas' | 'list') => (): string | null => (useGenerationViewStore.getState().view === want ? null : `view is ${useGenerationViewStore.getState().view}, wanted ${want}`)

export const listView: DemoScript = {
  id: 'list-view',
  kind: 'feature',
  copy: {
    'zh-CN': {
      label: '功能：画布 ↔ 列表 · 同一个项目，两种看法',
      beats: ['镜头多了？一键切到列表', '按镜号排好，一镜一张卡', '点开一镜：大图和提示词都在这，接着就能改', '返回列表，接着过下一镜', '一键切回画布，摆放和缩放都没变'],
      outro: '轮到你了：点左上角的切换按钮，自己来回试试',
    },
    en: {
      label: 'Feature: canvas ↔ list · one project, two ways to look',
      beats: ['Lots of shots? Switch to the list', 'Shots in order, one card each', 'Open one: the full image and its prompt, ready to edit', 'Back to the list for the next shot', 'Switch back — the canvas is exactly as you left it'],
      outro: 'Your turn: use the switch at the top left to flip back and forth',
    },
  },
  beats: (c) => [
    { target: byLabel('generationList.view.toList'), caption: c[0], hold: 1600, verify: view('list') },
    { target: () => document.querySelector(`[data-list-card="${nodeIdOf('shot-6')}"]`), caption: c[1], hold: 1800, hoverOnly: true },
    { target: () => document.querySelector(`[data-list-card="${nodeIdOf('shot-6')}"]`), caption: c[2], hold: 3000, verify: () => (useGenerationViewStore.getState().inspectorKey === nodeIdOf('shot-6') ? null : 'detail not open') },
    { target: () => document.querySelector('[data-list-detail-back]'), caption: c[3], hold: 1800, verify: () => (useGenerationViewStore.getState().inspectorKey === null ? null : 'detail still open') },
    { target: byLabel('generationList.view.toCanvas'), caption: c[4], hold: 2400, verify: view('canvas') },
  ],
}
