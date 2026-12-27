import { type JSX, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PointerFaceArt } from '../../../ai/pointer/NodePointer'
import { frameTone, usePointerModel } from '../../../ai/pointer/nodePointerModel'
import { cn } from '../../../../utils/cn'
import type { ShotTableRowView } from './selectShotTableRows'
import type { RemadeShot } from './remadeShots'

/** 关键帧条最多放几张（拍板稿图 4 远档：一行小图，够认出是哪条片子就行）。 */
const STRIP_FRAMES = 6
/**
 * 远档时画布已缩到 < 45%（最小 CANVAS_MIN_ZOOM = 20%）。内容按档位中段 30% 放大一次：
 * 档内屏幕字号约 9–20px（14px 标题在 45% 处 21px、30% 处 14px、20% 处 9px），不订阅每帧缩放——穿过档位才重渲。
 * 放大后宽 = FAR_CARD_WIDTH / 0.3 ≈ 870，落在 920 宽的节点里。
 */
const FAR_CARD_ZOOM = 0.3
const FAR_CARD_WIDTH = 260

const Strip = ({ children }: { children: ReactNode }): JSX.Element => <div className="flex gap-1">{children}</div>
const FRAME = 'relative h-5 w-9 overflow-hidden rounded-nomi-sm'

function RemadeFrame({ nodeId }: { nodeId: string }): JSX.Element {
  const model = usePointerModel({ nodeId })
  return <span className={cn(FRAME, 'ring-1 ring-inset ring-nomi-line', frameTone(model.face))}><PointerFaceArt model={model} size="thumb" located={false} /></span>
}

/** 拆解表远档卡片（拍板稿图 4）：标题 · 镜数 · 时长 · 没读出几镜 · 关键帧条；有照它拍的新片就再来一条。还在拆、或拆到一半停了，写现在到哪（`standing`），不写「0 镜」。 */
export function ShotTableFarCard({ title, rows, totalSeconds, remade, remadeSeconds, standing }: { title: string; rows: readonly ShotTableRowView[]; totalSeconds?: number; standing?: string; remade: readonly RemadeShot[]; remadeSeconds: number }): JSX.Element {
  const { t } = useTranslation()
  const unread = rows.filter(row => row.visionFailed).length
  const meta = standing ?? [
    t('shotTable.count', { count: rows.length }),
    totalSeconds !== undefined ? t('shotTable.duration', { duration: totalSeconds }) : null,
    unread ? t('shotTable.node.farUnread', { count: unread }) : null,
  ].filter(Boolean).join(' · ')
  return <div data-testid="shot-table-far-card" data-board="zoom.far-card" className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
    {/* 多了新片那两行，行距收紧，默认大小的表里五行都放得下。 */}
    <div className={cn('flex flex-col', remade.length ? 'gap-1.5 leading-tight' : 'gap-2.5')} style={{ width: FAR_CARD_WIDTH, transform: `scale(${1 / FAR_CARD_ZOOM})` }}>
      <span className="truncate text-body font-medium">{title}</span>
      <span className={unread ? 'text-caption text-nomi-danger' : 'text-caption text-nomi-ink-60'}>{meta}</span>
      {rows.length > 0 && <Strip>{rows.slice(0, STRIP_FRAMES).map(row => row.thumbnail
        ? <img key={row.id} src={row.thumbnail} alt="" className="h-5 w-9 rounded-nomi-sm object-cover" />
        : <div key={row.id} className="h-5 w-9 rounded-nomi-sm bg-nomi-ink-05" />)}</Strip>}
      {remade.length > 0 && <>
        <span className="text-caption text-nomi-ink">{t('shotTable.remade.total', { count: remade.length, duration: remadeSeconds })}</span>
        <Strip>{remade.slice(0, STRIP_FRAMES).map(shot => <RemadeFrame key={shot.node.id} nodeId={shot.node.id} />)}</Strip>
      </>}
    </div>
  </div>
}
