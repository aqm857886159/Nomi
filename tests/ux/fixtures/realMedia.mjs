// 真实素材的执行层（R13「四件真实」第④件，2026-09-14）。守一条不变量：
// **画布/性能/导入/导出/走查类测试要用登记过的真实素材；素材缺了就红，不许 skip、不许退回合成素材兜底。**
//
// 起因：2026-09-14 第一次拿用户真实素材（3840×2160 10-bit HEVC、1,380,939,031 字节）跑 Nomi，
// 当场炸两件——① 视频和图片导入不了画布；② S 规模（24 图 + 24 视频）20 秒进不了画布。
// 而画布性能基准跑了几十轮、留了 80 多份结果 JSON 一次都没红过：夹具用的是 ffmpeg `testsrc2`
// 合成的 960×540 平坦色块 PNG 与 2 秒 crf-35 的 720p H.264，解码成本接近零，且**直接写 project.json
// 快照**、导入一步都没走。输入假了，再严谨的断言也只是在证明「假输入下没事」。
//
// 为什么缺素材必须红而不是 skip：skip 就是「登记即放绿」（R17，旧 R28）——那条腿从第一天起
// 就是装饰，而 CI 里一片绿和「真的测过了」长得一模一样。
//
// 素材不进仓库（1.38 GB）：路径走 env NOMI_REAL_MEDIA_DIR，登记表只记规格与来源。
// 例外只有一类：`repoPath` 素材——早已在公开仓库里的真实镜头（不是合成色块），CI 上也在，
// 所以每个 PR 都跑的核心冒烟能用它（2026-09-22，docs/plan/2026-09-22-core-flow-smoke-three-defenses.md）。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const REGISTRY_FILE = path.join(repoRoot, 'tests/ux/real-media-fixtures.json')

export function readRealMediaRegistry() {
  return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'))
}

/**
 * 解析素材目录。读不到 env 就抛——**不回退到本机默认路径**：
 * 登记表里的 localDefaultDir 是给人看的提示，不是给脚本兜底的第二真相源
 * （兜底一旦存在，CI 上「没配 env」就会静默变成「跑了别的东西」）。
 */
export function resolveRealMediaDir({ env = process.env } = {}) {
  const registry = readRealMediaRegistry()
  const key = registry.mediaEnvVar
  const dir = env[key]
  if (!dir || dir.trim() === '') {
    throw new Error(
      `真实素材缺失：环境变量 ${key} 未设置。\n` +
        `  本机素材在 ${registry.localDefaultDir}\n` +
        `  跑法：export ${key}="${registry.localDefaultDir}"\n` +
        `  登记表：tests/ux/real-media-fixtures.json（素材不进仓库）`,
    )
  }
  return dir
}

/**
 * 要素材。缺一件就抛，消息里逐条列出缺什么、从哪补。
 * 派生素材（如从视频抽的 4K PNG）由调用方现场生成到 tmp，不落用户目录；从视频抽帧的那几件用下面的 deriveRegisteredFrames。
 */
export function requireRealMediaAssets(assetIds, { env = process.env } = {}) {
  const registry = readRealMediaRegistry()
  const wanted = assetIds && assetIds.length > 0 ? assetIds : registry.assets.map((a) => a.id)
  const entries = wanted.map((id) => {
    const asset = registry.assets.find((a) => a.id === id)
    if (!asset) throw new Error(`真实素材缺失：登记表里没有 id="${id}"`)
    return asset
  })
  // 仓库内素材（repoPath）不读 env：它们随仓库走，CI 上也在。只有要了本机素材库里的那几件才要 env——
  // 否则「只要仓库内真实素材」的冒烟会因为一个它根本不用的目录而在 CI 上恒红。
  const dir = entries.some((asset) => asset.relativePath) ? resolveRealMediaDir({ env }) : null
  const resolved = new Map()
  const missing = []
  for (const asset of entries) {
    const id = asset.id
    // 派生素材只有在「没随仓库提交成品」时才由调用方现场生成；带 repoPath 的派生素材（离线转好、已入库，
    // 如 video-canvas-follow-hand-1080p15）直接用仓库里那份——derivedFrom 此时只是来源记录。
    if (asset.derivedFrom && !asset.repoPath) {
      resolved.set(id, { ...asset, file: null, derived: true })
      continue
    }
    const file = asset.repoPath ? path.join(repoRoot, asset.repoPath) : path.join(dir, asset.relativePath)
    if (!fs.existsSync(file)) {
      missing.push(`  - ${id} → ${file}（来源：${asset.source}）`)
      continue
    }
    resolved.set(id, { ...asset, file, derived: false })
  }
  if (missing.length > 0) {
    throw new Error(`真实素材缺失（${missing.length} 件），不跳过、不退回合成素材：\n${missing.join('\n')}`)
  }
  return { dir, assets: resolved }
}

/**
 * 派生帧素材（登记表里 derivedFrom.assetId 指向一段视频、spec.format = png 的那几件，如 image-ai-shot-frame-png）：
 * 照 derivedFrom.how 从来源视频按给定时刻抽帧（PNG 无损）落到 outDir，逐张核登记下限（黑帧或解码失败远小于它）。
 * frames 是 [{ at: '秒', name: '文件名.png' }]，返回绝对路径，顺序同 frames。来源视频缺了照 requireRealMediaAssets 的规矩抛。
 */
export function deriveRegisteredFrames(frameAssetId, outDir, frames) {
  const frameAsset = readRealMediaRegistry().assets.find((asset) => asset.id === frameAssetId)
  const sourceId = frameAsset?.derivedFrom?.assetId
  if (!sourceId || frameAsset.spec?.format !== 'png') throw new Error(`登记表里的 ${frameAssetId} 不是从视频抽帧的派生素材`)
  const { assets } = requireRealMediaAssets([sourceId, frameAssetId])
  const video = assets.get(sourceId).file
  const { minBytes } = frameAsset.spec
  const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
  fs.mkdirSync(outDir, { recursive: true })
  return frames.map(({ at, name }) => {
    const file = path.join(outDir, name)
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at, '-i', video, '-frames:v', '1', file], { stdio: 'pipe' })
    const bytes = fs.statSync(file).size
    if (bytes < minBytes) throw new Error(`抽帧 ${name} 只有 ${bytes} 字节，低于登记下限 ${minBytes}（多半黑帧）`)
    return file
  })
}
