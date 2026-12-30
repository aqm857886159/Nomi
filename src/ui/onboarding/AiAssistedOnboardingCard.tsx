/**
 * 「用 AI 帮我接入」——设置 →「模型」页顶部那张卡。
 *
 * 治的摩擦（设计定稿 docs/design/2026-09-11-ai-assisted-onboarding-entry.md §Before）：
 * 用户想接一个新模型时人在「模型」这一屏，而这屏上**没有任何地方**告诉他「可以让你已经在用的
 * AI 助手替你接」——能接的那条路（MCP）住在另一个 tab 的二级页，文案还只说「建项目、出图」。
 *
 * 本卡**不干接入 MCP 那件事**（那是「自动化与权限 → AI 助手连接」的家，一功能一个家 §1.5.2），
 * 它只补上现在完全缺失的另一半：**跟助手说什么**——任务提示词 + 一份任何宿主都能装的 SKILL.md。
 * 所以卡上没有、也不许有「一键接入 / 撤销接入」按钮；要连的时候给一行状态 + 一个跳转。
 *
 * 一屏一个主动作：主动作是「复制指引」。分段控件是它的参数、折叠行是证据、末行是出口。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconCheck, IconChevronDown, IconCopy, IconExternalLink,
} from '@tabler/icons-react'

import { NomiSegmented } from '../../design'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { cn } from '../../utils/cn'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'
import { ASSISTANT_CLIENT_LABEL, type AssistantClientKey } from './assistantActivationState'
import {
  type ConnectedModelTask,
  ASSISTED_ONBOARDING_CLIENT_KEYS,
  ASSISTED_ONBOARDING_HOSTS,
  ASSISTED_ONBOARDING_SKILL_MARKDOWN,
  ASSISTED_ONBOARDING_SKILL_PATH,
  OTHER_ONE_CLICK_CLIENTS,
  buildAssistedOnboardingClipboard,
  type AssistedOnboardingHost,
} from './aiAssistedOnboardingContent'
import { genericMcpSnippet } from './mcpGenericSnippet'
import { MODEL_ENTRY_HEAD_CLASS, ModelEntryChevron, ModelEntryText } from './ModelEntryRow'
import { AssistedIntegrationProgress } from './AssistedIntegrationProgress'
import type { AssistedProgressView } from './assistedProgressProjection'

export type AiAssistedOnboardingCardProps = {
  task?: ConnectedModelTask
  /** MCP 快照；null = 桥还没就绪（卡照常可用，只是不显示「连上没」那一行）。 */
  info: McpInfo | null
  /** 有外部 Agent 正在接的时候，卡的下半换成进度；没有就给 null。 */
  progress: { view: AssistedProgressView; name: string; clientKey: AssistantClientKey | null; reasonCode?: string | null } | null
  /** 「去连接」→ 打开自动化与权限的 AI 助手连接页（唯一的一键接入之家）。 */
  onOpenAssistantConnections: () => void
}

