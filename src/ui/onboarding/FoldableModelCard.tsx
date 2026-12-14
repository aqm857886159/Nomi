/**
 * 折叠摘要卡外壳（模型接入面板方案 A）。
 *
 * 一套折叠语言，预置供应商卡 / 「其他模型」卡共用（P1 单一来源，P4 通用）：
 * 默认折成一行（logo + 名/副标题 + 状态胶囊 + chevron），点 header 就地展开 body。
 * 样张：docs/design/mockups/onboarding-panel-A.html；规范：docs/plan/2026-06-07-onboarding-panel-redesign.md §5.1
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS } from '../../design'
import { cn } from '../../utils/cn'
import type { MODEL_ACCESS_ENTRY } from '../../../electron/shared/contracts/modelAccessCapabilities'
import type { ConnectionStatusPresentation } from '../../../electron/shared/modelStatusPresentation'
import { ModelStatusMark } from './ModelStatusMark'

type ModelAccessEntryId = (typeof MODEL_ACCESS_ENTRY)[keyof typeof MODEL_ACCESS_ENTRY]

type FoldableModelCardProps = {
  /** logo 内容：字形（如 'A'）、Tabler 图标或 <img> brand logo。 */
  glyph: React.ReactNode
  /** logo 色调：ink=深底白字 / soft=浅底灰字 / logo=白底带边框留白（承载图片 logo）。 */
  glyphTone?: 'ink' | 'soft' | 'logo'
  name: string
  subtitle: string
  /** ok=绿点常态 / todo=灰点待办 / error=红底红字（需要用户行动的异常，值得跳出来）。 */
  status?: 'ok' | 'todo' | 'error'
  /** 状态胶囊文案；缺省按 status：ok→已连通 / todo→待接入。 */
  statusLabel?: string
  /**
   * 模型连接卡（内置家 / 自接家）用：胶囊的词和点色只从展示投影来（ModelStatusMark，和设置列表行同一处）。
   * 给了它，status / statusLabel 不再看——其余卡（本地、会员、助手）仍按自己的 status 画。
   */
  modelStatus?: ConnectionStatusPresentation
  /** 名字右侧的软标（如「新手推荐」）；不传则不显。 */
  badge?: React.ReactNode
  /** header 最右侧动作槽（如删除图标）。独立于展开 toggle——渲染成 toggle button 的兄弟节点，
   *  避免 button 套 button（HTML/无障碍非法）；不传则不显，不影响其它卡。 */
  headerAction?: React.ReactNode
  defaultExpanded?: boolean
  /** 模型设置页使用：摘要行进入右侧连接页，不在当前列表原地展开。 */
  onOpenDetails?: () => void
  /** 连接详情页使用：复用同一张卡的真实控制区，但固定展开且不再显示折叠按钮。 */
  detailMode?: boolean
  /** Stable, non-visual user-entry contract used by real Electron journeys. */
  dataAccessEntry?: ModelAccessEntryId | `${ModelAccessEntryId} ${string}`
  children: React.ReactNode
}

