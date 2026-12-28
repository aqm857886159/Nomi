/**
 * [INPUT]: 依赖 react、../scene/creation/useCharacterPlacement 的 CharacterPlacementApi、../scene/creation/useBoxDraw 的 BoxDrawApi
 * [OUTPUT]: 对外提供 CreationModeContext / useCreationMode()：共用角色放置、画框与当前视角取景
 * [POS]: director/panels 的创建模式注入点。两个 hook 的所有权仍在 DirectorEditor 的 EditorStage（它同时喂视口的指针路由与
 *        DirectorCanvas 的 ghost ref），空场操作与精修的「＋添加」菜单共用同一入口 —— 用 context 而不是把 hook 再调一次，
 *        否则同一模式会有两份互不知情的状态（P1 的并行版）。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React from 'react'
import type { BoxDrawApi } from '../scene/creation/useBoxDraw'
import type { CharacterPlacementApi } from '../scene/creation/useCharacterPlacement'

export type CreationModeApi = {
  placement: CharacterPlacementApi
  boxDraw: BoxDrawApi
  startPlacement: CharacterPlacementApi['start']
  captureCamera: () => void
  readOnly: boolean
}

export const CreationModeContext = React.createContext<CreationModeApi | null>(null)

export function useCreationMode(): CreationModeApi {
  const value = React.useContext(CreationModeContext)
  if (!value) throw new Error('useCreationMode 必须在 CreationModeContext.Provider 内使用')
  return value
}
