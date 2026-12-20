// 卖点演示：一整部片在一张画布上——每一镜单独换模型、换一镜提示词跟着换、整个项目一眼看全。
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import type { DemoScript } from '../kit/player'
import { byLabel, canvasNode, selectedIs } from '../kit/stage'

export const canvasTour: DemoScript = {
  id: 'canvas-tour',
  kind: 'selling',
  labelKey: 'siteDemo.canvasTour.label',
  outroKey: 'siteDemo.canvasTour.outro',
  beats: (t) => [
    { target: canvasNode('shot-2'), caption: t('siteDemo.canvasTour.select'), hold: 2600, verify: selectedIs('shot-2') },
    { target: byLabel('generationCommon.parameters.model'), caption: t('siteDemo.canvasTour.model'), hold: 2400 },
    { target: canvasNode('shot-4'), caption: t('siteDemo.canvasTour.switch'), hold: 2400, verify: selectedIs('shot-4') },
    { target: byLabel('generationCommon.navigation.showMinimap'), caption: t('siteDemo.canvasTour.minimap'), hold: 2600 },
    // 收尾前点一下画布空白处（左上角）收起选中，「看全」那一拍才看得到整个项目，不被提示词面板挡住。
    { target: () => document.querySelector('.react-flow__pane'), point: (el) => { const box = el.getBoundingClientRect(); return { x: box.left + 28, y: box.top + 28 } }, caption: t('siteDemo.canvasTour.fit'), hold: 400, verify: () => (useGenerationCanvasStore.getState().selectedNodeIds.length ? 'selection not cleared' : null) },
    { target: byLabel('generationCommon.navigation.fitView'), caption: t('siteDemo.canvasTour.fit'), hold: 1800 },
  ],
}
