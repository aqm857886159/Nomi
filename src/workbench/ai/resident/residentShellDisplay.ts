import React from 'react'
import type { TFunction } from 'i18next'
import type { WorkspaceMode } from '../../workbenchStore'

export type ResidentSurface = Extract<WorkspaceMode, 'creation' | 'storyboard' | 'generation' | 'preview'>

/** 一条对话在列表和提示里叫什么：他说的第一句话。一句都没说过 = 「未命名对话」，只贴了东西没写字 = 「图片」。 */
export function residentThreadName(thread: { title?: string } | undefined, t: TFunction): string {
  return thread?.title === undefined ? t('agentResident.untitledThread') : thread.title || t('agentResident.imageThread')
}

/**
 * 面板尺寸只有真实 DOM 知道。v4 的积木按面板高度 derive composer 上限，所以必须量。
 *
 * 挂点是 **callback ref**，不是 `useRef` + `useEffect([ref])`。后者量的是「首次挂载时
 * `ref.current` 指的那个节点」，而这个组件收起时整棵子树换成另一棵（收起态的外壳没有这个挂点），
 * 展开时再换回来——ref 对象本身没变，effect 因此**永远不会重跑**，观察器一直盯着那个已经
 * 从文档里摘掉的旧节点。摘掉的节点浏览器报 0×0，于是收起那一刻 size 被写成 `{0,0}`；
 * 再展开时没有任何东西重新量它，面板就以 0×0 渲染——**一块空白的 Agent 面板**。
 * （2026-09-06 真机走查实测：外壳 339×745，面板 2×2，只剩两条边框。）
 *
 * callback ref 在节点每次换人时都跑一遍，观察器跟着换到新节点上——这才是「量的是当下这个盒子」。
 * 0×0 另外直接丢掉：一个真实布局里的面板不会是 0 宽 0 高，那个数只可能来自已经摘掉的节点。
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
