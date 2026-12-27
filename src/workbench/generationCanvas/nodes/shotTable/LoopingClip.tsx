import { type JSX } from 'react'
import { buildVideoPlaybackUrl } from '../../../../media/videoPlaybackUrl'

/** 一段片子静音循环播；给了 range 只播那一段（原片里的这一镜）。只在这一行被指着时挂上，表里同时最多两段。 */
export function LoopingClip({ url, range }: { url: string; range?: { start: number; end: number } }): JSX.Element {
  const start = range?.start ?? 0
  const rewind = (video: HTMLVideoElement): void => { video.currentTime = start; void video.play().catch(() => undefined) }
  return <video src={buildVideoPlaybackUrl(url)} muted autoPlay playsInline className="absolute inset-0 size-full object-cover"
    onLoadedMetadata={event => rewind(event.currentTarget)} onEnded={event => rewind(event.currentTarget)}
    onTimeUpdate={event => { if (range && event.currentTarget.currentTime >= range.end) rewind(event.currentTarget) }} />
}
