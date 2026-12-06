import React, { useState } from 'react'
import { enSettings, zhSettings } from '../../../../i18n/locales/settings'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'

const defaultFolder = '/Users/creator/Documents/Nomi Projects'
const externalFolder = '/Volumes/Studio/Projects'
const longFolder =
  '/Volumes/SharedProductionArchive/InternationalDocumentaryPostproduction/Season-04/Sequences/Sequence_091_ProductionReviewWithInternationalEditorialAndLocalization/Nomi Projects'

export function File() {
  const { en, scenario, t } = useOptions()
  const words = (en ? enSettings : zhSettings).file
  const [folder, setFolder] = useState<string | null>(null)
  const [showSteps, setShowSteps] = useState(false)
  const [checked, setChecked] = useState(false)
  const [reveal, setReveal] = useState(false)
  const [pick, setPick] = useState(false)
  const path = folder ?? (scenario === 'long' || scenario === 'error' ? longFolder : defaultFolder)
  const failed = !folder && (scenario === 'error' || scenario === 'long')
  const select = (next: string) => {
    setFolder(next)
    setPick(false)
    setChecked(false)
    setReveal(false)
  }
  return (
    <>
      <Group title={words.projectLocation}>
        <div className="space-y-2 px-4 pt-3 pb-2">
          <p
            data-file-path
            className="select-text rounded-nomi-sm bg-nomi-ink-05 px-3 py-2 font-nomi-mono text-caption text-nomi-ink [overflow-wrap:anywhere]"
          >
            {path}
          </p>
          <p className="text-caption leading-relaxed text-nomi-ink-60">{words.projectLocationHint}</p>
        </div>
        <Row label={t('目录操作', 'Folder actions')}>
          <Action primary onClick={() => setPick(!pick)}>
            {words.projectLocationChange}
          </Action>
          <Action onClick={() => setReveal(!reveal)}>{words.projectLocationReveal}</Action>
          {path !== defaultFolder && (
            <Action onClick={() => select(defaultFolder)}>{words.projectLocationReset}</Action>
          )}
        </Row>
        {pick && (
          <Row label={t('选择示例目录', 'Select a sample folder')} hint={externalFolder}>
            <Action primary onClick={() => select(externalFolder)}>
              {t('选择', 'Choose')}
            </Action>
            <Action onClick={() => setPick(false)}>{t('取消', 'Cancel')}</Action>
          </Row>
        )}
        {reveal && (
          <div role="status" className="px-4 pb-3 text-caption text-nomi-ink-60 [overflow-wrap:anywhere]">
            {t('在桌面版中打开此目录', 'Desktop opens this folder')} · {path}
          </div>
        )}
      </Group>
      <Group title={words.projectLocationSyncTitle}>
        <Row label={t('云同步', 'Cloud sync')} hint={words.projectLocationSyncShortHint}>
          <Action onClick={() => setShowSteps(!showSteps)}>
            {showSteps ? words.projectLocationSyncStepsClose : words.projectLocationSyncSteps}
          </Action>
        </Row>
        {showSteps && (
          <ol className="list-decimal space-y-2 py-3 pl-8 pr-4 text-caption leading-relaxed text-nomi-ink-80">
            <li>
              {words.projectLocationSyncStepInstallPrefix}{' '}
              <a className="underline" href="https://www.verysync.com/" target="_blank" rel="noreferrer">
                {words.projectLocationSyncToolVerySync}
              </a>{' '}
              {words.projectLocationSyncOr}{' '}
              <a className="underline" href="https://www.jianguoyun.com/s/downloads" target="_blank" rel="noreferrer">
                {words.projectLocationSyncToolNutstore}
              </a>
              {words.projectLocationSyncStepInstallSuffix}
            </li>
            <li>{words.projectLocationSyncStepAdd}</li>
            <li>{words.projectLocationSyncStepWait}</li>
          </ol>
        )}
        <Row label={t('目录读写状态', 'Folder access')} hint={failed ? words.projectLocationErrorMissing : undefined}>
          <span
            role="status"
            className={
              failed
                ? 'rounded-nomi-sm bg-nomi-danger-soft px-2 py-1 text-caption text-nomi-danger-ink'
                : 'rounded-nomi-sm bg-nomi-success-soft px-2 py-1 text-caption text-nomi-success-ink'
            }
          >
            {failed
              ? t('位置不可用', 'Unavailable')
              : checked
                ? words.projectLocationCheckSuccess
                : t('可读写', 'Writable')}
          </span>
          <Action onClick={() => setChecked(true)}>{words.projectLocationCheck}</Action>
        </Row>
      </Group>
    </>
  )
}
