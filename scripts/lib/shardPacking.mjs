// 按耗时把活分到几片（最长的先放，每次放进当前最轻的一片）。单测和 E2E 走查共用这一份分法。

/**
 * items：[{ key, seconds }]；already：每片已经被别的步骤占掉的秒数。
 * 确定性：同一批 items 不管什么次序进来，分出来都一样——每一片各自在自己的机器上算，算的必须是同一张表。
 */
export function packBySeconds(items, total, already = []) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`分片数必须是正整数，收到 ${total}`)
  const bins = Array.from({ length: total }, (_, index) => ({ items: [], seconds: already[index] ?? 0 }))
  for (const item of [...items].sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1))) {
    const bin = bins.reduce((lightest, candidate) => (candidate.seconds < lightest.seconds ? candidate : lightest))
    bin.items.push(item)
    bin.seconds += item.seconds
  }
  return bins
}
