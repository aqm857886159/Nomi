#!/usr/bin/env node
// 群码到期提醒（只读，永远退出 0）：剩余 ≤3 天就打印「去向用户要新码」。
// 故意不进 PR 的 CI / check:site：日期一到，所有无关 PR 都会红。由 SessionStart 的每日雷达（scripts/daily-radar-session.mjs）注入协调会话开场。
// 换码只做两件事：1) 把用户发来的微信截图跑 scripts/marketing/crop-community-qr.mjs，输出到 marketing/assets/community/group-qr.png；
// 2) 改 scripts/marketing/content.mjs 里 groupQr.expires；再 pnpm run build:site 重新生成首页。
import { pathToFileURL } from 'node:url'
import { committedHomeExpired, expiryInstant } from './marketing/community-qr.mjs'
import { shared } from './marketing/content.mjs'

const DAY = 86_400_000
export const REMIND_DAYS = 3 // 提前 3 天提醒：够用户来得及换新码

export function communityQrLines(now = Date.now()) {
  return communityQrReminder({ expires: shared.groupQr.expires, now, builtExpired: committedHomeExpired() }).lines
}

export function communityQrReminder({ expires, now = Date.now(), builtExpired = false }) {
  const remainingDays = Math.ceil((expiryInstant(expires) - now) / DAY)
  const lines = []
  if (remainingDays <= 0) {
    lines.push(`群码已于 ${expires} 00:00（北京时间）过期：官网页面脚本已自动只显示维护者码；请向用户要新码并按上面两步换码。`)
    if (!builtExpired) lines.push('已提交的首页仍是「未过期」状态，换码后重新 pnpm run build:site 即可（运行时脚本已经替换，访客看到的是对的）。')
  } else if (remainingDays <= REMIND_DAYS) {
    lines.push(`群码将在 ${expires} 00:00（北京时间）过期（剩余 ${remainingDays} 天）：现在去向用户要新码。`)
  }
  return { remainingDays, lines }
}

function main() {
  const { remainingDays, lines } = communityQrReminder({ expires: shared.groupQr.expires, builtExpired: committedHomeExpired() })
  if (lines.length === 0) {
    console.log(`群码到期日 ${shared.groupQr.expires}，还有 ${remainingDays} 天，无需处理。`)
    return
  }
  for (const line of lines) console.log(`提示：${line}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
