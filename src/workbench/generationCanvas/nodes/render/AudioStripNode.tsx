import { notify } from '../../../../ui/notificationPolicy'
import { logRendererWarn } from '../../../../desktop/rendererLog'
/**
 * AudioStripNode body — 声音分类节点（画布 88px 迷你条 + 列表大详情 C2c 波形台同源内核）。
 *
 * 两个宿主共用同一个真实峰值波形组件 `AudioPeakWaveform` 与播放/转写/SRT 逻辑：
 * - `host="canvas"`（420×88 紧凑条）：播放钮 + 类型徽标 + 名字 + 真实峰值迷你波形 + 当前/总时长
 * - `host="list-detail"`（C2c 600px 同轴舞台）：真实峰值大波形 + 播放/±10s/音量控制条 + `≥2` 版紧凑试听切换胶囊 + 可点句跳播转写台词 + 复制台词/生成字幕
 * - 空态：上传音频入口（配音模式则由下方生成框填台词生成）
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconCopy,
  IconFileText,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerSkipBack,
  IconPlayerSkipForward,
  IconSubtitles,
  IconVolume,
  IconVolumeOff,
  IconWaveSine,
} from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import { DesignBadge, ICON_TIERS, WorkbenchButton, WorkbenchIconButton } from '../../../../design'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readAudioMeta } from '../../model/nodeMetaFields'
import { listAudioNodeResultVersions, resultIdentity } from '../../model/nodeResultLifecycle'
import { useNodeUsageCount } from '../../hooks/useNodeRelationships'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { persistNodeMediaFile } from '../../adapters/persistNodeImage'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction } from '../../../project/projectCanvasReadSurface'
import { useNodeStageHost } from '../nodeStageHostContext'
import { switchNodeMainVersion } from '../versionCards/switchNodeMainVersion'
import { AudioPeakWaveform } from './AudioPeakWaveform'
import { UsageDot } from './CardCommon'
import { NodeEmptyState } from './NodeEmptyState'
import { useEmptyNodeActivation } from './NodeEmptyStateContext'
import { getDisplayTitle } from '../../model/titleHeuristics'

type Props = {
  node: GenerationCanvasNode
}

function formatDuration(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '--:--'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// SRT 时间戳 hh:mm:ss,mmm
function srtTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = Math.floor(safe % 60)
  const ms = Math.round((safe - Math.floor(safe)) * 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

type WhisperSegment = { start?: number; end?: number; text?: string }

function readTranscriptSegments(node: GenerationCanvasNode): WhisperSegment[] {
  const raw = (node.result?.raw || {}) as { segments?: WhisperSegment[] }
  if (Array.isArray(raw.segments) && raw.segments.length > 0) {
    return raw.segments.filter((seg) => Boolean((seg.text || '').trim()))
  }
  const metaSegments = (node.meta as { transcriptSegments?: WhisperSegment[] } | undefined)?.transcriptSegments
  if (Array.isArray(metaSegments) && metaSegments.length > 0) {
    return metaSegments.filter((seg) => Boolean((seg.text || '').trim()))
  }
  return []
}

function readTranscriptPlainText(node: GenerationCanvasNode): string {
  const segments = readTranscriptSegments(node)
  if (segments.length > 0) return segments.map((seg) => (seg.text || '').trim()).join('\n')
  const raw = (node.result?.raw || {}) as { text?: string }
  const metaTranscript = (node.meta as { transcript?: string } | undefined)?.transcript
  return (node.result?.text || raw.text || metaTranscript || '').trim()
}

// 从转写结果构建 SRT：优先 verbose_json 的 segments；无则整段一条 cue。
function buildSrt(node: GenerationCanvasNode): string {
  const segments = readTranscriptSegments(node)
  if (segments.length > 0) {
    return segments
      .map(
        (seg, i) =>
          `${i + 1}\n${srtTime(seg.start ?? 0)} --> ${srtTime(seg.end ?? (seg.start ?? 0) + 2)}\n${(seg.text || '').trim()}\n`,
      )
      .join('\n')
  }
  const text = readTranscriptPlainText(node)
  if (!text) return ''
  const raw = (node.result?.raw || {}) as { duration?: number }
  return `1\n${srtTime(0)} --> ${srtTime(raw.duration || readAudioMeta(node).durationSec || 5)}\n${text}\n`
}

function AudioStripNodeImpl({ node }: Props): JSX.Element {
  const host = useNodeStageHost()
  const isListDetail = host === 'list-detail'
  const emptyActivation = useEmptyNodeActivation()
  const [feedback, setFeedback] = React.useState<string | null>(null)
  const reportFeedback = React.useCallback((message: string) => {
    notify({ identity: `AudioStripNodeImpl:${node.id}`, reason: 'interaction', message, level: 'inline', present: setFeedback })
  }, [node.id])

  const { t } = useTranslation()
  const meta = readAudioMeta(node)
  const usageCount = useNodeUsageCount(node.id, node.title)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const audioKindLabel = meta.audioKind
    ? meta.audioKind === 'bgm'
      ? 'BGM'
      : t(`generationCommon.audio.${meta.audioKind}` as 'generationCommon.audio.sfx')
    : null
  const result = node.result
  const isTranscript = result?.type === 'text' && Boolean(result.text)
  const hasAudio = result?.type === 'audio' && Boolean(result.url)
  const segments = React.useMemo(() => readTranscriptSegments(node), [node])
  const transcriptText = React.useMemo(() => readTranscriptPlainText(node), [node])
  const versions = React.useMemo(
    () => listAudioNodeResultVersions(node).map((entry) => ({ identity: resultIdentity(entry), versionNo: entry.versionNo })),
    [node],
  )
  const currentVersionId = result ? resultIdentity(result) : null

  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const [isPlaying, setPlaying] = React.useState(false)
  const [muted, setMuted] = React.useState(false)
  const [currentTime, setCurrentTime] = React.useState(0)
  const [duration, setDuration] = React.useState(meta.durationSec || 0)

  // 切版本时重置播放指针，避免旧版本的 currentTime 留在新音频上。
  React.useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setDuration(meta.durationSec || 0)
  }, [result?.url, meta.durationSec])

  const handleUpload = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (!file) return
      withProjectAction((context) => {
        const createdAt = Date.now()
        void persistNodeMediaFile(file, node.id, context).then((media) => {
          if (!isProjectExecutionContextCurrent(context)) return
          if (!media) {
            reportFeedback(t('generationCommon.audio.uploadFailed'))
            return
          }
          updateNode(node.id, {
            result: { id: `upload-audio-${createdAt}`, type: 'audio', ...media, createdAt },
            meta: { ...(node.meta || {}), audioFilename: file.name, audioMime: file.type },
          })
        }).catch((error) => {
          if (isProjectExecutionContextCurrent(context) && !isProjectImportCancellation(error)) reportFeedback(t('generationCommon.audio.uploadFailed'))
        })
      })
    },
    [node.id, node.meta, updateNode, reportFeedback, t],
  )

  const handleTogglePlay = React.useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play().catch((error) => {
        setPlaying(false)
        logRendererWarn('audio-strip-play-failed', undefined, error)
      })
      setPlaying(true)
    } else {
      audio.pause()
      setPlaying(false)
    }
  }, [])

  const seekToSeconds = React.useCallback((seconds: number, autoPlay = false) => {
    const audio = audioRef.current
    const maxSec = (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration) || 0
    const next = maxSec > 0 ? Math.min(maxSec, Math.max(0, seconds)) : Math.max(0, seconds)
    if (audio) {
      audio.currentTime = next
      if (autoPlay && audio.paused) {
        void audio.play().catch((error) => {
          setPlaying(false)
          logRendererWarn('audio-strip-seek-play-failed', undefined, error)
        })
        setPlaying(true)
      }
    }
    setCurrentTime(next)
  }, [duration])

  const handleSeek = React.useCallback((fraction: number) => {
    const audio = audioRef.current
    const total = (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration) || 0
    if (total <= 0) return
    seekToSeconds(fraction * total)
  }, [duration, seekToSeconds])

  const handleStepSeek = React.useCallback((deltaSec: number) => {
    seekToSeconds(currentTime + deltaSec)
  }, [currentTime, seekToSeconds])

  const handleToggleMute = React.useCallback(() => {
    const audio = audioRef.current
    const next = !muted
    if (audio) audio.muted = next
    setMuted(next)
  }, [muted])

  const handleCopyText = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (!transcriptText) return
      void navigator.clipboard?.writeText(transcriptText).then(() => reportFeedback(t('generationCommon.audio.copied'))).catch((error) => logRendererWarn('audio-strip-copy-transcript-failed', undefined, error))
    },
    [transcriptText, reportFeedback, t],
  )

  const handleGenerateSubtitle = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      const srt = buildSrt(node)
      if (!srt) {
        reportFeedback(t('generationCommon.audio.noSubtitleContent'))
        return
      }
      void navigator.clipboard
        ?.writeText(srt)
        .then(() => reportFeedback(t('generationCommon.audio.subtitleCopied')))
        .catch((error) => logRendererWarn('audio-strip-copy-srt-failed', undefined, error))
    },
    [node, reportFeedback, t],
  )

  const effectiveDuration = duration || meta.durationSec || 0
  const progress = effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0

  // ── 列表大详情（C2c）：真实峰值波形台 + 版本试听胶囊 + 同步转写字幕 + 复制/SRT ──
  if (isListDetail && (hasAudio || isTranscript)) {
    const activeCueIndex = segments.findIndex((seg, index) => {
      const start = seg.start ?? 0
      const end = seg.end ?? segments[index + 1]?.start ?? effectiveDuration
      return currentTime >= start && (end <= start || currentTime < end)
    })
    return (
      <div className="flex w-full flex-col gap-3" data-audio-detail-stage="c2c">
        {feedback ? <p role="status" className="m-0 rounded-nomi-sm bg-nomi-ink-05 px-3 py-1.5 text-center text-caption text-nomi-ink-80">{feedback}</p> : null}
        {hasAudio ? (
          <div className="flex w-full flex-col gap-3 rounded-panel bg-nomi-ink-05 p-4 ring-1 ring-nomi-line-soft" data-audio-waveform-card>
            <audio
              ref={audioRef}
              src={result!.url!}
              preload="metadata"
              muted={muted}
              onEnded={() => {
                setPlaying(false)
                setCurrentTime(0)
              }}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onLoadedMetadata={(event) => {
                const durationSec = event.currentTarget.duration
                if (Number.isFinite(durationSec) && durationSec > 0) {
                  setDuration(durationSec)
                  if (meta.durationSec !== durationSec) updateNode(node.id, { meta: { ...(node.meta || {}), durationSec } })
                }
              }}
            />
            <AudioPeakWaveform audioUrl={result!.url!} barCount={72} progress={progress} variant="stage" onSeek={handleSeek} />
            <div className="flex items-center gap-2">
              <WorkbenchIconButton
                size="md"
                className="rounded-full bg-nomi-ink text-nomi-paper hover:bg-nomi-ink/90"
                icon={isPlaying ? <IconPlayerPause /> : <IconPlayerPlay />}
                label={isPlaying ? t('generationCommon.audio.pause') : t('generationCommon.audio.play')}
                onClick={handleTogglePlay}
              />
              <WorkbenchButton
                size="sm"
                iconTier="corner"
                className="border-0 bg-transparent text-nomi-ink-60 hover:bg-nomi-ink-10 hover:text-nomi-ink"
                aria-label={t('generationCommon.audio.seekBackward10')}
                title={t('generationCommon.audio.seekBackward10')}
                onClick={() => handleStepSeek(-10)}
              >
                <IconPlayerSkipBack aria-hidden />
                <span className="tabular-nums">{t('generationCommon.audio.seekBackward10Short')}</span>
              </WorkbenchButton>
              <WorkbenchButton
                size="sm"
                iconTier="corner"
                className="border-0 bg-transparent text-nomi-ink-60 hover:bg-nomi-ink-10 hover:text-nomi-ink"
                aria-label={t('generationCommon.audio.seekForward10')}
                title={t('generationCommon.audio.seekForward10')}
                onClick={() => handleStepSeek(10)}
              >
                <IconPlayerSkipForward aria-hidden />
                <span className="tabular-nums">{t('generationCommon.audio.seekForward10Short')}</span>
              </WorkbenchButton>
              <span className="ml-1 text-caption tabular-nums font-mono text-nomi-ink-60" data-audio-time>
                {`${formatDuration(currentTime)} / ${formatDuration(effectiveDuration || undefined)}`}
              </span>
              <span className="flex-1" />
              {audioKindLabel ? (
                <DesignBadge size="xs" tone="info" tt="none" fw={500}>
                  {audioKindLabel}
                </DesignBadge>
              ) : null}
              <WorkbenchIconButton
                size="sm"
                icon={muted ? <IconVolumeOff /> : <IconVolume />}
                label={muted ? t('generationCommon.audio.unmute') : t('generationCommon.audio.mute')}
                onClick={handleToggleMute}
              />
            </div>
          </div>
        ) : null}

        {versions.length >= 2 ? (
          <div className="flex flex-wrap items-center gap-1.5" data-audio-version-pills>
            <span className="mr-1 text-caption text-nomi-ink-40">{t('generationCommon.audio.versionLabel')}</span>
            {versions.map((entry) => {
              const active = entry.identity === currentVersionId
              return (
                <WorkbenchButton
                  key={entry.identity}
                  size="sm"
                  variant={active ? 'primary' : 'default'}
                  iconTier="corner"
                  className="h-7 rounded-pill px-2.5 text-caption"
                  aria-pressed={active}
                  data-audio-version-pill={String(entry.versionNo)}
                  onClick={() => { void switchNodeMainVersion(node.id, entry.identity) }}
                >
                  <IconPlayerPlay aria-hidden />
                  {active
                    ? t('generationCommon.audio.versionCurrent', { n: entry.versionNo })
                    : t('generationCommon.audio.versionNumber', { n: entry.versionNo })}
                </WorkbenchButton>
              )
            })}
          </div>
        ) : null}

        {segments.length > 0 ? (
          <div className="flex flex-col gap-0.5" data-audio-transcript-cues>
            {segments.map((seg, index) => {
              const active = hasAudio && index === activeCueIndex
              const seekStart = hasAudio && typeof seg.start === 'number' ? seg.start : null
              const cueBody = (
                <>
                  <span className="shrink-0 font-mono text-caption tabular-nums text-nomi-ink-40">
                    {formatDuration(seg.start ?? 0)}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap text-body-sm leading-relaxed">
                    {(seg.text || '').trim()}
                  </span>
                </>
              )
              if (seekStart === null) {
                return (
                  <div
                    key={`${seg.start ?? index}-${index}`}
                    data-audio-cue={String(index)}
                    className="flex w-full items-start gap-3 rounded-nomi px-3 py-2 text-left text-nomi-ink-80"
                  >
                    {cueBody}
                  </div>
                )
              }
              return (
                <WorkbenchButton
                  key={`${seg.start ?? index}-${index}`}
                  size="sm"
                  onClick={() => seekToSeconds(seekStart, true)}
                  data-audio-cue={String(index)}
                  data-audio-cue-active={active ? 'true' : undefined}
                  className={cn(
                    'h-auto w-full justify-start gap-3 rounded-nomi border-0 px-3 py-2 text-left font-normal',
                    active ? 'bg-nomi-ink-05 font-medium text-nomi-ink hover:bg-nomi-ink-05' : 'bg-transparent text-nomi-ink-80 hover:bg-nomi-ink-05',
                  )}
                >
                  {cueBody}
                </WorkbenchButton>
              )
            })}
          </div>
        ) : transcriptText ? (
          <div className="rounded-panel bg-nomi-ink-05 px-4 py-3 text-body-sm leading-relaxed text-nomi-ink-80 whitespace-pre-wrap" data-audio-transcript-plain>
            {transcriptText}
          </div>
        ) : null}

        {segments.length > 0 || transcriptText ? (
          <div className="flex items-center justify-end gap-2" data-audio-transcript-actions>
            <WorkbenchButton
              variant="default"
              size="sm"
              iconTier="corner"
              onClick={handleCopyText}
              title={t('generationCommon.audio.copyTranscript')}
            >
              <IconCopy aria-hidden />
              {t('generationCommon.audio.copyLines')}
            </WorkbenchButton>
            <WorkbenchButton
              variant="default"
              size="sm"
              iconTier="corner"
              onClick={handleGenerateSubtitle}
              title={t('generationCommon.audio.generateSubtitleHint')}
            >
              <IconSubtitles aria-hidden />
              {t('generationCommon.audio.generateSubtitle')}
            </WorkbenchButton>
          </div>
        ) : null}
      </div>
    )
  }

  // ── 画布紧凑条：转写文本态 ──
  if (isTranscript) {
    return (
      <div className={cn('w-full h-full rounded-nomi-lg bg-nomi-paper flex items-center gap-3 px-3')}>
        {feedback ? <p role="status" className="m-0 px-2 py-1 text-caption text-nomi-ink-60">{feedback}</p> : null}
        <span
          className={cn(
            'inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full bg-nomi-accent-soft text-nomi-accent',
          )}
        >
          <IconFileText size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden />
        </span>
        <p
          className={cn('flex-1 min-w-0 text-body-sm text-nomi-ink line-clamp-2 leading-snug')}
          title={result?.text || ''}
        >
          {result?.text}
        </p>
        <div className={cn('shrink-0 flex items-center gap-1')}>
          <WorkbenchButton
            variant="default"
            size="sm"
            iconTier="corner"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleCopyText}
            title={t('generationCommon.audio.copyTranscript')}
          >
            <IconCopy aria-hidden />
            {t('generationCommon.audio.copy')}
          </WorkbenchButton>
          <WorkbenchButton
            variant="primary"
            size="sm"
            iconTier="corner"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleGenerateSubtitle}
            title={t('generationCommon.audio.generateSubtitleHint')}
          >
            <IconSubtitles aria-hidden />
            {t('generationCommon.audio.generateSubtitle')}
          </WorkbenchButton>
        </div>
      </div>
    )
  }

  if (!hasAudio) {
    return (
      <label
        onPointerDownCapture={emptyActivation.onPointerDownCapture}
        onPointerCancelCapture={emptyActivation.onPointerCancelCapture}
        onClickCapture={emptyActivation.onClickCapture}
        className="block h-full w-full cursor-pointer bg-nomi-paper"
        title={t('generationCommon.audio.upload')}
      >
        {feedback ? <p role="status" className="m-0 px-2 py-1 text-caption text-nomi-ink-60">{feedback}</p> : null}
        <NodeEmptyState strip icon={<IconWaveSine size={ICON_TIERS.bar.size} stroke={ICON_TIERS.bar.stroke} aria-hidden />} title={t('generationCommon.nodeEmpty.audio.title')} description={t('generationCommon.nodeEmpty.audio.description')} />
        <input disabled={!emptyActivation.canActivate} className="hidden" type="file" accept="audio/*" onChange={handleUpload} />
      </label>
    )
  }

  // ── 画布紧凑条（88px）：同源真实峰值迷你波形（替代原 20 个等高圆点） ──
  return (
    <div className={cn('w-full h-full rounded-nomi-lg bg-nomi-paper flex items-center gap-3 px-3')}>
      {feedback ? <p role="status" className="m-0 px-2 py-1 text-caption text-nomi-ink-60">{feedback}</p> : null}
      <audio
        ref={audioRef}
        src={result!.url!}
        preload="metadata"
        onEnded={() => {
          setPlaying(false)
          setCurrentTime(0)
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const durationSec = event.currentTarget.duration
          if (Number.isFinite(durationSec) && durationSec > 0) {
            setDuration(durationSec)
            if (meta.durationSec !== durationSec) updateNode(node.id, { meta: { ...(node.meta || {}), durationSec } })
          }
        }}
      />

      <WorkbenchIconButton
        size="md"
        className="shrink-0 rounded-full bg-nomi-ink text-nomi-paper hover:bg-nomi-ink/90"
        icon={isPlaying ? <IconPlayerPause /> : <IconPlayerPlay />}
        label={isPlaying ? t('generationCommon.audio.pause') : t('generationCommon.audio.play')}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={handleTogglePlay}
      />

      <div className="flex flex-col gap-1 min-w-0 shrink-0 max-w-[140px]">
        {audioKindLabel ? (
          <DesignBadge size="xs" tone="info" tt="none" fw={500} className="w-fit">
            {audioKindLabel}
          </DesignBadge>
        ) : null}
        <span className="text-body-sm font-semibold text-nomi-ink-80 truncate" title={node.title}>
          {getDisplayTitle(node.title, t('generationCommon.audio.title'))}
        </span>
      </div>

      <AudioPeakWaveform audioUrl={result!.url!} barCount={24} progress={progress} variant="compact" onSeek={handleSeek} />

      <div className="shrink-0 flex flex-col items-end gap-0.5">
        <span className="text-caption text-nomi-ink-60 tabular-nums font-mono">
          {`${formatDuration(currentTime)} / ${formatDuration(effectiveDuration || undefined)}`}
        </span>
        <UsageDot count={usageCount} />
      </div>
    </div>
  )
}

const AudioStripNode = React.memo(AudioStripNodeImpl, (prev, next) => prev.node === next.node)
AudioStripNode.displayName = 'AudioStripNode'
export default AudioStripNode
