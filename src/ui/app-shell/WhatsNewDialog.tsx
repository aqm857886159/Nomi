import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { buildReleaseNotesUrl, showcaseForRelease, updatedFromVersion, type VersionNotes } from '../../../electron/shared/updateReminder'
import type { ShowcaseContent } from '../../../electron/shared/releaseShowcase'
import { DecisionBar } from '../../design'
import { FullNotesLink, ReleaseShowcaseView, type ShowcaseNavigation } from './ReleaseShowcaseView'
import { closeWhatsNew, useUpdateStore } from './updateStore'

declare const __NOMI_RELEASE__: VersionNotes
const installed = typeof __NOMI_RELEASE__ === 'undefined' ? undefined : __NOMI_RELEASE__

export function WhatsNewDialogCard({ showcase, fromVersion, replay, localMedia, navigation, onClose }: {
  showcase: ShowcaseContent
  fromVersion?: string | null
  replay?: boolean
  localMedia?: boolean
  navigation: ShowcaseNavigation
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { version } = showcase
  const title = replay ? t('updateReminder.showcase.title')
    : fromVersion ? t('updateReminder.updated.titleRange', { from: fromVersion, to: version })
      : t('updateReminder.updated.title', { version })
  return (
    <ReleaseShowcaseView
      testId="whats-new-dialog" title={title} showcase={showcase} navigation={navigation}
      localMedia={localMedia} onClose={onClose}
      actions={(
        <DecisionBar
          size="md"
          leading={<FullNotesLink href={buildReleaseNotesUrl(version)} />}
          primaryLabel={t('updateReminder.showcase.start')}
          onPrimary={onClose}
        />
      )}
    />
  )
}

// UpdateDialog owns the window's updater subscription. The v1 reminder is consumed only on dismissal.
export function WhatsNewDialog(navigation: ShowcaseNavigation): JSX.Element | null {
  const pending = useUpdateStore((state) => state.memory.updatedCard)
  const replay = useUpdateStore((state) => state.replayVersion)
  const updating = useUpdateStore((state) => state.dialogOpen)
  const version = replay ?? pending?.toVersion
  if (!version || updating) return null

  const bundled = installed?.version === version ? installed : undefined
  const notes = replay ? [] : pending?.notes ?? []
  // Old clients only remembered the Atom digest. Prefer the installed manifest, retaining skipped releases.
  const useBundled = bundled && (bundled.showcase || !notes.some((entry) => entry.version === version))
  const releases = useBundled ? [bundled, ...notes.filter((entry) => entry.version !== version)] : notes
  return (
    <WhatsNewDialogCard
      showcase={showcaseForRelease(version, releases)}
      fromVersion={pending && updatedFromVersion(pending.fromVersion, version)}
      replay={!!replay}
      localMedia={!!bundled?.showcase}
      navigation={navigation}
      onClose={closeWhatsNew}
    />
  )
}
