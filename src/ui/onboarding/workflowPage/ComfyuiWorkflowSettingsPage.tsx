/**
 * ComfyUI「工作流设置」整页。
 * plan: docs/plan/2026-08-12-model-settings-home-and-comfyui-workflow-page.md
 *
 * 为什么另起一层、不塞进设置对话框：那张对话框是 760×560，装不下节点图。整页 Portal 到 body，
 * 盖在设置之上（设置 z-9000 → 这里 z-9100），返回时设置还在原样开着（用户的上下文不丢）。
 *
 * 为什么要这页（2026-08-11 反馈的体验根源）：以前配一条工作流，是在 320px 窄栏里对着
 * 「#110 CLIPTextEncode」猜哪个是提示词。现在图摆在眼前，点那张卡说「你是提示词」。
 *
 * 整页从 Windows 自绘窗口栏之下起画（不是 inset-0 铺满）：那条 32px 是系统拖拽带，盖住它这页
 * 顶部的返回/保存一条会被当成拖窗口吃掉、窗口控件也埋在下面（与 issue #58 同根，见 windowChrome）。
 *
 * 与「导入自定义工作流」的分工（§1.5.2 一功能一个家，2026-08-12 用户拍板）：
 *   贴 JSON 导入 = 接入动作，留在 ComfyUI 卡里；
 *   改绑定/改字段/改名/删除 = 配置动作，全在这页。窄栏那套编辑态已同 commit 删除，不留并行版（P1）。
 */
import { CatalogNoticeBanner } from '../ModelCatalogNotices'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Portal } from '@mantine/core'
import { IconAlertTriangle, IconArrowLeft, IconTrash, IconX } from '@tabler/icons-react'
import { useModalInputLayer } from '../../../design/modalInputLayer'
import { cn } from '../../../utils/cn'
import { confirmDialog, NOMI_OVERLAY_Z_INDEX } from '../../../design'
import { currentFullscreenOverlayTopOffset } from '../../app-shell/windowChrome'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { WorkflowResume } from '../modelSettingsNavigation'
import { prepareComfyVerification, type OpenComfyVerification } from '../comfyuiVerification'
import { useSettingsDiscard } from '../../../workbench/settings/settingsUnsavedChanges'
import { notify } from '../../notificationPolicy'
import { buildWorkflowGraphView, type GraphInput } from '../comfyuiWorkflowGraphView'
import { buildCanvasPreview } from '../comfyuiCanvasPreview'
import {
  assignRole,
  clearRole,
  fieldChoicesForNode,
  normalizeBinding,
  roleChoicesForNode,
  toggleField,
  workflowMediaBindings,
  type RoleChoice,
  type WorkflowAnalysis,
  type WorkflowBinding,
  type WorkflowCandidate,
  type WorkflowRole,
} from '../comfyuiWorkflowBinding'
import { WorkflowSidebar, type BackendRow } from './WorkflowSidebar'
import { WorkflowGraphCanvas } from './WorkflowGraphCanvas'
import { WorkflowCanvasPreview } from './WorkflowCanvasPreview'
import { useWorkflowCatalog } from './useWorkflowCatalog'

type ComfyuiWorkflowSettingsPageProps = {
  /** 从哪台 ComfyUI 进来的。 */
  vendorKey: string
  /** 进来时直接打开哪条工作流（从工作流行进来时带上）。 */
  initialModelKey?: string
  workflowResume?: WorkflowResume
  onClose: () => void
  /** 保存/删除后冒泡，让底下的模型面重查。 */
  onChanged: () => void
  /** Navigate to the trusted verification handoff after save prepares a session. */
  onVerificationRequested?: OpenComfyVerification
}

type LoadedWorkflowDraft = { owner: string; text: string; bindingSignature: string }

function shouldKeepLoadedWorkflowDraft(
  loaded: LoadedWorkflowDraft | null,
  owner: string,
  draft: { text: string } | null,
  bindingSignature: string,
  dirty: boolean,
): boolean {
  return Boolean(
    loaded
    && loaded.owner === owner
    && draft
    && loaded.text === draft.text
    && (dirty || loaded.bindingSignature === bindingSignature),
  )
}

