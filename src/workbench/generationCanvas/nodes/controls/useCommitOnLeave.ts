import React from 'react'

/**
 * 手敲的值怎么离开都算数（回车、移开焦点、浮层在外面被按下时整个卸掉），只有 `drop`（Esc）作罢。
 * 一次敲完只交一次；交不交、交成什么由 `commit` 决定。
 */
export function useCommitOnLeave(commit: (text: string) => void): {
  type: (text: string) => void
  drop: () => void
  settle: () => void
} {
  // 敲了还没交的那一串。交或作罢都清掉，所以离开焦点和卸掉两条路只会有一条写进去。
  const pending = React.useRef<string | null>(null)
  const latest = React.useRef(commit)
  latest.current = commit
  const entry = React.useMemo(() => ({
    type: (text: string) => { pending.current = text },
    drop: () => { pending.current = null },
    settle: () => {
      const text = pending.current
      pending.current = null
      if (text !== null) latest.current(text)
    },
  }), [])
  // 容器在外面 pointerdown 那一刻卸掉输入框，浏览器来不及发 blur：卸掉时补交。要赶在随后的 click 读值之前，所以用 layout。
  React.useLayoutEffect(() => () => entry.settle(), [entry])
  return entry
}
