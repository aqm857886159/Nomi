// 失败动作在界面上「去哪儿」的唯一一份：图标、换个模型（打开某个范围里那颗模型下拉）、去模型接入。
// 节点卡、分镜镜头行 / 参考卡、任务中心都从这里取，不各写一份 querySelector / CustomEvent。
import { storedModelName } from '../generationCanvas/nodes/storedModelName'
import { peekExactCatalogRowLabel } from '../../config/modelCatalogCache'
import { IconListCheck, IconCode, IconExternalLink, IconListDetails, IconPhoto, IconRefresh, IconReplace, IconSettings, IconWand } from '@tabler/icons-react'
import i18n from '../../i18n'
import { getKnownVendor, isKnownVendor } from '../../config/knownVendors'
import { setPendingCustomCallIntent } from '../../ui/onboarding/customCallIntent'
import { builtinVendorKeyOfKey } from '../../../electron/shared/builtinVendorIdentity'
import { OFFICIAL_VENDOR_TOP_UP_URLS } from '../../../electron/shared/vendorDomains'
import { parseVendorErrorFromMessage } from '../../../electron/shared/generationFailureWire'
import { isComfyuiVendorKey } from '../generationCanvas/model/comfyuiVendor'
import { parameterReferenceModelIdentity } from '../../../electron/shared/contracts/parameterReferenceContract'
import { nodeSelectedModelAddress } from '../generationCanvas/nodes/controls/parameterControlModel'
import { markTopUpOpened, peekCachedTopUpUrl } from '../generationCanvas/spend/useVendorBalance'
import type { GenerationErrorAction } from './narrate'

export const FAILURE_ACTION_ICON: Readonly<Record<GenerationErrorAction, typeof IconRefresh>> = {
  retry: IconRefresh,
  'switch-model': IconReplace,
  'switch-same-capability': IconReplace,
  'open-model-access': IconSettings,
  'top-up': IconExternalLink,
  'fix-model-kind': IconWand,
  // 「查看任务」去的是任务中心：和任务中心按钮同一个动作，用同一个图标。
  reconcile: IconListCheck,
  'view-task': IconListDetails,
  'open-recoverable': IconRefresh,
  'release-regenerate': IconRefresh,
  'open-script': IconCode,
  'edit-references': IconPhoto,
}

/** 这个范围里那颗模型下拉（节点卡、镜头行、参考卡的底栏是同一个 InlineParameterBar，读同一个无障碍名；画面那一格有自己的名字，由它递进来）。 */
function modelPickerIn(scope: ParentNode | null | undefined, ariaLabel?: string): HTMLElement | null {
  return scope?.querySelector<HTMLElement>(`[aria-label="${ariaLabel ?? i18n.t('generationCommon.parameters.model')}"]`) ?? null
}

/**
 * 替人点一下下拉的触发钮，和真点一样：焦点落到触发钮上。只派 click 不移焦点时，下拉开着、焦点还在别处，
 * Esc 和上下键送不到下拉（Mantine Combobox 只在触发钮上收这两种键），人只能拿鼠标点开别处才关得掉。
 */
function pressTrigger(trigger: HTMLElement): void {
  trigger.scrollIntoView({ block: 'nearest' })
  trigger.focus({ preventScroll: true })
  trigger.click()
}

/** 「换个模型」：打开这个范围里的模型下拉。 */
export function openModelPickerIn(scope: ParentNode | null | undefined, ariaLabel?: string): boolean {
  const trigger = modelPickerIn(scope, ariaLabel)
  if (!trigger) return false
  if (trigger.getAttribute('aria-expanded') !== 'true') pressTrigger(trigger)
  return true
}

/**
 * Agent 条「换个模型」：失败出在对话自己的模型上，打开这块面板输入框旁的模型选择器（已经开着就不再点，免得点关）。
 * 面板里找不到选择器时去设置 › 模型——那里同样能换，不留一颗点了没反应的按钮。
 */
export function openComposerModelPickerFrom(anchor: Element | null | undefined): void {
  const trigger = anchor?.closest('[data-v4-panel]')?.querySelector<HTMLElement>('[data-v4-control="model"]')
  if (!trigger) {
    openModelAccess()
    return
  }
  if (trigger.getAttribute('aria-expanded') !== 'true') pressTrigger(trigger)
}

/** 「去模型接入」：原地打开设置 › 模型，不跳离当前页面。 */
export function openModelAccess(): void {
  window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))
}

/** 从失败记录、结构化错误报文或节点模型选择中提取产生余额不足的那家供应商 key。 */
export function failureVendorKeyOf(input: {
  message?: string
  attemptVendorKey?: string
  meta?: Record<string, unknown>
}): string | undefined {
  const fromAttempt = input.attemptVendorKey?.trim()
  if (fromAttempt) return fromAttempt
  const fromWire = input.message ? parseVendorErrorFromMessage(input.message)?.vendorKey?.trim() : ''
  if (fromWire) return fromWire
  const fromMeta = nodeSelectedModelAddress(input.meta).vendorKey?.trim()
  return fromMeta || undefined
}

/** 余额不足「去充值」的唯一目标地址：与画布发送键的「去充值」共用同一份官方充值页 / 缓存 balance.topUpUrl。 */
export function resolveVendorTopUpUrl(vendorKey?: string): string | null {
  const key = vendorKey?.trim()
  if (!key) return null
  const cached = peekCachedTopUpUrl(key)
  if (cached) return cached
  const root = builtinVendorKeyOfKey(key)
  const official = OFFICIAL_VENDOR_TOP_UP_URLS[root]
  if (official) return official
  const promo = getKnownVendor(root)?.promo?.url?.trim()
  return promo || null
}

