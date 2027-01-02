import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowsLeftRight } from '../../../../vendor/tablerIcons'
import { WorkbenchButton } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import type { DynamicModelControl } from '../../../generationCanvas/nodes/controls/parameterControlModel'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { effectiveShotDurationSec } from '../../../generationCanvas/agent/storyboardPlan'
import { DURATION_OPTIONS_SEC, shotKindPatch, shotTypeOf, type PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { sharedModelProviderLabel } from '../../../common/useDedupedModelSelect'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import type { Icon } from '../../../../vendor/tablerIcons'
import { ComposerStatusTag } from '../../../generationCanvas/nodes/ComposerSendButton'
import StoryboardComposerParams from './StoryboardComposerParams'
import { shotPriceKey, useStoryboardRowCost } from '../exec/storyboardRowPrices'
import type { EffectiveStoryboardModel } from './shotRowModel'
import { openModelPickerIn } from '../../../observability/failureActionPorts'
import { ModelNotConnectedLine } from './ModelNotConnectedLine'
import { storyboardModeEdit, storyboardModelPick, storyboardParameterEdit } from './storyboardComposerModel'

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
  /** 未指定时也可以采用当前默认模型的参数建议，不把模型身份写回。 */
  effectiveOption?: ModelOption | null
  effectiveChoice?: EffectiveStoryboardModel
  followsDefault?: boolean
  /** 这一行真会用的档位：行上写的，没写就是画布那张节点上已经选好的（`shotModelChoice`）。 */
  variantId?: string | undefined
  /** 由唯一主人 `resolveShotArchetypeMode`（`modeForInputs`）算出的当前生效模式，驱动方式格显示与参数面板。 */
  effectiveModeId?: string | undefined
  modelOptions?: ModelOption[] | undefined
  /** 这一行**生效**的画幅（行覆盖 ?? 整片默认）——参数面板里比例那一组显示它。 */
  aspect: string
  /** 改这一行的画幅；与整片默认相同 = 收回覆盖（`setShotAspectOverride` 归一）。 */
  onChangeAspect: (aspect: string | null) => void
  onUpdate: (edit: PlanShotEdit) => void
  /** 行内「生成 / 重试」；缺省 = 不渲染主按钮（如已生成态）。 */
  onGenerate?: (() => void) | undefined
  /**
   * 这一镜正在跑。忙态同时是**闸**：第二下点了不动（2026-09-11 用户实测连点三下 = 排队三次）。
   */
  generating?: boolean
  /** 这一行还在排队（`generating` 同时为真）：钮上写「排队中」。 */
  queued?: boolean
  queuedNodeId?: string
  /** 必填槽缺失等前置阻断：生成钮置灰并带说明，不放任退化出站。 */
  generateDisabled?: boolean
  generateDisabledReason?: string | undefined
  /** 模型现在用不了才灰着的：点灰钮就指到模型框。 */
  disabledByModel?: boolean
  /** 记着的那一家没接：在底栏上面直说，旁边给「换一家」。 */
  notConnected?: string | undefined
  /** 已生成/已锁定/可找回时替代主按钮的那枚状态标签（文案 + 收成图标时用哪个图标）。 */
  statusTag?: { icon: Icon; label: string } | null
  /** 5 → 2 等两帧端点降级态的「更换首尾」入口与选两张确认条（取消在左、确认在右）。 */
  changePair?: {
    picking: boolean
    pickedCount: number
    onStart: () => void
    onCancel: () => void
    onConfirm: () => void
  } | null
}

/** 这一镜用哪一类模型：「先出首帧再出视频」用的也是视频模型。 */
const modelKindOf = (shot: PlanShot): 'image' | 'video' => (shotTypeOf(shot) === 'image' ? 'image' : 'video')

