import React, { useState } from 'react'
import { getAssistantBrandIcon } from '../../../../config/assistantIcons'
import { DesignSwitch, NomiSegmented } from '../../../../design'
import { enOnboardingProviders, zhOnboardingProviders } from '../../../../i18n/locales/onboardingProviders'
import { enSettings, zhSettings } from '../../../../i18n/locales/settings'
import {
  ASSISTANT_CLIENT_LABEL,
  ASSISTANT_CLIENT_ORDER,
  type AssistantClientKey,
} from '../../../../ui/onboarding/assistantActivationState'
import { genericMcpSnippet } from '../../../../ui/onboarding/mcpGenericSnippet'
import { AssistantBrandLogo } from '../../../../workbench/settings/SettingsPrimitives'
import { Action, Group, Next, Row } from './Layout'
import { useOptions } from './optionsContext'

const clients = ASSISTANT_CLIENT_ORDER.filter((key) => key === 'claude' || key === 'codex' || key === 'cursor')
type Client = AssistantClientKey
const guide = 'https://github.com/aqm857886159/Nomi/blob/main/docs/guide/capability-core-cli-mcp.md'

export function Automation() {
  const { en, t, go, page, scenario, tabTo } = useOptions()
  const copy = (en ? enSettings : zhSettings).automation
  const words = (en ? enOnboardingProviders : zhOnboardingProviders).assistant
  const [notifications, setNotifications] = useState(true)
  const [selected, setSelected] = useState<Client>('claude')
  const [connected, setConnected] = useState<Partial<Record<Client, boolean>>>(() =>
    Object.fromEntries(clients.map((key) => [key, key !== 'cursor'])),
  )
  const [trusted, setTrusted] = useState<Partial<Record<Client, boolean>>>({})
  const [confirm, setConfirm] = useState(false)
  const [migration, setMigration] = useState(() => ({
    deferred: false,
    done: false,
    failed: scenario === 'error',
  }))
  const [repairNeeded, setRepairNeeded] = useState(scenario === 'error')
  const [message, setMessage] = useState('')
  const label = ASSISTANT_CLIENT_LABEL[selected]
  const broken = repairNeeded && selected === 'claude'
  const clientText = (template: string) => template.replace('{{client}}', label)
  const openManager = () => {
    setSelected('claude')
    setConfirm(false)
    setMessage('')
    go('mcp', copy.mcp.title)
  }
  const logo = (id: string) => <AssistantBrandLogo icon={getAssistantBrandIcon(id)} size={20} framed={false} />
  const copySample = async () => {
    const snippet = genericMcpSnippet({ command: '/Applications/Nomi.app/Contents/MacOS/Nomi Helper', args: [] })
    try {
      await navigator.clipboard.writeText(snippet)
      setMessage(words.copied)
    } catch {
      setMessage(snippet)
    }
  }
  if (page === 'mcp')
    return (
      <>
        {!migration.deferred && (
          <Group>
            <Row
              label={
                migration.done
                  ? words.migration.done.replace('{{count}}', '1')
                  : migration.failed
                    ? words.migration.failed.writeFailed.replace('{{client}}', 'Codex')
                    : words.migration.ask.replace('{{clients}}', 'Codex')
              }
              hint={!migration.done && !migration.failed ? words.migration.askHint : undefined}
            >
              {!migration.done && !migration.failed && (
                <>
                  <Action onClick={() => setMigration({ deferred: true, done: false, failed: false })}>
                    {words.migration.defer}
                  </Action>
                  <Action primary onClick={() => setMigration({ deferred: false, done: true, failed: false })}>
                    {words.migration.confirm}
                  </Action>
                </>
              )}
              {migration.failed && !migration.done && (
                <Action onClick={() => setMigration({ deferred: false, done: true, failed: false })}>
                  {words.migration.retry}
                </Action>
              )}
            </Row>
          </Group>
        )}
        <Group title={t('本机客户端', 'Detected clients')}>
          <div className="p-3">
            <NomiSegmented
              value={selected}
              ariaLabel={t('选择客户端', 'Select a client')}
              density="compact"
              options={clients.map((key) => ({ value: key, label: ASSISTANT_CLIENT_LABEL[key] }))}
              onChange={(value) => {
                setSelected(value as Client)
                setConfirm(false)
                setMessage('')
              }}
            />
          </div>
          <Row
            label={label}
            leading={logo(selected)}
            hint={broken ? words.status.broken : connected[selected] ? words.status.connected : words.status.none}
          >
            {connected[selected] && !broken ? (
              <>
                <Action onClick={() => setMessage(clientText(words.box.writtenTitle))}>{words.box.rewrite}</Action>
                <Action onClick={() => setMessage(words.box.testOkNoCount)}>{words.box.test}</Action>
              </>
            ) : (
              <>
                <Action
                  primary
                  onClick={() => {
                    setConnected({ ...connected, [selected]: true })
                    if (broken) setRepairNeeded(false)
                    setMessage(clientText(words.box.writtenTitle))
                  }}
                >
                  {clientText(connected[selected] ? words.repair : words.connect)}
                </Action>
                {!connected[selected] && (
                  <Action
                    onClick={() =>
                      setMessage(
                        t(
                          '桌面版复制此客户端的专属配置。',
                          'The desktop app copies the configuration for this client.',
                        ),
                      )
                    }
                  >
                    {clientText(words.copyConfig)}
                  </Action>
                )}
              </>
            )}
          </Row>
          {connected[selected] && (
            <>
              <Row label={clientText(words.trust.title)} hint={words.trust.hint}>
                <DesignSwitch
                  aria-label={clientText(words.trust.title)}
                  checked={trusted[selected] ?? false}
                  onChange={(e) => setTrusted({ ...trusted, [selected]: e.currentTarget.checked })}
                />
              </Row>
              <Row label={confirm ? clientText(words.box.revokeAsk) : words.disconnect}>
                {confirm ? (
                  <>
                    <Action onClick={() => setConfirm(false)}>{words.box.revokeCancel}</Action>
                    <Action
                      onClick={() => {
                        setConnected({ ...connected, [selected]: false })
                        setTrusted({ ...trusted, [selected]: false })
                        setConfirm(false)
                        setMessage('')
                      }}
                    >
                      {words.box.revokeConfirm}
                    </Action>
                  </>
                ) : (
                  <Action onClick={() => setConfirm(true)}>{words.disconnect}</Action>
                )}
              </Row>
              <Next label={words.addModelPointer} onClick={() => tabTo('models')} />
            </>
          )}
        </Group>
        <Group title={words.generic.title}>
          <Row label={copy.mcp.genericRowTitle} hint={words.generic.body} leading={logo('mcp')}>
            <Action onClick={() => void copySample()}>{words.generic.copy}</Action>
            <a href={guide} target="_blank" rel="noreferrer" className="text-caption text-nomi-ink underline">
              {words.guide}
            </a>
          </Row>
        </Group>
        {message && (
          <p role="status" className="break-words text-caption text-nomi-ink-80">
            {message}
          </p>
        )}
      </>
    )
  return (
    <>
      <Group title={copy.mcp.title}>
        {clients.map((key) => (
          <Row key={key} label={ASSISTANT_CLIENT_LABEL[key]} leading={logo(key)}>
            <span className="text-caption text-nomi-ink-60">
              {connected[key] ? words.status.connected : words.status.none}
            </span>
          </Row>
        ))}
        <Row label={copy.mcp.genericRowTitle} leading={logo('mcp')} hint={copy.mcp.genericRowHint} />
        <div className="flex justify-end px-3 py-2">
          <Action onClick={openManager}>{t('管理全部连接', 'Manage all connections')}</Action>
        </div>
      </Group>
      <Group title={copy.notifications.title}>
        <Row label={copy.notifications.system} hint={copy.notifications.systemHint}>
          <DesignSwitch
            aria-label={copy.notifications.system}
            checked={notifications}
            onChange={(e) => setNotifications(e.currentTarget.checked)}
          />
        </Row>
      </Group>
    </>
  )
}
