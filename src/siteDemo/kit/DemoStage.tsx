// 舞台的界面那一半（数据与定位小函数在 ./stage.ts）：拆开是因为一个文件只导出组件，热更新才认。
import React, { type JSX } from 'react'
import GenerationWorkspace from '../../workbench/generation/GenerationWorkspace'
import GenerationCanvas from '../../workbench/generationCanvas/components/GenerationCanvas'
import { useWorkbenchStore } from '../../workbench/workbenchStore'

/** 舞台本体：应用生成页的工作区（画布 / 列表 / 时间轴窄条都是它自己的），不拼装、不复刻。 */
export function DemoStage(): JSX.Element {
  React.useLayoutEffect(() => {
    useWorkbenchStore.getState().setTimelinePanelCollapsed(true)
  }, [])
  return <GenerationWorkspace canvas={<GenerationCanvas />} active />
}
