import React, { type JSX } from 'react'
import { FileButton } from '@mantine/core'
import { acceptAttrForSurface } from '../../../electron/shared/contracts/mediaImportPolicy'

const COMPOSER_ATTACHMENT_ACCEPT = acceptAttrForSurface('agent-composer')

/** 助手可以一次附上多份文件。分镜的 @ 入口一次只替换一份媒体引用。 */
export function AssetFileButton({ attachment, onFiles, children }: {
  attachment?: boolean
  onFiles?: (files: File[]) => void
  children: (open?: () => void) => JSX.Element
}): JSX.Element {
  const reset = React.useRef<() => void>(null)
  if (!onFiles) return children()
  return (
    <FileButton multiple={!!attachment} resetRef={reset}
      accept={attachment ? COMPOSER_ATTACHMENT_ACCEPT : 'image/*,video/*,audio/*'}
      onChange={(picked) => {
        reset.current?.()
        if (picked) onFiles(Array.isArray(picked) ? picked : [picked])
      }}
    >
      {({ onClick }) => children(onClick)}
    </FileButton>
  )
}
