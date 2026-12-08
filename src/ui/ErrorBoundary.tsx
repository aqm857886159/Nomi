import { ErrorDetailsDisclosure } from '../workbench/observability/ErrorDetailsDisclosure'
import { WorkbenchButton } from '../design/actions'
import { FeedbackReportCard } from './community/FeedbackReportCard'
import React from 'react'
import i18n from '../i18n'
import { reloadRendererWindow } from '../desktop/bridge'
import { logRendererCrash } from '../desktop/rendererLog'

type Props = { children: React.ReactNode }
type State = { error: Error | null; info: string; feedback: boolean }

/**
 * 根 ErrorBoundary（多维审计 P0-8）：渲染层任意抛错时，给可读兜底 + 可复制错误，
 * 而不是整屏白让用户/维护者盲修。错误同时打到主进程崩溃日志（若桥可用）。
 */
export class RootErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, info: '', feedback: false }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const detail = info.componentStack || ''
    this.setState({ info: detail })
    // 落到主进程崩溃日志（桌面端）+ DevTools；组件栈只留组件名。
    logRendererCrash('root-boundary', error, detail)
  }

  render(): React.ReactNode {
    const { error, info, feedback } = this.state
    if (!error) return this.props.children
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-nomi-bg p-8 text-nomi-ink">
        <div className="max-h-full min-w-0 max-w-lg overflow-auto rounded-nomi border border-nomi-line bg-nomi-paper p-6 shadow-nomi-md">
          <h1 className="text-title font-nomi-display">{i18n.t('errors.rootTitle')}</h1>
          <p className="mt-2 text-body text-nomi-ink-60">
            {i18n.t('errors.rootDescription')}
          </p>
          <ErrorDetailsDisclosure raw={`${error.stack || error.message}\n${info}`} primary={
            <WorkbenchButton size="sm" variant="primary" onClick={reloadRendererWindow}>{i18n.t('common.reload')}</WorkbenchButton>}>
            <WorkbenchButton size="sm" onClick={() => this.setState({ feedback: !feedback })}>{i18n.t('generationCommon.error.feedback')}</WorkbenchButton>
          </ErrorDetailsDisclosure>
          {feedback && <FeedbackReportCard request={{ summary: i18n.t('errors.rootTitle') }} />}
        </div>
      </div>
    )
  }
}
