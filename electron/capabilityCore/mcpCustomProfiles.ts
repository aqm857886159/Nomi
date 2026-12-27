import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJsonFile, retryOnSharingViolation, writeJsonFileAtomic } from '../jsonFile'
import { createDirectoryLeaseLock, type DirectoryLease } from '../shared/fileLeaseLock'
import { isBuiltinMcpClient } from '../shared/mcpClientRegistry'
import { capabilityCoreDir } from './security'

// 自定义 MCP 客户端 profile（把客户端身份从三值泛化成可注册）。
// 内置三客户端是注册表的种子；其余任意支持 MCP stdio 的工具按「名字 + 配置路径 + 格式」注册。
// 检测和手填共享一份登记。目录跟随当前实例，模块保持纯 Node 可用。
const PROFILES_FILE = 'mcp-client-profiles.json'

export function profilesPath(): string {
  return path.join(capabilityCoreDir(), PROFILES_FILE)
}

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

// null 表示不知道盘上有什么。只有目录项确实缺失才准许从空表开始。
function readProfiles(file: string): unknown[] | null {
  try {
    const raw = readJsonFile(file)
    return Array.isArray(raw) ? raw : null
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') return null
    try {
      return fs.lstatSync(file, { throwIfNoEntry: false }) ? null : []
    } catch {
      return null
    }
  }
}

/** 展示可以略过无法识别的行。写入必须从原始数组按键更新。 */
export function listCustomMcpProfiles(): McpClientProfile[] {
  return (readProfiles(profilesPath()) ?? []).map(normalizeCustomProfile).filter((p): p is McpClientProfile => p !== null)
}

class ProfileLockBusy extends Error { readonly code = 'EBUSY' }
class ProfileLockLost extends Error {}

const profileLock = createDirectoryLeaseLock({
  stem: PROFILES_FILE,
  ownerPrefix: 'mcp-profiles',
  label: 'MCP profiles',
  errors: {
    busy: (message, options) => new ProfileLockBusy(message, options),
    lost: (message, options) => new ProfileLockLost(message, options),
    publish: cause => new Error('Cannot publish MCP profile lease', { cause }),
  },
})

function releaseProfileLock(lease: DirectoryLease): void {
  try { profileLock.release(lease) } catch (error) {
    // Another writer can own the directory by now. Preserve unrelated release errors.
    if (!(error instanceof ProfileLockLost)) throw error
  }
}

function updateProfile(key: string, profile: McpClientProfile | null): boolean {
  const file = profilesPath()
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  let lease: DirectoryLease | undefined
  try {
    // 只在取锁时使用现有共享冲突预算。重试不能重放已经读过的快照。
    lease = retryOnSharingViolation(() => profileLock.acquire(dir, {}))
    const rows = readProfiles(file)
    if (!rows) return false
    const matches = (row: unknown) => row !== null && typeof row === 'object' && 'key' in row && row.key === key
    const previous = rows.find(matches)
    if (profile?.detected && previous) return false
    if (!profile && !previous) return false
    const next = rows.filter(row => !matches(row))
    if (profile) {
      const current = normalizeCustomProfile(previous)
      profile.sourceName ??= current?.sourceName
      if (next.length === rows.length - 1 && isDeepStrictEqual(current, profile)) return true
      next.push(profile)
    }
    profileLock.assertOwned(lease)
    writeJsonFileAtomic(file, next)
    return true
  } catch (error) {
    if (error instanceof ProfileLockBusy || error instanceof ProfileLockLost) return false
    throw error
  } finally {
    if (lease) releaseProfileLock(lease)
  }
}

/** 注册/更新一个自定义 profile；key 与内置三客户端冲突或非法则拒绝。 */
export function registerCustomMcpProfile(profile: unknown): McpClientProfile | null {
  const normalized = normalizeCustomProfile(profile)
  if (!normalized) return null
  if (isBuiltinMcpClient(normalized.key)) return null
  return updateProfile(normalized.key, normalized) ? normalized : null
}

/** 移除一个自定义 profile（内置不可删）。返回是否真的删了。 */
export function removeCustomMcpProfile(key: string): boolean {
  if (!CUSTOM_PROFILE_KEY.test(key) || isBuiltinMcpClient(key)) return false
  return updateProfile(key, null)
}
