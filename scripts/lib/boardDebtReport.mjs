/** 把欠账汇总渲染成开会话提示文本；超过 3 天有 missing 且无在途 PR/分支的板标红醒目输出。 */
export function formatBoardDebtReport(summary, { color = false } = {}) {
  const red = (text) => (color ? `\x1b[31m${text}\x1b[0m` : text)
  const yellow = (text) => (color ? `\x1b[33m${text}\x1b[0m` : text)
  if (!summary || summary.owedBoards === 0) {
    return `✅ 拍板图欠账：全部 ${summary?.totalBoards ?? 0} 块已批板无欠账（missing=0，in-progress=0）`
  }
  const header = `【拍板图欠账】${summary.owedBoards}/${summary.totalBoards} 块已批板有欠账（missing ${summary.totalMissing} / in-progress ${summary.totalInProgress}），超 ${summary.overdueDays} 天有 missing 且无在途 PR/分支：${summary.overdueBoards} 块`
  const lines = [summary.overdueBoards > 0 ? red(header) : yellow(header)]
  if (summary.prLookupError) {
    lines.push(`  ⚠ 在途 PR 查询未成功（${summary.prLookupError}），以下仅比对了未合入分支`)
  }
  for (const b of summary.boards) {
    const counts = b.inProgress > 0 ? `missing ${b.missing} / in-progress ${b.inProgress}` : `missing ${b.missing}`
    const age = b.ageDays !== null ? `${b.ageDays} 天${b.approvedOn ? `（${b.approvedOn}）` : ''}` : '日期未知'
    const active = b.activeWork.length > 0
      ? b.activeWork.map((w) => (w.kind === 'pr' && w.branch ? `${w.ref} (${w.branch})` : w.ref)).join('、')
      : '无'
    if (b.overdue) {
      lines.push(red(`  🔴 [超期] ${b.boardKey} — 欠 ${counts} ｜ 已批 ${age} ｜ 在途：${active}`))
    } else {
      const icon = b.missing > 0 ? '🟡' : '🔵'
      lines.push(`  ${icon} ${b.boardKey} — 欠 ${counts} ｜ 已批 ${age} ｜ 在途：${active}`)
    }
  }
  return lines.join('\n')
}
