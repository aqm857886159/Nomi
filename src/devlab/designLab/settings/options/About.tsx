import React, { useState } from 'react'
import { DesignButton, DesignCheckbox, DesignProgress, DesignTextInput } from '../../../../design'
import { en as english, zhCN } from '../../../../i18n/resources'
import { buildShareMessage, NOMI_COMMUNITY_LINKS } from '../../../../ui/community/communityLinks'
import { handbookContentForLocale } from '../../../../workbench/onboarding/handbookContent'
import { Action, Group, Next, Row } from './Layout'
import { useOptions } from './optionsContext'

export function About() {
  const { t, en, page, scenario, go, back, tabTo } = useOptions()
  const w = en ? english : zhCN
  const a = w.about
  const q = w.settings.about
  const community = w.community
  const feedback = w.feedbackReport
  const [manifest, setManifest] = useState(false)
  const [withContent, setWithContent] = useState(false)
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)
  const [update, setUpdate] = useState<'idle' | 'available'>('idle')
  const [sent, setSent] = useState(false)
  const handbookLabel = t('使用手册', 'User handbook')
  const showHandbook = () => go('handbook', handbookLabel)
  const showConnect = () => tabTo('models', { page: 'connect', title: t('连接 APIMart', 'Connect APIMart') })
  // About is an unconditional entry; the checkbox additionally needs a conversation context.
  const hasConversation = scenario === 'long'
  if (page === 'handbook') {
    const book = handbookContentForLocale(en ? 'en' : 'zh-CN')
    const headings = w.onboardingProviders.handbook
    return (
      <>
        <p className="text-caption text-nomi-ink-60">
          {t('打开手册后，桌面版会关闭设置。', 'Opening the handbook closes Settings on desktop.')}
        </p>
        <Group title={book.title}>
          <Row label={headings.pipeline} hint={book.pipeline.map((s) => s.label).join(' → ')} />
        </Group>
        <Group title={headings.firstWinTitle}>
          {book.firstWin.map((s) => (
            <Row key={s.n} label={s.title} hint={s.body} />
          ))}
        </Group>
        <Group title={headings.routesTitle}>
          {book.intentRoutes.map((s) => (
            <Row key={s.title} label={s.title} hint={s.body} />
          ))}
        </Group>
        <Group title={headings.gotchasTitle}>
          {book.gotchas.map((s) => (
            <Row key={s.title} label={s.title} hint={s.body} />
          ))}
        </Group>
      </>
    )
  }
  if (page === 'onboarding') {
    const steps = w.onboarding.steps
    return (
      <>
        <div className="flex items-center gap-3 text-caption text-nomi-ink-60">
          <DesignProgress value={0} size="xs" className="flex-1" aria-label={q.onboardingRowTitle} />
          <span>0 / 4</span>
        </div>
        <Group>
          <Next label={steps.model.label} hint={steps.model.hint} onClick={showConnect} />
          {[steps.storyboard, steps.generated, steps.exported].map((s) => (
            <Row key={s.label} label={s.label} hint={s.hint} />
          ))}
        </Group>
        <div className="flex flex-wrap justify-end gap-2">
          <Action onClick={back}>{w.onboarding.dismiss}</Action>
          <Action onClick={showHandbook}>{w.onboarding.fullHandbook}</Action>
        </div>
      </>
    )
  }
  if (page === 'feedback')
    return (
      <Group>
        <Next
          label={community.reportProblem}
          hint={community.reportProblemHint}
          onClick={() => go('report', feedback.title)}
        />
        <Next
          label={community.shareNomi}
          hint={community.shareNomiHint}
          onClick={() => go('share', community.shareTitle)}
        />
      </Group>
    )
  if (page === 'report') {
    const attaches = [
      feedback.attachItem.logs,
      feedback.attachItem.catalog,
      ...(hasConversation ? [feedback.attachItem.trace] : []),
      feedback.attachItem.perf,
    ]
    return (
      <>
        <Group title={feedback.summaryFallback}>
          <Row label={feedback.attachesLead} hint={attaches.join(' · ')}>
            <Action onClick={() => setManifest(!manifest)}>
              {manifest ? t('收起清单', 'Hide manifest') : feedback.view}
            </Action>
          </Row>
          {manifest && (
            <div className="space-y-2 p-3 text-caption leading-relaxed text-nomi-ink-80">
              {[
                feedback.manifestItem.logTail,
                feedback.manifestItem.modelCatalog,
                ...(hasConversation
                  ? [withContent ? feedback.manifestTrajectoryWithContent : feedback.manifestItem.trajectory]
                  : []),
                feedback.manifestItem.perf,
                feedback.rawHint,
              ].map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>
          )}
          {hasConversation && (
            <div className="p-3">
              <DesignCheckbox
                label={feedback.includeContent}
                checked={withContent}
                onChange={(e) => setWithContent(e.currentTarget.checked)}
              />
            </div>
          )}
          <div className="p-3">
            <DesignTextInput
              aria-label={feedback.notePlaceholder}
              placeholder={feedback.notePlaceholder}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
          </div>
        </Group>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {sent && (
            <span role="status" className="min-w-0 flex-1 text-caption text-nomi-ink-60">
              {feedback.bridgeMissing}
            </span>
          )}
          <Action primary onClick={() => setSent(true)}>
            {feedback.send}
          </Action>
        </div>
      </>
    )
  }
  if (page === 'share') {
    const message = buildShareMessage(community.shareMessage)
    return (
      <>
        <Group>
          <p className="select-text whitespace-pre-wrap p-3 text-body-sm leading-relaxed text-nomi-ink [overflow-wrap:anywhere]">
            {message}
          </p>
          <div className="flex justify-end p-3">
            <Action
              primary
              onClick={() =>
                void navigator.clipboard
                  .writeText(message)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false))
              }
            >
              {copied ? community.shareMessageCopied : community.shareMessageCopy}
            </Action>
          </div>
        </Group>
        <Group>
          {(['website', 'github'] as const).map((key) => (
            <Row key={key} label={community[key]}>
              <a
                className="text-caption text-nomi-ink underline [overflow-wrap:anywhere]"
                href={NOMI_COMMUNITY_LINKS[key]}
                target="_blank"
                rel="noreferrer"
              >
                {NOMI_COMMUNITY_LINKS[key]}
              </a>
            </Row>
          ))}
        </Group>
      </>
    )
  }
  if (page === 'update')
    return (
      <Group>
        <Row
          label={w.updateReminder.about.view}
          hint={w.updateReminder.badge.available.replace('{{version}}', '0.24.2')}
        />
      </Group>
    )
  return (
    <>
      <Group>
        <Row
          label={a.currentVersion.replace('{{version}}', '0.24.1')}
          hint="macOS · arm64"
          leading={<img src="/nomi-logo.svg" alt="Nomi" className="size-9" />}
        >
          {scenario === 'loading' ? (
            <DesignButton loading size="xs" aria-label={a.checkingEllipsis}>
              {a.checkUpdate}
            </DesignButton>
          ) : update === 'available' ? (
            <Action primary onClick={() => go('update', w.updateReminder.about.view)}>
              {w.updateReminder.about.view}
            </Action>
          ) : (
            <Action primary onClick={() => setUpdate('available')}>
              {scenario === 'error' ? w.common.retry : a.checkUpdate}
            </Action>
          )}
        </Row>
        {scenario === 'error' && update === 'idle' && (
          <p role="status" className="px-4 py-2 text-caption text-nomi-danger-ink">
            {w.updateReminder.dialog.failedOffline}
          </p>
        )}
      </Group>
      <Group title={q.groupHelp}>
        <Next
          label={q.onboardingRowTitle}
          hint={q.onboardingRowHint + ' · 0 / 4'}
          onClick={() => go('onboarding', q.onboardingRowTitle)}
        />
        <Next label={handbookLabel} hint={a.handbookDescription} onClick={showHandbook} />
        <Next
          label={community.title}
          hint={a.feedbackShareDescription}
          onClick={() => go('feedback', community.title)}
        />
      </Group>
    </>
  )
}
