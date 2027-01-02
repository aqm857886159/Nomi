// 「新建节点默认用哪个模型」的渲染侧快照（load-once + 模块级缓存 + 订阅）。
//
// 2026-11-27 AutoModel 板（SG-1 / SG-2 / SG-3）：
// - 收成 `image` / `video` 两项偏好（`schemaVersion: 2`）；缺席 = 「自动 · 实际模型名」。
// - 同提交删除旧「跟上次一样」本地记忆（`lastGenerationChoice` / `rememberGenerationChoice`）：
//   新卡默认写「自动 · 实际模型名」，不再跟随上一张卡的手选模型变化。
// - **`loaded` 仍是关键守卫**：首帧 IPC 尚未返回前不抢挑模型，避免把已设固定默认的用户新卡错写成自动模型。

import pLimit from 'p-limit'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  GENERATION_DEFAULT_MEDIA_KINDS,
  mediaKindForTaskKind,
  type GenerationDefaultMediaKind,
  type GenerationDefaultTaskKind,
  type GenerationModelDefault,
  type GenerationModelDefaults,
  type StarterVideoResolution,
} from '../../../../electron/shared/contracts/generationModelDefaultsContract'

/** 只按媒介（图片 / 视频）存默认；按任务另存一份的写法（已删的「按场景细分」）在类型上写不出来。 */
export type GenerationModelDefaultMap = Partial<Record<GenerationDefaultMediaKind, GenerationModelDefault>>

// 渲染层统一从本模块取类型与映射函数，避免直连主进程 settings 目录触发边界门岗。
export { mediaKindForTaskKind }
export type { GenerationDefaultMediaKind, GenerationDefaultTaskKind, GenerationModelDefault, StarterVideoResolution }

const EMPTY: GenerationModelDefaultMap = {}

let snapshot: GenerationModelDefaultMap = EMPTY
/** 盘上那份里「新装的人停在哪一格」。和两项默认分开放，设置页存两项时不会把它带丢。 */
let starterResolution: StarterVideoResolution | null = null
let loadPromise: Promise<GenerationModelDefaultMap> | null = null
let loaded = false
let confirmed = false
// 设置页和确认卡写同一份文件。排到自己时才带上前一笔确认过的另一项偏好。
const serialize = pLimit(1)
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

/** 同步读当前快照。**用它之前先问 generationModelDefaultsLoaded()**。 */
export function getGenerationModelDefaults(): GenerationModelDefaultMap {
  return snapshot
}

/**
 * 新装的人，视频「自动」停在哪一格；老用户 = null，「自动」照旧走推荐梯队。
 * 手选了固定视频模型时它还在（改回自动接着用），那时没点名的镜头本来就不走自动。
 * @internal 只给测试用：界面问 `getUnpickedVideoResolution`。
 */
export function getStarterVideoResolution(): StarterVideoResolution | null {
  return starterResolution
}

/**
 * 他没定过默认视频模型时，「自动」此刻停在哪一格——确认卡的两格、「直接生成」那一句都只问它。
 * 老用户、或在设置里定了固定视频模型的人 = null，两格不出来。
 */
export function getUnpickedVideoResolution(): StarterVideoResolution | null {
  return snapshot.video ? null : starterResolution
}

/** 偏好是否已经从磁盘装好。没装好时调用方必须等待订阅通知再落默认模型。 */
export function generationModelDefaultsLoaded(): boolean {
  return loaded
}

export function subscribeGenerationModelDefaults(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function applySnapshot(next: GenerationModelDefaultMap, starter: StarterVideoResolution | null, fromDisk = true): GenerationModelDefaultMap {
  snapshot = next
  starterResolution = starter
  confirmed = fromDisk
  loaded = true
  emit()
  return snapshot
}

/** 只取两项媒介默认；对面多给的任何字段（老主线版本写过的按场景细分）一律不进快照。 */
function toMap(value: GenerationModelDefaults | undefined): GenerationModelDefaultMap {
  const map: GenerationModelDefaultMap = {}
  for (const k of GENERATION_DEFAULT_MEDIA_KINDS) {
    const entry = value?.byKind?.[k]
    if (entry) map[k] = entry
  }
  return map
}

function toContract(map: GenerationModelDefaultMap, starter: StarterVideoResolution | null): GenerationModelDefaults {
  return { schemaVersion: 2, byKind: toMap({ schemaVersion: 2, byKind: map }), ...(starter ? { starterVideoResolution: starter } : {}) }
}

/**
 * load-once：多次调用共用同一个 in-flight promise，不会打多次 IPC。
 * 非 Electron 环境（浏览器测试/预览）没有 bridge → 落到空 map 并标记已装好。
 */
export function loadGenerationModelDefaults(): Promise<GenerationModelDefaultMap> {
  if (loaded) return Promise.resolve(snapshot)
  if (loadPromise) return loadPromise
  const bridge = getDesktopBridge()?.settings?.generationModelDefaults
  if (!bridge?.get) return Promise.resolve(applySnapshot(EMPTY, null, false))
  loadPromise = bridge
    .get()
    .then(value => applySnapshot(toMap(value), value?.starterVideoResolution ?? null, Boolean(value)))
    .catch(() => applySnapshot(EMPTY, null, false))
    .finally(() => {
      loadPromise = null
    })
  return loadPromise
}

/** 回执才是新值。写失败时重读，连读取也失败就保留上次确认的显示值，但不能用于授权。 */
async function refresh(): Promise<boolean> {
  confirmed = false
  try {
    const current = await getDesktopBridge()?.settings?.generationModelDefaults?.get()
    if (current) applySnapshot(toMap(current), current.starterVideoResolution ?? null)
  } catch {
    return false
  }
  return confirmed
}

async function store(next: GenerationModelDefaultMap, starter: StarterVideoResolution | null): Promise<boolean> {
  try {
    const stored = await getDesktopBridge()?.settings?.generationModelDefaults?.set(toContract(next, starter))
    if (stored && (stored.starterVideoResolution ?? null) === starter) {
      applySnapshot(toMap(stored), starter)
      return true
    }
  } catch (error) {
    logRendererWarn('generation-defaults-save-failed', undefined, error)
    // 对端可能写完才断开。即使重读正好是所选档位，本次授权也不能把丢失的回执当成功。
  }
  await refresh()
  return false
}

/** 保存模型默认值，不覆盖确认卡刚写入的清晰度。 */
export function saveGenerationModelDefaults(next: GenerationModelDefaultMap): Promise<GenerationModelDefaultMap> {
  return serialize(async () => {
    await loadGenerationModelDefaults()
    if (confirmed || await refresh()) await store(next, starterResolution)
    return snapshot
  })
}

/** 切入直接生成时即使没有卡也要排到已有写入之后。老用户和固定视频模型不补写。 */
export function rememberStarterVideoResolution(next: StarterVideoResolution | null): Promise<boolean> {
  return serialize(async () => {
    await loadGenerationModelDefaults()
    if (!confirmed && !await refresh()) return false
    const current = getUnpickedVideoResolution()
    if (next === current) return true
    if (!next || !current) return false
    return await store(snapshot, next) && getUnpickedVideoResolution() === next
  })
}

/** 仅供单测复位模块级状态。 @internal 只给测试用 */
export function resetGenerationModelDefaultsForTest(
  next: { defaults?: GenerationModelDefaultMap; starter?: StarterVideoResolution | null; loaded?: boolean } = {},
): void {
  snapshot = next.defaults ?? {}
  starterResolution = next.starter ?? null
  loaded = next.loaded ?? false
  confirmed = loaded
  loadPromise = null
  listeners.clear()
}
