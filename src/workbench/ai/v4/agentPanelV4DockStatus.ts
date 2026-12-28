// Agent 面板 v4 · 收起坞的**状态词表**与它的派生（2026-09-06 用户改：收起态回到 Nomi logo）。
//
// 为什么单独一个文件：收起后 logo 上叠的那一格是一个**判断**（宿主真相 → 用户该不该看一眼），
// 不是一段长相。把它留在组件里，就只能靠截图证明；单独放这里，「有一条待确认时入口怎么说」
// 这件事有单测钉着，而组件只负责画。
//
// 词表只有一份 owner（R14.1）：`V4DockStatus`。`residentActivity` 那个 store 是**另一个**面
// （剪辑面板系统最右侧那条图标条）的投影口，存的是已经算好的 token 类名而不是状态词——
// 两边不是同义词表，别把这五个词再抄一份过去。
import React from 'react'

/**
 * 五档**注意力状态**。各自的注释说的是「宿主那边发生了什么」，不是「长什么样」：长相只由
 * `NomiAgentFigure` 画（哪档对哪个姿势，唯一映射是 src/ui/app-shell/shell/nomiEntryLook.ts 的 `nomiEntryLook`）。
 * 这五个词另进旁边那句人话与 `data-agent-dock-status`。
 */
export type V4DockStatus =
  /** 没在跑、没在等、也没刚出事。 */
  | 'idle'
  /** 有回合活着。 */
  | 'running'
  /** 有介入槽在等用户裁决。 */
  | 'needs-confirm'
  /** 刚跑完（由 `useV4DockStatus` 掐 `V4_DOCK_DONE_HOLD_MS` 的表，然后自己落回 idle）。 */
  | 'done'
  /** 最后一件事是失败。 */
  | 'failed'

/** `done` 这一档停留多久（之后落回 `idle`）。够 tooltip 说完那句「刚做完」，不够变成一块常驻装饰。 */
const V4_DOCK_DONE_HOLD_MS = 2400

export type V4DockFacts = Readonly<{
  /** 有回合活着（`useAgentPanelV4Data` 的 `running`）。 */
  running: boolean
  /** 还在等用户裁决的介入条数。 */
  pendingCount: number
  /** 最后一件事是失败（面板级错误带，或流末尾那条 error）。 */
  failed: boolean
  /** 刚从「在跑」落到「不跑了」的那几秒（由 `useV4DockStatus` 掐表）。 */
  justFinished: boolean
}>

/**
 * 优先级：**等你确认 > 失败 > 运行中 > 刚完成 > 空闲**。
 *
 * 为什么等待排在失败前面：待确认是一个**还没发生、正卡着**的提问——用户不点，事情就停在那儿；
 * 失败已经发生完了，晚看一眼不会更糟。收起态只有一格能说话，就把它给那件还能被改变的事。
 */
export function resolveDockStatus(facts: V4DockFacts): V4DockStatus {
  if (facts.pendingCount > 0) return 'needs-confirm'
  if (facts.failed) return 'failed'
  if (facts.running) return 'running'
  if (facts.justFinished) return 'done'
  return 'idle'
}

/** 顶栏入口要的两份：合并状态（悬停那句中段、`data-agent-dock-status`）和脸的状态（不算待确认）。 */
export type V4DockStatuses = Readonly<{ status: V4DockStatus; faceStatus: V4DockStatus }>

/**
 * 一次求两份（NomiEntryTopbar 板 B5）：脸不看待确认——在做 + 等你确认时脸照样转，待确认由角标 / 胶囊另说；
 * 合并状态照 `resolveDockStatus` 的优先级。两份出自同一组事实、同一个「刚做完」，只在这里求，宿主不另调第二次。
 */
export function resolveDockStatuses(facts: V4DockFacts): V4DockStatuses {
  return { status: resolveDockStatus(facts), faceStatus: resolveDockStatus({ ...facts, pendingCount: 0 }) }
}

/** hover 那一行字 + 无障碍名共用同一句话（同一件事两个说法就是 R14.1 要横扫的东西）。 */
export type V4DockLabels = Readonly<{
  /** 动作名（「展开 Nomi」）——它是钮的无障碍名前半截。 */
  open: string
  idle: string
  running: string
  needsConfirm: (count: number) => string
  done: string
  failed: string
}>

export function dockStatusLabel(status: V4DockStatus, pendingCount: number, labels: V4DockLabels): string {
  if (status === 'needs-confirm') return labels.needsConfirm(pendingCount)
  if (status === 'failed') return labels.failed
  if (status === 'running') return labels.running
  if (status === 'done') return labels.done
  return labels.idle
}

/**
 * 「刚完成」是一段**时间**，宿主快照里没有这条记录——它只能由「在跑 → 不跑了」这次跳变掐表算出来。
 * 掐表在这个 hook 里、判断在 `resolveDockStatuses` 里：前者只有真实运行时才有意义，后者是纯函数、有单测。
 */
export function useV4DockStatus({
  conversation,
  running,
  toolInterrupted = false,
  pendingCount,
  failed,
}: {
  /** 说的是哪一段对话：「刚做完」只属于跑完的那一段，切到别的对话不带过去。 */
  conversation: string
  running: boolean
  toolInterrupted?: boolean
  pendingCount: number
  failed: boolean
}): V4DockStatuses {
  const [finishedIn, setFinishedIn] = React.useState<string | null>(null)
  const runningIn = React.useRef(running ? conversation : null)
  React.useEffect(() => {
    const finished = runningIn.current === conversation && !running
    runningIn.current = running ? conversation : null
    if (toolInterrupted) {
      setFinishedIn(null)
      return undefined
    }
    if (!finished) return undefined
    setFinishedIn(conversation)
    const timer = setTimeout(() => setFinishedIn(null), V4_DOCK_DONE_HOLD_MS)
    return () => clearTimeout(timer)
  }, [conversation, running, toolInterrupted])
  return resolveDockStatuses({ running, pendingCount, failed, justFinished: finishedIn === conversation && !toolInterrupted })
}
