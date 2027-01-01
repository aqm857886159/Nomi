// 项目库顶部的通知位：换方式打开的那一条、适用当前平台的热修横幅。首次升级由根弹窗处理。
import React, { type JSX } from 'react'
import { HotfixBanner } from './HotfixBanner'
import { StartupRescueBanner } from './StartupRescueBanner'

export function UpdateNotices(): JSX.Element {
  return (
    <div data-library-notices="true" className="flex shrink-0 flex-col gap-3 empty:hidden">
      <StartupRescueBanner />
      <HotfixBanner />
    </div>
  )
}
