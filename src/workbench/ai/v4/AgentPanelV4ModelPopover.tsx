// Option M1 模型弹层（2026-12-13 用户拍板）：单层 328px 分签面板，彻底移除二级嵌套下拉。
//
// - 顶部分签：`[对话 | 图片默认 | 视频默认]`；
// - 「对话」分签：支持 ≥2 档推理时顶部内联分段胶囊（一键切换），目录 >8 时露出搜索框，
//   列表行带 24px 品牌标 + 供应商/能力提示 + 积分 + 蓝色对勾；
// - 「图片默认 / 视频默认」分签：首项固定「自动选」（标出当前自动选中的模型），
//   下方列表带品牌标 + 能力描述行 + 蓝色对勾；
// - 页脚：单行「连接模型 ›」与「去设置」。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { modelNameInitial } from '../../../config/modelFamilyIcons'
import {
  DesignSearchInput,
  NomiIdentityIcon,
  type NomiIdentityIconSource,
  type NomiSelectOption,
} from '../../../design'
import { cn } from '../../../utils/cn'
import { IconCheck, IconChevronRight, IconPlus, IconSparkles } from './AgentPanelV4Icons'
import { compactModelLabel } from './agentPanelV4ModelLabel'
import { isPromptCompositionKey } from '../../assets/promptSuggestionMenu'
import { askOptionIndexForArrow } from './agentPanelV4AskModel'
import { V4Row } from './AgentPanelV4Row'

/** 模型列表超过此阈值才露出内联搜索框（避免 2-5 个模型时多占一行）。 */
const MODEL_SEARCH_THRESHOLD = 8

export type V4ModelRow = Readonly<{
  /** 语义槽位，用于分签与内联推理行分流（未传时按 `board` / `group` 回退）。 */
  kind?: 'chat' | 'reasoning' | 'image' | 'video'
  /** 标签名：「对话」「推理」「图片默认」「视频默认」。 */
  slot: string
  /**
   * 这一行管谁：`agent` = Agent 自己怎么想（对话模型、推理档位）；`generation` = 它生成图片 / 视频时默认用谁
   * （和设置 › AI 策略同一份）。
   */
  group: 'agent' | 'generation'
  /** 推理行顶部的简短共用提示（「越高想得越久，难题更稳」）。 */
  heading?: string
  /** 这一行实现的拍板元素（走查按它认行，不按有没有 heading 猜）。 */
  board?: 'agent.model-menu.reasoning-row'
  /** 当前生效的模型名（没设默认时是「自动选」这类实话）。 */
  name: string
  /** 预计单价。目录没写价就没有——不印 `≈¥0.00`。 */
  cost?: string
  /** 这一类的可选项（带单源品牌标、能力/供应商提示、积分）。 */
  options?: readonly NomiSelectOption[]
  selectedValue?: string
  onChange?: (value: string) => void
  /** 这一类目录里一个可用模型都没有时的实话。 */
  empty?: string
}>

function V4ModelOptionRow({
  option,
  selected,
  onSelect,
}: {
  option: NomiSelectOption
  selected: boolean
  onSelect: () => void
}): JSX.Element {
  const displayLabel = compactModelLabel(option.label)
  const icon: NomiIdentityIconSource = option.icon ?? {
    kind: 'model',
    fallback: modelNameInitial(displayLabel),
  }
  return (
    <V4Row
      as="button"
      type="button"
      role="option"
      aria-selected={selected}
      disabled={option.disabled}
      data-v4-model-option={option.value}
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-nomi-sm border-0 px-2 py-1.5 text-left transition-colors',
        selected ? 'bg-nomi-accent-soft' : 'bg-transparent hover:bg-nomi-ink-05',
      )}
    >
      <NomiIdentityIcon icon={icon} size="md" className="shrink-0 !size-6" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-caption font-medium leading-tight text-nomi-ink"
          data-v4-model-option-label="true"
        >
          {displayLabel}
        </span>
        {option.description ? (
          <span className="mt-0.5 block truncate text-micro leading-tight text-nomi-ink-60">
            {option.description}
          </span>
        ) : null}
      </span>
      {option.trailing || selected ? (
        <span className="flex shrink-0 items-center gap-1.5">
          {option.trailing ? (
            <span className="text-micro tabular-nums text-nomi-ink-40">{option.trailing}</span>
          ) : null}
          {selected ? (
            <IconCheck size={16} stroke={2} className="shrink-0 text-nomi-accent" aria-hidden="true" />
          ) : null}
        </span>
      ) : null}
    </V4Row>
  )
}

