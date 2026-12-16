// 时间轴片段的 DOM 顺序是按 id 排的（见 TimelineTrack.clipsInDomOrder），不是时间顺序。
// 走查要「第 N 段」就必须按屏幕上的左右位置取：先读出每段的 id 与左边界，排好序，再返回按 id 定位的 locator。
export async function clipByTime(clips, index) {
  const rows = await clips.evaluateAll((nodes) => nodes
    .map((node) => ({ id: node.getAttribute('data-clip-id'), left: node.getBoundingClientRect().left, width: node.getBoundingClientRect().width }))
    .filter((row) => row.id && row.width > 0))
  rows.sort((a, b) => a.left - b.left)
  const row = rows[index]
  if (!row) throw new Error(`clipByTime: only ${rows.length} visible clips, wanted index ${index}`)
  return clips.and(clips.page().locator(`[data-clip-id="${row.id}"]`)).first()
}
