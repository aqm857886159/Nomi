// 卖点演示：一整部片在一张画布上——每一镜单独换模型、换一镜提示词跟着换、整个项目一眼看全。
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import type { DemoScript } from '../kit/player'
import { byLabel, canvasNode, selectedIs } from '../kit/stage'

export const canvasTour: DemoScript = {
  id: 'canvas-tour',
  kind: 'selling',
  copy: {
    'zh-CN': {
      label: '示例项目「修好一个小机器人」· 真实的 Nomi 画布，可以直接点',
      beats: ['点一个镜头：下面就是它的提示词、模型和参数', '每一镜都能单独换模型', '换一镜，提示词跟着换', '镜头多了，用小地图找', '一键看全整个项目'],
      outro: '轮到你了：点一下画布，拖动、缩放、点开任意镜头都行',
    },
    en: {
      label: 'Example project “Fixing a Little Robot” · the real Nomi canvas — click anything',
      beats: ['Click a shot: its prompt, model and settings open below', 'Switch the model for any single shot', 'Pick another shot and its prompt follows', 'Lots of shots? Find them on the minimap', 'See the whole project in one click'],
      outro: 'Your turn: click the canvas, then drag, zoom or open any shot',
    },
  },
  beats: (c) => [
    { target: canvasNode('shot-2'), caption: c[0], hold: 2600, verify: selectedIs('shot-2') },
    { target: byLabel('generationCommon.parameters.model'), caption: c[1], hold: 2400 },
    { target: canvasNode('shot-4'), caption: c[2], hold: 2400, verify: selectedIs('shot-4') },
    { target: byLabel('generationCommon.navigation.showMinimap'), caption: c[3], hold: 2600 },
    // 收尾前点一下画布空白处（左上角）收起选中，「看全」那一拍才看得到整个项目，不被提示词面板挡住。
    { target: () => document.querySelector('.react-flow__pane'), point: (el) => { const box = el.getBoundingClientRect(); return { x: box.left + 28, y: box.top + 28 } }, caption: c[4], hold: 400, verify: () => (useGenerationCanvasStore.getState().selectedNodeIds.length ? 'selection not cleared' : null) },
    { target: byLabel('generationCommon.navigation.fitView'), caption: c[4], hold: 1800 },
  ],
}
