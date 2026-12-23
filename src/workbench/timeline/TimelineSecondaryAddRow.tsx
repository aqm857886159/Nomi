import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMusic, IconSubtitles } from '@tabler/icons-react'
import { useWorkbenchStore } from '../workbenchStore'
import { cn } from '../../utils/cn'
import { WorkbenchButton } from '../../design'
import { notify } from '../../ui/notificationPolicy'
import { ASSET_LIBRARY_DRAG_MIME } from '../assets/assetLibraryDrag'
import { addAssetToTimeline, tryAddAssetFromDragData } from './addAssetToTimeline'
import { TimelineBlankHead } from './TimelineTrackHead'
import { TIMELINE_ADD_ROW_HEIGHT } from './timelinePanelBounds'
import AssetPicker from '../assets/AssetPicker'
import AssetPickerPopover from '../assets/AssetPickerPopover'
import { useOpenProjectId } from '../project/useOpenProjectId'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { logRendererError } from '../../desktop/rendererLog'
import { getDesktopBridge } from '../../desktop/bridge'
import { assetRefFromDesktopAsset } from '../assets/useAllProjectAssets'
import { filePathsFromDrop, importLocalPathsToLibrary } from '../assets/assetLibraryLocalImport'

/**
 * 「加配乐 / 加字幕」那一行：配乐为空时不占整条轨，收成这一条细行。
 *  - 配乐：整条虚线行 = 拖放区（拖素材库音频直接落，落到播放头），另有一颗配乐钮。
 *  - 字幕：一颗钮，点击在播放头加字幕。只在预览（showText）给。
 * 两颗钮贴着行头，放大后横着滚也不会跑到屏外。
 */
