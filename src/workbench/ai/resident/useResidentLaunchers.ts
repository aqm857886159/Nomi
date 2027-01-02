// 别处点一下，由常驻助手替他把那句话说出去：创作页的「拆分镜」，拆解表上的「重拍 ∨」和对话里的「用新的」。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { openAgent } from '../../../ui/app-shell/shell/agentFormStore'
import { storyboardLaunchMessage } from '../../generationCanvas/agent/storyboardLauncher'
import { useWorkbenchStore } from '../../workbenchStore'
import type { AgentPanelV4Actions } from '../v4/useAgentPanelV4Actions'
import type { ResidentSurface } from './residentShellDisplay'

export function useResidentLaunchers(surface: ResidentSurface, send: AgentPanelV4Actions['send']): void {
  const { t } = useTranslation()
  const setStoryboardPlannerLauncher = useWorkbenchStore((state) => state.setStoryboardPlannerLauncher)
  const setRemakeLauncher = useWorkbenchStore((state) => state.setRemakeLauncher)

  // `send` 每次渲染都是新的；发布出去的启动器不能跟着换，不然订它的人（常驻助手自己也订）一渲染就又发布一次，停不下来。
  const latestSend = React.useRef(send)
  React.useEffect(() => { latestSend.current = send })

  // 常驻 Agent 是分镜启动器的**唯一** owner。桥只在创作面活着，切面时立刻摘掉，
  // 免得一个隐藏的创作坞在之后接到点击。
  React.useEffect(() => {
    if (surface !== 'creation') return
    // 这是用户亲手点「拆分镜」：挂分镜规划技能，结果方案照常替他打开（Agent 自己决定建的方案才不打开）。
    const launch = (displayPrompt?: string): void => {
      const { text, options } = storyboardLaunchMessage(t('agentResident.storyboardRequest'), displayPrompt)
      void latestSend.current(text, options)
    }
    setStoryboardPlannerLauncher(launch)
    return () => setStoryboardPlannerLauncher(null)
  }, [setStoryboardPlannerLauncher, surface, t])

  // 拆解表上「重拍 ∨」和对话里「用新的」同理：点一下就替他说。画布上面板收着就替他打开（人点的，和「回到对话」一样记下开着），让他看见要花多少；别的页那句话是从面板里点出来的，它本来就开着。
  React.useEffect(() => {
    setRemakeLauncher(({ text, options }) => {
      if (surface === 'generation') openAgent(surface)
      void latestSend.current(text, options)
    })
    return () => setRemakeLauncher(null)
  }, [setRemakeLauncher, surface])
}
