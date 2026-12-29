import { agentModelEntriesFromCatalog } from '../catalog/agentModelEntriesFromCatalog'
import { catalogRevisionToken, readCatalog } from '../catalog/catalogStore'
import { readVendorPreferenceSettings } from '../settings/vendorPreferenceSettings'
import { orderByVendorPreference } from '../shared/contracts/vendorPreference'
import type { AgentModelEntry, AgentModelSnapshot } from '../shared/agentCapabilities/availableModels'

let revision = 0
let cachedAvailableModels: {
  catalogToken: object
  orderedVendorKeys: readonly string[]
  entries: readonly AgentModelEntry[]
} | undefined

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * 桌面 Agent 可用模型清单的主进程唯一读源（目录 + 供应商排序偏好，按版本令牌与偏好顺序单槽缓存）。
 *
 * 渲染层不再通过 IPC 回传数百 KB 的 `availableModels`，pi 转录 JSONL 也不再逐轮落盘整张目录快照；
 * 目录文件字节变动、密钥解锁或供应商排序变化时，下一次读取自动失效重算。
 */
export function readLaneAvailableModels(): readonly AgentModelEntry[] {
  const catalogToken = catalogRevisionToken()
  const orderedVendorKeys = readVendorPreferenceSettings().orderedVendorKeys
  if (
    cachedAvailableModels
    && cachedAvailableModels.catalogToken === catalogToken
    && sameStringList(cachedAvailableModels.orderedVendorKeys, orderedVendorKeys)
  ) {
    return cachedAvailableModels.entries
  }
  const usable = agentModelEntriesFromCatalog(readCatalog())
    .filter((row) => row.availability.usable)
    .map((row) => (row.entry.displayName || !row.entry.label
      ? row.entry
      : { ...row.entry, displayName: row.entry.label }))
  const entries = Object.freeze(
    orderByVendorPreference(usable, orderedVendorKeys, (entry) => entry.vendor),
  )
  revision += 1
  cachedAvailableModels = {
    catalogToken,
    orderedVendorKeys: [...orderedVendorKeys],
    entries,
  }
  return entries
}

/** 按需读取，偏好顺序变化也算新版本。只返回已过滤和投影的条目，不往会话上下文写目录。 */
export function readLaneAgentModelSnapshot(knownRevision?: unknown): AgentModelSnapshot {
  const entries = readLaneAvailableModels()
  return knownRevision === revision ? { revision } : { revision, entries }
}
