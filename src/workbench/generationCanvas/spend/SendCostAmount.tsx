import React, { type JSX } from 'react'
import type { SendCostUnit } from './sendCostUnitStore'
import { PRICE_TOTALS_JOINER, type SendCostPrinted } from './sendCostFormat'

/** 现在用的哪个单位；`none` = 估不出的「价未知」。 */
export type SendCostAmountUnit = SendCostUnit | 'none'

/** 带字钮（分镜行、参考卡的「生成」）字后面的约价：那一句字、悬停那几句。 */
export type SendCostLabel = Readonly<{ text: string; description: string }>

/** 助手花钱卡逐镜那几格还在用；字和单位都已经写在 `text` 里（`sendCostFormat`），那张卡改完就删这份文件。 */
export function SendCostAmount({ text }: { text: string; unit: SendCostAmountUnit | undefined }): JSX.Element {
  return <>{text}</>
}

export function SendCostTotalsAmount({ parts }: { parts: readonly SendCostPrinted[] }): JSX.Element {
  return <>{parts.map((part) => part.text).join(PRICE_TOTALS_JOINER)}</>
}
