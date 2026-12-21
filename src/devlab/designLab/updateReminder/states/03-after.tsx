// 设计实验室 · 屏「应用内更新提醒」· 更新后：第一次打开新版本，一次性版本亮点弹窗；跳了几版合成一张。
// 格子渲染的是生产组件的 View 件（夹具数据）；真页面 / 真顶栏见 updateReminderLabKit.tsx 顶部说明。
import React from 'react'
import type { LabState } from '../../labScreen'
import { LibraryStage, ShowcaseStage } from '../updateReminderLabKit'

const SOURCE = '协调会话 10-08 brief-D-update：应用内更新提醒推荐方案（胶囊进顶栏 / 热修横幅 / 当前语言摘要弹窗 / 退出时装 / Mac 三步 / 更新后弹窗）'

export const UPDATE_AFTER_STATES: readonly LabState[] = [
  {
    id: 'update-09-whats-new-zh',
    name: '⑨ 更新后第一次打开：已更新到 0.23.1 + 标题句 + 改进 + 完整说明 + ✕，只出一次（中文）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <LibraryStage locale={'zh-CN'} scenario={{ updatedCard: { to: '0.23.1', chain: ['0.23.1'] } }} />,
  },
  {
    id: 'update-09-whats-new-en',
    name: '⑨ 更新后第一次打开：已更新到 0.23.1 + 标题句 + 改进 + 完整说明 + ✕，只出一次（English）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <LibraryStage locale={'en'} scenario={{ updatedCard: { to: '0.23.1', chain: ['0.23.1'] } }} />,
  },
  {
    id: 'update-09-whats-new-zh-dark',
    name: '⑨ 更新后第一次打开：已更新到 0.23.1 + 标题句 + 改进 + 完整说明 + ✕，只出一次（中文 · 暗色）',
    source: SOURCE,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <LibraryStage locale={'zh-CN'} scenario={{ updatedCard: { to: '0.23.1', chain: ['0.23.1'] } }} />,
  },
  {
    id: 'update-09-whats-new-merged-zh',
    name: '⑨ 跳版合成：从 0.22.5 更新到 0.23.1（0.23.1 + 0.23.0 两份说明合成一张，取最新标题、从新到旧）（中文）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <LibraryStage locale={'zh-CN'} scenario={{ updatedCard: { from: '0.22.5', to: '0.23.1', chain: ['0.23.1', '0.23.0'] } }} />,
  },
  {
    id: 'update-09-whats-new-merged-en',
    name: '⑨ 跳版合成：从 0.22.5 更新到 0.23.1（0.23.1 + 0.23.0 两份说明合成一张，取最新标题、从新到旧）（English）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <LibraryStage locale={'en'} scenario={{ updatedCard: { from: '0.22.5', to: '0.23.1', chain: ['0.23.1', '0.23.0'] } }} />,
  },
  {
    id: 'release-showcase-zh-light',
    name: '版本亮点 · 更新前 · 下载与本地数据说明（zh-CN · light）',
    source: 'docs/plan/2026-12-21-release-showcase.md',
    coverage: 'component-only',
    scheme: 'light',
    render: () => <ShowcaseStage locale="zh-CN" view="available" />,
  },
  {
    id: 'release-showcase-zh-dark',
    name: '版本亮点 · 更新后 · 直接试用（zh-CN · dark）',
    source: 'docs/plan/2026-12-21-release-showcase.md',
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <ShowcaseStage locale="zh-CN" view="whats-new" />,
  },
  {
    id: 'release-showcase-en-light',
    name: '版本亮点 · 更新前 · 下载与本地数据说明（en · light）',
    source: 'docs/plan/2026-12-21-release-showcase.md',
    coverage: 'component-only',
    scheme: 'light',
    render: () => <ShowcaseStage locale="en" view="available" />,
  },
  {
    id: 'release-showcase-en-dark',
    name: '版本亮点 · 更新后 · 直接试用（en · dark）',
    source: 'docs/plan/2026-12-21-release-showcase.md',
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <ShowcaseStage locale="en" view="whats-new" />,
  },
  {
    id: 'release-showcase-ready-zh-dark',
    name: '版本亮点 · 下载就绪 · 封面与重启体验（zh-CN · dark）',
    source: 'docs/plan/2026-12-21-release-showcase.md',
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <ShowcaseStage locale="zh-CN" view="ready" />,
  },
]