function V4ModelAutoRow({
  option,
  selected,
  onSelect,
}: {
  option: NomiSelectOption
  selected: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <V4Row
      as="button"
      type="button"
      role="option"
      aria-selected={selected}
      disabled={option.disabled}
      data-v4-model-option=""
      data-v4-model-auto="true"
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-nomi-sm border-0 px-2 py-1.5 text-left transition-colors',
        selected ? 'bg-nomi-accent-soft' : 'bg-transparent hover:bg-nomi-ink-05',
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-6 shrink-0 place-items-center rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 text-nomi-ink-60"
      >
        <IconSparkles size={13} stroke={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-caption font-medium leading-tight text-nomi-ink"
          data-v4-model-option-label="true"
        >
          {option.label}
        </span>
        {option.description ? (
          <span className="mt-0.5 block truncate text-micro leading-tight text-nomi-ink-60">
            {option.description}
          </span>
        ) : null}
      </span>
      {selected ? <IconCheck size={16} stroke={2} className="shrink-0 text-nomi-accent" aria-hidden="true" /> : null}
    </V4Row>
  )
}

/** 只遍历这一组实际显示且可点的按钮。搜索隐藏的「自动选」不占下标。 */
function stepButton(group: HTMLElement, role: 'option' | 'radio', target: EventTarget, delta: -1 | 1) {
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>(`button[role="${role}"]:not(:disabled)`))
  const from = buttons.findIndex(button => button === target)
  const index = askOptionIndexForArrow(from < 0 ? undefined : from, delta, buttons.length)
  const next = index === undefined ? undefined : buttons[index]
  next?.focus()
  return next
}

function V4ReasoningPills({ reasoning }: { reasoning: V4ModelRow }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className="px-2.5 pb-2 pt-0.5"
      data-board="agent.model-menu.reasoning-row"
      data-v4-model-row={reasoning.slot}
      data-v4-model-group={reasoning.group}
      title={reasoning.heading}
    >
      <div className="mb-1 flex items-center gap-2 px-0.5">
        <span className="shrink-0 text-micro font-medium text-nomi-ink-60">
          {t('agentPanelV4.modelReasoningDepth')}
        </span>
        {reasoning.heading ? (
          <span className="min-w-0 flex-1 truncate text-right text-micro text-nomi-ink-40">{reasoning.heading}</span>
        ) : null}
      </div>
      {reasoning.options?.length ? (
        <div
          role="radiogroup"
          aria-label={reasoning.slot}
          onKeyDown={event => {
            if (isPromptCompositionKey(event.nativeEvent) || event.altKey || event.ctrlKey || event.metaKey) return
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            event.stopPropagation()
            const next = stepButton(event.currentTarget, 'radio', event.target, event.key === 'ArrowLeft' ? -1 : 1)
            if (next !== event.target) next?.click()
          }}
          className="flex flex-wrap items-center gap-0.5 rounded-nomi-sm bg-nomi-ink-05 p-0.5"
        >
          {reasoning.options.map((option) => {
            const checked = option.value === reasoning.selectedValue
            return (
              <V4Row
                as="button"
                key={option.value}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={option.disabled}
                data-v4-thinking-option={option.value}
                onClick={() => {
                  if (!checked) reasoning.onChange?.(option.value)
                }}
                className={cn(
                  'h-6 min-w-0 flex-auto cursor-pointer justify-center rounded-nomi-sm border-0 px-2 text-micro whitespace-nowrap transition-colors',
                  checked
                    ? 'bg-nomi-paper font-semibold text-nomi-ink shadow-nomi-sm ring-1 ring-nomi-line/60'
                    : 'bg-transparent text-nomi-ink-60 hover:text-nomi-ink',
                )}
              >
                {option.label}
              </V4Row>
            )
          })}
        </div>
      ) : (
        <span className="px-0.5 text-micro text-nomi-ink-40">{reasoning.empty || reasoning.name}</span>
      )}
    </div>
  )
}

