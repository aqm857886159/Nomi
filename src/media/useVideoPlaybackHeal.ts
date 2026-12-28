import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../desktop/bridge'
import { logRendererWarn } from '../desktop/rendererLog'
import { hostedAssetUrl } from '../workbench/api/assetUploadApi'
import {
  describeMissingMedia, isRemoteHttpUrl, lastSaveFailure, missingMediaReason, saveRemoteMedia, type MissingMediaReason,
} from '../workbench/generationCanvas/runner/resultAssetLocalization'
import { isProjectExecutionContextCurrent, withProjectAction } from '../workbench/project/projectCanvasReadSurface'
import {
  describeVideoPlaybackFailure,
  diagnoseVideoPlaybackFailure,
  logVideoPlaybackFailure,
} from './videoPlaybackDiagnostics'
import { buildVideoPlaybackUrl } from './videoPlaybackUrl'

// 视频播放守卫的共享内核（原先只活在 NodeVideoPlaybackGuard 里，画布节点独享）。
//
// 根因：自愈与诚实报错被绑在「某个 UI 组件」上，而不是绑在「这个资产播不了」这件事上——
// 于是画布节点能自己修好的视频，到了时间轴片段/时间轴预览/点开大图/3D 卡片/文件预览就永远是坏的：
// 那几个面的 onError 要么只 console.log、要么（点开大图）压根没有 handler，用户看到的是
// 纯灰壳/纯黑 + 一个字都没有。任何播放失败（HEVC 存量、供应商 HEVC 产物、失效链接、文件损坏）
// 在那些面上都长成同一副「没反应」的样子，无从判断也无从修。
//
// 收口成 hook 而非再包一层组件：各播放面的 <video> 形态差异很大（DeferredNodeVideo 带并发队列、
// 时间轴片段是缩略图、预览播放器要跟播放头），共用组件必然长出一堆分支；共用「行为」才是单一真相源。
export type VideoPlaybackHeal = {
  /** 实际喂给 <video src> 的地址：自愈成功后自动切到转码产物，调用方无需自己判断。 */
  playbackUrl: string
  onError: React.ReactEventHandler<HTMLVideoElement>
  onLoadedMetadata: React.ReactEventHandler<HTMLVideoElement>
  /** 自愈中的提示文案（非空即应盖一层「修复中」）。 */
  healingText: string
  /** 自愈不了时的人话原因（非空即应盖一层报错）。 */
  failureText: string
  /** failureText 已经是写好的整句（为什么、怎么办），原样显示，别再归类。 */
  failureSettled: boolean
  /** 人又点了一次播放：之前连不上的再试一次，其余原因再试也一样，不动。播放头自己走到、节点滚回来都不许调。回 true = 又去存了。 */
  playAgain: () => boolean
}

