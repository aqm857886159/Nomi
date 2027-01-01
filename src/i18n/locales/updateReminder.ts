/**
 * 应用内更新提醒的界面文案（zh-CN / en，D-update 样张，2026-10-08）。
 *
 * 写作纪律：
 * ① 只说真会发生的事。旧文案「完成后再更新 / will wait until it finishes」承诺了没有任何代码在做的等待；
 *    这里改成说清「现在重启会中断」+「退出时会自动装好」。
 * ② 本地数据说明与 Mac 三步是仅有的两处说明文字：一个是用户点更新前唯一担心的事，
 *    一个是未签名 Mac 换版的真实步骤。其余一律不加解释句。
 * ③ 不写钱：更新本身不花钱也不该提钱（check:i18n-no-cost-claims）。
 * 「稍后 / 重试 / 关闭 / 知道了」复用 common.* 与 runtime.design.gotIt，不另起一份。
 */
export const zhUpdateReminder = {
  badge: {
    preview: '{{label}} · {{headline}}',
    available: '新版本 {{version}}',
    downloading: '更新下载中 {{percent}}%',
    ready: '重启以更新',
    failed: '更新没下完 · 重试',
    installFailed: '上次没装上 · 点一下重试',
  },
  dialog: {
    availableTitle: '新版本 {{version}}',
    readyTitle: 'Nomi {{version}} 已就绪',
    downloadingTitle: '正在下载 {{version}}',
    failedTitle: '更新没下完',
    installFailedTitle: '更新没装上',
    failedOffline: '没连上网络。连上后点重试。',
    failedInterrupted: '连接中断了。点重试再下一次。',
    failedOther: '出了点意外，没下完。点重试再来一次。',
    failedInstall: '没有装完。点重试再装一次，Nomi 会关掉大约 {{seconds}} 秒。',
    progress: '已下载 {{percent}}%，下载在后台进行，可以继续做片',
    macTitle: '去官网换上 {{version}}',
    withSize: '{{action}} · {{size}}',
    later: '稍后提醒',
    localData: '本地项目与素材不受影响',
    moreGroups_one: '还有 {{count}} 组改动，点左下角完整说明查看',
    moreGroups_other: '还有 {{count}} 组改动，点左下角完整说明查看',
    fullNotes: '完整说明',
    download: '立即更新',
    goDownload: '去下载新版',
    restart: '立即重启体验 v{{version}}',
    continue: '继续创作',
    restartOrLater: '现在重启，Nomi 会关掉大约 {{seconds}} 秒，装好自己打开。选「稍后」，退出时自动装好。',
    running_one: '还有 {{count}} 个任务在跑，现在重启会中断它。退出 Nomi 时会自动装好。',
    running_other: '还有 {{count}} 个任务在跑，现在重启会中断它们。退出 Nomi 时会自动装好。',
    runningUnknown: '还有任务在跑，现在重启会中断它们。退出 Nomi 时会自动装好。',
    reopenDownload: '下载页',
    macSteps: {
      open: '下载完成后，打开 .dmg 文件',
      replace: '退出 Nomi，把新版拖到「应用程序」，选择替换',
      relaunch: '重新打开 Nomi，项目都在',
    },
  },
  hotfix: {
    label: '{{version}} 修复',
    view: '看看',
  },
  showcase: {
    version: 'v{{version}}',
    range: 'v{{from}} → v{{version}}',
    title: '版本亮点',
    start: '开始创作',
    improvements: '更多改进与修复',
    play: '播放演示',
    pause: '暂停演示',
    previous: '上一个预览',
    next: '下一个预览',
    zoom: '放大查看「{{title}}」',
    unavailable: '预览暂时无法加载',
    chooseProject: '选择项目',
    empty: '打开完整说明，查看这一版的变化。',
  },
  updated: {
    title: '已更新到 {{version}}',
    titleRange: '从 {{from}} 更新到 {{to}}',
    telemetryFixesTitle: '靠你开着的数据反馈修好的',
    telemetrySettingsHint: '数据反馈可在 设置 › 通用 › 隐私与诊断 关闭',
  },
  about: {
    view: '查看',
  },
}

export const enUpdateReminder: typeof zhUpdateReminder = {
  badge: {
    preview: '{{label}} · {{headline}}',
    available: 'Update {{version}}',
    downloading: 'Downloading update {{percent}}%',
    ready: 'Restart to update',
    failed: 'Update incomplete · Retry',
    installFailed: 'Last install failed · Click to retry',
  },
  dialog: {
    availableTitle: 'Nomi {{version}} is available',
    readyTitle: 'Nomi {{version}} is ready',
    downloadingTitle: 'Downloading {{version}}',
    failedTitle: 'The update did not finish downloading',
    installFailedTitle: 'The update could not be installed',
    failedOffline: 'Nomi could not reach the network. Retry once you are back online.',
    failedInterrupted: 'The connection was interrupted. Retry to download again.',
    failedOther: 'Something unexpected stopped the download. Retry to start it again.',
    failedInstall: 'The installer did not finish. Retry to install again. Nomi closes for about {{seconds}} seconds.',
    progress: '{{percent}}% downloaded. It continues in the background, so keep working',
    macTitle: 'Get {{version}} from the website',
    withSize: '{{action}} · {{size}}',
    later: 'Remind me later',
    localData: 'Your local projects and media stay intact',
    moreGroups_one: '{{count}} more section — see full release notes below',
    moreGroups_other: '{{count}} more sections — see full release notes below',
    fullNotes: 'Full release notes',
    download: 'Update now',
    goDownload: 'Download new version',
    restart: 'Restart to try v{{version}}',
    continue: 'Keep creating',
    restartOrLater: 'If you restart now, Nomi closes for about {{seconds}} seconds, then opens again by itself. If you choose Later, it installs when you quit.',
    running_one: '{{count}} task is still running. Restarting now would interrupt it. The update installs automatically when you quit Nomi.',
    running_other: '{{count}} tasks are still running. Restarting now would interrupt them. The update installs automatically when you quit Nomi.',
    runningUnknown: 'Tasks are still running. Restarting now would interrupt them. The update installs automatically when you quit Nomi.',
    reopenDownload: 'Download page',
    macSteps: {
      open: 'When the download finishes, open the .dmg file',
      replace: 'Quit Nomi, drag the new version into Applications, and choose Replace',
      relaunch: 'Open Nomi again. Your projects are all there',
    },
  },
  hotfix: {
    label: '{{version}} fix',
    view: 'View',
  },
  showcase: {
    version: 'v{{version}}',
    range: 'v{{from}} → v{{version}}',
    title: 'What’s New',
    start: 'Start creating',
    improvements: 'More improvements & fixes',
    play: 'Play demo',
    pause: 'Pause demo',
    previous: 'Previous preview',
    next: 'Next preview',
    zoom: 'Enlarge “{{title}}”',
    unavailable: 'Preview unavailable',
    chooseProject: 'Choose project',
    empty: 'Open the full release notes to see what changed.',
  },
  updated: {
    title: 'Updated to {{version}}',
    titleRange: 'Updated from {{from}} to {{to}}',
    telemetryFixesTitle: 'Fixed thanks to your usage data',
    telemetrySettingsHint: 'Usage data can be turned off in Settings › General › Privacy & diagnostics',
  },
  about: {
    view: 'View',
  },
}