export function V4ModelPopover({
  rows,
  onOpenLibrary,
  onOpenAssisted,
  onClose,
}: {
  rows: readonly V4ModelRow[]
  onOpenLibrary?: () => void
  onOpenAssisted?: () => void
  onClose?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const reasoning = rows.find((row) => row.kind === 'reasoning' || row.board === 'agent.model-menu.reasoning-row')
  const tabRows = rows.filter((row) => row !== reasoning)
  const [activeSlot, setActiveSlot] = React.useState<string>(() => tabRows[0]?.slot ?? '')
  const [query, setQuery] = React.useState('')
  const activeRow = tabRows.find((row) => row.slot === activeSlot) ?? tabRows[0]
  const isChatTab = Boolean(activeRow && (activeRow.kind === 'chat' || activeRow.group === 'agent'))
  const isGenerationTab = Boolean(activeRow && activeRow.group === 'generation')
  const showReasoning = isChatTab && Boolean(reasoning && ((reasoning.options?.length ?? 0) >= 2 || reasoning.empty))
  const allOptions = activeRow?.options ?? []
  const autoOption = isGenerationTab ? allOptions.find((option) => option.value === '') : undefined
  const modelOptions = isGenerationTab ? allOptions.filter((option) => option.value !== '') : allOptions
  const showSearch = modelOptions.length > MODEL_SEARCH_THRESHOLD
  const search = React.useRef<HTMLInputElement>(null)
  React.useLayoutEffect(() => {
    if (showSearch) search.current?.focus({ preventScroll: true })
    else setQuery('')
  }, [activeRow?.slot, showSearch])
  const normalizedQuery = showSearch ? query.trim().toLowerCase() : ''
  const filteredModels = normalizedQuery
    ? modelOptions.filter((option) => {
        const compact = compactModelLabel(option.label).toLowerCase()
        return (
          compact.includes(normalizedQuery)
          || option.label.toLowerCase().includes(normalizedQuery)
          || (option.description?.toLowerCase().includes(normalizedQuery) ?? false)
        )
      })
    : modelOptions

  const choose = (value: string) => {
    if (!activeRow?.onChange) return
    activeRow.onChange(value)
    onClose?.()
  }

  const navigate = (event: React.KeyboardEvent<HTMLElement>) => {
    if (isPromptCompositionKey(event.nativeEvent) || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape' && search.current && query) {
      event.preventDefault()
      event.stopPropagation()
      setQuery('')
      search.current.focus()
      return
    }
    const target = event.target
    if (!(target instanceof HTMLElement) || (target !== search.current && target.getAttribute('role') !== 'option')) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Enter') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') {
      if (event.repeat) return
      const button = target === search.current
        ? event.currentTarget.querySelector<HTMLButtonElement>('button[role="option"]:not(:disabled)')
        : target
      button?.click()
      return
    }
    stepButton(event.currentTarget, 'option', target, event.key === 'ArrowUp' ? -1 : 1)
  }

  return (
    <aside
      onKeyDown={navigate}
      className="w-[328px] max-w-full overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper shadow-nomi-md"
      data-v4-popover="model"
      data-board="agent.model-menu.grid"
    >
      {tabRows.length > 0 ? (
        <div className="px-2.5 pb-1.5 pt-2.5">
          <div
            role="tablist"
            aria-label={t('agentPanelV4.modelTabsAria')}
            className="flex items-center gap-0.5 rounded-nomi-sm bg-nomi-ink-05 p-0.5"
          >
            {tabRows.map((row) => {
              const selected = row.slot === activeRow?.slot
              const tabKey = row.kind ?? (row.group === 'agent' ? 'chat' : row.slot)
              return (
                <V4Row
                  as="button"
                  key={row.slot}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-v4-model-tab={tabKey}
                  data-v4-model-row={row.slot}
                  data-v4-model-group={row.group}
                  onClick={() => {
                    setActiveSlot(row.slot)
                    setQuery('')
                  }}
                  className={cn(
                    'h-7 min-w-0 flex-1 cursor-pointer justify-center rounded-nomi-sm border-0 px-2 text-caption whitespace-nowrap transition-colors',
                    selected
                      ? 'bg-nomi-paper font-medium text-nomi-ink shadow-nomi-sm ring-1 ring-nomi-line/60'
                      : 'bg-transparent text-nomi-ink-60 hover:text-nomi-ink',
                  )}
                >
                  <span className="truncate">{row.slot}</span>
                </V4Row>
              )
            })}
          </div>
        </div>
      ) : null}

      {showReasoning && reasoning ? <V4ReasoningPills reasoning={reasoning} /> : null}

      {showSearch ? (
        <div className="px-2.5 pb-1.5" data-v4-model-search="true">
          <DesignSearchInput
            ref={search}
            size="sm"
            value={query}
            onChange={setQuery}
            placeholder={t('agentPanelV4.modelSearchPlaceholder')}
            ariaLabel={t('agentPanelV4.modelSearchPlaceholder')}
            className="w-full rounded-nomi-sm border-nomi-line-soft bg-nomi-ink-05/60 focus-within:border-nomi-ink-40"
          />
        </div>
      ) : null}

      {activeRow ? (
        activeRow.options?.length ? (
          <div
            role="listbox"
            aria-label={activeRow.slot}
            data-v4-model-list={activeRow.kind ?? activeRow.slot}
            className="max-h-[260px] overflow-y-auto overscroll-contain px-1.5 pb-1.5"
          >
            {autoOption && !normalizedQuery ? (
              <>
                <V4ModelAutoRow
                  option={autoOption}
                  selected={(activeRow.selectedValue ?? '') === ''}
                  onSelect={() => choose('')}
                />
                {filteredModels.length > 0 ? (
                  <div className="mx-2 my-1 h-px bg-nomi-line-soft/70" aria-hidden="true" />
                ) : null}
              </>
            ) : null}

            {filteredModels.length === 0 && normalizedQuery ? (
              <p role="status" className="m-0 px-2.5 py-4 text-center text-caption text-nomi-ink-40">
                {t('agentPanelV4.modelSearchEmpty')}
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {filteredModels.map((option) => (
                  <V4ModelOptionRow
                    key={option.value}
                    option={option}
                    selected={option.value === activeRow.selectedValue}
                    onSelect={() => choose(option.value)}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <p role="status" className="m-0 px-3 py-4 text-center text-caption text-nomi-ink-40">
            {activeRow.empty || activeRow.name}
          </p>
        )
      ) : null}

      <div className="flex items-center gap-3 border-t border-nomi-line-soft px-2.5 py-2 text-caption">
        <V4Row
          as="button"
          type="button"
          onClick={onOpenLibrary}
          data-v4-model-connect="true"
          className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-nomi-ink-80 hover:text-nomi-ink"
        >
          <IconPlus size={13} stroke={1.8} className="shrink-0" />
          <span className="truncate">{t('agentPanelV4.modelLibrary')}</span>
          <IconChevronRight size={13} stroke={1.8} className="shrink-0 text-nomi-ink-40" />
        </V4Row>
        <V4Row
          as="button"
          type="button"
          onClick={onOpenAssisted ?? onOpenLibrary}
          data-v4-model-assisted="true"
          title={t('onboardingProviders.assistedOnboarding.title')}
          className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-nomi-ink-60 hover:text-nomi-ink"
        >
          {t('agentPanelV4.modelAssisted')}
        </V4Row>
      </div>
    </aside>
  )
}