function useAssistedGuide(
  host: AssistantClientKey | AssistedOnboardingHost,
  info: McpInfo | null,
  task?: ConnectedModelTask,
) {
  const { t } = useTranslation()
  const copyRevision = React.useRef(0)
  const [copied, setCopied] = React.useState(false)
  const [copyError, setCopyError] = React.useState('')
  const [previewOpen, setPreviewOpen] = React.useState(false)
  const server = !task && host === 'other' && info?.tokenReady ? info.server : null
  const mcpSnippet = server && genericMcpSnippet(server)
  const prompt = task
    ? t('onboardingProviders.assistedOnboarding.task.prompt', {
      vendorKey: task.vendorKey,
      modelKey: task.modelKey,
      baseUrl: task.baseUrl,
      taskKind: task.taskKind ?? t('onboardingProviders.assistedOnboarding.task.defaultMode'),
      reason: t(`onboardingProviders.adapterVerification.why.${task.reasonKey}` as 'onboardingProviders.adapterVerification.why.unknown', {
        status: task.status ?? t('onboardingProviders.adapterVerification.whyStatusUnknown'),
      }),
    })
    : t('onboardingProviders.assistedOnboarding.promptBody')
  const headings = {
    prompt: t('onboardingProviders.assistedOnboarding.sections.prompt'),
    skill: t('onboardingProviders.assistedOnboarding.sections.skill'),
    mcp: t('onboardingProviders.assistedOnboarding.sections.mcp'),
  }
  const clipboardText = buildAssistedOnboardingClipboard(task ? { taskPrompt: prompt } : { host, prompt, headings, server })

  React.useEffect(() => {
    copyRevision.current++
    setCopied(false)
    setCopyError('')
    setPreviewOpen(false)
  }, [host, clipboardText])

  const handleCopy = async (): Promise<void> => {
    const request = ++copyRevision.current
    try {
      await navigator.clipboard.writeText(clipboardText)
      if (request !== copyRevision.current) return
      setCopied(true)
      setCopyError('')
    } catch (error) {
      if (request !== copyRevision.current) return
      setCopied(false)
      setCopyError(task ? t('onboardingProviders.assistedOnboarding.task.copyFailed')
        : t('onboardingProviders.assistedOnboarding.copyFailed', { message: error instanceof Error ? error.message : String(error) }))
    }
  }

  const clientKey = host === 'other' ? null : host
  const hostLabel = clientKey ? ASSISTANT_CLIENT_LABEL[clientKey] : t('onboardingProviders.assistedOnboarding.otherHost')
  // 这一行只说得起「配置里有没有这条」——**不是**「还连不连得上」。真握手要 spawn 一次，
  // 那件事的家在 ConnectAssistantCard（实连验证），本卡不许再起一份（P1）。
  // 所以文案也只敢说到这个份上：写「已连上」就是在替一次没做过的握手打包票。
  const configured = clientKey && info ? info.clients[clientKey]?.installed === true : null

  return { configured, hostLabel, mcpSnippet, headings, prompt, copied, copyError, handleCopy, previewOpen, setPreviewOpen }
}

