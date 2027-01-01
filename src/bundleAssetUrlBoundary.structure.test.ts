// 结构保证：构建产物 URL 不得悄悄多出新的出现点（2026-07-30 根因修复的看门狗）。
//
// 背景：`new URL('./x.jpg', import.meta.url).href` 拿到的是**构建产物地址**——dev 下是
// dev server 的模块 URL（http://127.0.0.1:5273/src/...），打包版是带内容哈希的
// file://…/dist/assets/x-<hash>.jpg。这类值只在「当前这次构建、当前这台机器、当前这个环境」成立：
// 重新构建哈希就变、换环境协议就变、换机器路径就变。
// 引导示例项目曾把它写进节点结果 → 落盘进 project.json → 换成打包版打开即裂图 + CSP 拒载
// （见 docs/plan/2026-07-30-demo-asset-persisted-bundle-url.md）。
//
// 所以：这类 URL 只能**当场渲染**，绝不能进任何会持久化的状态。下面把现存出现点钉成白名单，
// 每条注明「为什么只渲染不落盘」。新增一处会红——那时请先回答：这个 URL 会不会被写进用户数据？
// 会 → 改走主进程落成项目资产（electron/onboarding/demoAssetSeed.ts 是范例）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readSource } from '../tests/setup/readTestInput'

const SRC_ROOT = path.dirname(fileURLToPath(import.meta.url))

/** 只渲染、不持久化 → 允许直接用构建产物 URL。键 = 相对 src/ 的路径。 */
const RENDER_ONLY_ALLOWLIST: Record<string, string> = {
  'assets/vendor-logos/index.ts':
    '品牌图资产的唯一登记处：只喂 <img src> 当场渲染，不进 catalog 也不进项目文件。' +
    '此前 config/knownVendors.ts、config/modelProviderIdentity.ts 与设计实验室夹具各写一份，' +
    '2026-09-14 收口成这一处（也正是「即梦挂了豆包的牌子」那个 bug 的根因）。',
  'workbench/generationCanvas/nodes/director/scene/character/mannequinAssets.ts':
    '导演台默认人偶 UAL GLB（网格 + 骨架 + 全部动作同一文件）：只喂 three 的 loader，不进节点结果，也不落项目。',
  'lib/removeBackground.ts': 'Worker 脚本地址：new Worker 当场消费，不是资产 URL。',
  'workbench/generationCanvas/videoDepth/videoDepthClient.ts':
    '深度推理 worker 的脚本地址：new Worker 当场消费，随这次运行结束即弃，不进节点结果也不落项目。',
  'devlab/designLab/videoNodeNext/videoNodeNextFixtures.ts':
    '设计实验室「视频节点的下一步」屏的样张素材（真实雨衣视频、胶片条缩略图、带人声的视频和旁白）：只喂实验室里的生产组件当场渲染，实验室仅有临时组件状态与种子内存节点，不持久化用户项目。',
}

const BUNDLE_ASSET_URL = /new URL\(\s*['"`][^'"`\n]+['"`]\s*,\s*import\.meta\.url\s*\)/

function collectSourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return collectSourceFiles(full)
    if (!/\.tsx?$/.test(entry.name)) return []
    // 测试自己用 import.meta.url 定位仓库路径，与「资源 URL」无关。
    if (/\.test\.tsx?$/.test(entry.name)) return []
    return [full]
  })
}

describe('构建产物 URL 的边界', () => {
  const offenders = collectSourceFiles(SRC_ROOT)
    .filter((file) => BUNDLE_ASSET_URL.test(readSource(file)))
    .map((file) => path.relative(SRC_ROOT, file).split(path.sep).join('/'))
    .sort()

  it('只出现在「只渲染不落盘」白名单里', () => {
    expect(offenders).toEqual(Object.keys(RENDER_ONLY_ALLOWLIST).sort())
  })

  it('引导目录一处都没有（示例成图必须走主进程 seed 成项目资产）', () => {
    expect(offenders.filter((file) => file.startsWith('workbench/onboarding/'))).toEqual([])
  })
})
