#!/usr/bin/env node
// 官网「暂时停用」名单上线前的检查：名字软件认不认得、格式对不对。用的就是软件读名单的那个函数，两边不会各认各的。
// 软件读到不认识的会跳过（照常能用），所以写错一个字的后果是「没停住」——只能在上线前拦。
// 用法：node --import tsx scripts/check-site-paused-features.mts [文件，默认 marketing/paused-features.json]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_VENDOR_SEEDS } from '../electron/catalog/builtinVendorSeeds'
import { builtinCatalogModelKeys } from '../electron/catalog/seedBuiltins'
import { PAUSABLE_FEATURES, PAUSED_LIST_MAX_BYTES, readPausedList } from '../electron/shared/contracts/pausedFeatures'

const file = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'marketing', 'paused-features.json')
const bytes = fs.readFileSync(file)
const { list, problems } = readPausedList(bytes.toString('utf8'))
if (bytes.byteLength > PAUSED_LIST_MAX_BYTES) {
  problems.push(`名单有 ${bytes.byteLength} 字节，软件最多接收 ${PAUSED_LIST_MAX_BYTES} 字节`)
}
if (problems.length) {
  console.error(`✖ 停用名单有 ${problems.length} 处软件读不懂：\n${problems.map((problem) => `  - ${problem}`).join('\n')}`)
  console.error(`  能停的功能只有：${PAUSABLE_FEATURES.join('、')}。写法见 docs/engineering/pause-a-broken-feature.md`)
  process.exitCode = 1
} else {
  const held = list.heldUpdates.map(({ version, platform, arch }) => [version, platform ?? '所有系统', arch ?? '所有芯片'].join(' '))
  const models = list.pausedModels.map(({ vendor, model }) => `${vendor}/${model}`)
  console.log(`✅ 停用名单：停用的功能 ${list.pausedFeatures.join('、') || '没有'}；停用的模型 ${models.join('、') || '没有'}；停住的更新 ${held.join('、') || '没有'}`)
  // 只提醒不拦：创作者自己加的模型也能停，而它们不在内置目录里。
  for (const { vendor, model } of list.pausedModels) {
    const known = builtinCatalogModelKeys(vendor)
    if (known.has(model)) continue
    console.warn(known.size
      ? `⚠️ ${vendor} 的内置模型里没有「${model}」。打错一个字就停不住；内置的有：${[...known].join('、')}`
      : `⚠️ 内置供应商里没有「${vendor}」。打错一个字就停不住；内置的有：${BUILTIN_VENDOR_SEEDS.map((seed) => seed.key).join('、')}`)
  }
}
