import fs from 'node:fs'
import path from 'node:path'
import { LAB_SCREENS, readLabStates } from '../../tests/ux/design-lab/labStates.mjs'
import { boardDay, isNonEmptyString } from './brandRule.mjs'

/**
 * 元素级组件与样张格门岗（从 check-board-parity.mjs 拆出以控制单文件体积）：
 * - R17（2026-11-15 起）：非 dropped 且非 change=remove/removed 的元素必填 component；
 * - R19（2026-12-31 起，「图就是软件」）：非 dropped 且非 change=remove/removed 的元素必填
 *   `labState: "<屏>/<格>"`，并用 `readLabStates` 核对那一格真在 design-lab 注册表里。旧板不追溯。
 */
export const ELEMENT_COMPONENT_REQUIRED_FROM = '2026-11-15'
export const LEGACY_COMPONENT_BASELINE_FILE = 'scripts/board-component-legacy.json'
export const LAB_STATE_REQUIRED_FROM = '2026-12-31'

const REMOVED_CHANGES = new Set(['remove', 'removed'])
const LAB_STATE_REF = /^([a-z0-9-]+)\/([a-z0-9-]+)$/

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

/** 元素是否未被删除：dropped 与 change=remove/removed 豁免，其余一律需要组件与样张格。 */
export function elementNeedsComponent(el) {
  if (!el || typeof el !== 'object') return false
  if (el.status === 'dropped') return false
  if (REMOVED_CHANGES.has(String(el.change ?? '').trim().toLowerCase())) return false
  return true
}

export const elementNeedsLabState = elementNeedsComponent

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

/** 按屏缓存 readLabStates 结果：返回该屏所有状态 id 的 Set；未知屏返回 null。 */
export function makeLabStateLookup(readStates = readLabStates, screens = LAB_SCREENS) {
  const cache = new Map()
  return (screenId) => {
    if (!Object.hasOwn(screens, screenId)) return null
    if (!cache.has(screenId)) {
      cache.set(screenId, new Set(readStates(screenId).map((state) => state.id)))
    }
    return cache.get(screenId)
  }
}

/** R19：新板（日期 ≥ 2026-12-31）每个没删的元素必须写 `labState: "<屏>/<格>"` 且该格真实存在。纯函数、可测。 */
export function checkElementLabStates({ board, manifest, date, labStateIdsOf }) {
  const day = boardDay(date, manifest)
  if (!day || day < LAB_STATE_REQUIRED_FROM) return []
  const tag = (msg) => `[${board}] ${msg}`
  const elements = Array.isArray(manifest?.elements) ? manifest.elements : []
  const lookup = labStateIdsOf ?? makeLabStateLookup()
  const errors = []
  for (const el of elements) {
    if (!elementNeedsLabState(el)) continue
    const where = `元素 ${el.id ?? '?'}`
    if (!isNonEmptyString(el.labState)) {
      errors.push(tag(`${where}（${day} 起的板）必须写 labState: "<屏>/<格>"，指向 design-lab.html 里真实组件的样张格`))
      continue
    }
    const ref = el.labState.trim()
    const match = LAB_STATE_REF.exec(ref)
    if (!match) {
      errors.push(tag(`${where} 的 labState「${ref}」格式不对，必须写成 "<屏>/<格>"（如 editing/edit-01-clip-library）`))
      continue
    }
    const [, screen, stateId] = match
    const states = lookup(screen)
    if (states === null) {
      errors.push(tag(`${where} 的 labState「${ref}」里的屏「${screen}」不在 design-lab 注册表里`))
    } else if (!states.has(stateId)) {
      errors.push(tag(`${where} 的 labState「${ref}」在 ${screen} 屏的注册表里找不到这一格`))
    }
  }
  return errors
}
