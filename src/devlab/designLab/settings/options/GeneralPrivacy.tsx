import React, { useState } from 'react'
import { DecisionBar, DesignSwitch } from '../../../../design'
import { enSettings, zhSettings } from '../../../../i18n/locales/settings'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'

// The approved Chinese copy belongs to O-loop. This fixture only renders its slots.
export function Privacy() {
  const { t, en, scenario } = useOptions()
  const { telemetry, diagnostics, trace } = (en ? enSettings : zhSettings).general
  const [basic, setBasic] = useState(true)
  const [conversation, setConversation] = useState(false)
  const [legacy, setLegacy] = useState(scenario === 'error')
  const [summary, setSummary] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [exported, setExported] = useState(false)
  const [folder, setFolder] = useState(false)
  const disclosures = [
    [
      t('不收', 'Never collected'),
      t(
        'Key、文件本体、图片和视频、带用户名的路径、邮箱、手机号。',
        'Keys, files, images and videos, paths containing usernames, email addresses, and phone numbers.',
      ),
    ],
    [
      t('开着有用', 'How it helps'),
      <>
        {t('你遇到的报错，会进我们每天看的问题表', 'Errors you encounter appear in the list we review daily.')}
        <br />
        {t(
          'Agent 传错参数、反复重试，我们能看出是哪一步',
          'We can see which step failed when the Agent sends the wrong parameters or keeps retrying.',
        )}
        <br />
        {t('下一版先修影响人最多的问题', 'The next release prioritizes issues affecting the most people.')}
      </>,
    ],
    [
      t('绝不做', 'Never used for'),
      t(
        '不卖、不给第三方、不做广告、不用来训练任何 AI 模型、不做用户画像。',
        'We never sell or share this data with third parties, use it for ads, train AI models on it, or profile users.',
      ),
    ],
    [
      t('关掉以后', 'When off'),
      t(
        '不发任何请求，本机也不再排队；不影响任何功能，也不会再问你。',
        'No requests are sent or queued on this device. All features still work, and we won’t ask again.',
      ),
    ],
  ] as const
  return (
    <div data-privacy>
      <Group title={telemetry.title}>
        <p className="m-0 px-4 py-2 text-caption text-nomi-ink-60">
          {t('数据反馈只用来改进 Nomi。', 'Data feedback is only used to improve Nomi.')}
        </p>
        <Row
          wideHint
          label={t('基础使用数据', 'Basic usage data')}
          hint={t(
            '功能成没成、失败原因类别、耗时、版本。不含任何内容。',
            'Whether a feature succeeded, failure categories, elapsed time, and version. No content is included.',
          )}
        >
          <DesignSwitch
            aria-label={t('基础使用数据', 'Basic usage data')}
            checked={basic}
            onChange={(e) => {
              setBasic(e.currentTarget.checked)
              if (!e.currentTarget.checked) setConversation(false)
            }}
          />
        </Row>
        <Row
          wideHint
          label={t('Agent 对话内容', 'Agent conversations')}
          hint={t(
            '你和 Agent 说的话、模型回复、工具参数。上传前在本机去掉 Key、邮箱、手机号和带用户名的路径；不传图片、视频和文件本体；30 天后自动删除。',
            'Your messages to the Agent, model replies, and tool parameters. Keys, email addresses, phone numbers, and paths containing usernames are removed on this device before upload. Images, videos, and files are excluded. Data is automatically deleted after 30 days.',
          )}
        >
          <DesignSwitch
            aria-label={t('Agent 对话内容', 'Agent conversations')}
            checked={conversation}
            disabled={!basic}
            onChange={(e) => setConversation(e.currentTarget.checked)}
          />
        </Row>
        <dl
          data-privacy-disclosures
          className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-3 text-caption"
        >
          {disclosures.map(([label, text]) => (
            <React.Fragment key={label}>
              <dt className="font-medium text-nomi-ink-60">{label}</dt>
              <dd className="m-0 text-nomi-ink-80">{text}</dd>
            </React.Fragment>
          ))}
        </dl>
        {basic && legacy && (
          <Row label={t('采集范围更新', 'Updated scope')} hint={telemetry.scopeNotice}>
            <Action onClick={() => setLegacy(false)}>{telemetry.scopeConfirm}</Action>
          </Row>
        )}
        <details className="px-4 py-2 text-caption text-nomi-ink-60">
          <summary className="cursor-pointer">{t('基础数据完整清单', 'Full list of basic usage data')}</summary>
          <p className="my-2">{telemetry.detail}</p>
        </details>
        <Row
          label={telemetry.summary
            .replace('{{pending}}', cleared ? '0' : '3')
            .replace('{{sent}}', cleared ? '0' : '128')}
        >
          <Action onClick={() => setSummary(!summary)}>{telemetry.viewSummary}</Action>
          <Action disabled={cleared} onClick={() => setConfirming(true)}>
            {telemetry.deleteAll}
          </Action>
        </Row>
        {summary && (
          <p className="m-0 px-4 py-2 text-caption text-nomi-ink-60">
            {cleared ? t('暂无记录', 'No records') : 'generation.completed · app.started · export.completed'}
          </p>
        )}
        {confirming && (
          <div className="space-y-2 px-4 py-2 text-caption">
            {telemetry.deleteConfirm}
            <DecisionBar
              tone="danger"
              size="sm"
              cancelLabel={t('取消', 'Cancel')}
              onCancel={() => setConfirming(false)}
              primaryLabel={telemetry.deleteAll}
              onPrimary={() => {
                setCleared(true)
                setConfirming(false)
              }}
            />
          </div>
        )}
        <Row label={diagnostics.title} hint={diagnostics.description}>
          <Action onClick={() => setExported(true)}>{diagnostics.export}</Action>
        </Row>
        {exported && (
          <p role="status" className="m-0 px-4 py-2 text-caption">
            {t('示例文件', 'Sample file')} · diagnostics.zip
          </p>
        )}
        <details className="px-4 py-2 text-caption text-nomi-ink-60">
          <summary className="cursor-pointer">{t('诊断包内容', 'Bundle contents')}</summary>
          <p className="my-2">{diagnostics.contentNotice}</p>
        </details>
        <Row label={trace.title} hint={folder ? 'project/agent-traces' : trace.description}>
          <Action onClick={() => setFolder(true)}>{trace.open}</Action>
        </Row>
      </Group>
    </div>
  )
}