export function FoldableModelCard({
  glyph,
  glyphTone = 'ink',
  name,
  subtitle,
  status = 'todo',
  statusLabel,
  modelStatus,
  badge,
  headerAction,
  defaultExpanded = false,
  onOpenDetails,
  detailMode = false,
  dataAccessEntry,
  children,
}: FoldableModelCardProps): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(defaultExpanded)
  const visible = detailMode || expanded
  const bodyId = React.useId()

  return (
    <div data-model-access-entry={dataAccessEntry} className="border border-nomi-line rounded-nomi bg-nomi-paper overflow-hidden">
      {/* header 行：展开 toggle（flex-1 button）+ 可选动作槽（兄弟节点，非嵌套）。 */}
      <div className={cn('flex items-center', visible && 'bg-nomi-ink-05')}>
      {detailMode ? (
        <div className="flex flex-1 min-w-0 items-center gap-3 p-3 text-left">
          <span
            className={cn(
              'size-7 rounded-nomi-sm grid place-items-center shrink-0 overflow-hidden text-body-sm font-semibold',
              glyphTone === 'logo' && 'bg-nomi-paper border border-nomi-line p-0.5',
              glyphTone === 'soft' && 'bg-nomi-ink-05 text-nomi-ink-60',
              glyphTone === 'ink' && 'bg-nomi-ink text-nomi-paper',
            )}
            aria-hidden
          >
            {glyph}
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-body-sm font-semibold text-nomi-ink truncate">{name}</span>
            <span className="block text-caption text-nomi-ink-60 line-clamp-2" title={subtitle}>{subtitle}</span>
          </span>
          {badge ? <span className="shrink-0">{badge}</span> : null}
          {modelStatus ? <ModelStatusMark status={modelStatus} variant="pill" /> : (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-micro font-semibold shrink-0',
                status === 'error'
                  ? 'bg-workbench-danger-soft text-workbench-danger-ink'
                  : 'bg-nomi-ink-10 text-nomi-ink-60',
              )}
            >
              <span
                className={cn(
                  'w-1.5 h-1.5 rounded-full',
                  status === 'ok' ? 'bg-workbench-success' : status === 'error' ? 'bg-workbench-danger' : 'bg-nomi-ink-30',
                )}
              />
              {statusLabel ?? (status === 'ok' ? t('onboardingProviders.modelControls.connected') : t('onboardingProviders.modelControls.pending'))}
            </span>
          )}
        </div>
      ) : (
        <DesignButton
          type="button"
          size="xs"
          variant="subtle"
          aria-expanded={onOpenDetails ? undefined : visible}
          aria-controls={onOpenDetails ? undefined : bodyId}
          onClick={() => {
            if (onOpenDetails) onOpenDetails()
            else setExpanded((v) => !v)
          }}
          className="!block !h-auto flex-1 min-w-0 !rounded-none !border-0 !p-3 text-left text-nomi-ink hover:bg-nomi-ink-05 [&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
        >
          <span className="flex w-full min-w-0 items-center gap-3 text-left">
            <span
              className={cn(
                'size-7 rounded-nomi-sm grid place-items-center shrink-0 overflow-hidden text-body-sm font-semibold',
                glyphTone === 'logo' && 'bg-nomi-paper border border-nomi-line p-0.5',
                glyphTone === 'soft' && 'bg-nomi-ink-05 text-nomi-ink-60',
                glyphTone === 'ink' && 'bg-nomi-ink text-nomi-paper',
              )}
              aria-hidden
            >
              {glyph}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-body-sm font-semibold text-nomi-ink truncate">{name}</span>
              <span className="block text-caption font-normal text-nomi-ink-60 line-clamp-2" title={subtitle}>{subtitle}</span>
            </span>
            {badge ? <span className="shrink-0">{badge}</span> : null}
            {modelStatus ? <ModelStatusMark status={modelStatus} variant="pill" /> : (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-micro font-semibold shrink-0',
                  status === 'error'
                    ? 'bg-workbench-danger-soft text-workbench-danger-ink'
                    : 'bg-nomi-ink-10 text-nomi-ink-60',
                )}
              >
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    status === 'ok' ? 'bg-workbench-success' : status === 'error' ? 'bg-workbench-danger' : 'bg-nomi-ink-30',
                  )}
                />
                {statusLabel ?? (status === 'ok' ? t('onboardingProviders.modelControls.connected') : t('onboardingProviders.modelControls.pending'))}
              </span>
            )}
            {onOpenDetails ? (
              <IconChevronRight size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-nomi-ink-60" />
            ) : (
              <IconChevronDown
                size={ICON_TIERS.tool.size}
                stroke={ICON_TIERS.tool.stroke}
                className={cn('shrink-0 text-nomi-ink-60 transition-transform duration-nomi-fast ease-nomi-fast', visible && 'rotate-180')}
              />
            )}
          </span>
        </DesignButton>
      )}
      {headerAction ? <div className="flex items-center shrink-0 pl-0.5 pr-2">{headerAction}</div> : null}
      </div>
      {visible ? (
        <div id={bodyId} className="border-t border-nomi-line-soft p-3 flex flex-col gap-3">
          {children}
        </div>
      ) : null}
    </div>
  )
}
