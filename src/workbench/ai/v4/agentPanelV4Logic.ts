// Agent 面板 v4 · composer 高度与权限档的**纯计算**层。
//
// 为什么单独一层：这三件事（高度上限、权限映射、Enter 语义）都是「随输入 derive」的规则，
// 定稿 Composer 板把它们写成了表。规则住在组件里就只能靠截图证明；住在这里能单测。
import React from 'react'
import type { ProjectAgentApprovalPolicy } from '../../../../electron/shared/agentCapabilities/capabilityApprovalPolicy';
import type { ComposerMode, PermissionTier, V4Chip } from './agentPanelV4Types'
import { PERMISSION_POLICIES } from './agentPanelV4Types'
import type { V4ContextNoticeProps } from './AgentPanelV4Context'

/**
 * composer 的几何常量，逐项对着定稿样张的 `_agent.css` 抄：
 * `.composer .txt{padding:10px 12px 6px;line-height:1.5;min-height:44px}`（13px × 1.5 ≈ 20）、
 * `.composer .bar{padding:4px 8px 8px}` + `.cb{height:28px}` = 40、外框上下各 1px。
 */
const COMPOSER_LINE_HEIGHT = 20
const TEXT_PADDING = 16
const TEXT_MIN_HEIGHT = 44
const BAR_HEIGHT = 40
const BORDER = 2
/** 一行 chip（`.composer .att{padding:8px 10px 0}` + `.a{height:24px}`）。 */
const CHIP_ROW_HEIGHT = 32

const composerHeightForRows = (rows: number, chipRows: number): number =>
  Math.max(TEXT_MIN_HEIGHT, rows * COMPOSER_LINE_HEIGHT + TEXT_PADDING) +
  chipRows * CHIP_ROW_HEIGHT +
  BAR_HEIGHT +
  BORDER

/**
 * 由实测内容高度反推行数（2026-09-10 走查反馈：只数硬换行，长句软换行仍在
 * 「1 行」里内部滚动，框不长高）。textarea 的 `scrollHeight` 含自身 padding
 * （TEXT_PADDING，与定稿 `.txt` 的 10+6 对齐），去掉后除行高即行数。
 */
export function rowsFromContentHeight(contentHeight: number): number {
  return Math.max(1, Math.ceil((contentHeight - TEXT_PADDING) / COMPOSER_LINE_HEIGHT))
}

/** 定稿的「6 行」档：小面板与收起坞共用。 */
export const COMPOSER_SIX_LINE_CAP = composerHeightForRows(6, 0)

/**
 * 上限**随面板高度 derive，不写死**（定稿 Composer 板「上限怎么定」表）：
 * ≥800 → 面板高 40%；640–800 → 30%；<640 → 6 行；收起坞（结果全屏）→ 6 行，
 * 因为它压在画面上，不能盖住预览。
 */
export function maxComposerHeight(panelHeight: number, mode: ComposerMode | 'dock'): number {
  if (mode === 'dock') return COMPOSER_SIX_LINE_CAP
  if (panelHeight >= 800) return Math.round(panelHeight * 0.4)
  if (panelHeight >= 640) return Math.round(panelHeight * 0.3)
  return COMPOSER_SIX_LINE_CAP
}

/**
 * 实际高度 = 自然高度与上限取小。封顶后 textarea 内部滚动（组件负责），
 * 不弹「太长」提示——定稿高度③。
 */
export function composerHeight(
  panelHeight: number,
  mode: ComposerMode | 'dock',
  rows = 1,
  chipRows = 0,
): number {
  return Math.min(
    maxComposerHeight(panelHeight, mode),
    composerHeightForRows(Math.max(1, rows), Math.max(0, chipRows)),
  )
}

/** 组件侧入口：高度只是 props 的函数，没有 effect、没有测量副本。 */
export function useComposerHeight(
  panelHeight: number,
  mode: ComposerMode | 'dock',
  rows = 1,
  chipRows = 0,
): number {
  return React.useMemo(
    () => composerHeight(panelHeight, mode, rows, chipRows),
    [panelHeight, mode, rows, chipRows],
  )
}

/** 两档 → 仓库合同的 mode。零新概念。 */
export function approvalPolicyForTier(tier: PermissionTier): ProjectAgentApprovalPolicy {
  return PERMISSION_POLICIES[tier]
}

/**
 * Enter 发送 / Shift+Enter 换行 / 中文输入法 composition 期间 Enter 不发送。
 * 第三条是真坑：不判 isComposing 的话，选字时按 Enter 会把半截拼音发出去。
 */
export function shouldSubmitComposer(event: {
  key: string
  shiftKey: boolean
  isComposing: boolean
}): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing
}

/** 输入框上面此刻写哪一句，最多一句。 */
export function contextNotice(
  t: (key: string) => string,
  now: { compacting: boolean; detailsOpen: boolean; failure: string | undefined; full: boolean },
): V4ContextNoticeProps | null {
  if (now.compacting) return { tone: 'tidying', text: t('agentPanelV4.tidying') }
  // 弹窗开着时不写下面两句：弹窗里正在说同一件事，它的下沿也压在这一行上。
  if (now.detailsOpen) return null
  if (now.failure) return { tone: 'failed', text: now.failure }
  return now.full ? { tone: 'full', text: t('agentPanelV4.contextFull') } : null
}

/** 画布多选芯片展示形态：1–4 张全有封面出纯方图，单张走单胶囊，其余自动叠卡合并，结构上杜绝同名空白卡重复平铺。 */
export function classifyCanvasSelectionMode(nodes: readonly V4Chip[]): 'thumbs' | 'single' | 'stacked' {
  if (nodes.length && nodes.length <= 4 && nodes.every(node => node.cover && !node.deleted)) return 'thumbs'
  return nodes.length === 1 ? 'single' : 'stacked'
}
