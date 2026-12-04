// 「为什么更新」弹窗（U1：版头聚焦 + 分组卡片流，540px）：点胶囊 / 横幅 / 设置→关于才开，从不主动弹。
// 只显示当前界面语言那一段发版说明（主进程已摘好）；底栏走 DecisionBar（取消在左、主动作在右）。
// Windows：点「下载更新」= 同意更新，下好后下次退出 Nomi 时自动装；有任务在跑时只说明、不给「重启」。
// Mac（未签名不能就地装）：去官网下载，弹窗停在三步引导。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconBolt,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconExternalLink,
  IconLayoutDashboard,
  IconPackage,
  IconPlug,
  IconRefresh,
  IconRobot,
  IconScissors,
  IconShieldCheck,
  IconVideo,
} from '@tabler/icons-react'
import {
  DecisionBar,
  DesignModal,
  DesignProgress,
  ICON_TIERS,
  NomiLogoMark,
  useOverlayEscape,
  WorkbenchButton,
} from '../../design'
import {
  dialogDigest,
  isHotfixVersion,
  type LocaleDigest,
  type UpdaterErrorReason,
  type UpdaterErrorStage,
} from '../../../electron/shared/updateReminder'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { useUpdateStore } from './updateStore'
import { useRunningTaskCount } from './useRunningTaskCount'
import { deriveDialogView } from './updateDialogView'
import { formatInstallerSize } from './formatInstallerSize'
import { useUpdateLocale } from './useUpdateLocale'
import { useUpdater } from './useUpdater'

export type UpdateDialogView = 'available' | 'downloading' | 'ready' | 'failed' | 'mac-steps'

