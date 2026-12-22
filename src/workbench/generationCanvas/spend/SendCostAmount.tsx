import React, { type JSX } from 'react'
import { IconCoin } from '../../../vendor/tablerIcons'
import { ICON_TIERS } from '../../../design'
import type { SendCostUnit } from './sendCostUnitStore'
import { PRICE_TOTALS_JOINER, type SendCostPrinted } from './sendCostFormat'

/**
 * 约价数字的唯一写法：发送键、单位菜单触发钮、节点下方「出高清 / 重拍样片」钮、第二次出高清确认框主钮都用它。
 * 数字本身（连同 ≈ / ≥ / ≤）只由 sendCostPillText 按 useSendCostUnit 那份偏好出；这里只管单位记号：积分带硬币，人民币 / 美元不带硬币，「价未知」只有字。
 */
/** 键上那个数的单位记号：三种货币单位，或 `none`（估不出的「价未知」——只有字，没有硬币也没有数）。 */
export type SendCostAmountUnit = SendCostUnit | 'none'

export function SendCostAmount({ text, unit }: { text: string; unit: SendCostAmountUnit | undefined }): JSX.Element {
  return (
    <>
      {(unit ?? 'credits') === 'credits' ? <IconCoin size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden /> : null}
      {text}
    </>
  )
}

/**
 * 一组合计（批量条；整组确认在 B 接同一个）：每个单位小计都按发送键那一格画（`SendCostAmount`：积分带硬币），
 * 段与段之间「 + 」。画出来的字和 `priceTotalsText` 的 `amount` 逐字一样——这里不另拼字、不丢单位记号。
 */
export function SendCostTotalsAmount({ parts }: { parts: readonly SendCostPrinted[] }): JSX.Element {
  return (
    <>
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {index > 0 ? PRICE_TOTALS_JOINER : null}
          <span className="inline-flex items-center gap-0.5 tabular-nums" data-price-unit={part.unit}>
            <SendCostAmount text={part.text} unit={part.unit} />
          </span>
        </React.Fragment>
      ))}
    </>
  )
}