export default function ShotComposerBar({
  shot, variantId, effectiveModeId, effectiveOption, effectiveChoice, followsDefault, modelOptions, aspect, onChangeAspect, onUpdate, onGenerate, generating = false, queued = false, queuedNodeId, generateDisabled = false, generateDisabledReason, disabledByModel = false, notConnected, statusTag, changePair,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const rowCost = useStoryboardRowCost(shotPriceKey(shot))
  const barRef = React.useRef<HTMLDivElement | null>(null)
  const isImageShot = modelKindOf(shot) === 'image'
  const duration = effectiveShotDurationSec(shot)
  const orderedVendorKeys = useVendorPreferenceOrder()
  const currentOption = React.useMemo(
    () => effectiveChoice ? effectiveOption ?? null : effectiveOption ?? findModelOptionByIdentifier(modelOptions ?? [], shot.modelKey, shot.modelVendor, orderedVendorKeys),
    [effectiveOption, effectiveChoice, modelOptions, orderedVendorKeys, shot.modelKey, shot.modelVendor],
  )
  // 这一镜没写下哪一家（老项目只记着型号，或者跟着默认走）。好几家都接着时，这次会用的那家写在价前面：点之前就看得见，点了才算他同意。
  const undecidedProvider = !shot.modelVendor && currentOption ? sharedModelProviderLabel(modelOptions ?? [], currentOption) : undefined
  const labelCost = undecidedProvider
    ? { text: rowCost ? `${undecidedProvider} · ${rowCost.text}` : undecidedProvider, description: rowCost?.description ?? undecidedProvider }
    : rowCost
  const modelGroupLabels = React.useMemo(() => ({ image: t('storyboardEditor.imageModels'), video: t('storyboardEditor.videoModels') }), [t])

  // 发出去时携带的参数 = 行写着的 + 生效画幅（整片默认在这里合进来，与 `resolveShotParams` 同一语义）+ 视频时长
  // （它的家是 `durationSec`）。整份交给落画布那个构造器：面板上的秒数就是会发出去的秒数。
  const target = React.useMemo(() => ({
    modelKey: effectiveChoice ? effectiveChoice.modelKey : shot.modelKey,
    modelVendor: effectiveChoice ? effectiveChoice.modelVendor : shot.modelVendor,
    requiresModelSelection: effectiveChoice?.requiresModelSelection,
    modeId: effectiveModeId ?? shot.modeId,
    variantId,
    params: { ...(effectiveChoice?.starterResolution ? { resolution: effectiveChoice.starterResolution } : {}), ...(shot.params ?? {}), ...(aspect ? { aspect_ratio: aspect } : {}), ...(isImageShot ? {} : { duration: shot.durationSec }) },
  }), [effectiveChoice, shot.modelKey, shot.modelVendor, effectiveModeId, shot.modeId, variantId, shot.params, aspect, isImageShot, shot.durationSec])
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

  if (changePair?.picking) {
    return (
      <div
        className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-nomi-line-soft px-2 py-1.5"
        data-shot-change-pair-bar="true"
      >
        <div className="flex items-center gap-2">
          <WorkbenchButton
            size="xs"
            variant="default"
            data-shot-change-pair-cancel="true"
            onClick={changePair.onCancel}
            className="shrink-0"
          >
            {t('storyboardEditor.frames.cancel')}
          </WorkbenchButton>
          <span className="text-caption tabular-nums text-nomi-ink-60">
            {t('storyboardEditor.frames.changePairPickCount', { picked: changePair.pickedCount })}
          </span>
        </div>
        <WorkbenchButton
          size="xs"
          variant="primary"
          disabled={changePair.pickedCount < 2}
          data-shot-change-pair-confirm="true"
          onClick={changePair.onConfirm}
          className="shrink-0"
        >
          {t('storyboardEditor.frames.confirm')}
        </WorkbenchButton>
      </div>
    )
  }

  return (
    // 分隔线和内边距是分镜这只框自己的（今天主线就这样）；底栏本身和画布同一份。
    <div ref={barRef} className="mt-auto flex flex-col gap-1 border-t border-nomi-line-soft px-2 py-1.5">
      {notConnected ? (
        <ModelNotConnectedLine text={notConnected} onSwitch={modelOptions?.length ? () => { openModelPickerIn(barRef.current) } : undefined} />
      ) : null}
      {changePair ? (
        <div className="flex items-center">
          <WorkbenchButton
            size="xs"
            iconTier="corner"
            variant="text"
            data-shot-change-pair="true"
            onClick={changePair.onStart}
            className="h-6 shrink-0 px-1 text-caption text-nomi-ink-80"
          >
            <IconArrowsLeftRight aria-hidden />
            {t('storyboardEditor.frames.changePair')}
          </WorkbenchButton>
        </div>
      ) : null}
      <StoryboardComposerParams
        target={target}
        followsDefault={followsDefault}
        shot={shot}
        effectiveOption={currentOption}
        kind={isImageShot ? 'image' : 'video'}
        modelGroupLabels={modelGroupLabels}
        modelOptions={modelOptions ?? []}
        extraControls={stayControl}
        onModelChange={(picked) => {
          const selected = modelOptions?.find(option => option.value === picked.modelKey && (!picked.modelVendor || option.vendor === picked.modelVendor))
          const nextKind = selected?.kind === 'image' ? 'image' : selected?.kind === 'video' ? 'video' : undefined
          onUpdate((latest) => {
            const model = storyboardModelPick(latest, currentOption, picked, modelKindOf(latest))
            const kind = picked.modelKey && nextKind && nextKind !== modelKindOf(latest) ? shotKindPatch(latest, nextKind) : {}
            return { ...kind, ...model, ...storyboardParameterEdit({ ...latest, ...kind, ...model }, selected ?? null, model.params) }
          })
        }}
        onModeChange={(modeId) => {
          const decide = (row: PlanShot) => storyboardModeEdit(row, currentOption, { modeId, variantId }, modelKindOf(row))
          const choice = decide(shot)
          onUpdate(latest => (latest === shot ? choice : decide(latest)).patch)
          return choice
        }}
        onChange={(change) => {
          if (change.kind === 'aspect') onChangeAspect(change.value)
          else if (change.kind === 'duration') onUpdate(() => ({ durationSec: change.value }))
          else onUpdate((latest) => storyboardParameterEdit({ ...latest, modeId: effectiveModeId ?? latest.modeId, variantId },
            currentOption, { ...latest.params, [change.key]: change.value }))
        }}
        onExtraChange={(_key, value) => onUpdate(() => ({ durationSec: Number(value) }))}
        footer={{
          attrs: { 'data-storyboard-composer-bar': 'true' },
          trailing: statusTag ? <ComposerStatusTag icon={statusTag.icon} label={statusTag.label} /> : null,
          send: !statusTag && onGenerate ? {
            label: t('storyboardEditor.frame.generate'),
            busy: generating,
            ...(queued ? { busyLabel: t('generationCommon.observability.progress.queued') } : {}),
            disabled: generateDisabled,
            ...(generateDisabled && generateDisabledReason ? { title: generateDisabledReason } : {}),
            ...(disabledByModel ? { disabledTarget: 'model' as const } : {}),
            labelCost,
            onClick: onGenerate,
            ...(queuedNodeId ? { queue: { nodeId: queuedNodeId, shot: true } } : {}),
            ariaLabel: t('storyboardEditor.frame.generateAria', { index: shot.index }),
            attrs: { 'data-storyboard-generate-state': generating ? 'busy' : 'idle' },
          } : undefined,
        }}
      />
    </div>
  )
}
