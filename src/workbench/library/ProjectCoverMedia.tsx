import React, { type JSX } from 'react'
import { IconMovie } from '@tabler/icons-react'
import { ICON_TIER_CLASSES } from '../../design/iconTiers'
import { NomiImage } from '../../design/media'

// 只解码一次。把同一帧缩到小画布作模糊背景，前景始终按原比例完整显示。
function paintBackdrop(canvas: HTMLCanvasElement | null, source: HTMLImageElement | HTMLVideoElement): void {
  if (!canvas) return
  const width = 'videoWidth' in source ? source.videoWidth : source.naturalWidth
  const height = 'videoHeight' in source ? source.videoHeight : source.naturalHeight
  if (!width || !height || width * canvas.height === height * canvas.width) return
  const scale = Math.max(canvas.width / width, canvas.height / height)
  canvas.getContext('2d')?.drawImage(source, (canvas.width - width * scale) / 2, (canvas.height - height * scale) / 2, width * scale, height * scale)
}

function CoverFrame({ image, video }: { image?: string; video?: string }): JSX.Element {
  const backdrop = React.useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = React.useState(false)
  if ((!image && !video) || failed) {
    return (
      <div className={`absolute inset-0 grid place-items-center bg-nomi-ink-05 ${ICON_TIER_CLASSES.empty}`}>
        <IconMovie className="text-nomi-ink-30" aria-hidden />
      </div>
    )
  }
  const foreground = 'absolute inset-0 block h-full w-full object-contain pointer-events-none'
  return (
    <>
      <canvas ref={backdrop} aria-hidden width={96} height={54} className="absolute inset-0 h-full w-full scale-125 blur-md pointer-events-none" />
      {image ? (
        <NomiImage className={foreground} src={image} alt="" onLoad={event => paintBackdrop(backdrop.current, event.currentTarget)} />
      ) : (
        <video
          src={`${video}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          disablePictureInPicture
          tabIndex={-1}
          aria-hidden
          className={foreground}
          onLoadedData={event => paintBackdrop(backdrop.current, event.currentTarget)}
          onSeeked={event => paintBackdrop(backdrop.current, event.currentTarget)}
          onError={() => setFailed(true)}
        />
      )}
    </>
  )
}

// 换源时连同旧帧与失败状态一起丢弃。搜索、排序不重建相同的卡片。
export const ProjectCoverMedia = React.memo(function ProjectCoverMedia({ image, video }: { image?: string; video?: string }) {
  return <CoverFrame key={image ?? video} image={image} video={video} />
})