export function ComfyuiWorkflowSettingsPage({
  vendorKey: initialVendorKey,
  initialModelKey,
  workflowResume,
  onClose,
  onChanged,
  onVerificationRequested,
}: ComfyuiWorkflowSettingsPageProps): JSX.Element {
  const { t } = useTranslation()
  const [vendorKey, setVendorKey] = React.useState(initialVendorKey)
  const [refreshToken, setRefreshToken] = React.useState(0)
  const catalog = useWorkflowCatalog(vendorKey, refreshToken)

  const [selectedModelKey, setSelectedModelKey] = React.useState<string | null>(initialModelKey ?? null)
  const [analysis, setAnalysis] = React.useState<WorkflowAnalysis | null>(null)
  const [binding, setBinding] = React.useState<WorkflowBinding | null>(null)
  const [graphText, setGraphText] = React.useState('')
  const [uiWorkflowText, setUiWorkflowText] = React.useState('')
  const [name, setName] = React.useState('')
  const [dirty, setDirty] = React.useState(false)
  const dirtyRef = React.useRef(dirty)
  dirtyRef.current = dirty
  const loadedDraftRef = React.useRef<LoadedWorkflowDraft | null>(null)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const feedbackOwner = `${vendorKey}/${selectedModelKey ?? ''}`
  const error = errors[feedbackOwner] ?? ''
  const setError = React.useCallback((message: string) => {
    notify({ identity: `workflow:${feedbackOwner}`, reason: 'operation', message, type: 'error', level: 'inline',
      present: (text) => setErrors((current) => ({ ...current, [feedbackOwner]: text })) })
  }, [feedbackOwner])
  const [backendErrors, setBackendErrors] = React.useState<Record<string, string>>({})
  const reportBackend = React.useCallback((key: string, message: string) => {
    notify({ identity: `workflow-backend:${key}`, reason: 'operation', message, type: 'error', level: 'inline',
      present: (text) => setBackendErrors((current) => ({ ...current, [key]: text })) })
  }, [])
  const [busy, setBusy] = React.useState(false)
  const [running, setRunning] = React.useState(false)
  const [previewValues, setPreviewValues] = React.useState<Record<string, string>>({})
  const [verificationPending, setVerificationPending] = React.useState(false)
  // 同名重访也已是另一份草稿。旧请求仍可在主进程完成，回执只能推进发起它的那一版。
  const draftRevision = React.useRef(0)
  React.useLayoutEffect(() => () => {
    draftRevision.current += 1
  }, [feedbackOwner, name, binding, graphText, uiWorkflowText])

  const requestLeave = useSettingsDiscard()
  const closePage = React.useCallback(() => { void requestLeave(dirty, onClose) }, [requestLeave, dirty, onClose])
  // Esc 关整页：经 modalInputLayer 唯一派发器，并由其 preventDefault + stopPropagation，不误关底下的设置对话框。
  // 节点菜单开着时其 capture 监听先吃掉 Esc（WorkflowNodeMenu）。
  useModalInputLayer(true, null, { onEscape: closePage, priority: NOMI_OVERLAY_Z_INDEX.dialog })
  const switchDraft = (select: () => void) => {
    const scope = name.trim() || (selectedModelKey ? catalog.labelOf(selectedModelKey) : '')
    void requestLeave(dirty, () => {
      setVerificationPending(false)
      select()
    }, { message: t('settings.unsaved.scopeDiscardMessage', { scope }) })
  }
  const selectVendor = (next: string) => {
    if (next !== vendorKey) switchDraft(() => setVendorKey(next))
  }
  const selectWorkflow = (next: string) => {
    if (next !== selectedModelKey) switchDraft(() => setSelectedModelKey(next))
  }

  const bumpAll = React.useCallback(() => {
    setRefreshToken((v) => v + 1)
    onChanged()
  }, [onChanged])

  // 换后端 → 选中它的第一条工作流（别把上一台的选中项留在这儿，那条在这台上不存在）。
  const workflowKeys = catalog.workflows.map((w) => w.modelKey).join(',')
  React.useEffect(() => {
    // The initial empty array means "not loaded", not "requested workflow was deleted".
    if (!catalog.ready) return
    setSelectedModelKey((current) => {
      if (current && catalog.workflows.some((w) => w.modelKey === current)) return current
      return catalog.workflows.find((w) => !w.builtin)?.modelKey ?? catalog.workflows[0]?.modelKey ?? null
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowKeys, catalog.ready])

  // 目录重查期间保留上次成功加载的草稿。重新就绪后先比对归属、正文和绑定，再决定是否回填。
  // Acknowledged edits belong to this exact workflow. The catalog still describes the last certified version.
  const returned = selectedModelKey === initialModelKey && vendorKey === initialVendorKey ? workflowResume : undefined
  const draftOf = catalog.draftOf
  const labelOf = catalog.labelOf
  React.useEffect(() => {
    if (!catalog.ready) return
    if (!selectedModelKey) {
      loadedDraftRef.current = null
      setAnalysis(null)
      setBinding(null)
      setGraphText('')
      setUiWorkflowText('')
      setName('')
      return
    }
    const draft = draftOf(selectedModelKey)
    const savedBinding = returned?.binding ?? draft?.binding
    const bindingSignature = JSON.stringify(savedBinding ?? null)
    if (shouldKeepLoadedWorkflowDraft(loadedDraftRef.current, feedbackOwner, draft, bindingSignature, dirtyRef.current)) return
    setError('')
    setDirty(false)
    setPreviewValues({})
    setName(returned?.name ?? labelOf(selectedModelKey))
    if (!draft) {
      loadedDraftRef.current = null
      setAnalysis(null)
      setBinding(null)
      setGraphText('')
      setError(t('comfyuiWorkflowPage.errors.noDraft'))
      return
    }
    setGraphText(draft.text)
    setUiWorkflowText(draft.uiWorkflowText ?? '')
    const result = getDesktopBridge()?.modelCatalog?.analyzeComfyWorkflow?.(draft.text)
    if (!result || !result.ok) {
      loadedDraftRef.current = null
      setAnalysis(null)
      setBinding(null)
      setError(result
        ? t('comfyuiWorkflowPage.errors.analyzeFailed', { error: result.error })
        : t('comfyuiWorkflowPage.errors.unsupported'))
      return
    }
    const parsed = result.analysis as WorkflowAnalysis
    setAnalysis(parsed)
    // 老导入没存绑定 → 回落到自动识别的建议（总比空绑定强，用户看到的是「猜的」而不是「空的」）。
    setBinding(normalizeBinding(savedBinding ?? parsed.suggested))
    loadedDraftRef.current = { owner: feedbackOwner, text: draft.text, bindingSignature }
  // draftOf/labelOf 随目录重查换引用，只在选中项、清单或就绪状态变化时读取最新值。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedModelKey, vendorKey, feedbackOwner, workflowKeys, catalog.ready, returned, t])

  // 原始 JSON → 图。**必须容错**：草稿是落库的用户数据，手改坏过的、老版本存的半形态都可能进来，
  // 一个 throw 就是整页白屏（buildWorkflowGraphView 内部对畸形节点已经是逐个跳过，不会炸）。
  const graph = React.useMemo((): GraphInput | null => {
    if (!graphText) return null
    try {
      const parsed: unknown = JSON.parse(graphText)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as GraphInput) : null
    } catch {
      return null
    }
  }, [graphText])

  const view = React.useMemo(
    () => buildWorkflowGraphView(graph ?? {}, binding ?? {}),
    [graph, binding],
  )
  const classTypeByNodeId = React.useMemo(
    () => new Map(view.nodes.map((node) => [node.nodeId, node.classType])),
    [view.nodes],
  )
  const reconcile = selectedModelKey ? catalog.reconcileOf(selectedModelKey) : null
  const preview = React.useMemo(
    () => buildCanvasPreview(binding, { classTypeByNodeId, enumOptions: reconcile?.enumOptions }),
    [binding, classTypeByNodeId, reconcile?.enumOptions],
  )
  const exposedCount = (binding?.params ?? []).length

  const patchBinding = React.useCallback((next: (current: WorkflowBinding) => WorkflowBinding) => {
    setBinding((current) => (current ? next(current) : current))
    setDirty(true)
  }, [])

  const roleChoicesFor = React.useCallback(
    (nodeId: string) => roleChoicesForNode(analysis, binding ?? {}, nodeId),
    [analysis, binding],
  )
  const fieldChoicesFor = React.useCallback(
    (nodeId: string) => fieldChoicesForNode(analysis, binding ?? {}, nodeId),
    [analysis, binding],
  )
  const onPickRole = React.useCallback((nodeId: string, choice: RoleChoice) => {
    patchBinding((current) => assignRole(current, choice.role, {
      nodeId,
      ...(choice.inputKey ? { inputKey: choice.inputKey } : {}),
      ...(choice.outputKind ? { outputKind: choice.outputKind } : {}),
    }))
  }, [patchBinding])
  const onClearRole = React.useCallback((role: Exclude<WorkflowRole, 'output'>) => {
    patchBinding((current) => clearRole(current, role))
  }, [patchBinding])
  const onToggleField = React.useCallback((candidate: WorkflowCandidate) => {
    patchBinding((current) => toggleField(current, candidate))
  }, [patchBinding])

  const save = React.useCallback(async (): Promise<boolean> => {
    if (!selectedModelKey || !binding || busy) return false
    if (verificationPending && !dirty) return true
    const label = name.trim() || labelOf(selectedModelKey)
    setError('')
    const revision = draftRevision.current
    setBusy(true)
    try {
      const prepared = await prepareComfyVerification({
        vendorKey,
        name: label,
        modelKey: selectedModelKey,
        ...(returned ? { resume: { sessionId: returned.sessionId, revision: returned.revision } } : {}),
        workflow: graphText,
        binding,
        ...(reconcile?.enumOptions?.length ? { enumOptions: reconcile.enumOptions } : {}),
        ...(uiWorkflowText ? { uiWorkflow: uiWorkflowText } : {}),
      })
      if (revision !== draftRevision.current) return false
      setDirty(false)
      setError('')
      onChanged()
      if (onVerificationRequested) {
        onClose()
        onVerificationRequested(prepared)
      } else {
        setVerificationPending(true)
      }
      return true
    } catch (value) {
      if (revision !== draftRevision.current) return false
      setError(t('comfyuiWorkflowPage.errors.saveFailed', {
        error: value instanceof Error ? value.message : String(value),
      }))
      return false
    } finally {
      setBusy(false)
    }
  }, [selectedModelKey, returned, binding, busy, verificationPending, dirty, name, labelOf, vendorKey, graphText, reconcile?.enumOptions, uiWorkflowText, setError, onChanged, onClose, onVerificationRequested, t])

  const remove = React.useCallback(async () => {
    if (!selectedModelKey) return
    const label = labelOf(selectedModelKey)
    const ok = await confirmDialog({
      title: t('comfyuiWorkflowPage.header.deleteTitle'),
      message: t('comfyuiWorkflowPage.header.deleteMessage', { name: label }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!ok) return
    setError('')
    try {
      getDesktopBridge()?.modelCatalog?.deleteModels([{ vendorKey: catalog.vendorOf(selectedModelKey), modelKey: selectedModelKey }])
      setSelectedModelKey(null)
      bumpAll()
    } catch (e) {
      setError(t('comfyuiWorkflowPage.errors.deleteFailed', { error: e instanceof Error ? e.message : String(e) }))
    }
  }, [selectedModelKey, catalog, labelOf, bumpAll, setError, t])

  const removeBackend = React.useCallback(async (backend: BackendRow) => {
    const ok = await confirmDialog({
      title: t('comfyuiWorkflowPage.backends.removeTitle'),
      message: t('comfyuiWorkflowPage.backends.removeMessage', { name: backend.name, count: backend.workflowCount }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!ok) return
    const bridge = getDesktopBridge()?.modelCatalog
    if (!bridge) return
    reportBackend(backend.vendorKey, '')
    try {
      // 整台移除连它名下的工作流一起删——那些工作流指向的是这台的地址，留着是死的（同 ComfyuiLocalCard）。
      const owned = ((await bridge.listModels()) as Array<Record<string, unknown>>)
        .filter((m) => String(m.vendorKey) === backend.vendorKey)
        .map((m) => ({ vendorKey: backend.vendorKey, modelKey: String(m.modelKey) }))
      if (owned.length > 0) bridge.deleteModels(owned)
      bridge.deleteVendor?.(backend.vendorKey)
      if (backend.vendorKey === vendorKey) setVendorKey(initialVendorKey)
      bumpAll()
    } catch (e) {
      reportBackend(backend.vendorKey, e instanceof Error ? e.message : String(e))
    }
  }, [vendorKey, initialVendorKey, bumpAll, reportBackend, t])

  const saveAddress = React.useCallback((key: string, address: string) => {
    reportBackend(key, '')
    try {
      getDesktopBridge()?.modelCatalog?.upsertVendor({ key, baseUrlHint: address })
      bumpAll()
    } catch (e) {
      reportBackend(key, e instanceof Error ? e.message : String(e))
    }
  }, [bumpAll, reportBackend])

  // 试跑挡门（§1.6 C1：挡住就 disabled + title 说清为什么，不做沟通死路）。
  //
  // 绑了首帧/尾帧的那条为什么也挡：试跑**不带素材**（上传资产是画布的活），而 image_to_* 通道
  // 没图根本发不出去——主进程会原地报「缺少参考图」。走查实锤过一次：与其让用户点了才撞上一句
  // 他看不懂的失败，不如一开始就说清「这条得去画布上跑」（C4：禁用不做沟通死路）。
  const needsFrame = Boolean(binding && workflowMediaBindings(binding).some((image) => image.mediaKind === 'image'))
  const runBlockedReason = !binding?.outputNodeId
    ? t('comfyuiWorkflowPage.preview.runNeedsOutput')
    : catalog.reachable === false
      ? t('comfyuiWorkflowPage.preview.runNeedsBackend')
      : reconcile && reconcile.serverReachable && reconcile.missingEnumValues.length > 0
        ? t('comfyuiWorkflowPage.preview.runNeedsMissing', {
            count: reconcile.missingEnumValues.length,
            names: reconcile.missingEnumValues.map((item) => item.value).join(', '),
          })
      : reconcile && reconcile.serverReachable && reconcile.unknownNodeTypes.length > 0
        ? t('comfyuiWorkflowPage.preview.runNeedsNodes', { count: reconcile.unknownNodeTypes.length })
      : needsFrame
        ? t('comfyuiWorkflowPage.preview.runNeedsFrame')
        : null

  const runTest = React.useCallback(async () => {
    if (!selectedModelKey || !binding) return
    setRunning(true)
    try {
      await save()
    } finally {
      setRunning(false)
    }
  }, [selectedModelKey, binding, save])

  const nodeCount = view.nodes.length

  return (
    <Portal>
      <div
        className="fixed inset-x-0 bottom-0 flex flex-col bg-nomi-bg"
        style={{ top: currentFullscreenOverlayTopOffset(), zIndex: NOMI_OVERLAY_Z_INDEX.dialog }}
        role="dialog"
        aria-modal="true"
        aria-label={t('comfyuiWorkflowPage.aria')}
        data-comfyui-workflow-page
        data-settings-unsaved={dirty ? 'true' : undefined}
      >
        <header className="flex flex-none items-center gap-2 border-b border-nomi-line px-3 py-2">
          <button
            type="button"
            onClick={closePage}
            className="inline-flex h-7 items-center gap-1.5 rounded-nomi-sm px-2 text-caption text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          >
            <IconArrowLeft size={14} stroke={1.8} aria-hidden="true" />{t('comfyuiWorkflowPage.back')}
          </button>
          <span className="h-3 w-px bg-nomi-line" aria-hidden="true" />
          <span className="text-body-sm text-nomi-ink">{t('comfyuiWorkflowPage.title')}</span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={closePage}
            aria-label={t('comfyuiWorkflowPage.close')}
            className="grid size-7 place-items-center rounded-nomi-sm text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          >
            <IconX size={15} stroke={1.8} aria-hidden="true" />
          </button>
        </header>

        {/* 目录这一次读不了：列表仍是上一份，所以必须明说「这是上一次读到的」——
            不说的话，用户看到的是一份看起来正常、其实可能过期的清单。 */}
        {catalog.loadError ? (
          <div className="px-3 pt-3">
            <CatalogNoticeBanner
              marker="workflow-load-error"
              title={t('onboardingProviders.drawer.loadErrorTitle')}
              body={t('onboardingProviders.drawer.loadErrorBody', { detail: catalog.loadError })}
              action={{ label: t('common.reload'), onClick: catalog.refresh }}
            />
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 gap-3 p-3">
          <aside className="flex w-[268px] flex-none flex-col gap-3 overflow-y-auto">
            <WorkflowSidebar
              backends={catalog.backends}
              selectedVendorKey={vendorKey}
              onSelectBackend={selectVendor}
              onSaveAddress={saveAddress}
              onRemoveBackend={(row) => void removeBackend(row)}
              onBackendsChanged={bumpAll}
              workflows={catalog.workflows}
              selectedModelKey={selectedModelKey}
              onSelectWorkflow={selectWorkflow}
            />
            {catalog.backends.filter((backend) => backendErrors[backend.vendorKey]).map((backend) => (
              <p key={backend.vendorKey} role="alert" className="text-caption text-workbench-danger">{backend.name}: {backendErrors[backend.vendorKey]}</p>
            ))}
            {selectedModelKey && binding ? (
              <WorkflowCanvasPreview
                fields={preview.fields}
                isEmpty={preview.isEmpty}
                values={previewValues}
                onChangeValue={(key, value) => setPreviewValues((current) => ({ ...current, [key]: value }))}
                blockedReason={busy ? t('comfyuiWorkflowPage.header.saving') : runBlockedReason}
                running={running}
                onRun={() => void runTest()}
              />
            ) : null}
          </aside>

          <main className="flex min-h-0 min-w-0 flex-1 flex-col rounded-nomi border border-nomi-line bg-nomi-paper">
            <div className="flex flex-none items-center gap-2 border-b border-nomi-line p-2.5">
              <div className="min-w-0 flex-1">
                <input
                  value={name}
                  onChange={(event) => { setName(event.target.value); setDirty(true) }}
                  disabled={!selectedModelKey || !binding}
                  aria-label={t('comfyuiWorkflowPage.header.nameAria')}
                  placeholder={t('comfyuiWorkflowPage.header.namePlaceholder')}
                  className={cn(
                    'h-6 w-full max-w-[320px] rounded-nomi-sm border border-transparent bg-transparent px-1 -mx-1',
                    'text-body-sm text-nomi-ink outline-none placeholder:text-nomi-ink-30',
                    'hover:border-nomi-line focus:border-nomi-ink-40 disabled:opacity-60',
                  )}
                />
                <div className="mt-0.5 flex items-center gap-1.5 px-0 text-micro text-nomi-ink-40">
                  <span>{t('comfyuiWorkflowPage.header.nodeCount', { count: nodeCount })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t('comfyuiWorkflowPage.header.exposedCount', { count: exposedCount })}</span>
                  {dirty ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-nomi-accent">{t('comfyuiWorkflowPage.header.unsaved')}</span>
                    </>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={!selectedModelKey}
                className="inline-flex h-7 items-center gap-1 rounded-nomi-sm border border-nomi-line px-2 text-micro text-nomi-ink-60 hover:border-nomi-danger hover:text-nomi-danger disabled:opacity-45"
              >
                <IconTrash size={12} stroke={1.7} aria-hidden="true" />{t('comfyuiWorkflowPage.header.delete')}
              </button>
              {/* 禁用的 button 自己不触发 title → 外层包一层（设计系统 §1.6 C1 的既有范式）。 */}
              <span
                title={!binding?.outputNodeId ? t('comfyuiWorkflowPage.header.noOutput') : undefined}
                style={{ display: 'contents' }}
              >
                <button
                  type="button"
                  onClick={() => { void save() }}
                  disabled={!selectedModelKey || !binding || busy || !binding.outputNodeId}
                  data-workflow-save
                  className="inline-flex h-7 items-center rounded-nomi-sm bg-nomi-ink px-3 text-micro font-semibold text-nomi-paper hover:bg-nomi-accent disabled:opacity-45"
                >
                  {busy ? t('comfyuiWorkflowPage.header.saving') : t('comfyuiWorkflowPage.header.save')}
                </button>
              </span>
            </div>

            {verificationPending ? <p role="status" className="px-2.5 py-2 text-caption text-nomi-ink-60">{t('onboardingProviders.comfyWorkflow.awaitingVerification', { name })}</p> : null}
            {error ? (
              <div role="alert" className="flex flex-none items-start gap-2 border-b border-nomi-line bg-nomi-ink-05 px-2.5 py-2">
                <IconAlertTriangle size={14} className="mt-0.5 shrink-0 text-nomi-danger" aria-hidden="true" />
                <span className="text-caption leading-relaxed text-nomi-ink">{error}</span>
              </div>
            ) : null}

            <div className="flex flex-none items-center gap-1.5 px-2.5 py-1.5 text-micro text-nomi-ink-40">
              {t('comfyuiWorkflowPage.graph.hint')}
            </div>

            <WorkflowGraphCanvas
              view={view}
              workflowKey={feedbackOwner}
              roleChoicesFor={roleChoicesFor}
              fieldChoicesFor={fieldChoicesFor}
              onPickRole={onPickRole}
              onClearRole={onClearRole}
              onToggleField={onToggleField}
            />
          </main>
        </div>
      </div>
    </Portal>
  )
}
