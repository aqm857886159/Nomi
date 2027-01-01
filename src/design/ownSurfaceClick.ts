import type { SyntheticEvent } from 'react'
import { FORM_CONTROL_SELECTOR } from './textEntry'

// 子控件自己处理点击：落在它们身上的点击，容器（行 / 卡片）不再当成「点在我身上」。
const OWN_CONTROLS = `${FORM_CONTROL_SELECTOR}, button, a`

/**
 * 容器 onClick / onPointerDown 判「这次点击是点在我这块空白或内容上」的唯一入口。
 * React 的合成事件会沿 React 树穿过 portal 冒泡（官方行为）：行里弹出的菜单选项在 body 下的 portal 中，
 * DOM 上不在行里，事件却会冒到行。所以先用 DOM 包含关系认「真落在我里面」，
 * 再放过行内的真控件——不再靠「排除哪些标签」的名单去猜 portal 子孙。
 */
export function isClickOnOwnSurface(event: SyntheticEvent<Element>): boolean {
  const target = event.target
  if (!(target instanceof Node) || !event.currentTarget.contains(target)) return false
  return !(target instanceof Element && target.closest(OWN_CONTROLS))
}
