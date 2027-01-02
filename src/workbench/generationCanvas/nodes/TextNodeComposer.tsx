/**
 * 文本节点的「加工框」（Claude Design 拍板稿「文本节点：会加工、看得见」）：和节点同宽、紧贴在节点下面。
 *
 *   [扩写成提示词 · 看图写描述 · 翻译 · 拆成多条 · 续写 / 改写 ▾]
 *   [或者直接说要怎么改                                     ]
 *   [跟随 Agent 的模型 ▾                                  (↑)]
 *
 * 它不是新能力的入口，是已有「文本节点生成」的新门面：
 *   · 点预设 = 把 `meta.textGenPreset` 写到节点上，再走和 ↑ 同一条生成路径（startGenerationFromComposer：
 *     备齐参考、确认口径、进度、取消、失败提示全是原来的）；按下以后键盘就在正文里（writeFromPress）；
 *   · 续写 / 改写 / 重写三种原有写法收进最后那个下拉，功能一个不少；
 *   · 模型默认「跟随 Agent 的模型」（节点上没选文本模型 = 运行时用 Agent 的文本大脑，见 textActions），也可以手动换。
 */
import { useGenerationNodeActivity } from '../components/canvasProductionScope'
import { jumpQueuedNode, useQueuedSendState } from '../runner/queueJump'
import { userFailureText } from '../../observability/userText'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { getCatalogStoreState, isCatalogRowPaused, subscribeCatalogStore } from '../../../config/modelCatalogCache'
import { isConfirmedEmptyCatalogStatus } from '../../../config/modelCatalogStatus'
import { logRendererWarn } from '../../../desktop/rendererLog'
import NodeInputReferenceEntry from './NodeInputReferenceEntry'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowUp, IconChevronDown } from '@tabler/icons-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchButton } from '../../../design'
import { WorkbenchMenu, type WorkbenchMenuAnchorRect, type WorkbenchMenuNode } from '../../../design/menu'
import { openModelSettingsHome } from '../../../ui/onboarding/apimartConnectRoute'
import { cn } from '../../../utils/cn'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { findModelOptionByIdentifier, useGenerationModelOptionsState } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isLiveGenerationStatus } from '../store/runRecordHelpers'
import { TEXT_PROCESS_PRESET_IDS, TEXT_PROCESS_PRESET_LABEL_KEY, readTextProcessPreset, type TextProcessPresetId } from '../runner/textProcessPresets'
import { canSendText, chosenTextGenMode, type TextGenMode } from '../runner/textGenerationDocument'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { ComposerAnchor } from './composerAnchor'
import { presetBlockHint, runTextPreset, useTextPresetBlocks, writeFromPress } from './textProcessRun'
import { GENERATE_BUTTON_CLASS } from './nodeComposerStyles'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { textEntryKey } from '../../../design/textEntry'

type Props = {
  onFeedback: (message: string) => void
  node: GenerationCanvasNode
  visualSize: { width: number; height: number }
  readOnly: boolean
  /** 放在普通内容流里（列表详情）：不钉在画布节点下沿，版面不变。 */
  inFlow?: boolean
}

const MODE_LABEL_KEY = {
  append: 'generationCommon.composer.append',
  rewrite: 'generationCommon.composer.rewrite',
  replace: 'generationCommon.composer.replace',
} as const satisfies Record<TextGenMode, string>

const MODE_PLACEHOLDER_KEY = {
  append: 'generationCommon.composer.appendPlaceholder',
  rewrite: 'generationCommon.composer.rewritePlaceholder',
  replace: 'generationCommon.composer.replacePlaceholder',
} as const satisfies Record<TextGenMode, string>

/** 去掉 meta 里的某几个键（不留 undefined 空壳）。 */
function withoutKeys(meta: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const next = { ...meta }
  for (const key of keys) delete next[key]
  return next
}

/** 纯文字按钮（预设行 / 下拉触发共用）：24 高、6 内边距、悬停浅灰底。 */
const TEXT_ACTION_CLASS = cn(
  'inline-flex h-6 items-center gap-0.5 whitespace-nowrap rounded-nomi-sm px-1.5 text-caption text-nomi-ink-80',
  'hover:enabled:bg-nomi-ink-05 data-[active=true]:bg-nomi-ink-05',
  'disabled:cursor-not-allowed disabled:text-nomi-ink-30',
)