export function TimelineSecondaryAddRow({
  showAudio,
  showText,
}: {
  showAudio: boolean
  showText: boolean
}): JSX.Element | null {
  const openProjectId = useOpenProjectId()
  const { t } = useTranslation()
  const addTimelineTextClip = useWorkbenchStore((state) => state.addTimelineTextClip)
  const selectTimelineTextClip = useWorkbenchStore((state) => state.selectTimelineTextClip)
  const fps = useWorkbenchStore((state) => state.timeline.fps)
  const [dropHover, setDropHover] = React.useState(false)
  const [musicPickerOpen, setMusicPickerOpen] = React.useState(false)
  const [feedback, setFeedback] = React.useState('')
  const presentFeedback = (message: string) => {
    notify({ identity: 'timeline-secondary-audio', reason: 'add-audio', level: 'inline', type: 'error', message, present: setFeedback })
  }
  if (!showAudio && !showText) return null

  const addText = () => {
    const playhead = useWorkbenchStore.getState().timelinePlayheadFrame
    selectTimelineTextClip(addTimelineTextClip('caption', playhead))
  }
  // 收起态音频轨没有 lane → 让虚线 lane 本身收音频拖放(落到播放头)。
  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setDropHover(false)
    setFeedback('')
    if (!showAudio) return
    const playhead = useWorkbenchStore.getState().timelinePlayheadFrame
    const result = tryAddAssetFromDragData(event.dataTransfer.getData(ASSET_LIBRARY_DRAG_MIME), {
      fps,
      startFrame: playhead,
      targetTrackType: 'audio',
      onFailure: (error) => presentFeedback(error instanceof Error ? error.message : t('timelineEditor.adoption.failedRecovered')),
    })
    if (!result) return
    event.preventDefault()
    if (result.status === 'reject') presentFeedback(t('timelineEditor.track.wrongType', { track: result.expectedTrack === 'video' ? t('timelineEditor.track.videoLabel') : t('timelineEditor.track.audioLabel') }))
  }
  const acceptsAudio = (types: readonly string[]) => showAudio && types.includes(ASSET_LIBRARY_DRAG_MIME)

  const musicPlacement = () => {
    const state = useWorkbenchStore.getState()
    const audioTrackEmpty = state.timeline.tracks.every((track) => track.type !== 'audio' || track.clips.length === 0)
    return { fps: state.timeline.fps, startFrame: audioTrackEmpty ? 0 : state.timelinePlayheadFrame }
  }

  // 「＋配乐」：与「＋字幕」对称的点击入口。此前配乐只有拖放一条路，而全 App 拖不出音频素材
  // （素材库网格过滤掉了音频）→ 那行「拖音频到此」等于无源。落 clip 走与拖放同一条实现。
  const musicBtn = showAudio ? (
    <span className="relative inline-flex">
      <WorkbenchButton
        onClick={() => { setFeedback(''); setMusicPickerOpen((open) => !open) }}
        className="h-6 px-2 text-micro [&>svg]:size-3 gap-1"
        aria-label={t('timelineEditor.secondary.addMusic')}
      >
        {/* 类型图标比加号可识别（合同 §2.8）：一眼看出这颗是「配乐」不是「再来一个什么」。 */}
        <IconMusic stroke={2} />
        {t('timelineEditor.secondary.music')}
      </WorkbenchButton>
      {musicPickerOpen ? (
        <AssetPickerPopover onClose={() => setMusicPickerOpen(false)}>
          <AssetPicker
            projectId={openProjectId}
            accept={['audio']}
            onPick={(asset) => {
              setFeedback('')
              // 第一段配乐铺在**片头**，不是播放头。点「+ 配乐」的人说的是「给这支片子配个乐」，
              // 没有位置意图；落在播放头上会让成片凭空长出一截黑场（15 秒的片子随手一拖播放头，
              // 配乐从 7.5 秒起，导出就变成 22.5 秒），而用户完全不知道那一截哪来的。
              // 想放在某个点上的第二段/音效仍按播放头走——那时位置就是意图了。想改第一段的位置，
              // 拖它或拖素材过来，两条路都在。
              // 加不进去时它**成功地返回 null**（时长探不出来、素材类型落不了轨），此前整个
              // Promise 被裸 `void` 丢掉：用户挑了首曲子，弹窗关了，轴上什么都没多，一个字的
              // 解释也没有（设计系统 §4.1 C1）。这不是拒绝、是「静悄悄地没做成」，所以要看返回值，
              // 光加 catch 没用；catch 是给同步抛出的意外留的，说的是同一句话。
              // 「轴保持原样」是真的：失败都发生在写轴之前。
              const project = withProjectAction((issued) => issued)
              if (!project) return
              void addAssetToTimeline(asset, musicPlacement(), project)
                .then((clip) => {
                  if (!clip) presentFeedback(t('timelineEditor.adoption.failedRecovered'))
                })
                .catch((error: unknown) => {
                  logRendererError('timeline-add-music-failed', error)
                  presentFeedback(error instanceof Error ? error.message : t('timelineEditor.adoption.failedRecovered'))
                })
              setMusicPickerOpen(false)
            }}
            onUpload={(file) => {
              setFeedback('')
              const project = withProjectAction((issued) => issued)
              const paths = filePathsFromDrop([file], getDesktopBridge()?.clipboard?.getPathForFile)
              if (!project || paths.length !== 1) {
                presentFeedback(t('timelineEditor.adoption.failedRecovered'))
                return
              }
              const placement = musicPlacement()
              void importLocalPathsToLibrary(project.binding.projectId, paths)
                .then(async ({ created }) => {
                  const asset = created[0] && assetRefFromDesktopAsset(created[0])
                  if (!asset || asset.kind !== 'audio') {
                    presentFeedback(t('timelineEditor.adoption.failedRecovered'))
                    return
                  }
                  const clip = await addAssetToTimeline(asset, placement, project)
                  if (!clip) presentFeedback(t('timelineEditor.adoption.failedRecovered'))
                  else setMusicPickerOpen(false)
                })
                .catch((error: unknown) => {
                  logRendererError('timeline-upload-music-failed', error)
                  presentFeedback(t('timelineEditor.adoption.failedRecovered'))
                })
            }}
          />
        </AssetPickerPopover>
      ) : null}
    </span>
  ) : null

  const subtitleBtn = showText ? (
    <WorkbenchButton
      onClick={addText}
      className="h-6 px-2 text-micro [&>svg]:size-3 gap-1"
      aria-label={t('timelineEditor.secondary.addCaption')}
    >
      <IconSubtitles stroke={2} />
      {t('timelineEditor.secondary.caption')}
    </WorkbenchButton>
  ) : null

  const buttons = <span className="sticky left-[calc(var(--workbench-timeline-label-width)+4px)] ml-1 inline-flex items-center gap-1">{musicBtn}{subtitleBtn}</span>

  return (
    <div className="workbench-timeline-secondary-add mb-1.5" data-testid="timeline-secondary-add">
      <div className="flex" style={{ height: TIMELINE_ADD_ROW_HEIGHT }}>
        <TimelineBlankHead />
        {showAudio ? (
          <div
            className={cn(
              'flex h-full w-[var(--workbench-timeline-content-width)] flex-none items-center rounded-nomi-sm',
              'border border-dashed transition-[background,border-color] duration-nomi-fast ease-nomi-fast',
              dropHover ? 'border-nomi-ink-60 bg-workbench-lane' : 'border-nomi-line',
            )}
            data-testid="timeline-secondary-audio-drop"
            onDragEnter={(e) => {
              if (acceptsAudio(e.dataTransfer.types)) {
                e.preventDefault()
                setDropHover(true)
              }
            }}
            onDragOver={(e) => {
              if (acceptsAudio(e.dataTransfer.types)) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropHover(false)
            }}
            onDrop={onDrop}
          >
            {buttons}
          </div>
        ) : (
          <div className="flex w-[var(--workbench-timeline-content-width)] flex-none items-center">{buttons}</div>
        )}
      </div>
      {feedback ? <p role="status" data-timeline-audio-feedback className="sticky left-[var(--workbench-timeline-label-width)] ml-[var(--workbench-timeline-label-width)] w-max py-1 text-caption text-workbench-danger">{feedback}</p> : null}
    </div>
  )
}
