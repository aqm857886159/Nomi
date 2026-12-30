import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink } from '@tabler/icons-react'
import { AnchoredPopover, DesignCheckbox, NomiSegmented, WorkbenchButton } from '../../../design'
import { getDesktopBridge } from '../../../desktop/bridge'
import { usePausedFeature } from '../../../desktop/pausedFeatureStore'
import { cn } from '../../../utils/cn'
import { startJianyingHandoff } from '../../../workbench/export/jianying/jianyingHandoff'
import { primaryAspect, selectCompositionQuality, selectCompositionResolution, selectViewedAspect, type CompositionQuality, type CompositionResolution } from '../../../workbench/timeline/composition'
import { pictureShownAt } from '../../../workbench/timeline/timelineMath'
import { pictureStack } from '../../../workbench/timeline/timelineTypes'
import { usePlayableClip } from '../../../workbench/timeline/timelinePlaybackUrl'
import { AspectThumb } from '../../../workbench/preview/PreviewControlBar'
import { aspectName, previewRatioOf } from '../../../workbench/preview/previewAspectRatios'
import { requestPreviewExport } from '../../../workbench/preview/previewExportRequest'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import type { PreviewAspectRatio } from '../../../workbench/workbenchTypes'
import { shellChromePlatform } from '../shellGeometry'

/** 点「导出 MP4」出来的小卡：片子留着的几种画幅，勾几种出几条，清晰度和质量也在这里选（设计图 16）；能去剪映的电脑上，最下面还能把正在看的这种送过去。 */
export function ShellExportCard({ anchorRef, projectName, onClose }: { anchorRef: React.RefObject<HTMLElement | null>; projectName: string; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const resolution = useWorkbenchStore(selectCompositionResolution)
  const quality = useWorkbenchStore(selectCompositionQuality)
  const setResolution = useWorkbenchStore((state) => state.setCompositionResolution)
  const setQuality = useWorkbenchStore((state) => state.setCompositionQuality)
  const viewed = useWorkbenchStore(selectViewedAspect)
  const aspects = timeline.aspects ?? [primaryAspect(timeline)]
  const [left, setLeft] = React.useState<readonly PreviewAspectRatio[]>([])
  const picked = aspects.filter((aspect) => !left.includes(aspect))
  const platform = shellChromePlatform()
  const jianyingAvailable = (platform === 'mac' || platform === 'win') && Boolean(getDesktopBridge()?.exports?.sendToJianying)
  const jianyingPaused = usePausedFeature('jianying')
  const [frame] = React.useState(() => useWorkbenchStore.getState().timelinePlayheadFrame)
  const clip = usePlayableClip(pictureShownAt(timeline, frame) ?? pictureStack(timeline).reverse().flatMap((track) => track.clips)[0])
  // 四种以上收紧一行，七种也不用滚。
  const [row, box, tall] = aspects.length > 3 ? ['h-[38px]', 44, 28] : ['h-[62px]', 64, 44]
  const thumbHeight = (aspect: PreviewAspectRatio): number => {
    const { width, height } = previewRatioOf(aspect)
    return Math.min(tall, box * height / width)
  }
  const line = 'flex h-[42px] items-center gap-3 px-4 [&>span]:w-[42px] [&>span]:flex-none [&>span]:whitespace-nowrap [&>span]:text-nomi-ink-60'
  return (
    <AnchoredPopover anchorRef={anchorRef} side="bottom" align="end" gap={8} onClose={onClose}>
      <div role="dialog" aria-label={t('timelinePreview.exportMp4')} data-export-card="true" className="w-[300px] rounded-nomi bg-nomi-paper pb-3 pt-2.5 text-body-sm text-nomi-ink shadow-nomi-lg ring-1 ring-nomi-line">
        {aspects.map((aspect) => (
          <label key={aspect} className={cn('flex cursor-pointer items-center gap-2.5 whitespace-nowrap px-4 tabular-nums', row)} data-export-aspect={aspect}>
            <DesignCheckbox checked={picked.includes(aspect)} onChange={() => setLeft(picked.includes(aspect) ? [...left, aspect] : left.filter((item) => item !== aspect))} />
            <span className="grid flex-none place-items-center" style={{ width: box }}><AspectThumb aspect={aspect} clip={clip} height={thumbHeight(aspect)} /></span>
            <b className="font-semibold">{aspectName(t, aspect)}</b>
            {aspect === '1:1' ? null : <span className="flex-1 text-right text-caption text-nomi-ink-60">{t(previewRatioOf(aspect).note)}</span>}
          </label>
        ))}
        <div className={line}><span>{t('timelinePreview.exportCard.resolution')}</span>
          <NomiSegmented className="flex-1" ariaLabel={t('timelinePreview.exportCard.resolution')} value={resolution} onChange={(next) => setResolution(next as CompositionResolution)} options={(['720p', '1080p'] as const).map((value) => ({ value, label: value }))} />
        </div>
        <div className={line}><span>{t('timelinePreview.exportCard.quality')}</span>
          <NomiSegmented className="flex-1" ariaLabel={t('timelinePreview.exportCard.quality')} value={quality} onChange={(next) => setQuality(next as CompositionQuality)} options={([['small', 'timelinePreview.exportCard.small'], ['standard', 'timelinePreview.exportCard.standard'], ['high', 'timelinePreview.exportCard.high']] as const).map(([value, label]) => ({ value, label: t(label) }))} />
        </div>
        <div className="px-4 pt-2.5">
          <WorkbenchButton autoFocus variant="primary" className="h-[38px] w-full justify-center rounded-panel text-body-sm font-semibold" disabled={!picked.length} data-export-start="true" onClick={() => { onClose(); requestPreviewExport(picked) }}>
            {picked.length > 1 ? t('timelinePreview.exportCard.start', { count: picked.length }) : t('timelinePreview.exportMp4')}
          </WorkbenchButton>
          {jianyingAvailable ? (
            <>
              <WorkbenchButton className="mt-1.5 h-9 w-full rounded-panel border-0 text-body-sm" disabled={jianyingPaused} data-export-jianying="true" onClick={() => { onClose(); void startJianyingHandoff(projectName) }}>
                <IconExternalLink />{t('timelinePreview.jianying.continue')}{aspects.length > 1 ? ` · ${aspectName(t, viewed)}` : null}
              </WorkbenchButton>
              <p className="m-0 text-center text-caption text-nomi-ink-60">{t(jianyingPaused ? 'common.featurePaused' : 'timelinePreview.jianying.oneWay')}</p>
            </>
          ) : null}
        </div>
      </div>
    </AnchoredPopover>
  )
}
