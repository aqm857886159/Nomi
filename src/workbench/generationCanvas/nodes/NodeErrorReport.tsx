import { userFailureText } from '../../observability/userText'
import type { GenerationCanvasNode, TextWriting } from '../model/generationCanvasTypes'
import { confirmAndRunNode } from '../runner/generationRunController'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { dismissRecoverableNode, recoverNodeResult } from '../runner/recoverTaskActions'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { localStepRedoOf } from './localStepRedo'
import { requestNodePromptFocus } from './nodePromptFocus'
import { NodeReferenceFailure } from './NodeReferenceFailure'
import { referenceOnCard } from './referencePicture'
import { failedReferenceRef } from '../../../../electron/shared/referenceFailure'
import { writeFromPress } from './textProcessRun'
import { useProductionNodeRetry } from './useProductionNodeRetry'
import { NodeRecoverableReport } from './NodeRecoverableReport'
import React, { type JSX } from 'react'
import { GenerationStatusBar } from './GenerationStatusBar'
import { MODEL_ACCESS_ENTRY } from '../../../../electron/shared/contracts/modelAccessCapabilities'
import { useTranslation } from 'react-i18next'
import { IconClockSearch, IconX } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { DecisionBar, NomiOverflowRow, TooltipProvider, WorkbenchButton, type NomiOverflowRowGroup } from '../../../design'
import { notifyModelOptionsRefresh } from '../../../config/modelCatalogCache'
import { getDesktopBridge } from '../../../desktop/bridge'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { generationFailureActions } from '../../observability/generationFailureActions'
import { pickFailureButtons } from '../../../../electron/shared/generationFailureCopy'
import { FAILURE_ACTION_ICON, customCallTargetOf, failureVendorKeyOf, openCustomCallScript, focusNodeReferencesWhenReady, openModelAccess, openNodeModelPickerWhenReady, openVendorTopUp } from '../../observability/failureActionPorts'
import { narrateErrorActionLabel, narrateModelKind, type GenerationErrorAction } from '../../observability/narrate'
import { NODE_SCROLL_REGION_CLASS_NAME, useNodeScrollMore } from './nodeScrollRegionClassName'
import { copyFailureDetails } from './copyFailureDetails'
import { describeSurfaceFailure } from '../../observability/classifyError'
import { CopyDetailsButton, ProviderQuote, TechnicalDetailsBlock, TechnicalDetailsToggle } from '../../observability/ErrorDetailsDisclosure'
import { stageForGenerationError } from '../../../ui/community/feedbackTypes'
import { revealNotificationTarget } from '../../../ui/notificationPolicy'
import { retiredVoiceSuccessor } from './sameCapabilityAlternative'
import { useRetiredSuccessor, useSameCapabilityAlternative } from './useSameCapabilityAlternative'
import { productionMetaOf } from '../model/productionMeta'
import { withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { hasRetainedLocalAssetImport, retryLocalAssetImport } from '../adapters/assetImportAdapter'
import { useLocalFilePicker } from '../components/useLocalFilePicker'
import { reopenRecoverableNode } from '../runner/recoverTaskActions'
import { WrittenResult } from './render/TextWriting'

/** 动作既从行内按钮点（带事件，要拦冒泡防选中节点），也从「⋯」菜单点（没有事件）。 */
type StopEvent = { stopPropagation: () => void }


/**
 * 生成失败态 —— 节点正文内联错误卡（方案 B，2026-06-03 6 角色评审后重构）。
 *
 * 旧版是「顶部徽标 + 底部橙条 + 点击 portal 弹层」三件套：未分类时「生成失败」重复三遍、
 * 真正报错被折叠两层、弹层向下弹盖住 composer。新版直接铺满节点正文（图片本来就没生成出来），
 * 一屏给出 **原因 + 人话建议 + 重试**；「复制详情 / 技术详情」降为次要；composer 不再被遮挡。
 * 删掉 portal + 手搓定位 + wheel-dismiss + z-index 魔数（连带清掉那部分工程债）。
 *
 * 分类仍走 runner 的 `classifyGenerationError`（唯一真相源），UI 不自己解析错误。
 */
/** 报文对不上那几类：hint 行末尾给「自定义调用」小入口（主按钮结构不动，2026-07-30 拍板守住）。 */
const CUSTOM_CALL_HINT_KINDS = new Set(['model-config', 'image-route-disabled', 'model-unavailable-upstream'])

export function NodeErrorReport({
  message,
  onRetry,
  onDismiss,
  meta,
  nodeId,
  run,
  summaryVisible = true,
  belowResult = false,
  retainedImport = false,
}: {
  message: string
  /**
   * 这次运行的记录（节点 runs[0]）。`taskId` 是服务商那边的任务号：画布任务有它，「已提交、没取回」那一类才能回到可找回面板；
   * `id` 是记录号：制作投影写的记录没有任务号，任务住在制作 Run 里（任务中心那一笔）。
   * `writing` 是文本运行断掉以前写的、没进正文的字。
   */
  run?: Readonly<{ id?: string; taskId?: string; writing?: TextWriting; attempt?: Readonly<{ vendorKey?: string }> }>
  /** False when the owning node already displays this same failure summary inline. */
  summaryVisible?: boolean
  /** 有旧成品时由外层提示行定位与量高，不覆盖预览。 */
  belowResult?: boolean
  retainedImport?: boolean
  onRetry?: () => void
  /** 收起这张卡（不删错误，只把遮罩撤掉露出下面的产物）。不给 = 不显示关闭钮。 */
  onDismiss?: () => void
  /** 节点 meta（内部经 nodeSelectedModelAddress 取双键寻址，防同名 modelKey 误路由）。 */
  meta?: Record<string, unknown>
  /** 失败卡挂在哪个节点上（「换成同能力的另一个」要读它的种类、请求类型和当前模型）。 */
  nodeId?: string
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const report = generationFailureActions(message, { ...run, productionRunId: productionMetaOf({ meta })?.runId })
  const copy = describeSurfaceFailure(message)
  const genericUnknownReason = t('generationCommon.observability.error.unknown.reason')
  const importFailed = meta?.retryableImport === true
  const displayReason = importFailed ? t('generationCommon.localProcessing.importIncomplete')
    : report.kind === 'unknown' && report.reason && report.reason !== genericUnknownReason
    ? report.reason
    : copy.reason
  const unknownResult = report.primary === 'release-regenerate'
  const showSummary = summaryVisible
  const taskId = run?.taskId
  // 已下线且下架表写了后继、后继此刻在节点模型清单里：主动作换成「换成 〈后继〉」（与上游不可用那一类同一颗钮、同一个词），
  // 点一下只换不跑（2026-10-06「换模型要点一下才换」）；这一类仍不给次动作（ACTION_BY_KIND secondary: null）。
  // 由节点自己算（不靠调用方传），画布 / 列表 / 实验室同一条路；没下架 / 没后继 / 后继不在清单 → 原样「换个模型」。
  const retiredSuccessor = useRetiredSuccessor(report.kind === 'model-retired' ? nodeId : undefined)
  const successorTarget = React.useMemo(() => (retiredSuccessor ? { label: retiredSuccessor.option.label, apply: retiredSuccessor.apply } : null), [retiredSuccessor])
  const successorVoice = retiredVoiceSuccessor(meta)?.[i18n.language.startsWith('en') ? 'en' : 'zh']
  const hint = importFailed ? (report.kind === 'local-processing' ? report.reason : null) : successorTarget && successorVoice ? t('generationCommon.observability.error.modelRetired.hintSuccessorVoice', { model: successorTarget.label, voice: successorVoice })
    : successorTarget ? t('generationCommon.observability.error.modelRetired.hintSuccessor', { model: successorTarget.label }) : report.kind === 'unknown' ? copy.hint : report.bodyQuote?.hint ?? report.hint
  const reportPrimary: GenerationErrorAction = importFailed ? 'retry' : successorTarget ? 'switch-same-capability' : report.primary
  const reportSecondary = importFailed ? null : report.secondary
  // 自定义调用入口目标：节点当前模型属于「自定义/中转家」才给（内置家各有专属通道，不添噪音）。
  const offersCustomCall = CUSTOM_CALL_HINT_KINDS.has(report.kind) || report.primary === 'open-script'
  const customCallTarget = React.useMemo(() => (offersCustomCall ? customCallTargetOf(meta) : null), [meta, offersCustomCall])

  // 主按钮已经是「打开脚本」时，说明行里不再摆第二个同义入口。
  const customCallLink = report.primary === 'open-script' ? null : customCallTarget

  const handleOpenCustomCall = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      if (!customCallTarget) return
      openCustomCallScript(customCallTarget)
    },
    [customCallTarget],
  )
  const [showRaw, setShowRaw] = React.useState(false)
  const { className: scrollClassName, ...scrollProps } = useNodeScrollMore()
  const rootRef = React.useRef<HTMLDivElement>(null)

  const handleRetry = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      onRetry?.()
    },
    [onRetry],
  )

  const handleDismiss = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      onDismiss?.()
    },
    [onDismiss],
  )

  /**
   * 「换个模型」= 打开**本节点已经在屏幕上**的那个模型下拉（错误卡下方 composer 里的模型芯片）。
   * 故意不在卡里内联第二个 picker：换模型要跟着重置参数/解析档案（NodeParameterControls 的
   * handleModelChange），复制一份就是并行版（P1）。这里只做一次 UI nudge，写入仍走那个唯一入口。
   */
  // 上游不可用：同能力里此刻可用的另一个（只在这一类错误时算，别的错误不读模型清单）。
  const sameCapability = useSameCapabilityAlternative(report.kind === 'model-unavailable-upstream' ? nodeId : undefined)
  const switchTarget = React.useMemo(
    () => successorTarget ?? (sameCapability ? { label: sameCapability.option.label, apply: sameCapability.apply } : null),
    [successorTarget, sameCapability],
  )
  const handleSwitchSameCapability = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      switchTarget?.apply()
    },
    [switchTarget],
  )

  const handleSwitchModel = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      if (nodeId) void openNodeModelPickerWhenReady(nodeId, {
        source: rootRef.current,
        focus: (id) => useGenerationCanvasStore.getState().selectNode(id),
      })
    },
    [nodeId],
  )

  const handleEditReferences = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    if (nodeId) void focusNodeReferencesWhenReady(nodeId, { focus: (id) => useGenerationCanvasStore.getState().selectNode(id) })
  }, [nodeId])

  /** 「去模型接入」原地打开设置 › 模型，保持画布上下文不跳离。 */
  const handleOpenModelAccess = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    openModelAccess()
  }, [])

  /** 「去充值」复用发送键的官方充值入口（无充值地址的自定义中转回退设置 › 模型）。 */
  const handleOpenTopUp = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    openVendorTopUp(failureVendorKeyOf({ message, attemptVendorKey: run?.attempt?.vendorKey, meta }))
  }, [message, run?.attempt?.vendorKey, meta])

  // 画布任务（不是制作 Run）且节点记着这次的 taskId：才回得到可找回面板。
  const canvasRetrievable = Boolean(nodeId && taskId?.trim() && !productionMetaOf({ meta })?.runId)
  const handleOpenRecoverable = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    if (nodeId) reopenRecoverableNode(nodeId)
  }, [nodeId])

  const handleReconcile = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    const runId = productionMetaOf({ meta })?.runId
    withProjectAction((project) => {
      void revealNotificationTarget({ projectId: project.binding.projectId, ...(runId ? { runId } : {}), taskCenter: true })
    })
  }, [meta])

  /**
   * 一键改对类型：改 kind 的同时按新 kind 重建调用通道（electron 侧 retypeModel 单事务），改完直接重跑。
   * 只有在**三个事实都齐**时才给这个按钮：模型地址（节点 meta 的双键）+ 错误里带出的目标类型。
   * 缺任一项就返回 undefined，让下面既有的降级逻辑把主按钮换成「去模型接入」——宁可少一个按钮，
   * 也不给一个点了不知道会对谁生效的按钮（§1.6 C1：可点即有效）。
   */
  const kindFixTarget = React.useMemo(() => {
    if (report.kind !== 'model-kind-mismatch' || !report.modelKindFix) return null
    const { vendorKey } = nodeSelectedModelAddress(meta)
    if (!vendorKey) return null
    return { vendorKey, ...report.modelKindFix }
  }, [meta, report])

  const handleFixModelKind = React.useCallback(
    (event?: StopEvent) => {
      event?.stopPropagation()
      if (!kindFixTarget) return
      const retype = getDesktopBridge()?.modelCatalog.retypeModel
      if (!retype) {
        window.dispatchEvent(new CustomEvent('nomi-open-model-catalog'))
        return
      }
      try {
        retype({
          vendorKey: kindFixTarget.vendorKey,
          modelKey: kindFixTarget.modelKey,
          kind: kindFixTarget.requested,
        })
      } catch {
        // 改不动（内置/agent 路的模型不许套通用模板重建通道）→ 把用户送去那一页自己处理，
        // 别静默吞掉让按钮看起来没反应。
        window.dispatchEvent(new CustomEvent('nomi-open-model-catalog'))
        return
      }
      // 目录变了，下拉/运行前解析都得重取，否则刚改完这次重试仍按旧目录解析、白撞一次。
      // 复用既有唯一刷新入口（清缓存 + 广播），不另造一套失效机制。
      notifyModelOptionsRefresh()
      onRetry?.()
    },
    [kindFixTarget, onRetry],
  )

  const actionHandlers: Record<GenerationErrorAction, ((event?: StopEvent) => void) | undefined> = {
    retry: onRetry ? handleRetry : undefined,
    'switch-model': handleSwitchModel,
    'switch-same-capability': switchTarget ? handleSwitchSameCapability : undefined,
    'open-model-access': handleOpenModelAccess,
    'top-up': handleOpenTopUp,
    'open-script': customCallTarget ? handleOpenCustomCall : undefined,
    'edit-references': nodeId ? handleEditReferences : undefined,
    'fix-model-kind': kindFixTarget ? handleFixModelKind : undefined,
    reconcile: handleReconcile,
    'view-task': handleReconcile,
    'open-recoverable': canvasRetrievable ? handleOpenRecoverable : undefined,
    // 画布在继续时向主进程查询占用；制作镜沿用元数据里的 Run。
    'release-regenerate': nodeId ? (event?: StopEvent) => {
      event?.stopPropagation()
      requestNodePromptFocus(nodeId, 'caret')
      void confirmAndRunNode(nodeId, { initiator: 'user', resend: true })
    } : undefined,
  }
  // 主动作点不了（例：同能力里没有另一个）时退到次动作，再不行才去模型接入。
  // 「已提交、没取回」那一类的去处按任务来源分：制作 Run 去「查看制作任务」（任务中心里那一笔）；画布任务回到可找回面板
  // 「去重新取回」——画布任务上写「查看制作任务」会误导（那是 Agent 制作任务的说法），而任务中心也不是重新取回的地方。
  const { primary: primaryAction, secondary: secondaryAction } = pickFailureButtons(
    { primary: reportPrimary, secondary: reportSecondary }, (action) => Boolean(actionHandlers[action]), 'open-model-access' as const)
  // 「改成图片」要点出改成**哪个**类型，否则按钮只是「改类型」——用户还得自己再想一步。
  const actionLabelParams: Record<string, string> | undefined = kindFixTarget ? { kind: narrateModelKind(kindFixTarget.requested) } : switchTarget ? { model: switchTarget.label } : report.actionContext ? { context: report.actionContext } : undefined

  const handleFeedback = React.useCallback((event?: StopEvent) => {
    event?.stopPropagation()
    const { vendorKey, modelKey } = nodeSelectedModelAddress(meta)
    window.dispatchEvent(new CustomEvent('nomi-open-feedback-share', {
      detail: {
        intent: 'problem',
        surface: 'generation',
        stage: stageForGenerationError(report.kind),
        errorKind: copy.identity.code,
        problem: copy.identity,
        // 那句人话由**生成域自己的 owner** 给（`classifyGenerationError` 已经算好放在 report 里）。
        // 反馈面不做第六张错误码→人话表，理由见 src/ui/community/feedbackSummary.ts 的头注释。
        summary: copy.reason,
        provider: vendorKey,
        model: modelKey,
      },
    }))
  }, [meta, report.kind, copy])

  const written = run?.writing?.text.trim()
  const actionRowRef = React.useRef<HTMLDivElement>(null)
  const [seeingResult, setSeeingResult] = React.useState(false)
  const toggleRaw = React.useCallback(() => setShowRaw((value) => !value), [])
  const secondaryLabel = secondaryAction
    ? (unknownResult && secondaryAction === 'reconcile' ? t('generationCommon.observability.action.reconcile.main') : narrateErrorActionLabel(secondaryAction, 'secondary', actionLabelParams))
    : ''
  const secondaryHandler = secondaryAction ? actionHandlers[secondaryAction] : undefined
  const detailGroups: NomiOverflowRowGroup[] = [{
    id: 'failure-details',
    items: [
      ...(written ? [{
        id: 'written',
        node: (
          <WorkbenchButton variant="text" size="sm" data-text-see-result aria-expanded={seeingResult} onClick={(event) => { event.stopPropagation(); setSeeingResult((open) => !open) }} className="shrink-0 font-normal">
            {t('generationCommon.textDocument.seeResult')}
          </WorkbenchButton>
        ),
        menuItem: { label: t('generationCommon.textDocument.seeResult'), onSelect: () => setSeeingResult(true) },
      }] : []),
      // 次动作排在最前（有写了一半的字时，「看结果」在它前面）：同优先级时靠后的先收，所以它最后才进「⋯」（英文 240 窄卡「Set to image and retry · Switch model」一行放不下）。
      ...(secondaryAction && secondaryHandler ? [{
        id: 'secondary',
        node: (
          <button type="button" onKeyDown={secondaryAction === 'retry' || secondaryAction === 'release-regenerate' ? guardConfirmButtonKey : undefined} onClick={secondaryHandler} className="shrink-0 whitespace-nowrap text-caption text-nomi-ink-60 hover:text-nomi-ink">
            {secondaryLabel}
          </button>
        ),
        menuItem: { label: secondaryLabel, onSelect: () => secondaryHandler() },
      }] : []),
      {
        id: 'copy',
        node: <CopyDetailsButton raw={report.raw} />,
        menuItem: { label: t('generationCommon.error.copyDetails'), onSelect: () => { void copyFailureDetails(report.raw) } },
      },
      {
        id: 'feedback',
        node: (
          <button type="button" onClick={handleFeedback} className="shrink-0 whitespace-nowrap text-caption text-nomi-ink-40 hover:text-nomi-ink">
            {t('generationCommon.error.feedback')}
          </button>
        ),
        menuItem: { label: t('generationCommon.error.feedback'), onSelect: () => handleFeedback() },
      },
      {
        id: 'technical',
        node: <TechnicalDetailsToggle open={showRaw} onToggle={toggleRaw} />,
        menuItem: { kind: 'checkbox', label: t('generationCommon.error.technicalDetails'), checked: showRaw, onCheckedChange: toggleRaw },
      },
    ],
  }]

  return (
    <div
      ref={rootRef}
      data-model-access-entry={MODEL_ACCESS_ENTRY.failureRecovery}
      role={unknownResult ? "status" : "alert"}
      aria-label={unknownResult || importFailed ? displayReason : t('generationCommon.error.failedAria', { reason: displayReason })}
      className={cn(
        'flex flex-col rounded-nomi p-4',
        belowResult ? 'relative' : 'absolute inset-0 z-[5]',
        // 不透明浅红底：盖住下面的棋盘格占位，缩放时也一眼看出是失败态。
        unknownResult ? 'bg-nomi-paper border border-nomi-line' : 'bg-[color-mix(in_oklch,var(--workbench-danger)_5%,var(--nomi-paper))] border border-[color-mix(in_oklch,var(--workbench-danger)_24%,transparent)]',
      )}
      // 不拦 pointerdown：错误卡 inset-0 盖住整个节点正文，若 stopPropagation 会让节点**拖不动也选不中**
      // （用户真机反馈）。放行 → 节点可拖可选、参数框正常弹；复制错误详情走卡里的「复制详情」按钮（不靠划选）。
    >
      <div className={cn("flex items-start gap-2", !showSummary && !unknownResult && "justify-end")}>
        {unknownResult ? <><IconClockSearch size={16} stroke={1.6} className="mt-[1px] shrink-0 text-nomi-warning-ink" /><span className="min-w-0 flex-1 select-text cursor-text text-body font-bold leading-snug text-nomi-ink">{displayReason}</span></> : showSummary ? <GenerationStatusBar feedback={{ phase: 'failed', message: displayReason, active: false, late: false, previewLabel: '' }} /> : null}
        {/* 收起：失败卡是铺满正文的遮罩，节点先前生成的片子就压在它下面——没有这颗钮，用户「一直看不了
            原本的视频」（2026-08-24 用户反馈，并在截图上把 × 画在了这个位置）。§1.5：它是 L2 情境控件，
            只随失败卡存在，且长在卡自己的不透明表面上、不是压在画面内容上（§1.5.3 那条硬规则）。
            错误不会因此丢失——原文仍在 runs 里，任务日志/生成记录查得到（用户原话「所有的报错可以在任务日志里看」）。 */}
        {onDismiss ? (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t('generationCommon.error.dismiss')}
            title={t('generationCommon.error.dismiss')}
            className={cn(
              '-mr-1 -mt-1 inline-grid size-6 shrink-0 cursor-pointer place-items-center rounded-nomi-sm border-0 bg-transparent',
              'text-nomi-ink-40 transition-[background,color] duration-nomi-fast ease-nomi-fast',
              'hover:bg-nomi-ink-05 hover:text-nomi-ink',
            )}
          >
            <IconX size={16} stroke={1.6} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {/* 正文区独立滚动 —— 这一层是结构保证，不是样式偏好：错误卡铺满节点正文，而节点可以很小，
          hint + 上游原话却可以很长。不给正文独立滚动，长文案会把整排动作按钮顶出卡外，用户连
          「换个模型」都点不到（2026-07-31 走查几何断言抓到：436×245 的节点上按钮底边越界）。
          内容短时它照旧撑满剩余高度，按钮仍贴底，视觉与旧版一致。
          画布用 d3-zoom 原生监听器（挂在 `.react-flow__pane` 上）处理 wheel 缩放，比 React 合成
          事件到达根节点更早——onWheel 里 stopPropagation 拦不住它（见
          nodeScrollRegionClassName.ts 头注释），真正管用的是 React Flow 自己认的 nowheel。 */}
      {/* flex 列只为一件事：展开的服务商原话（ProviderQuote）能收到剩余高度、在自己框里滚，不把「收起」挤到按钮行底下。
          其余子块默认不收缩（min-height:auto），放不下照旧由这一层滚。 */}
      <div {...scrollProps} className={cn(NODE_SCROLL_REGION_CLASS_NAME, scrollClassName, 'mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto')}>
        {/* 句子和「自定义调用」动作各成一块（flex-wrap）：根上的 balance 只平衡句子本身，动作放得下就跟在后面、放不下整块换行。
            写成同一段行内文字时，balance 会把句子连按钮一起拉匀，一行放得下的句子被拆成两行（2026-12-14 盒子对比实测）。 */}
        {hint || customCallLink ? (
          <p className="flex flex-wrap items-baseline gap-x-1 select-text cursor-text text-caption leading-relaxed text-nomi-ink-60 [overflow-wrap:anywhere]">
            {hint}
            {customCallLink ? (
              <button
                type="button"
                onClick={handleOpenCustomCall}
                aria-label={t('onboardingProviders.customCall.errorCardHintAria', { name: customCallLink.label })}
                className="cursor-pointer text-nomi-accent hover:underline"
              >
                {t('onboardingProviders.customCall.errorCardHint')}
              </button>
            ) : null}
          </p>
        ) : null}
        {report.bodyQuote ? <ProviderQuote text={report.bodyQuote.text} className={hint || customCallLink ? 'mt-2' : undefined} /> : null}
        {showRaw ? (
          // 原话块自带 mb-2，紧跟其后不再加 mt-2。
          <div className={(hint || customCallLink) && !report.bodyQuote ? 'mt-2' : undefined}>
            <TechnicalDetailsBlock raw={report.raw} quote={report.providerMessage} />
          </div>
        ) : null}
      </div>

      {/* 主动作按类型走（narrate 的 ACTION_BY_KIND）：确定性失败给「换个模型/去模型接入」，
          偶发失败才给「重试」。以前一律红「重试」，和「重试还会是同样结果」的文案自相矛盾。

          这一排**只占一行、永不出卡**（2026-12-05 旧模型下架拍板稿：长主按钮「换成 Suno Sounds V6」在 80 高的音频条上
          把「技术详情」挤出卡外，图片卡上挤成两行）。只有主动作永不让位；「次动作 · 复制详情 · 反馈问题 · 技术详情」交给
          设计系统唯一的「放不下就收」——`NomiOverflowRow`（量出来放不下才从右往左收进「⋯」，不按卡宽写断点）。
          每颗仍是 shrink-0 whitespace-nowrap：窄处整颗收起，不把字劈两半（2026-08-11「换个模/型」）。
          主动作在最右、其余在它左边（2026-12-27 通用规则，改了 12-05 那张里主动作在左的那一处）。 */}
      <div ref={actionRowRef} data-board="retired.fail-footer-overflow">
        {(() => {
          const PrimaryIcon = FAILURE_ACTION_ICON[primaryAction]
          return (
            <DecisionBar
              className="flex-nowrap"
              tone={unknownResult ? 'default' : 'danger'}
              leading={
                <TooltipProvider delayDuration={120}>
                  <NomiOverflowRow
                    groups={detailGroups}
                    overflowLabel={t('generationCommon.error.moreActions')}
                    overflowButtonClassName="size-6"
                    className="min-h-7 justify-end [&>[data-overflow-item]:not([data-overflow-item=technical])>*]:mr-1 [&>[data-overflow-item=technical]]:pr-0"
                  />
                </TooltipProvider>
              }
              primaryLabel={<><PrimaryIcon />{importFailed && primaryAction === 'retry' ? t(retainedImport ? 'generationCommon.clipNode.retryUpload' : 'generationCommon.localProcessing.replaceFile') : narrateErrorActionLabel(primaryAction, 'primary', actionLabelParams)}</>}
              primaryProps={{
                'data-board': successorTarget ? 'retired.fail-switch-successor' : undefined,
                onKeyDown: primaryAction === 'retry' || primaryAction === 'release-regenerate' ? guardConfirmButtonKey : undefined,
              }}
              onPrimary={(event) => actionHandlers[primaryAction]?.(event)}
            />
          )
        })()}
      </div>
      {written && seeingResult ? <WrittenResult text={written} anchorRef={actionRowRef} onClose={() => setSeeingResult(false)} /> : null}
    </div>
  )
}

