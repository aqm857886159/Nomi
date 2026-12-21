import React, { type JSX } from 'react'
import { buildReleaseNotesUrl } from '../../../../electron/shared/updateReminder'
import type { ReleaseShowcase } from '../../../../electron/shared/releaseShowcase'
import { UpdateDialogCard } from '../../../ui/app-shell/UpdateDialog'
import { WhatsNewDialogCard } from '../../../ui/app-shell/WhatsNewDialog'

export type ShowcasePreviewView = 'available' | 'downloading' | 'ready' | 'whats-new'

/** Render the same local assets before and after installation without connecting to the updater. */
export function ShowcasePreview({ showcase, view, onClose }: {
  showcase: ReleaseShowcase
  view: ShowcasePreviewView
  onClose: () => void
}): JSX.Element {
  if (view === 'whats-new') {
    return <WhatsNewDialogCard showcase={showcase} localMedia navigation={{ openCanvas: () => undefined }} onClose={onClose} />
  }
  return (
    <UpdateDialogCard view={view} showcase={showcase} localMedia currentVersion="0.25.0"
      releaseUrl={buildReleaseNotesUrl(showcase.version)} canAutoInstall percent={42} onClose={onClose} />
  )
}