/** 「去充值」：打开与发送键同一充值地址并登记切回自动刷新余额；无充值地址的自定义中转回退设置 › 模型。 */
export function openVendorTopUp(vendorKey?: string, explicitUrl?: string): void {
  const url = explicitUrl?.trim() || resolveVendorTopUpUrl(vendorKey)
  if (!url) {
    openModelAccess()
    return
  }
  const key = vendorKey?.trim()
  if (key) markTopUpOpened(key)
  window.open(url, '_blank', 'noopener,noreferrer')
}

const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()) })

/** 节点还没挂上屏时，每隔这么多帧再对焦一次（生成页第一次打开要先懒加载，那一帧派的对焦没人接）。 */
const REFOCUS_EVERY_FRAMES = 30

type NodeWaitOptions = Readonly<{
  focus: (nodeId: string) => void
  source?: Element | null
  waitFrame?: () => Promise<void>
  maxAttempts?: number
}>

/** 对焦会先选中，平移动画中 React Flow 还会卸掉刚挂好的屏外节点。只操作已进入画布的那一份。 */
function visibleNode(nodeId: string, stage: Element | null): Element | null {
  const node = (stage ?? document).querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`)
  if (!stage || !node) return node
  const view = stage.getBoundingClientRect()
  const card = node.getBoundingClientRect()
  return Math.min(view.right, card.right) > Math.max(view.left, card.left)
    && Math.min(view.bottom, card.bottom) > Math.max(view.top, card.top) ? node : null
}

/** 把画布带到这个节点（`focus`：切到画布、选中、居中），等要对焦的控件出现；约 2 秒没出现就停在节点上，不编报错。 */
async function onNodeControlReady(nodeId: string, options: NodeWaitOptions, act: (node: Element | null) => boolean): Promise<boolean> {
  const { focus, waitFrame = nextFrame, maxAttempts = 120 } = options
  // 列表和隐藏的画布同时保留同一节点。发起操作的详情卸载时，不能转去操作画布副本。
  const detail = options.source?.closest('[data-list-detail]')
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (detail) {
      if (!options.source?.isConnected || !detail.contains(options.source)) return false
      if (detail.getAttribute('data-node-id') !== nodeId || detail.closest('[inert]')) return false
      if (act(detail.querySelector('[data-inspector-composer]'))) return true
      await waitFrame()
      continue
    }
    const stage = document.querySelector('.generation-canvas-v2__stage')
    // A passing card may intersect the stage before its picker arrives. Never restart a live pan.
    const moving = stage?.hasAttribute('data-viewport-animating')
    const node = moving ? null : visibleNode(nodeId, stage)
    if (act(node)) return true
    // 节点没挂上，或挂上了但还没选中（控件要选中才出现）：隔一阵再带一次。
    if (attempt === 0 || (!moving && !node && attempt % REFOCUS_EVERY_FRAMES === 0)) focus(nodeId)
    await waitFrame()
  }
  return false
}

/** 从别处对某个节点「换个模型」：等它那颗模型下拉真出现再点开。 */
export function openNodeModelPickerWhenReady(nodeId: string, options: NodeWaitOptions): Promise<boolean> {
  return onNodeControlReady(nodeId, options, (node) => openModelPickerIn(node))
}

/** 节点的参考区，或镜头行里那颗参考入口。 */
const REFERENCE_AREA_SELECTOR = '[data-node-composer-references], [data-reference-entry="true"]'

/** 「去改参考」：焦点落到这个范围的参考区（那里能一张张去掉）；只对焦，不替人点。 */
export function focusReferencesIn(scope: ParentNode | null | undefined): boolean {
  const area = scope?.querySelector<HTMLElement>(REFERENCE_AREA_SELECTOR)
  if (!area) return false
  area.scrollIntoView({ block: 'nearest' })
  const target = area.matches('button') ? area : area.querySelector<HTMLElement>('button, [tabindex]')
  target?.focus({ preventScroll: true })
  return true
}

export function focusNodeReferencesWhenReady(nodeId: string, options: NodeWaitOptions): Promise<boolean> {
  return onNodeControlReady(nodeId, options, focusReferencesIn)
}

export type CustomCallTarget = Readonly<{ vendorKey: string; modelKey: string; label: string }>

/** 这个节点当前的模型有没有自定义调用脚本可开：只有「自定义 / 中转家」有；内置家各有专属通道。 */
export function customCallTargetOf(meta: Record<string, unknown> | undefined): CustomCallTarget | null {
  const { modelKey, vendorKey } = parameterReferenceModelIdentity(meta)
  if (!modelKey || !vendorKey) return null
  // #831：兄弟连接（`apimart--mini`）也是内置家，先解析回 root 再问「认不认得」——
  // 不解析的话，APIMart 特价组报错时会多冒一个「自定义调用」入口（它根本没有自定义脚本）。
  const rootVendorKey = builtinVendorKeyOfKey(vendorKey)
  if (isKnownVendor(rootVendorKey)) return null
  // 本地运行时两家没有「地址 + Key」形态，长不出兄弟连接（见门岗豁免名单）。
  if (rootVendorKey === 'dreamina' || rootVendorKey === 'codex-local' || isComfyuiVendorKey(vendorKey)) return null
  return { vendorKey, modelKey, label: peekExactCatalogRowLabel(vendorKey, modelKey) || storedModelName([{ meta }], vendorKey, modelKey) || i18n.t('generationCommon.parameters.originalModel') }
}

/** 「打开脚本」：打开这个模型的自定义调用脚本。 */
export function openCustomCallScript(target: CustomCallTarget): void {
  setPendingCustomCallIntent({ vendorKey: target.vendorKey, modelKey: target.modelKey })
  window.dispatchEvent(new CustomEvent('nomi-open-model-catalog'))
}
