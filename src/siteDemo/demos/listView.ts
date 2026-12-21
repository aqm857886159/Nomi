// 功能演示（/features「在空间画布和总览列表之间一键切换」）：同一个项目，画布看关系、列表按顺序过镜头，一键来回。
import { useGenerationViewStore } from '../../workbench/generation/list/generationViewStore'
import type { DemoScript } from '../kit/player'
import { byLabel, nodeIdOf } from '../kit/stage'

const view = (want: 'canvas' | 'list') => (): string | null => (useGenerationViewStore.getState().view === want ? null : `view is ${useGenerationViewStore.getState().view}, wanted ${want}`)
const card = (clientId: string) => (): Element | null => document.querySelector(`[data-list-card="${nodeIdOf(clientId)}"]`)

export const listView: DemoScript = {
  id: 'list-view',
  kind: 'feature',
  labelKey: 'siteDemo.listView.label',
  outroKey: 'siteDemo.listView.outro',
  beats: (t) => [
    { target: byLabel('generationList.view.toList'), caption: t('siteDemo.listView.toList'), hold: 1600, verify: view('list') },
    { target: card('shot-6'), caption: t('siteDemo.listView.cards'), hold: 1800, hoverOnly: true },
    { target: card('shot-6'), caption: t('siteDemo.listView.open'), hold: 3000, verify: () => (useGenerationViewStore.getState().inspectorKey === nodeIdOf('shot-6') ? null : 'detail not open') },
    { target: () => document.querySelector('[data-list-detail-back]'), caption: t('siteDemo.listView.back'), hold: 1800, verify: () => (useGenerationViewStore.getState().inspectorKey === null ? null : 'detail still open') },
    { target: byLabel('generationList.view.toCanvas'), caption: t('siteDemo.listView.toCanvas'), hold: 2400, verify: view('canvas') },
  ],
}
