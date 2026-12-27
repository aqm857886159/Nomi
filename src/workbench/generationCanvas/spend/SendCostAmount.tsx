import React, { type JSX } from 'react'
import { IconCoins } from '../../../vendor/tablerIcons'
import { ICON_TIERS } from '../../../design'
import type { SendCostUnit } from './sendCostUnitStore'
import { PRICE_TOTALS_JOINER } from './sendCostFormat'

/**
 * 约价数字的唯一写法：发送键、单位菜单触发钮、节点下方「出高清 / 重拍样片」钮、第二次出高清确认框主钮都用它。
 * 数字本身（连同 ≈ / ≥ / ≤）只由 sendCostPillText 按 useSendCostUnit 那份偏好出；这里只管单位记号：积分带硬币，人民币 / 美元不带硬币，「价未知」只有字。
 */
/** 键上那个数的单位记号：三种货币单位，或 `none`（估不出的「价未知」——只有字，没有硬币也没有数）。 */
export type SendCostAmountUnit = SendCostUnit | 'none'

/** 一格约价：字 + 单位记号。 */
export type SendCostPart = Readonly<{ text: string; unit: SendCostAmountUnit }>

/** 带字钮（分镜行、参考卡的「生成」）字后面的约价：各段、连起来的字（量宽、悬停用）、悬停那几句。 */
export type SendCostLabel = Readonly<{ parts: readonly SendCostPart[]; text: string; description: string }>

/** 带字钮上那格约价多宽：字宽 + 和「生成」之间的缝（gap-1）+ 每枚硬币和它后面的缝（gap-0.5）。 */
// eslint-disable-next-line react-refresh/only-export-components -- 量宽必须跟着画它的组件放，两边一起改。
export const sendCostLabelWidth = (textWidth: number, { parts }: SendCostLabel): number =>
  4 + textWidth + parts.filter((part) => part.unit === 'credits').length * (ICON_TIERS.corner.size + 2)

export function SendCostAmount({ text, unit }: { text: string; unit: SendCostAmountUnit | undefined }): JSX.Element {
  return (
    <>
      {(unit ?? 'credits') === 'credits' ? <IconCoins size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden /> : null}
      {text}
    </>
  )
}

/**
 * 一组合计（批量条；整组确认在 B 接同一个）：每个单位小计都按发送键那一格画（`SendCostAmount`：积分带硬币），
 * 段与段之间「 + 」。画出来的字和 `priceTotalsText` 的 `amount` 逐字一样——这里不另拼字、不丢单位记号。
 */
export function SendCostTotalsAmount({ parts }: { parts: readonly SendCostPart[] }): JSX.Element {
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
