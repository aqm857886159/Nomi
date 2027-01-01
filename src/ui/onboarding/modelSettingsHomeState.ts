import { useTranslation } from 'react-i18next'
import {
  presentConnectionStatus,
  type ConnectionStatusInput,
  type ConnectionStatusPresentation,
  type ModelStatusPresentation,
} from '../../../electron/shared/modelStatusPresentation'
import type { ChipModel } from './ModelChipGroups'

type StatusRow = Pick<ChipModel, 'availability' | 'formatInProgress'>

/** 标签翻译仍只此一份；组件模块只导出组件，以保留 Fast Refresh 边界。 */
export function useModelStatusLabel(status: ModelStatusPresentation | ConnectionStatusPresentation): string {
  const { t } = useTranslation()
  if (status.state === 'empty') return t(status.labelKey, { total: status.count })
  return 'count' in status && typeof status.count === 'number'
    ? t(status.labelKey, { count: status.count })
    : t(status.labelKey)
}

/**
 * 一条连接显示成什么——只转交展示投影，不在这里另判（D-1117-delete-verification）。
 *
 * 这里以前自己把「能不能用」和「验证过没有」揉成六档，再由列表行、详情卡各挑一份词——
 * 同一条连接在列表写绿「未验证」、详情写红「连不上」（2026-11-17 第一轮验收）。现在词和点色只有一个出处。
 * 列表行和连接详情卡头同取这里。`keyMissing` 只有调用方确知「这家要 key 而没有」时才给。
 */
export function connectionHomeStatus(connection: {
  connectionStatus?: ConnectionStatusInput['connectionStatus']
  keyMissing?: boolean
  signedInAccount?: boolean
  models: readonly StatusRow[]
}): ConnectionStatusPresentation {
  return presentConnectionStatus({
    connectionStatus: connection.connectionStatus,
    keyMissing: connection.keyMissing,
    signedInAccount: connection.signedInAccount,
    models: connection.models.map((model) => ({ availability: model.availability, formatInProgress: model.formatInProgress })),
  })
}
