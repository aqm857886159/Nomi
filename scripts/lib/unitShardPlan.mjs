// 单测怎么分到几台：按每个文件上次真跑了多久摊匀（vitest 自带的分法只按路径哈希平分文件数，
// 2026-12 主干三片是 16.7 / 17.6 / 24.7 分钟，合并请求等的就是最慢那片）。
//
// 时长从哪来：vitest.config.ts 挂的 reporter 每次分片跑完打印 `[unit-file]` 行，scripts/refresh-unit-durations.mjs 从
// 最近一次绿的主干日志里读出来，写进 scripts/unit-durations.json；每周自动刷新一次、有变化就开合并请求。
// 过期了会怎样：只会让某一片稍长，不会漏跑。表里没有的文件按其余文件的平均算；表里有、仓库里没有的不参与。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BaseSequencer } from 'vitest/node'
import { packBySeconds } from './shardPacking.mjs'

export const UNIT_DURATIONS = JSON.parse(readFileSync(new URL('../unit-durations.json', import.meta.url), 'utf8'))

/** 每一片分到的 key。files：[{ key, file }]，file 是相对仓库根的路径。最后一片后面还跟着别的套件，先垫上它们的时间。 */
export function planUnitShards(files, total, durations = UNIT_DURATIONS) {
  const items = files.map(({ key, file }) => ({ key, seconds: durations.files[file] ?? durations.otherFileSeconds }))
  const already = Array.from({ length: total }, (_, index) => (total > 1 && index === total - 1 ? durations.besideLastShardSeconds : 0))
  return packBySeconds(items, total, already).map((bin) => ({ keys: new Set(bin.items.map((item) => item.key)), seconds: bin.seconds }))
}

/** 接在 vitest 自带的 sequence.sequencer 口子上：只换「怎么分片」，片内仍是它自己的次序，再把慢的提前（免得最慢那份最后才开始）。 */
export class DurationSequencer extends BaseSequencer {
  #file(spec) {
    return path.relative(this.ctx.config.root, spec.moduleId).replaceAll('\\', '/')
  }

  #key(spec) {
    return `${spec.project.name}:${this.#file(spec)}`
  }

  async shard(specs) {
    const { index, count } = this.ctx.config.shard
    const { keys } = planUnitShards(specs.map((spec) => ({ key: this.#key(spec), file: this.#file(spec) })), count)[index - 1]
    return specs.filter((spec) => keys.has(this.#key(spec)))
  }

  async sort(specs) {
    const ordered = await super.sort(specs)
    if (!this.ctx.config.shard) return ordered
    const seconds = (spec) => UNIT_DURATIONS.files[this.#file(spec)] ?? 0
    return ordered.sort((a, b) => seconds(b) - seconds(a))
  }
}
