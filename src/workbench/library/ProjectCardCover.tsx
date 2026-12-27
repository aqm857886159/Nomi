import React, { type JSX } from 'react'
import { IconMovie } from '@tabler/icons-react'
import { ICON_TIERS } from '../../design'
import { NomiImage } from '../../design/media'
import type { LocalProjectSummary } from './localProjectStore'
import type { OnCoverMeasured } from './projectWall'

function BlankCover(): JSX.Element {
  return (
    <div className="absolute inset-0 grid place-items-center bg-nomi-ink-05">
      <IconMovie {...ICON_TIERS.empty} className="text-nomi-ink-30" aria-hidden />
    </div>
  )
}

/** 没有图就用视频的第一帧。只写 preload="metadata" 不一定画得出来，`#t=0.1` 逼它解出一帧。 */
function VideoCover({ url, onMeasured }: { url: string; onMeasured: OnCoverMeasured }): JSX.Element {
  const [failed, setFailed] = React.useState(false)
  if (failed) return <BlankCover />
  return (
    <video
      src={`${url}#t=0.1`}
      muted
      playsInline
      preload="metadata"
      disablePictureInPicture
      tabIndex={-1}
      aria-hidden
      className="pointer-events-none absolute inset-0 block h-full w-full object-cover"
      onLoadedMetadata={(event) => onMeasured(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
      onError={() => setFailed(true)}
    />
  )
}

function ScriptCover({ opening }: { opening: string }): JSX.Element {
  const [first, ...rest] = opening.split('\n').filter((line) => line.trim())
  return (
    <div
      data-project-script-cover
      aria-hidden="true"
      className="absolute inset-0 overflow-hidden rounded-panel bg-nomi-paper px-3.5 pt-3 text-caption leading-relaxed text-nomi-ink-60 ring-1 ring-inset ring-nomi-line after:absolute after:inset-x-px after:bottom-px after:h-12 after:rounded-b-panel after:bg-gradient-to-t after:from-nomi-paper after:content-['']"
    >
      {rest.length > 0 && <p className="m-0 mb-1 font-semibold text-nomi-ink">{first}</p>}
      <p className="m-0 whitespace-pre-line">{rest.length > 0 ? rest.join('\n') : first}</p>
    </div>
  )
}

/** 卡片上那一格：有图放图，没图放视频第一帧，都没有放剧本开头，什么都没写才是空白。 */
export function ProjectCardCover({ project, onMeasured }: { project: LocalProjectSummary; onMeasured: OnCoverMeasured }): JSX.Element {
  if (project.thumbnail) {
    return (
      <NomiImage
        className="absolute inset-0 block h-full w-full object-cover"
        src={project.thumbnail}
        alt=""
        onLoad={(event) => onMeasured(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
      />
    )
  }
  if (project.coverVideoUrl) return <VideoCover key={project.coverVideoUrl} url={project.coverVideoUrl} onMeasured={onMeasured} />
  if (project.scriptOpening) return <ScriptCover opening={project.scriptOpening} />
  return <BlankCover />
}
