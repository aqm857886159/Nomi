import React, { type JSX } from 'react'
import { resolvePreviewMediaVolume } from '../timeline/clipAudio'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { attachPreviewMediaAudio, syncPreviewMediaAudioOutput, type PreviewStageRole } from './previewAudioOutput'

type PreviewMediaState = {
  clip: TimelineClip | null
  src: string
  stageRole: PreviewStageRole
  playing: boolean
  playheadFrame: number
  volume: number
  muted: boolean
  /** 淡入淡出实时跟帧来源：主预览跟全局 store，独立播放头（如剪辑节点）直接跟 prop。 */
  livePlayheadSource?: 'store' | 'prop'
}

type HostProps<Tag extends 'video' | 'audio'> = PreviewMediaState &
  Omit<React.ComponentPropsWithoutRef<Tag>, keyof PreviewMediaState | 'crossOrigin' | 'children' | 'data-preview-stage-role'> & {
    ref?: React.Ref<HTMLElementTagNameMap[Tag]>
    children?: never
    'data-preview-stage-role'?: never
  }

function usePreviewMediaAudio(
  ref: React.RefObject<HTMLMediaElement | null>,
  { clip, src, stageRole, playing, playheadFrame, volume, muted, livePlayheadSource = 'store' }: PreviewMediaState,
): void {
  // 元素随宿主挂卸，切源和切换角色都保留原连接。
  const attachment = React.useRef<ReturnType<typeof attachPreviewMediaAudio>>(null)
  React.useLayoutEffect(() => () => {
    attachment.current?.detach()
    attachment.current = null
  }, [])

  React.useLayoutEffect(() => {
    const media = ref.current
    if (!media) return
    attachment.current ??= attachPreviewMediaAudio(media, stageRole)
    const followStore = livePlayheadSource === 'store'
    const live = followStore && playing && !muted && !!src && ((clip?.audio?.fadeInFrames ?? 0) > 0 || (clip?.audio?.fadeOutFrames ?? 0) > 0)
    const apply = (frame: number) => {
      syncPreviewMediaAudioOutput(media, resolvePreviewMediaVolume(clip, frame, volume, muted), muted, stageRole)
    }
    apply(live ? useWorkbenchStore.getState().timelinePlayheadFrame : playheadFrame)
    if (!live) return
    return useWorkbenchStore.subscribe((state, prev) => {
      if (state.timelinePlayheadFrame !== prev.timelinePlayheadFrame) apply(state.timelinePlayheadFrame)
    })
  }, [ref, clip, src, stageRole, playing, playheadFrame, volume, muted, livePlayheadSource])
}

function usePreviewMediaHost<Tag extends 'video' | 'audio'>({
  ref, clip, src, stageRole, playing, playheadFrame, volume, muted, livePlayheadSource, children: _children, ...props
}: HostProps<Tag>) {
  const mediaRef = React.useRef<HTMLElementTagNameMap[Tag]>(null)
  // 断开音频图后，离场元素仍可能占着原生播放器，触发浏览器连同待命片一起挂起。
  // 被动清理时 DOM 已移除，严格模式重放或切换角色仍保留原来的源。
  React.useEffect(() => {
    const media = mediaRef.current
    return () => {
      if (!media || media.isConnected) return
      media.removeAttribute('src')
      media.load()
    }
  }, [])
  const standby = stageRole === 'standby'
  usePreviewMediaAudio(mediaRef, {
    clip, src, stageRole, playing, playheadFrame, livePlayheadSource,
    volume: standby ? 0 : volume,
    muted: standby || muted,
  })
  React.useImperativeHandle(ref, () => mediaRef.current!, [])
  return { mediaRef, src, stageRole, props }
}

export function PreviewVideoHost(input: HostProps<'video'>): JSX.Element {
  const { mediaRef, src, stageRole, props } = usePreviewMediaHost<'video'>(input)
  return <video {...props} ref={mediaRef} crossOrigin="anonymous" src={src} data-preview-stage-role={stageRole} />
}

export function PreviewAudioHost(input: HostProps<'audio'>): JSX.Element {
  const { mediaRef, src, stageRole, props } = usePreviewMediaHost<'audio'>(input)
  return <audio {...props} ref={mediaRef} crossOrigin="anonymous" src={src} data-preview-stage-role={stageRole} />
}
