import { isEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { useWorkbenchStore } from '../../workbenchStore'
import type { StoryboardDesign } from '../../workbenchTypes'
import type { StoryboardPlanSource } from './storyboardShotTableTypes'

type DesignState = Pick<ReturnType<typeof useWorkbenchStore.getState>, 'activeDocumentId' | 'activeStoryboardId' | 'storyboardDesignsByDocumentId'>

/**
 * 分镜页正在看的那份方案：当前文稿下 id 为 activeStoryboardId 的那份，没有就取第一份。
 * 分镜页（StoryboardWorkspace / StoryboardPlanEditor）和镜头提示词框的 owner 读的都是这一个选择——
 * 框出生时按 store 里此刻的方案读提示词，和页面显示的是同一份。
 */
export function selectActiveStoryboardDesign(state: DesignState): StoryboardDesign | null {
  const designs = state.activeDocumentId ? state.storyboardDesignsByDocumentId[state.activeDocumentId] ?? [] : []
  return designs.find((design) => design.id === state.activeStoryboardId) ?? designs[0] ?? null
}

/**
 * 按「正在看的那份分镜」去圈画布上的镜头时，圈的是哪一份。
 * 新建项目自带的那份一个字还没写，圈它就把做好的镜头全圈在外面：当成没指定。
 */
export function storyboardIdToScope(id: string | null | undefined, designsByDocumentId: DesignState['storyboardDesignsByDocumentId']): string | null {
  const design = Object.values(designsByDocumentId).flat().find((item) => item.id === id)
  return design && isEmptyStoryboardPlan(design.plan) ? null : id || null
}

/** 镜头提示词框读 store 里此刻的方案，和编辑器共用同一选择。 */
export const ACTIVE_PLAN_SOURCE: StoryboardPlanSource = {
  subscribe: useWorkbenchStore.subscribe,
  getSnapshot: () => selectActiveStoryboardDesign(useWorkbenchStore.getState())?.plan ?? null,
}
