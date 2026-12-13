import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { isBuiltinMcpClient } from '../shared/mcpClientRegistry'
import { profilesPath } from './mcpDetectedClients'

// 自定义 MCP 客户端 profile（把客户端身份从三值泛化成可注册）。
// 内置三客户端是注册表的种子；其余任意支持 MCP stdio 的工具按「名字 + 配置路径 + 格式」注册。
// 持久化到 capabilityCoreDir()（~/.nomi/capability-core，见 mcpDetectedClients.ts）——app 侧与 bare-Node
// CLI 端算同一处，检测（mcpNodeLauncher）与注册（GUI）共用单一真相源。

export type McpClientProfile = {
  key: string
  label: string
  format: 'json' | 'toml'
  configPath: string
  isBuiltin: boolean
  /** true = 自动检测到的客户端（自报名字，尚未配置路径）；false = 用户手动注册（有 configPath）。 */
  detected: boolean
  /** 检测时的原始自报名字（detected 改名后保留，用于检测去重）。 */
  sourceName?: string
}

const CUSTOM_PROFILE_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/

function normalizeCustomProfile(value: unknown): McpClientProfile | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (typeof raw.key !== 'string' || !CUSTOM_PROFILE_KEY.test(raw.key)) return null
  if (typeof raw.label !== 'string' || !raw.label.trim()) return null
  if (raw.format !== 'json' && raw.format !== 'toml') return null
  if (typeof raw.configPath !== 'string') return null
  const detected = raw.detected === true
  if (!detected && !path.isAbsolute(raw.configPath)) return null
  return {
    key: raw.key,
    label: raw.label.trim(),
    format: raw.format,
    configPath: raw.configPath,
    isBuiltin: false,
    detected,
    sourceName: typeof raw.sourceName === 'string' ? raw.sourceName : undefined,
  }
}

/** 读自定义 profile 列表（内置三客户端不在此，它们是 CLIENTS 种子）。 */
export function listCustomMcpProfiles(): McpClientProfile[] {
  try {
    const raw = readJsonFile(profilesPath())
    if (!Array.isArray(raw)) return []
    return raw.map(normalizeCustomProfile).filter((p): p is McpClientProfile => p !== null)
  } catch {
    return []
  }
}

/** 注册/更新一个自定义 profile；key 与内置三客户端冲突或非法则拒绝。 */
export function registerCustomMcpProfile(profile: unknown): McpClientProfile | null {
  const normalized = normalizeCustomProfile(profile)
  if (!normalized) return null
  if (isBuiltinMcpClient(normalized.key)) return null
  const next = listCustomMcpProfiles().filter((p) => p.key !== normalized.key)
  next.push(normalized)
  writeJsonFileAtomic(profilesPath(), next)
  return normalized
}

/** 移除一个自定义 profile（内置不可删）。返回是否真的删了。 */
export function removeCustomMcpProfile(key: string): boolean {
  if (!CUSTOM_PROFILE_KEY.test(key) || isBuiltinMcpClient(key)) return false
  const current = listCustomMcpProfiles()
  const next = current.filter((p) => p.key !== key)
  if (next.length === current.length) return false
  writeJsonFileAtomic(profilesPath(), next)
  return true
}