/** 点开一个下拉的触发钮：按下那一刻量自己的矩形当锚点，菜单往下开、不压自己。 */
function MenuTrigger({
  label,
  ariaLabel,
  items,
  className,
  disabled,
  active,
  testId,
}: {
  label: string
  ariaLabel: string
  items: readonly WorkbenchMenuNode[]
  className: string
  disabled?: boolean
  active?: boolean
  testId: string
}): JSX.Element {
  const [anchor, setAnchor] = React.useState<WorkbenchMenuAnchorRect | null>(null)
  const ref = React.useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={className}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={ariaLabel}
        data-active={active || anchor !== null ? 'true' : 'false'}
        data-text-composer={testId}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          const rect = ref.current?.getBoundingClientRect()
          setAnchor((current) => (current || !rect ? null : { left: rect.left, top: rect.top, width: rect.width, height: rect.height }))
        }}
      >
        {label}
        <IconChevronDown size={12} stroke={1.5} aria-hidden="true" className="text-nomi-ink-40" />
      </button>
      {anchor ? (
        <WorkbenchMenu
          open
          onOpenChange={(open) => { if (!open) setAnchor(null) }}
          anchorRect={anchor}
          side="bottom"
          items={items}
          ariaLabel={ariaLabel}
          onPointerDown={(event) => event.stopPropagation()}
        />
      ) : null}
    </>
  )
}

