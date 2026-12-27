import React, { type JSX } from 'react'
import { useFocusReturn } from '@mantine/hooks'
import { useTranslation } from 'react-i18next'
import { buildReleaseNotesUrl, resolveWhatsNewReleases, showcaseForRelease, updatedFromVersion, type VersionNotes } from '../../../electron/shared/updateReminder'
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
      withinPortal={replay} localMedia={localMedia} onClose={onClose}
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
  const replay = useUpdateStore((state) => state.replay)
  const updating = useUpdateStore((state) => state.dialogOpen)
  const version = replay?.version ?? pending?.toVersion
  // The portal unmounts on dismissal. This parent sees both edges of the About replay.
  useFocusReturn({ opened: Boolean(replay) })
  if (!version || updating) return null

  const bundled = installed?.version === version ? installed : undefined
  const notes = replay ? [] : pending?.notes ?? []
  // Old clients only remembered the Atom digest. Upgrade to the bundled showcase while retaining telemetryFixes and skipped releases.
  const releases = resolveWhatsNewReleases(version, notes, bundled)
  return (
    <WhatsNewDialogCard
      showcase={showcaseForRelease(version, releases)}
      fromVersion={pending && updatedFromVersion(pending.fromVersion, version)}
      replay={!!replay}
      localMedia={!!bundled?.showcase}
      navigation={replay ? { ...navigation, leaveSettings: replay.leaveSettings } : navigation}
      onClose={closeWhatsNew}
    />
  )
}