export function useVideoPlaybackHeal({
  rawUrl,
  openedByHand = false,
  readOnly = false,
  onHealed,
}: {
  /** 节点 result.url 原值——诊断探针与自愈都要原始 URL，不要 buildVideoPlaybackUrl 之后的。 */
  rawUrl: string
  /** 这个面是人点开才出现的（大图）：打开就算又播了一次。 */
  openedByHand?: boolean
  /** Preview the actual export without creating or substituting a repaired file. */
  readOnly?: boolean
  /** 转码成功回调（网页视频存成本机那份不走这里，写回节点只有 resultMediaBackfillBridge 一家）：有持久化去处的面（画布节点/时间轴源节点）借此把新 URL 写回，下次开项目直接好。
   * sourceUrl 是发起自愈时的原始 URL——持久化方必须校验节点当前 result.url 仍是它，防止旧自愈
   * 结论覆盖期间重新生成的新结果。 */
  onHealed?: (healedUrl: string, sourceUrl: string) => void
}): VideoPlaybackHeal {
  const { t } = useTranslation()
  const [failure, setFailure] = React.useState<{ text: string; reason?: MissingMediaReason } | null>(null)
  const [healing, setHealing] = React.useState<'saving' | 'converting' | null>(null)
  const [healedUrl, setHealedUrl] = React.useState('')
  const healAttemptedRef = React.useRef('')
  const onHealedRef = React.useRef(onHealed)
  onHealedRef.current = onHealed
  // 最新 rawUrl 的只读锚点：await 之后用它比对「自愈发起时的 rawUrl」是否已被换掉。
  const rawUrlRef = React.useRef(rawUrl)
  rawUrlRef.current = rawUrl

  // rawUrl 换了（重新生成/换素材）→ 上一轮的失败与自愈结论全部作废，否则旧报错会盖在新视频上。
  React.useEffect(() => {
    setFailure(null)
    setHealing(null)
    setHealedUrl('')
    healAttemptedRef.current = ''
  }, [rawUrl])

  // 页面里放不出来的网页视频：让主进程存一次。存成就放本机那份；存不下来，那就是真原因，和导出说的一样。
  // 以前试过没成的直接说原因，不再下一遍；只有连不上的、人又点了一次，才再试。没有打开的项目可存时回 false。
  const saveToPlay = (askedByHand: boolean): boolean => withProjectAction((project) => {
    const request = { projectId: project.binding.projectId, url: rawUrl, expectedKind: 'video', ownerNodeId: null, linkOf: 'existing-reference' } as const
    const explain = (reason: MissingMediaReason) => setFailure({ reason, text: describeMissingMedia(reason, 'video') })
    const known = lastSaveFailure(request)
    if (known && !(askedByHand && known === 'link-unreachable')) {
      explain(known)
      return true
    }
    const settle = (apply: () => void) => {
      if (rawUrlRef.current !== rawUrl || !isProjectExecutionContextCurrent(project)) return
      setHealing(null)
      apply()
    }
    setFailure(null)
    setHealing('saving')
    void saveRemoteMedia(request).then(
      (asset) => settle(() => setHealedUrl(hostedAssetUrl(asset))),
      (error: unknown) => settle(() => explain(missingMediaReason(error))),
    )
    return true
  }) ?? false

  const source = healedUrl || rawUrl
  const onError: React.ReactEventHandler<HTMLVideoElement> = (event) => {
    const mediaError = event.currentTarget.error
    const alreadyTried = healAttemptedRef.current === source
    const saving = !readOnly && isRemoteHttpUrl(source) && saveToPlay(openedByHand && !alreadyTried)
    if (saving) healAttemptedRef.current = source
    void diagnoseVideoPlaybackFailure(source, mediaError).then(async (diagnostics) => {
      // 诊断在飞时 rawUrl 已被换掉 → 旧结论作废（reset effect 只在换的那一刻跑，拦不住之后 resolve 的写回）。
      if (rawUrlRef.current !== rawUrl) return
      logVideoPlaybackFailure(diagnostics)
      if (saving) return
      const decodeFailure = diagnostics.mediaErrorCode === 3 || diagnostics.mediaErrorCode === 4
      const ensurePlayable = getDesktopBridge()?.assets?.ensurePlayable
      // 每条地址只自愈一次：转码很贵，失败了重试也只会同样失败。
      if (!readOnly && decodeFailure && !alreadyTried && source.startsWith('nomi-local://') && ensurePlayable) {
        healAttemptedRef.current = source
        setHealing('converting')
        try {
          const healed = await ensurePlayable({ url: source })
          // 自愈在飞时节点被重新生成（rawUrl 已换）→ 旧 healedUrl 不得写回，否则覆盖新结果。
          if (rawUrlRef.current !== rawUrl) return
          const nextUrl = typeof healed?.data?.url === 'string' ? healed.data.url.trim() : ''
          if (nextUrl && nextUrl !== source) {
            healAttemptedRef.current = nextUrl
            // 本地先切过去，当场就能播；有持久化去处的面再把它写回节点，下次开项目直接好。
            setHealedUrl(nextUrl)
            onHealedRef.current?.(nextUrl, source)
            setHealing(null)
            setFailure(null)
            return
          }
        } catch (error) {
          // 自愈失败 → 落到下面的诚实报错。
          logRendererWarn('video-playback-heal-failed', undefined, error)
        }
        setHealing(null)
      }
      setFailure({ text: describeVideoPlaybackFailure(diagnostics) })
    })
  }

  const onLoadedMetadata: React.ReactEventHandler<HTMLVideoElement> = () => {
    setFailure(null)
  }

  return {
    playbackUrl: buildVideoPlaybackUrl(source),
    onError,
    onLoadedMetadata,
    healingText: healing === 'saving' ? t('generationCommon.observability.progress.finalizing')
      : healing === 'converting' ? t('generationCommon.node.videoRepairing') : '',
    failureText: failure?.text ?? '',
    failureSettled: Boolean(failure?.reason),
    playAgain: () => !readOnly && failure?.reason === 'link-unreachable' && saveToPlay(true),
  }
}
