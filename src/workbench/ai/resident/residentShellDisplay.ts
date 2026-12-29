import React from 'react'
import type { TFunction } from 'i18next'
import type { WorkspaceMode } from '../../workbenchStore'

export type ResidentSurface = Extract<WorkspaceMode, 'creation' | 'storyboard' | 'generation' | 'preview'>

/** 流末尾那一条是「还没解决的失败」。已被自动重试化解的错误（灰字一行）不算——否则收起的 logo 会为一件已经好了的事挂红点。 */
export function lastFlowFailed(flow: readonly { kind: string; recovered?: true }[]): boolean {
  const last = flow[flow.length - 1]
  return last?.kind === 'error' && !last.recovered
}

/** 一条对话在列表和提示里叫什么：他说的第一句话。一句都没说过 = 「未命名对话」，只贴了东西没写字 = 「图片」。 */
export function residentThreadName(thread: { title?: string } | undefined, t: TFunction): string {
  return thread?.title === undefined ? t('agentResident.untitledThread') : thread.title || t('agentResident.imageThread')
}

/**
 * 面板尺寸只有真实 DOM 知道。v4 的积木按面板高度 derive composer 上限，所以必须量。
 * 挂点用 callback ref：收起/展开切子树时观察器跟着换到新节点，0×0 直接丢掉。
 */
export function usePanelSize(): Readonly<{ width: number; height: number; measure: (node: HTMLElement | null) => void }> {
  const [size, setSize] = React.useState({ width: 390, height: 620 })
  const [node, measure] = React.useState<HTMLElement | null>(null)
  React.useLayoutEffect(() => {
    if (!node) return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box || box.width === 0 || box.height === 0) return
      setSize({ width: Math.round(box.width), height: Math.round(box.height) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return { ...size, measure }
}