/** 「不知道成没成 / 出了没存下」卡的唯一动作接线：正文（无成品）与卡下方（保好图）共用同一套三个回调。 */
export function BoundNodeRecoverableReport({
  node,
  onFeedback,
  belowResult = false,
}: {
  node: Pick<GenerationCanvasNode, 'id' | 'runs' | 'error' | 'meta'>
  onFeedback: (message: string) => void
  belowResult?: boolean
}): JSX.Element {
  return (
    <NodeRecoverableReport
      belowResult={belowResult}
      node={node}
      onRecover={() => { withProjectAction((project) => { void recoverNodeResult(node.id, project) }) }}
      onReleaseRegenerate={() => {
        requestNodePromptFocus(node.id, 'caret')
        void confirmAndRunNode(node.id, { initiator: 'user', resend: true }).catch((error) => {
          onFeedback(userFailureText('generationCommon.batchPlan.runFailed', error))
        })
      }}
      onDismiss={() => dismissRecoverableNode(node.id)}
    />
  )
}

/** The canvas and list inspector host the same recovery surface and retry route. */
export function NodeFailureReport({ node, onFeedback, summaryVisible = true }: {
  node: GenerationCanvasNode
  onFeedback: (message: string) => void
  summaryVisible?: boolean
}) {
  const productionRetry = useProductionNodeRetry(node, onFeedback)
  const pending = React.useRef<{ original: GenerationCanvasNode; context: ProjectExecutionContext } | null>(null)
  const picker = useLocalFilePicker(([file]) => {
    const target = pending.current
    pending.current = null
    if (!file || !target || target.original !== node) return
    void retryLocalAssetImport(node.id, { file, context: target.context, reportFeedback: onFeedback })
      .catch((error) => onFeedback(userFailureText('generationCommon.node.assetDrop.uploadFailed', error)))
  }, false)
  const retainedImport = node.meta?.retryableImport === true && hasRetainedLocalAssetImport(node)
  const localRetry = localStepRedoOf(node, onFeedback, () => {
    if (hasRetainedLocalAssetImport(node)) {
      void retryLocalAssetImport(node.id, undefined, onFeedback)
        .catch((error) => onFeedback(userFailureText('generationCommon.node.assetDrop.uploadFailed', error)))
      return
    }
    withProjectAction((context) => {
      pending.current = { original: node, context }
      picker.open()
    })
  })
  const delegatedRetry = node.meta?.retryableImport === true ? localRetry : productionRetry ?? localRetry
  const lostRef = node.status === 'error' ? failedReferenceRef(node.error ?? '') : null
  if (lostRef && referenceOnCard(node, lostRef)) return <NodeReferenceFailure node={node} lostRef={lostRef} />
  if (node.status === 'error' && node.error) return <>
    {node.meta?.retryableImport === true ? picker.input : null}
    <NodeErrorReport
      summaryVisible={summaryVisible} retainedImport={retainedImport} message={node.error} meta={node.meta} nodeId={node.id} run={node.runs?.[0]}
      onDismiss={node.meta?.retryableImport === true ? undefined : () => {
        useGenerationCanvasStore.getState().dismissNodeError(node.id)
        // 按下的 × 跟着这张卡一起没了：键盘回到正文或提示词框，不掉到页面上（那时按退格删的是整张卡）。
        requestNodePromptFocus(node.id, 'caret')
      }}
      onRetry={node.kind === 'asset' && node.meta?.source === 'clipboard-url' && !node.meta.retryableImport ? undefined
        : () => {
            if (delegatedRetry) {
              if (!node.meta?.retryableImport) requestNodePromptFocus(node.id, 'caret')
              delegatedRetry()
              return
            }
            if (node.kind === 'text') { void writeFromPress(node.id); return }
            requestNodePromptFocus(node.id, 'caret')
            void confirmAndRunNode(node.id, { initiator: 'user' })
          }}
    />
  </>
  if (node.status === 'recoverable') return <BoundNodeRecoverableReport node={node} onFeedback={onFeedback} />
  return null
}
