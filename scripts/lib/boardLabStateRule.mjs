import fs from 'node:fs'
import path from 'node:path'
import { boardDay, isNonEmptyString } from './brandRule.mjs'

/**
 * 元素级组件门岗与手填清单停用闸（从 check-board-parity.mjs 拆出以控制单文件体积）：
 * - R17（2026-11-15 起）：非 dropped 且非 change=remove/removed 的元素必填 component；
 * - R19（2026-12-31 起，停掉手填清单）：新界面不再写 board.json，批过的样张格就是清单；
 *   日期 ≥ 2026-12-31 的板清单直接判红（旧板暂留不追溯，但旧日期目录也不许新增，由 boardApprovalSource 拦）。
 */
export const ELEMENT_COMPONENT_REQUIRED_FROM = '2026-11-15'
export const LEGACY_COMPONENT_BASELINE_FILE = 'scripts/board-component-legacy.json'
export const BOARD_MANIFEST_FROZEN_FROM = '2026-12-31'

const REMOVED_CHANGES = new Set(['remove', 'removed'])

export function loadLegacyComponentBaseline(root) {
  const file = path.join(root, LEGACY_COMPONENT_BASELINE_FILE)
  if (!fs.existsSync(file)) return {}
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
  return doc && typeof doc.boards === 'object' && doc.boards !== null ? doc.boards : {}
}

/** 合法的 element.component：非空字符串，或带非空 file 的对象（如 { file, action }）。 */
export function hasElementComponent(component) {
  if (isNonEmptyString(component)) return true
  if (component && typeof component === 'object' && !Array.isArray(component)) {
    return isNonEmptyString(component.file)
  }
  return false
}

/** 元素是否未被删除：dropped 与 change=remove/removed 豁免，其余一律需要组件。 */
export function elementNeedsComponent(el) {
  if (!el || typeof el !== 'object') return false
  if (el.status === 'dropped') return false
  if (REMOVED_CHANGES.has(String(el.change ?? '').trim().toLowerCase())) return false
  return true
}

export function checkElementComponents({ board, manifest, date, legacyComponentCounts }) {
  const tag = (msg) => `[${board}] ${msg}`
  const elements = Array.isArray(manifest?.elements) ? manifest.elements : []
  let allowedMissing = 0
  if (legacyComponentCounts && typeof legacyComponentCounts === 'object') {
    const key = date ? `${date}/${board}` : null
    allowedMissing = key && Object.hasOwn(legacyComponentCounts, key) ? Number(legacyComponentCounts[key]) || 0 : 0
  } else if (legacyComponentCounts === undefined) {
    const day = boardDay(date, manifest)
    if (day && day < ELEMENT_COMPONENT_REQUIRED_FROM) return []
  }
  const missing = elements.filter((el) => elementNeedsComponent(el) && !hasElementComponent(el.component))
  if (missing.length <= allowedMissing) return []
  if (allowedMissing === 0) {
    return missing.map((el) => tag(`元素 ${el.id ?? '?'} 既不是 dropped 也不是 change=remove，必须写 component（生产组件/文件路径，或 { file, action }）`))
  }
  return [tag(`缺 component 的元素涨到了 ${missing.length} 个（存量冻结上限 ${allowedMissing}，只减不增）：${missing.map((el) => el.id ?? '?').join('、')}`)]
}

/** R19：2026-12-31 起停掉手填清单，不许新增 board.json（批过的样张格就是清单）。纯函数、可测。 */
export function checkNoNewBoardManifest({ board, manifest, date }) {
  const day = boardDay(date, manifest)
  if (!day || day < BOARD_MANIFEST_FROZEN_FROM) return []
  return [
    `[${board}] ${day} 起手填清单（board.json）已停掉，不许新增：新界面直接写成组件放进 design-lab.html，批过的格就是清单（见 docs/engineering/design-pipeline.md）`,
  ]
}
