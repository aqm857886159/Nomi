#!/usr/bin/env node
// 官网「暂时停用」名单上线前的检查：名字软件认不认得、格式对不对。用的就是软件读名单的那个函数，两边不会各认各的。
// 软件读到不认识的会跳过（照常能用），所以写错一个字的后果是「没停住」——只能在上线前拦。
// 用法：node --import tsx scripts/check-site-paused-features.mts [文件，默认 marketing/paused-features.json]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAUSABLE_FEATURES, readPausedList } from '../electron/shared/contracts/pausedFeatures'

const file = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'marketing', 'paused-features.json')
const { list, problems } = readPausedList(fs.readFileSync(file, 'utf8'))
if (problems.length) {
  console.error(`✖ 停用名单有 ${problems.length} 处软件读不懂：\n${problems.map((problem) => `  - ${problem}`).join('\n')}`)
  console.error(`  能停的功能只有：${PAUSABLE_FEATURES.join('、')}。写法见 docs/engineering/pause-a-broken-feature.md`)
  process.exitCode = 1
} else {
  const held = list.heldUpdates.map(({ version, platform, arch }) => [version, platform ?? '所有系统', arch ?? '所有芯片'].join(' '))
  console.log(`✅ 停用名单：停用的功能 ${list.pausedFeatures.join('、') || '没有'}；停住的更新 ${held.join('、') || '没有'}`)
}
