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

// 画布视频来源片段的右键顺序。缺失来源和导入文件各有自己的动作，不套这张表。
export function generatedClipMenu(uiText, mac = process.platform === 'darwin') {
  const mod = mac ? '⌘' : 'Ctrl+'
  const item = (key, shortcut = '', danger = false) => ({
    label: uiText('zh-CN', `timelineEditor.context.${key}`), shortcut, danger,
  })
  return [
    item('split', 'S'), item('trimLeft', 'Q'), item('trimRight', 'W'),
    item('copy', `${mod}C`), item('cut', `${mod}X`), item('paste', `${mod}V`), item('duplicate', `${mod}D`),
    item('rowUp', mac ? '⌥↑' : 'Alt+↑'), item('rowDown', mac ? '⌥↓' : 'Alt+↓'),
    { label: uiText('zh-CN', 'timelineEditor.regenerate'), shortcut: '', danger: false },
    item('mute'), item('delete', '⌫', true), item('deleteKeepGap', mac ? '⇧⌫' : 'Shift+⌫', true),
  ]
}
