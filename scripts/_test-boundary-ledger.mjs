// 测试夹具：把一本账 { reanchored, retirements, unverified, unreadable_symbols, moved } 摊成归属账的目录写法。
// 返回 { 仓库相对路径: 文件内容 }，一份合同一个文件，合同名进文件名。
import path from 'node:path'
import { BOUNDARIES_DIR } from './boundary-owners.mjs'
import { META_FILE, formatEntryJson } from './lib/entryDirectory.mjs'

export function boundaryLedgerFiles({ moved = [], ...buckets } = {}) {
  const contracts = {}
  for (const [bucket, rows] of Object.entries(buckets)) {
    if (!Array.isArray(rows)) continue
    for (const { contract, ...row } of rows) ((contracts[path.basename(contract, '.root-cause.json')] ??= {})[bucket] ??= []).push(row)
  }
  return Object.fromEntries([[META_FILE, { moved }], ...Object.entries(contracts).map(([name, value]) => [`${name}.json`, value])]
    .map(([name, value]) => [`${BOUNDARIES_DIR}/${name}`, formatEntryJson(value)]))
}