export function AiAssistedOnboardingCard({
  task,
  info,
  progress,
  onOpenAssistantConnections,
}: AiAssistedOnboardingCardProps): JSX.Element {
  const { t } = useTranslation()
  const hosts: readonly (AssistantClientKey | AssistedOnboardingHost)[] = task?.clients ?? ASSISTED_ONBOARDING_HOSTS
  const [chosenHost, setHost] = React.useState<AssistantClientKey | AssistedOnboardingHost>()
  const host = chosenHost && hosts.includes(chosenHost) ? chosenHost : task ? task.clients[0] : 'claude'
  const { configured, hostLabel, mcpSnippet, headings, prompt, copied, copyError, handleCopy, previewOpen, setPreviewOpen } = useAssistedGuide(host, info, task)
  // 容器按会话挂载卡片。返回指引只影响本次展示，不确认交接单或修改任务。
  const [returnedToGuide, setReturnedToGuide] = React.useState(false)

  function returnToGuide() {
    // 只预选能确认的宿主。「其它」会带上 MCP 凭证，仍由用户自己选。
    const owner = ASSISTED_ONBOARDING_HOSTS.find(key =>
      key !== 'other' && ASSISTED_ONBOARDING_CLIENT_KEYS[key] === progress?.clientKey,
    )
    if (owner) setHost(owner)
    setReturnedToGuide(true)
  }

  if (task && !task.clients.length) return <></>
  const Container = task ? 'section' : 'details'
  return (
    <Container open={!task && progress ? true : undefined}
      data-model-home-assisted-onboarding={host}
      className={cn('group bg-nomi-paper px-3.5 py-2.5', task && 'rounded-nomi border border-nomi-line [container-type:inline-size]')}
    >
      {task ? (
        <div className="text-body-sm text-nomi-ink">
          <div className="font-semibold">{t('onboardingProviders.adapterVerification.action.askAssistant')}</div>
          <div className="break-words font-semibold">{translateModelDisplayText(task.label)}</div>
          {task.label !== task.modelKey ? <div className="break-all text-caption text-nomi-ink-60">{task.modelKey}</div> : null}
          <p className="mt-1 text-caption text-nomi-ink-60">{t('onboardingProviders.assistedOnboarding.task.explain')}</p>
        </div>
      ) : (
        <summary className={cn('cursor-pointer list-none [&::-webkit-details-marker]:hidden', MODEL_ENTRY_HEAD_CLASS)}>
          <ModelEntryText
            title={t('onboardingProviders.assistedOnboarding.title')}
            hint={t('onboardingProviders.assistedOnboarding.subtitle')}
          />
          <ModelEntryChevron className="transition-transform group-open:rotate-90" />
        </summary>
      )}

      {/* <details> 展开后内容进的是浏览器内置槽，外层 gap 不再作用到它们之间——间距由这一层自己带。 */}
      <div data-assisted-onboarding-body className="mt-3 flex flex-col gap-3">
      {progress && !returnedToGuide ? (
        <AssistedIntegrationProgress
          view={progress.view}
          name={progress.name}
          hostLabel={progress.clientKey ? ASSISTANT_CLIENT_LABEL[progress.clientKey] : null}
          reasonCode={progress.reasonCode}
          onReturnToGuide={returnToGuide}
        />
      ) : (
        <>
          {hosts.length > 1 ? (
            <NomiSegmented
              ariaLabel={t('onboardingProviders.assistant.name')}
              density="compact"
              className={task ? '[@container_(max-width:330px)]:!grid-cols-2' : undefined}
              itemClassName={task ? 'aria-checked:bg-nomi-ink aria-checked:text-nomi-paper' : undefined}
              value={host}
              onChange={value => setHost(value as AssistantClientKey | AssistedOnboardingHost)}
              options={hosts.map(key => ({
                value: key,
                label: key === 'other' ? t('onboardingProviders.assistedOnboarding.otherHost') : ASSISTANT_CLIENT_LABEL[key],
                dataAttrs: { 'data-assistant-host': key },
              }))}
            />
          ) : null}

          {/* 「一键接入 MCP」已经有家（自动化与权限），这里只报状态 + 指路，不放第二颗按钮。 */}
          {task ? (
            <div className="text-caption text-nomi-ink-60">
              {t('onboardingProviders.assistedOnboarding.task.connected', { host: hostLabel })}
            </div>
          ) : configured === false ? (
            /* 那句「还没接入」是**状态**不是标签：能点的只有「去接入」三个字（§1.8 规则 1，
               整行可点会把一句话当成按钮文案，也让这一屏出现第二颗看起来像主动作的东西）。
               动作词紧跟在状态后面，不推到右缘（2026-09-09 用户拍板的通用行规则）。 */
            <div className="inline-flex max-w-full items-center gap-2 text-caption text-nomi-ink-60">
              <span className="min-w-0 truncate">
                {t('onboardingProviders.assistedOnboarding.connection.missing', { host: hostLabel })}
              </span>
              <button
                type="button"
                data-assisted-onboarding-connect
                onClick={onOpenAssistantConnections}
                className="inline-flex shrink-0 items-center gap-1 text-nomi-accent hover:underline"
              >
                {t('onboardingProviders.assistedOnboarding.connection.action')}
                <IconExternalLink size={13} stroke={1.6} aria-hidden="true" />
              </button>
            </div>
          ) : configured === true ? (
            <div className="inline-flex items-center gap-1.5 text-micro text-nomi-ink-60">
              <IconCheck size={13} stroke={1.8} className="text-workbench-success-ink" aria-hidden="true" />
              {t('onboardingProviders.assistedOnboarding.connection.connected', { host: hostLabel })}
            </div>
          ) : null}

          {mcpSnippet ? (
            <div className="text-caption leading-relaxed text-nomi-ink-60">{t('onboardingProviders.assistedOnboarding.mcpNote')}</div>
          ) : null}
          <button
            type="button"
            data-assisted-onboarding-copy={copied ? 'copied' : 'idle'}
            onClick={() => void handleCopy()}
            className={cn(
              'inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-nomi-sm text-body-sm font-semibold',
              copied
                ? 'border border-nomi-line bg-nomi-paper text-nomi-ink-60'
                : 'bg-nomi-ink text-nomi-paper hover:bg-nomi-accent',
            )}
          >
            {copied ? <IconCheck size={15} stroke={1.8} aria-hidden="true" /> : <IconCopy size={15} stroke={1.7} aria-hidden="true" />}
            {t(copied ? 'onboardingProviders.assistedOnboarding.copied' : task ? 'onboardingProviders.assistedOnboarding.task.copy' : 'onboardingProviders.assistedOnboarding.copy')}
          </button>

          {/* 三步图**只在复制之后出现**——不复制的人不用先读一段教程（D1 effect-first）。 */}
          {copied && task ? (
            <ol data-assisted-onboarding-next-steps className="list-decimal space-y-1 pl-5 text-caption text-nomi-ink">
              <li>{host === 'other' ? t('onboardingProviders.assistedOnboarding.steps.pasteAnyHost')
                : t('onboardingProviders.assistedOnboarding.task.paste', { host: hostLabel })}</li>
              <li>{t('onboardingProviders.assistedOnboarding.task.docs')}</li>
            </ol>
          ) : copied ? (
            <ol data-assisted-onboarding-next-steps className="flex flex-col gap-1.5">
              {(['paste', 'ask', 'key'] as const).map((step, index) => (
                <li key={step} className="flex items-start gap-2">
                  <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-nomi-ink-20 text-micro font-semibold leading-none text-nomi-ink">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-caption font-semibold text-nomi-ink">
                      {t(`onboardingProviders.assistedOnboarding.steps.${step}.title`)}
                    </span>
                    <span className="mt-0.5 block text-micro leading-relaxed text-nomi-ink-40">
                      {/* 「其它」段没有宿主名可念——「在 其它 的对话框里」是句病句，换成不点名的说法。 */}
                      {step === 'paste' && host === 'other'
                        ? t('onboardingProviders.assistedOnboarding.steps.pasteAnyHost')
                        : t(`onboardingProviders.assistedOnboarding.steps.${step}.body`, { host: hostLabel })}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          ) : null}

          {copied && !task ? (
            <div className="text-micro leading-relaxed text-nomi-ink-40">
              {t('onboardingProviders.assistedOnboarding.keyNotice')}
            </div>
          ) : null}

          {copyError ? <div className="text-caption text-workbench-danger">{copyError}</div> : null}

          <button
            type="button"
            data-assisted-onboarding-preview={previewOpen ? 'open' : 'closed'}
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((value) => !value)}
            className="flex w-full items-center gap-2 text-left text-micro text-nomi-ink-40 hover:text-nomi-ink-60"
          >
            <IconChevronDown
              size={13}
              stroke={1.7}
              className={cn('shrink-0 transition-transform', previewOpen && 'rotate-180')}
              aria-hidden="true"
            />
            <span className="min-w-0 shrink truncate">{t(task ? 'onboardingProviders.assistedOnboarding.task.preview' : 'onboardingProviders.assistedOnboarding.preview')}</span>
            {!task ? <span className="min-w-0 flex-1 truncate text-nomi-ink-30">
              {t(mcpSnippet
                ? 'onboardingProviders.assistedOnboarding.previewSummaryWithMcp'
                : 'onboardingProviders.assistedOnboarding.previewSummary')}
            </span> : null}
          </button>

          {previewOpen && task ? (
            <p className="m-0 select-text break-words text-caption text-nomi-ink-80">
              {t('onboardingProviders.assistedOnboarding.task.summary', { model: task.modelKey })}
            </p>
          ) : previewOpen ? (
            <div className="flex flex-col gap-2 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-3 py-2.5">
              <div>
                <div className="text-micro font-semibold text-nomi-ink-60">{headings.prompt}</div>
                <p className="mt-1 whitespace-pre-wrap text-caption leading-relaxed text-nomi-ink-80">{prompt}</p>
              </div>
              <div className="border-t border-nomi-line-soft pt-2">
                <div className="flex flex-wrap items-baseline gap-2 text-micro font-semibold text-nomi-ink-60">
                  <span>{headings.skill}</span>
                  <code className="font-mono font-normal text-nomi-ink-40">{ASSISTED_ONBOARDING_SKILL_PATH}</code>
                </div>
                <pre
                  data-assisted-onboarding-skill-preview
                  className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words font-mono text-micro leading-relaxed text-nomi-ink-80"
                >{ASSISTED_ONBOARDING_SKILL_MARKDOWN}</pre>
              </div>
              {mcpSnippet ? (
                <div className="border-t border-nomi-line-soft pt-2">
                  <div className="text-micro font-semibold text-nomi-ink-60">{headings.mcp}</div>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-micro leading-relaxed text-nomi-ink-80">{mcpSnippet}</pre>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Cursor / Pi 同样能一键接入——从真实客户端表 derive，别在这里手列宿主名。 */}
          {!task && host === 'other' && OTHER_ONE_CLICK_CLIENTS.length > 0 ? (
            <button
              type="button"
              data-assisted-onboarding-other-one-click
              onClick={onOpenAssistantConnections}
              className="self-start text-micro text-nomi-ink-40 hover:text-nomi-accent"
            >
              {t('onboardingProviders.assistedOnboarding.otherOneClickHint', {
                clients: OTHER_ONE_CLICK_CLIENTS.map((key) => ASSISTANT_CLIENT_LABEL[key]).join(' / '),
              })}
            </button>
          ) : null}
        </>
      )}
      </div>
    </Container>
  )
}
