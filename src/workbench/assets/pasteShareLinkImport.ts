// 素材库「贴链接」流程：分享链接 → TikHub 解析无水印直链 → 落成项目视频素材。
//
// 只编排（prompt → 调 connector 桥 → 落素材 → 回报），不持有 UI 状态。失败态照三段式
// （发生什么 / 为什么 / 下一步），含「第三方抓取源可能随平台风控波动」的诚实提示。
// 语义见 docs/plan/2026-09-01-tikhub-connector-v1.md。
import type { TFunction } from 'i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import { notify } from '../../ui/notificationPolicy'
import type { TikhubImportResult, TikhubKeyStatus } from '../../desktop/bridgeConnector'
import { tikhubErrorKindOf } from '../../../electron/shared/contracts/tikhubErrorKinds'
import type { TikhubErrorKind } from '../../../electron/shared/observability/errorTaxonomy'

/** connector 错误 kind → i18n 键（三段式失败态的「为什么 + 下一步」）；「找参考」也用这一张。kind 提取器单一 owner 在中立契约层。 */
export const TIKHUB_ERROR_KEY: Record<TikhubErrorKind, string> = {
  'missing-key': 'assetLibrary.pasteLink.errMissingKey',
  auth: 'assetLibrary.pasteLink.errAuth',
  quota: 'assetLibrary.pasteLink.errQuota',
  'not-found': 'assetLibrary.pasteLink.errNotFound',
  'unsupported-platform': 'assetLibrary.pasteLink.errUnsupported',
  'no-play-url': 'assetLibrary.pasteLink.errNoPlayUrl',
  upstream: 'assetLibrary.pasteLink.errUpstream',
  'no-route': 'assetLibrary.pasteLink.errNoRoute',
  'rate-limited': 'assetLibrary.findReference.errRateLimited',
  'bad-response': 'assetLibrary.pasteLink.errBadResponse',
}

/** 把任意错误翻成一句人话（带三段式的「为什么 + 下一步」）。 */
function describeShareLinkError(error: unknown, t: TFunction): string {
  const kind = tikhubErrorKindOf(error)
  return t(TIKHUB_ERROR_KEY[kind ?? 'bad-response'])
}

export type PasteShareLinkDeps = {
  /** 弹输入框拿分享链接（返回 null = 用户取消）。 */
  prompt: (options: { title: string; message?: string; placeholder?: string; confirmLabel?: string }) => Promise<string | null>
  /** The real library owns visible, persistent operation feedback. */
  present: (message: string) => void
  t: TFunction
  /** 落素材成功后回流刷新 + 选中。 */
  onImported: (result: TikhubImportResult) => void
  /** 引导去设置配 key（没配 key 时）。 */
  onNeedKey: () => void
}

/**
 * 跑一次「贴链接 → 落素材」。projectId 为空（全项目视图）时先提示。
 * 没配 TikHub key 时先引导去设置，不弹链接输入（少一步空跑）。
 */
export async function runPasteShareLinkImport(projectId: string | null, deps: PasteShareLinkDeps): Promise<void> {
  const { t, present } = deps
  const report = (message: string, type: 'info' | 'warning' | 'error') => notify({
    identity: `asset-link-import:${projectId ?? ''}`, reason: 'share-link', message, type, level: 'inline', present,
  })
  present('')
  const bridge = getDesktopBridge()
  if (!projectId || !bridge?.connector?.tikhub) {
    report(t('assetLibrary.pasteLink.needProject'), 'warning')
    return
  }

  // 先看 key 配没配：没配就引导去设置，别让用户贴完链接才发现要配 key。
  let keyStatus: TikhubKeyStatus['status'] = 'missing'
  try {
    keyStatus = ((await bridge.connector.tikhub.keyStatus()) as TikhubKeyStatus).status
  } catch (error) {
    /* 读态失败按未配置处理 */
    logRendererWarn('tikhub-share-link-key-status-failed', undefined, error)
  }
  if (keyStatus !== 'ok') {
    report(t('assetLibrary.pasteLink.errMissingKey'), 'warning')
    deps.onNeedKey()
    return
  }

  const shareUrl = await deps.prompt({
    title: t('assetLibrary.pasteLink.title'),
    message: t('assetLibrary.pasteLink.message'),
    placeholder: t('assetLibrary.pasteLink.placeholder'),
    confirmLabel: t('assetLibrary.pasteLink.confirm'),
  })
  if (!shareUrl || !shareUrl.trim()) return

  report(t('assetLibrary.pasteLink.resolving'), 'info')
  try {
    const result = (await bridge.connector.tikhub.importToProject({
      projectId,
      shareUrl: shareUrl.trim(),
    })) as TikhubImportResult
    deps.onImported(result)
    present('')
  } catch (error) {
    present('')
    report(describeShareLinkError(error, t), 'error')
  }
}