export default function TextNodeComposer({ onFeedback, node, visualSize, readOnly, inFlow = false }: Props): JSX.Element {
  const { t } = useTranslation()
  const anchorRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLTextAreaElement>(null)
  const nodeId = node.id
  const meta = (node.meta || {}) as Record<string, unknown>
  // 改字、换模型、挂参考只看卡上的状态（排队时改了字，那一镜的同意会收回）；能不能再发一次连排队也算。
  const running = isLiveGenerationStatus(node.status)
  const { busy, queued } = useGenerationNodeActivity(node)
  const queuedSend = useQueuedSendState(queued ? node.id : undefined)
  const sendBusy = busy && queuedSend !== 'send'
  const jump = queuedSend === 'jump'
  const explicitMode = chosenTextGenMode(node)
  const activePreset = readTextProcessPreset(meta)?.id

  // 四个预设此刻各自被什么挡着（没图 / 没内容）：做成不可点 + 说明原因，和生成钮缺参考时同一种做法。
  const blocks = useTextPresetBlocks(nodeId)

  const setMeta = React.useCallback((patch: Record<string, unknown>, remove: readonly string[] = []) => {
    if (readOnly) return
    const latest = selectCanvasNodeById(useGenerationCanvasStore.getState(), nodeId)
    useGenerationCanvasStore.getState().updateNode(nodeId, { meta: { ...withoutKeys((latest?.meta || {}) as Record<string, unknown>, remove), ...patch } })
  }, [readOnly, nodeId])

  const start = React.useCallback(async () => {
    try {
      await writeFromPress(nodeId)
    } catch (error) {
      // 失败都有节点上的错误卡接着说（含「没有可用的文本模型 → 去设置」）；这里只兜没人接住的异常。
      onFeedback(userFailureText('generationCommon.batchPlan.runFailed', error))
    }
  }, [nodeId, onFeedback])

  const address = nodeSelectedModelAddress(meta)
  React.useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const modelPaused = Boolean(address.vendorKey && address.modelKey && isCatalogRowPaused(address.vendorKey, address.modelKey))
  const pausedReason = modelPaused ? t('common.modelPaused') : undefined

  const runPreset = React.useCallback((id: TextProcessPresetId) => {
    if (readOnly || sendBusy || modelPaused) return
    runTextPreset(nodeId, id, onFeedback)
  }, [readOnly, nodeId, onFeedback, sendBusy, modelPaused])

  const runInstruction = React.useCallback(() => {
    if (readOnly || sendBusy || modelPaused) return
    // 写了要求再发，就按这句话来，不再是上次点的预设。怎么写由 textGenerationDocument 定，和整组生成同一处。
    setMeta({}, ['textGenPreset'])
    void start()
  }, [readOnly, sendBusy, modelPaused, setMeta, start])

  // A controlled input must see its own write before the next keystroke, even between canvas frames.
  const instruction = useGenerationCanvasStore(state => selectCanvasNodeById(state, nodeId)?.prompt ?? '')

  // ── 下拉：续写 / 改写 / 重写（原有三种写法）与文本模型 ────────────────────────────────────────
  const modeItems: WorkbenchMenuNode[] = [
    {
      kind: 'radio',
      id: 'mode',
      value: explicitMode ?? '',
      onValueChange: (value) => {
        if (value !== 'append' && value !== 'rewrite' && value !== 'replace') return
        setMeta({ textGenMode: value }, ['textGenPreset'])
        requestAnimationFrame(() => inputRef.current?.focus())
      },
      options: (['append', 'rewrite', 'replace'] as const).map((value) => ({ id: value, value, label: t(MODE_LABEL_KEY[value]) })),
    },
  ]
  const modelOptionsState = useGenerationModelOptionsState('text')
  const modelOptions = modelOptionsState.options
  const catalogBlocked = modelOptions.length === 0 && (
    modelOptionsState.status === 'loading'
    || modelOptionsState.status === 'api_unreachable'
    || modelOptionsState.status === 'incomplete'
  )
  const noTextModelConnected = modelOptions.length === 0 && isConfirmedEmptyCatalogStatus(modelOptionsState.status)
  const canSend = !readOnly && !sendBusy && !catalogBlocked && !modelPaused && canSendText({ meta: node.meta, prompt: instruction })
  const selected = address.modelKey ? findModelOptionByIdentifier(modelOptions, address.modelKey, address.vendorKey) : null
  const modelLabel = noTextModelConnected
    ? t('onboardingProviders.entries.modelChipEmpty')
    : address.modelKey
      ? (selected?.label || address.modelKey)
      : t('generationCommon.textProcess.followAgent')
  const openTextModelAccess = () => {
    // 历史节点明确选中的模型已暂停，仍应去设置管理它；其余连接入口由设置控制器统一分流。
    if (modelPaused) {
      openModelSettingsHome()
      return
    }
    window.dispatchEvent(new CustomEvent('nomi-open-model-catalog'))
  }
  const modelItems: WorkbenchMenuNode[] = noTextModelConnected
    ? [
        {
          id: 'connect-model',
          label: `${t('generationCommon.parameters.noVendorConnected')} · ${t('generationCommon.parameters.connectVendorAction')}`,
          onSelect: openTextModelAccess,
        },
      ]
    : [
        {
          kind: 'radio',
          id: 'model',
          value: address.modelKey ? `${address.vendorKey ?? ''}::${address.modelKey}` : '',
          onValueChange: (value) => {
            if (!value) { setMeta({}, ['modelKey', 'modelAlias', 'modelVendor', 'vendor']); return }
            const option = modelOptions.find((candidate) => `${candidate.vendor ?? ''}::${candidate.value}` === value)
            if (option) setMeta({ modelKey: option.value, ...(option.vendor ? { modelVendor: option.vendor } : {}) }, ['modelAlias', 'vendor'])
          },
          options: [
            { id: 'follow', value: '', label: t('generationCommon.textProcess.followAgent') },
            ...modelOptions.map((option) => ({ id: `${option.vendor ?? ''}::${option.value}`, value: `${option.vendor ?? ''}::${option.value}`, label: option.label })),
          ],
        },
      ]

  return (
    <ComposerAnchor
      inFlow={inFlow}
      anchorRef={anchorRef}
      visualSize={visualSize}
      placement="match-node"
      data-composer-host={inFlow ? 'inline' : 'canvas'}
      className={cn(
        'generation-canvas-v2-node__composer nokey',
        inFlow ? 'w-full' : 'absolute',
        // 画布拖动期间隐身（拖节点、拖选区、拖画布平移）：用 visibility 而不是卸载，输入框里没发出去的字不丢。
        !inFlow && 'group-data-[dragging=true]/canvas:invisible',
      )}
      style={{ cursor: 'default', userSelect: 'auto', touchAction: 'auto', ...(inFlow ? null : { zIndex: CANVAS_LAYER.nodeComposer }) }}
      {...TEXT_ACTION_INTENT_PROPS}
    >
      <div
        role="group"
        aria-label={t('generationCommon.textProcess.boxAria')}
        data-text-process-box
        className={cn(
          NODE_SCROLL_REGION_CLASS_NAME,
          'flex flex-col rounded-nomi-lg bg-nomi-paper px-3 pb-2.5 pt-2.5 shadow-nomi-md ring-1 ring-inset ring-nomi-line-soft',
        )}
      >
        <div className="mb-2"><NodeInputReferenceEntry nodeId={nodeId} disabled={readOnly || running} /></div>
        <div className="-ml-1.5 flex min-w-0 flex-nowrap items-center gap-0.5 overflow-hidden whitespace-nowrap" data-text-process-presets>
          {TEXT_PROCESS_PRESET_IDS.map((id) => {
            const block = blocks[id]
            return (
              <React.Fragment key={id}>
                <button
                  type="button"
                  className={TEXT_ACTION_CLASS}
                  data-preset={id}
                  data-active={activePreset === id && sendBusy ? 'true' : 'false'}
                  disabled={readOnly || sendBusy || modelPaused || Boolean(block)}
                  title={pausedReason ?? (block ? presetBlockHint(block) : undefined)}
                  onKeyDown={guardConfirmButtonKey}
                  onClick={(event) => { event.stopPropagation(); runPreset(id) }}
                >
                  <span>{t(TEXT_PROCESS_PRESET_LABEL_KEY[id])}</span>
                </button>
                <span aria-hidden="true" className="text-caption text-nomi-ink-30">·</span>
              </React.Fragment>
            )
          })}
          <MenuTrigger
            label={t('generationCommon.textProcess.modeMenu')}
            ariaLabel={t('generationCommon.textProcess.modeMenuAria')}
            items={modeItems}
            className={TEXT_ACTION_CLASS}
            disabled={readOnly || running}
            active={explicitMode !== null}
            testId="mode-menu"
          />
        </div>
        <textarea
          ref={inputRef}
          rows={2}
          value={instruction}
          disabled={readOnly}
          placeholder={explicitMode ? t(MODE_PLACEHOLDER_KEY[explicitMode]) : t('generationCommon.textProcess.placeholder')}
          aria-label={t('generationCommon.textProcess.placeholder')}
          data-text-composer="instruction"
          className={cn(
            'mt-2 h-10 w-full resize-none border-0 bg-transparent p-0 text-body-sm leading-5 text-nomi-ink-80 outline-none',
            'placeholder:text-nomi-ink-40 disabled:cursor-not-allowed',
          )}
          onChange={(event) => useGenerationCanvasStore.getState().updateNode(nodeId, { prompt: event.target.value })}
          onBlur={() => { if (!readOnly) void persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('text-composer-blur-persist-failed', { nodeId }, error)) }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (textEntryKey(event) === 'submit' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              if (canSend) runInstruction()
            }
          }}
          onKeyUp={(event) => event.stopPropagation()}
        />
        <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
          <MenuTrigger
            label={modelLabel}
            ariaLabel={t('generationCommon.textProcess.modelMenuAria')}
            items={modelItems}
            className={cn(TEXT_ACTION_CLASS, '-ml-2 h-7 justify-self-start px-2')}
            disabled={readOnly || running}
            testId="model-menu"
          />
          {noTextModelConnected && !modelPaused && !readOnly ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <WorkbenchButton
                    size="sm"
                    variant="primary"
                    className="shrink-0 rounded-pill px-3 font-semibold"
                    data-bar-segment="generate"
                    data-text-composer="connect"
                    data-board="u3.canvas.inplace-model-connect"
                    data-composer-connect="true"
                    onClick={(event) => { event.stopPropagation(); openTextModelAccess() }}
                  >
                    {t('onboardingProviders.entries.connectModel')}
                  </WorkbenchButton>
                </TooltipTrigger>
                <TooltipContent side="top" data-composer-connect-tooltip="true">
                  {t('onboardingProviders.entries.composerTooltipGeneric')}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            <button
              type="button"
              data-bar-segment="generate"
              data-text-composer="send"
              className={cn(GENERATE_BUTTON_CLASS, 'h-7 w-7')}
              aria-label={jump ? t('generationCommon.queueJump.aria', { label: t('generationCommon.queueJump.card'), hint: t('generationCommon.queueJump.hint') }) : t('generationCommon.textProcess.send')}
              title={jump ? t('generationCommon.queueJump.hint') : pausedReason}
              disabled={!canSend && !jump}
              onKeyDown={jump ? undefined : guardConfirmButtonKey}
              onClick={(event) => { event.stopPropagation(); if (jump) jumpQueuedNode(nodeId); else runInstruction() }}
            >
              {sendBusy && !jump ? '···' : <IconArrowUp size={14} stroke={1.5} aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
    </ComposerAnchor>
  )
}
