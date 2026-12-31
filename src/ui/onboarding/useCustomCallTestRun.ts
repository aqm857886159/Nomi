import { userFailureText } from '../../workbench/observability/userText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { CustomCallBridge, CustomCallTestResult } from '../../desktop/modelCatalogBridgeTypes'
import i18n from '../../i18n'
import { getDesktopBridge } from '../../desktop/bridge'
import { notify } from '../notificationPolicy'
import { readCatalogModelByIdentity } from '../../config/modelCatalogCache'
import type { CustomCallTarget } from './CustomCallEditor'
import type { CustomCallCatalogModel, CustomCallScriptMode } from './customCallScriptModes'

export function useCustomCallCatalogModel(
  target: CustomCallTarget | null,
  targetKey: string,
): CustomCallCatalogModel | null {
  const bridge = getDesktopBridge()
  const [catalogModel, setCatalogModel] = React.useState<CustomCallCatalogModel | null>(null)
  // 目录读统一经单一目录仓：按 targetKey 读一次落进 state（原始键作依赖：父组件刷新不许冲掉正在编辑的草稿）。
  React.useEffect(() => {
    setCatalogModel(null)
    if (!target || !bridge) return
    let alive = true
    void readCatalogModelByIdentity(target.vendorKey, target.modelKey)
      .then((found) => {
        if (!alive) return
        setCatalogModel((found as unknown as CustomCallCatalogModel) ?? null)
      })
      .catch((error: unknown) => {
        void error
        if (alive) setCatalogModel(null)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, targetKey])
  return catalogModel
}

type TestReply = Awaited<ReturnType<NonNullable<CustomCallBridge['customCallTestRun']>>>

// 桥接调用本身也可能同步抛错。无论何种通道失败，都无法据此断言请求是否发出。
async function readReply(request: () => Promise<TestReply> | undefined): Promise<TestReply> {
  try {
    return (await request()) ?? null
  } catch {
    return null
  }
}

export type CustomCallTestRunState =
  | { phase: 'idle' }
  | { phase: 'running'; runId: string }
  | { phase: 'cancelling'; runId: string; unconfirmed?: boolean }
  // transcript 为 null = 不知道发没发（停止、IPC 出错、没拿到结果）；主进程交回的空数组才是「没发」。
  | ({ phase: 'done'; notice?: string } & Omit<CustomCallTestResult, 'transcript'> & { transcript: CustomCallTestResult['transcript'] | null })

const failedResult = (message: string, transcript?: CustomCallTestResult['transcript']): CustomCallTestRunState => ({
  phase: 'done',
  ok: false,
  assets: [],
  errorMessage: message,
  notice: message,
  transcript: transcript?.length ? transcript : null,
  durationMs: 0,
})

export function useCustomCallTestRun({
  target,
  script,
  selectedMode,
}: {
  target: CustomCallTarget | null
  script: string
  selectedMode: CustomCallScriptMode | null
}): {
  test: CustomCallTestRunState
  runTest: () => Promise<void>
  cancelTest: () => Promise<void>
} {
  const { t } = useTranslation()
  const bridge = getDesktopBridge()
  const [test, setTest] = React.useState<CustomCallTestRunState>({ phase: 'idle' })
  const active = React.useRef<{ id: string; stopping: boolean } | null>(null)
  const identityKey = `${target?.vendorKey ?? ''}\0${target?.modelKey ?? ''}\0${selectedMode?.id ?? ''}\0${script}`

  React.useEffect(() => {
    setTest({ phase: 'idle' })
    return () => {
      const run = active.current
      active.current = null
      if (!run) return
      // 离开编辑器后不再等待回执，即使通道断开也要让人知道可能已发出。
      if (!run.stopping) void readReply(() => bridge?.modelCatalog.customCallTestCancel?.({ runId: run.id }))
      notify({
        identity: `custom-call-test:${run.id}`,
        reason: 'cancelled',
        level: 'background',
        type: 'warning',
        message: i18n.t('onboardingProviders.customCall.testMissingResult'),
        actionLabel: i18n.t('appBar.openModelAccess'),
        onAction: () => window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } })),
      })
    }
  }, [bridge, identityKey])

  // 两条 IPC 可能以任何顺序到达。只有当前试跑的终态能落结果。
  const finish = React.useCallback((runId: string, snapshot: TestReply) => {
    if (active.current?.id !== runId) return
    active.current = null
    const result = snapshot?.result
    if (snapshot?.state === 'cancelled') {
      setTest(failedResult(t('onboardingProviders.customCall.testCancelled'), result?.transcript))
    } else if (!result) {
      setTest(failedResult(t('onboardingProviders.customCall.testMissingResult')))
    } else {
      const notice = result.ok ? undefined : userFailureText(null, result.errorMessage, 'onboardingProviders.customCall.testCheckScript')
      setTest({ phase: 'done', ...result, notice })
    }
  }, [t])

  const runTest = React.useCallback(async () => {
    if (active.current || !target || !bridge?.modelCatalog.customCallTestRun || !script.trim()) return
    const runId = `custom-call-test-${globalThis.crypto.randomUUID()}`
    active.current = { id: runId, stopping: false }
    setTest({ phase: 'running', runId })
    const reply = await readReply(() => bridge.modelCatalog.customCallTestRun?.({
      runId,
      vendorKey: target.vendorKey,
      modelKey: target.modelKey,
      script,
      ...(selectedMode ? { taskKind: selectedMode.taskKind, modeId: selectedMode.id } : {}),
    }))
    finish(runId, reply)
  }, [target, bridge, script, selectedMode, finish])

  const cancelTest = React.useCallback(async () => {
    const run = active.current
    if (!run || run.stopping) return
    run.stopping = true
    const runId = run.id
    setTest({ phase: 'cancelling', runId })
    const reply = await readReply(() => bridge?.modelCatalog.customCallTestCancel?.({ runId }))
    if (active.current !== run) return
    if (!reply || reply.state === 'running') {
      setTest({ phase: 'cancelling', runId, unconfirmed: true })
    } else if (reply.state !== 'cancelling') {
      finish(runId, reply)
    }
  }, [bridge, finish])

  return { test, runTest, cancelTest }
}