function formatVersionTag(version: string): string {
  const trimmed = version.trim()
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`
}

function formatVersionSpan(currentVersion: string | null | undefined, nextVersion: string): string {
  const from = currentVersion?.trim()
  const to = nextVersion.trim()
  if (from && from !== to) return `${formatVersionTag(from)} → ${formatVersionTag(to)}`
  return formatVersionTag(to)
}

/** 分组标题 → 既有 Tabler 词典语义图标（非交互展示图标，不碰撞动作词典）。 */
function groupIconFor(heading: string | null) {
  const text = (heading ?? '').toLowerCase()
  if (/模型|接入|花费|约价|密钥|网络|地址|model|provider|cost|price|network|connect/.test(text)) return IconPlug
  if (/画布|样片|生成|视频|图片|图层|节点|canvas|sample|composer|video|image|layer|node/.test(text)) return IconVideo
  if (/agent|助手|确认|审片|spend|confirm|review/.test(text)) return IconRobot
  if (/界面|顶栏|窄窗|窗口|布局|外观|top bar|topbar|window|layout|\bui\b|shell/.test(text)) return IconLayoutDashboard
  if (/创作|分镜|预览|导出|剪辑|时间轴|writing|storyboard|preview|export|timeline|edit/.test(text)) return IconScissors
  return IconBolt
}

export function FullNotesLink({ href }: { href: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-caption text-nomi-ink-60 no-underline hover:text-nomi-ink"
    >
      {t('updateReminder.dialog.fullNotes')}
      <IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
    </a>
  )
}

function DigestGroups({ digest }: { digest: LocaleDigest }): JSX.Element | null {
  const { t } = useTranslation()
  if (!digest.groups.length) return null
  return (
    <div className="flex flex-col gap-2.5" data-update-digest="true">
      {digest.groups.map((group, index) => {
        const GroupIcon = groupIconFor(group.heading)
        return (
          <section
            key={`${group.heading ?? 'untitled'}-${index}`}
            className="rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 px-3 py-2.5"
          >
            {group.heading ? (
              <h3 className="m-0 flex items-center gap-1.5 text-caption font-semibold text-nomi-ink">
                <GroupIcon
                  size={ICON_TIERS.corner.size}
                  stroke={ICON_TIERS.corner.stroke}
                  className="shrink-0 text-nomi-accent"
                  aria-hidden="true"
                />
                <span className="min-w-0 break-words">{group.heading}</span>
              </h3>
            ) : null}
            {group.items.length ? (
              <ul className={cn('m-0 flex list-none flex-col gap-1 p-0', group.heading && 'mt-1.5')}>
                {group.items.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-body-sm leading-snug text-nomi-ink-80">
                    <span className="mt-[0.5em] size-1 shrink-0 rounded-full bg-nomi-ink-40" aria-hidden="true" />
                    <span className="min-w-0 break-words">{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        )
      })}
      {digest.hiddenGroups > 0 ? (
        <p className="m-0 text-caption text-nomi-ink-40">
          {t('updateReminder.dialog.moreGroups', { count: digest.hiddenGroups })}
        </p>
      ) : null}
    </div>
  )
}

function TrustMetaStrip({ sizeLabel }: { sizeLabel?: string | null }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-nomi-line-soft pt-3 text-caption text-nomi-ink-60">
      <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
        <IconShieldCheck
          size={ICON_TIERS.corner.size}
          stroke={ICON_TIERS.corner.stroke}
          className="shrink-0 text-nomi-ink-40"
          aria-hidden="true"
        />
        <span className="min-w-0 break-words">{t('updateReminder.dialog.localData')}</span>
      </span>
      {sizeLabel ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-nomi-ink-40 tabular-nums">
          <IconPackage
            size={ICON_TIERS.corner.size}
            stroke={ICON_TIERS.corner.stroke}
            className="shrink-0"
            aria-hidden="true"
          />
          <span>{t('updateReminder.dialog.size', { size: sizeLabel })}</span>
        </span>
      ) : null}
    </div>
  )
}

/** 失败话术：先说原因，再说下一步（不承诺「会接着下」）。 */
function failureKey(stage: UpdaterErrorStage | null | undefined, reason: UpdaterErrorReason | null | undefined): string {
  if (stage === 'install') return 'updateReminder.dialog.failedInstall'
  if (reason === 'offline') return 'updateReminder.dialog.failedOffline'
  if (reason === 'interrupted') return 'updateReminder.dialog.failedInterrupted'
  return 'updateReminder.dialog.failedOther'
}

export type UpdateDialogCardProps = {
  view: UpdateDialogView
  version: string
  /** 当前运行版本：传入且与目标版本不同时，在版头胶囊展示 `v{from} → v{to}`。 */
  currentVersion?: string | null
  digest: LocaleDigest
  releaseUrl: string | null
  /** 来自更新信息里安装包的文件大小；拿不到就不写这一行。 */
  sizeLabel?: string | null
  /** false = 未签名 Mac：主动作是「去下载新版」。 */
  canAutoInstall: boolean
  percent?: number
  runningTasks?: number
  /** 主进程拒绝了立即重启安装（有任务在跑，数量未知）：显示「有任务在跑」说明，不给重启按钮。 */
  installBlocked?: boolean
  errorMessage?: string
  errorStage?: UpdaterErrorStage | null
  errorReason?: UpdaterErrorReason | null
  onClose?: () => void
  onDownload?: () => void
  onOpenDownload?: () => void
  onInstall?: () => void
  onRetry?: () => void
  /** 生产里给 Esc 关闭原语定位用；夹具不需要。 */
  dialogRef?: React.Ref<HTMLElement>
}

/** 弹窗身体（`role=dialog` 的那块 section）。纯展示：设计实验室用夹具直接渲染它，生产由 UpdateDialog 接状态。 */
export function UpdateDialogCard({
  view,
  version,
  currentVersion,
  digest,
  releaseUrl,
  sizeLabel,
  canAutoInstall,
  percent = 0,
  runningTasks = 0,
  installBlocked = false,
  errorMessage,
  errorStage,
  errorReason,
  onClose,
  onDownload,
  onOpenDownload,
  onInstall,
  onRetry,
  dialogRef,
}: UpdateDialogCardProps): JSX.Element {
  const { t } = useTranslation()
  const noop = (): void => undefined
  const blocked = runningTasks > 0 || installBlocked
  const [showRaw, setShowRaw] = React.useState(false)
  const shown = version
  const title = view === 'ready'
    ? t('updateReminder.dialog.readyTitle', { version: shown })
    : view === 'downloading'
      ? t('updateReminder.dialog.downloadingTitle', { version: shown })
      : view === 'failed'
        ? t(errorStage === 'install' ? 'updateReminder.dialog.installFailedTitle' : 'updateReminder.dialog.failedTitle')
        : view === 'mac-steps'
          ? t('updateReminder.dialog.macTitle', { version: shown })
          : t('updateReminder.dialog.availableTitle', { version: shown })
  const subtitle = view === 'failed' || view === 'downloading' ? null : digest.title
  const hasDigestContent = Boolean(digest.title || digest.groups.length > 0)
  // U1 版头聚焦：大版本有摘要时用暖灰版头（Nomi 标 + 版本跳跃胶囊 + 标题 + 核心一句）；
  // 失败 / 下载中 / Mac 三步 / 热修小版 / 无摘要走紧凑版头，不臃肿。
  const isHeroHeader = view === 'available' && hasDigestContent && !isHotfixVersion(shown)
  const versionSpan = formatVersionSpan(currentVersion, shown)
  const HeaderIcon = view === 'failed' ? IconAlertTriangle : view === 'ready' ? IconRefresh : IconDownload
  const macSteps = [
    t('updateReminder.dialog.macSteps.open'),
    t('updateReminder.dialog.macSteps.replace'),
    t('updateReminder.dialog.macSteps.relaunch'),
  ]

  return (
    <DesignModal
      opened
      onClose={onClose ?? noop}
      centered
      size={540}
      innerScroll
      withinPortal={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      trapFocus={false}
      returnFocus={false}
      closeButtonProps={{ 'aria-label': t('common.close') }}
      // 对话框的名字 = 标题一句（外壳放进 Modal.Title）；标志、版本胶囊和副标走标题栏插槽，摆在名字旁边、不进名字。
      title={title}
      // withinPortal={false} 时，Mantine 默认的 100dvh 上限会按外层视口算，大于含 transform 的舞台高度（800px）；
      // 收成 100% 后始终贴合 Modal.inner 自身扣除上下留白后的高度，保证长摘要只滚中间区、头尾固定在视口内。
      styles={{ root: { '--modal-content-max-height': '100%' } as React.CSSProperties }}
      classNames={{
        header: cn('border-b border-nomi-line-soft', isHeroHeader && 'bg-nomi-ink-05 items-start'),
        title: 'block m-0 text-title font-semibold text-nomi-ink',
      }}
      header={(name, rowAlignment) => (
        isHeroHeader ? (
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="flex flex-wrap items-center gap-2">
              <NomiLogoMark size={22} />
              <span
                data-update-version-span
                className="inline-flex h-5 items-center rounded-pill bg-nomi-accent-soft px-2 text-micro font-medium text-nomi-accent tabular-nums"
              >
                {versionSpan}
              </span>
            </span>
            <span className="min-w-0">
              {name}
              {subtitle ? <span className="mt-1 block text-body-sm font-normal leading-snug text-nomi-ink-60">{subtitle}</span> : null}
            </span>
          </span>
        ) : (
          <span className="block min-w-0 flex-1 leading-none">
            <span className={cn('flex gap-3', subtitle || view === 'available' ? 'items-start' : rowAlignment)}>
              <span
                className={view === 'failed'
                  ? 'grid size-9 shrink-0 place-items-center rounded-full bg-nomi-danger-soft text-workbench-danger'
                  : 'grid size-9 shrink-0 place-items-center rounded-full bg-nomi-accent-soft text-nomi-accent'}
                aria-hidden="true"
              >
                <HeaderIcon size={ICON_TIERS.bar.size} stroke={ICON_TIERS.bar.stroke} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">{name}</span>
                  {view === 'available' ? (
                    <span
                      data-update-version-span
                      className="inline-flex h-5 shrink-0 items-center rounded-pill bg-nomi-accent-soft px-2 text-micro font-medium text-nomi-accent tabular-nums"
                    >
                      {versionSpan}
                    </span>
                  ) : null}
                </span>
                {subtitle ? <span className="mt-1 block text-body-sm font-normal leading-snug text-nomi-ink-60">{subtitle}</span> : null}
              </span>
            </span>
          </span>
        )
      )}
      actions={
        <footer>
          {view === 'available' ? (
            <DecisionBar
              leading={releaseUrl ? <FullNotesLink href={releaseUrl} /> : undefined}
              cancelLabel={t('common.later')}
              onCancel={onClose}
              primaryLabel={canAutoInstall ? t('updateReminder.dialog.download') : t('updateReminder.dialog.goDownload')}
              onPrimary={(canAutoInstall ? onDownload : onOpenDownload) ?? noop}
            />
          ) : view === 'downloading' ? (
            <DecisionBar primaryLabel={t('runtime.design.gotIt')} onPrimary={onClose ?? noop} />
          ) : view === 'ready' ? (
            blocked ? (
              <DecisionBar primaryLabel={t('runtime.design.gotIt')} onPrimary={onClose ?? noop} />
            ) : (
              <DecisionBar
                leading={releaseUrl ? <FullNotesLink href={releaseUrl} /> : undefined}
                cancelLabel={t('common.later')}
                onCancel={onClose}
                primaryLabel={t('updateReminder.dialog.restart')}
                onPrimary={onInstall ?? noop}
              />
            )
          ) : view === 'failed' ? (
            installBlocked
              ? <DecisionBar primaryLabel={t('runtime.design.gotIt')} onPrimary={onClose ?? noop} />
              : <DecisionBar cancelLabel={t('common.later')} onCancel={onClose} primaryLabel={t('common.retry')} onPrimary={onRetry ?? noop} />
          ) : (
            <DecisionBar
              leading={(
                <WorkbenchButton
                  size="sm"
                  iconTier="corner"
                  className="border-0 bg-transparent px-0 text-nomi-ink-60 hover:bg-transparent hover:text-nomi-ink"
                  onClick={onOpenDownload}
                >
                  {t('updateReminder.dialog.reopenDownload')}
                  <IconExternalLink aria-hidden="true" />
                </WorkbenchButton>
              )}
              primaryLabel={t('runtime.design.gotIt')}
              onPrimary={onClose ?? noop}
            />
          )}
        </footer>
      }
    >
      <div
        className="flex min-h-0 flex-1 flex-col pt-4"
        ref={(element) => {
          const dialog = element?.closest<HTMLElement>('[role="dialog"]') ?? null
          if (typeof dialogRef === 'function') dialogRef(dialog)
          else if (dialogRef) dialogRef.current = dialog
        }}
      >
        {view === 'available' ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <DigestGroups digest={digest} />
            </div>
            <div className="shrink-0">
              <TrustMetaStrip sizeLabel={sizeLabel} />
            </div>
          </>
        ) : null}

        {view === 'downloading' ? (
          <div data-update-progress={percent}>
            <DesignProgress value={percent} size="sm" />
            <p className="m-0 mt-2.5 text-caption text-nomi-ink-60 tabular-nums">
              {t('updateReminder.dialog.progress', { percent })}
            </p>
          </div>
        ) : null}

        {(view === 'ready' && blocked) || (view === 'failed' && installBlocked) ? (
          <div
            className="flex items-start gap-2.5 rounded-nomi-sm border border-nomi-warning-edge bg-nomi-warning-soft px-3 py-2.5 text-body-sm text-nomi-warning-ink"
            data-update-running={runningTasks || 'unknown'}
          >
            <IconAlertTriangle
              size={ICON_TIERS.tool.size}
              stroke={ICON_TIERS.tool.stroke}
              className="mt-0.5 shrink-0 text-workbench-warning"
              aria-hidden="true"
            />
            <p className="m-0 min-w-0 leading-relaxed">
              {runningTasks > 0 ? t('updateReminder.dialog.running', { count: runningTasks }) : t('updateReminder.dialog.runningUnknown')}
            </p>
          </div>
        ) : null}

        {view === 'ready' && !blocked ? (
          <>
            <p className="m-0 text-body-sm text-nomi-ink-80">{t('updateReminder.dialog.installOnQuit')}</p>
            <TrustMetaStrip />
          </>
        ) : null}

        {view === 'failed' && !installBlocked ? (
          <div className="rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft p-3 text-body-sm text-nomi-danger-ink">
            <p className="m-0 flex items-start gap-2">
              <IconAlertTriangle
                size={ICON_TIERS.tool.size}
                stroke={ICON_TIERS.tool.stroke}
                className="mt-0.5 shrink-0 text-workbench-danger"
                aria-hidden="true"
              />
              <span className="min-w-0" data-update-failure={errorReason ?? 'other'}>{t(failureKey(errorStage, errorReason))}</span>
            </p>
            {/* 原文是英文技术串，不当正文：折叠在「技术详情」里，和节点错误卡同一个做法。 */}
            {errorMessage ? (
              <div className="mt-2 pl-6">
                <WorkbenchButton
                  size="sm"
                  iconTier="corner"
                  onClick={() => setShowRaw((value) => !value)}
                  aria-expanded={showRaw}
                  className="h-6 border-0 bg-transparent px-1.5 text-micro text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
                >
                  {showRaw ? <IconChevronDown aria-hidden="true" /> : <IconChevronRight aria-hidden="true" />}
                  {t('generationCommon.error.technicalDetails')}
                </WorkbenchButton>
                {showRaw ? (
                  <pre className="mb-0 mt-1.5 max-h-[88px] select-text overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 p-2 font-nomi-mono text-micro text-nomi-ink-60">{errorMessage}</pre>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {view === 'mac-steps' ? (
          <ol className="m-0 flex list-none flex-col gap-2.5 p-0" data-update-mac-steps="true">
            {macSteps.map((step, index) => (
              <li key={step} className="flex items-center gap-3 text-body-sm text-nomi-ink">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-nomi-ink-05 text-caption font-semibold text-nomi-ink-80 tabular-nums" aria-hidden="true">{index + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </DesignModal>
  )
}

/** 挂在应用根：自己决定显示什么，没被请求时什么都不渲染。 */
export function UpdateDialog(): JSX.Element | null {
  const updater = useUpdater()
  const macStepsShown = useUpdateStore((state) => state.macStepsShown)
  const locale = useUpdateLocale()
  const runningTasks = useRunningTaskCount()
  // 把「画布这边还有几个排队 / 生成中的任务」报给主进程；能不能立刻重启安装由主进程判（这里只负责提示）。
  const reportBusy = getDesktopBridge()?.update?.reportBusy
  React.useEffect(() => { void reportBusy?.(runningTasks)?.catch(() => undefined) }, [reportBusy, runningTasks])
  const dialogRef = React.useRef<HTMLElement | null>(null)
  const view = deriveDialogView({ dialogOpen: updater.dialogOpen, phase: updater.phase, errorStage: updater.errorStage, canAutoInstall: updater.canAutoInstall, macStepsShown })
  const visible = view !== null
  // Esc = 右上角「关闭」（更新提示是可推迟的，不是不可逆动作），让位规则走共用原语。
  useOverlayEscape(dialogRef, visible, updater.closeDialog)
  if (!view || !updater.latestVersion) return null

  return (
    <UpdateDialogCard
      dialogRef={dialogRef}
      view={view}
      version={updater.latestVersion}
      currentVersion={updater.appInfo?.version ?? null}
      digest={dialogDigest(updater.notes, locale)}
      releaseUrl={updater.releaseUrl}
      sizeLabel={formatInstallerSize(updater.sizeBytes)}
      canAutoInstall={updater.canAutoInstall}
      percent={updater.percent}
      runningTasks={runningTasks}
      installBlocked={updater.installBlocked}
      errorMessage={updater.errorMessage}
      errorStage={updater.errorStage}
      errorReason={updater.errorReason}
      onClose={updater.closeDialog}
      onDownload={updater.download}
      onOpenDownload={updater.openDownload}
      onInstall={updater.install}
      onRetry={updater.retry}
    />
  )
}
