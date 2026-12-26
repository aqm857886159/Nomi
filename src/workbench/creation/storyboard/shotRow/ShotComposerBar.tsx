import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../../config/models'
import type { DynamicModelControl } from '../../../generationCanvas/nodes/controls/parameterControlModel'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { effectiveShotDurationSec } from '../../../generationCanvas/agent/storyboardPlan'
import { DURATION_OPTIONS_SEC, planModelSelection, shotKindPatch, shotTypeOf, type PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import type { Icon } from '../../../../vendor/tablerIcons'
import { ComposerStatusTag } from '../../../generationCanvas/nodes/ComposerSendButton'
import StoryboardComposerParams from './StoryboardComposerParams'
import { buildStoryboardModeChangeParams } from './storyboardComposerModel'

/**
 * 镜头行提示词框下方的底栏：**左边是画布节点同一套参数区，右边是「生成」**。
 *
 * 2026-10-05 用户：「选择参数要复用画布那个地方的方式」「有些按钮明显空间浪费很大」。于是这一条
 * 不再自己摆「模型 / 模式 / 时长 / 清晰度 / ⋯」一排胶囊（旧版的让位表、下限、挪进 ⋯ 那整套随之删除），
 * 只剩两颗按钮 + 生成：模型按钮、参数汇总按钮（「全能参考 · 16:9 · 5 秒」），点开是平铺面板。
 * 参数集合、控件形态、面板摆法全由 `InlineParameterBar` 决定，与画布节点逐字节同一份。
 *
 * 已生成 / 已锁定 / 可找回的行，「生成」的位置换成一枚状态标签——那几种状态下这颗钮是一条会重新扣费的路。
 */

/** 图片镜的停留时长不是模型参数：作为面板里一组选项出现，键名带前缀，不会撞上任何档案参数。 */
const STAY_SECONDS_CONTROL_KEY = '__storyboard_stay_seconds'

type Props = {
  shot: PlanShot
  modelOptions?: ModelOption[] | undefined
  /** 这一行**生效**的画幅（行覆盖 ?? 整片默认）——参数面板里比例那一组显示它。 */
  aspect: string
  /** 改这一行的画幅；与整片默认相同 = 收回覆盖（`setShotAspectOverride` 归一）。 */
  onChangeAspect: (aspect: string | null) => void
  onUpdate: (edit: PlanShotEdit) => void
  /** 行内「生成 / 重试」；缺省 = 不渲染主按钮（如已生成态）。 */
  onGenerate?: (() => void) | undefined
  /**
   * 这一镜正在跑。忙态同时是**闸**：`disabled` 让第二下点不进去（2026-09-11 用户实测连点三下 = 排队三次）。
   */
  generating?: boolean
  /** 必填槽缺失等前置阻断：生成钮置灰并带说明，不放任退化出站。 */
  generateDisabled?: boolean
  generateDisabledReason?: string | undefined
  /** 已生成/已锁定/可找回时替代主按钮的那枚状态标签（文案 + 收成图标时用哪个图标）。 */
  statusTag?: { icon: Icon; label: string } | null
}

/** 这一镜用哪一类模型：「先出首帧再出视频」用的也是视频模型。 */
const modelKindOf = (shot: PlanShot): 'image' | 'video' => (shotTypeOf(shot) === 'image' ? 'image' : 'video')

export default function ShotComposerBar({
  shot, modelOptions, aspect, onChangeAspect, onUpdate, onGenerate, generating = false, generateDisabled = false, generateDisabledReason, statusTag,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const isImageShot = modelKindOf(shot) === 'image'
  const duration = effectiveShotDurationSec(shot)
  const orderedVendorKeys = useVendorPreferenceOrder()
  const currentOption = React.useMemo(
    () => findModelOptionByIdentifier(modelOptions ?? [], shot.modelKey, shot.modelVendor, orderedVendorKeys),
    [modelOptions, orderedVendorKeys, shot.modelKey, shot.modelVendor],
  )
  const modelGroupLabels = React.useMemo(() => ({ image: t('storyboardEditor.imageModels'), video: t('storyboardEditor.videoModels') }), [t])

  // 发出去时携带的参数 = 行写着的 + 生效画幅（整片默认在这里合进来，与 `resolveShotParams` 同一语义）。
  const target = React.useMemo(() => ({
    modelKey: shot.modelKey,
    modelVendor: shot.modelVendor,
    modeId: shot.modeId,
    params: { ...(shot.params ?? {}), ...(aspect ? { aspect_ratio: aspect } : {}) },
  }), [shot.modelKey, shot.modelVendor, shot.modeId, shot.params, aspect])
  // 视频时长的家是 `durationSec`（合计时长、时间轴都读它），落画布时也是它写进节点 duration。
  const metaOverrides = React.useMemo(() => (isImageShot ? undefined : { duration }), [isImageShot, duration])
  const stayControl = React.useMemo((): DynamicModelControl[] => {
    if (!isImageShot) return []
    const seconds = [...new Set([3, ...DURATION_OPTIONS_SEC, duration])].sort((a, b) => a - b)
    return [{
      binding: 'parameter',
      key: STAY_SECONDS_CONTROL_KEY,
      label: t('storyboardEditor.duration'),
      type: 'select',
      defaultValue: duration,
      options: seconds.map((sec) => ({ value: sec, label: t('storyboardEditor.second', { count: sec }) })),
    }]
  }, [isImageShot, duration, t])

  return (
    // 分隔线和内边距是分镜这只框自己的（今天主线就这样）；底栏本身和画布同一份。
    <div className="mt-auto border-t border-nomi-line-soft px-2 py-1.5">
      <StoryboardComposerParams
        target={target}
        kind={isImageShot ? 'image' : 'video'}
        modelGroupLabels={modelGroupLabels}
        modelOptions={modelOptions ?? []}
        metaOverrides={metaOverrides}
        extraControls={stayControl}
        onModelChange={(value, vendor) => {
          const selected = modelOptions?.find(option => option.value === value && (!vendor || option.vendor === vendor))
          const nextKind = selected?.kind === 'image' ? 'image' : selected?.kind === 'video' ? 'video' : undefined
          onUpdate((latest) => ({ ...(value && nextKind && nextKind !== modelKindOf(latest) ? shotKindPatch(latest, nextKind) : {}), ...planModelSelection(value, vendor) }))
        }}
        onModeChange={(modeId) => onUpdate((latest) => ({
          modeId,
          params: buildStoryboardModeChangeParams(currentOption, latest.params, modeId, modelKindOf(latest)),
        }))}
        onChange={(change) => {
          if (change.kind === 'aspect') onChangeAspect(change.value)
          else if (change.kind === 'duration') onUpdate(() => ({ durationSec: change.value }))
          else onUpdate((latest) => ({ params: { ...(latest.params ?? {}), [change.key]: change.value } }))
        }}
        onExtraChange={(_key, value) => onUpdate(() => ({ durationSec: Number(value) }))}
        footer={{
          attrs: { 'data-storyboard-composer-bar': 'true' },
          trailing: statusTag ? <ComposerStatusTag icon={statusTag.icon} label={statusTag.label} /> : null,
          send: !statusTag && onGenerate ? {
            label: t('storyboardEditor.frame.generate'),
            busy: generating,
            disabled: generateDisabled,
            ...(generateDisabled && generateDisabledReason ? { title: generateDisabledReason } : {}),
            onClick: onGenerate,
            ariaLabel: t('storyboardEditor.frame.generateAria', { index: shot.index }),
            attrs: { 'data-storyboard-generate-state': generating ? 'busy' : 'idle' },
          } : undefined,
        }}
      />
    </div>
  )
}
