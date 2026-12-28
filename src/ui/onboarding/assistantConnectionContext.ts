import React from 'react'
import type { AssistantClientKey, AssistantVerifyPhase } from './assistantActivationState'

export type AssistantCheckResults = Partial<Record<AssistantClientKey, AssistantVerifyPhase>>

// 在同一个设置窗口内共享管理页已经做过的检查。不跨窗口保存，不在模型页另起握手。
export const AssistantConnectionContext = React.createContext<{
  results: AssistantCheckResults
  setResults: React.Dispatch<React.SetStateAction<AssistantCheckResults>>
} | null>(null)
