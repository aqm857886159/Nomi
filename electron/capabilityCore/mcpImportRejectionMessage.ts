import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { formatMediaBytes, type MediaImportRejection } from '../shared/contracts/mediaImportPolicy'

/**
 * 准入拒绝 → 给模型的一句人话（主进程侧，不走渲染层 i18n）。
 *
 * 和渲染层的 `mediaImportRejectionMessage` 是同一个可辨识联合的两个消费者（派生，不是并行版）：
 * 渲染层给用户看、要过 i18n；这条给模型看、必须带数字。每一支都说清「多大 / 上限多少 / 为什么」
 * ——只说「过大」等于让模型原地重试同一个文件。
 */
export function mcpImportRejectionMessage(fileName: string, rejection: MediaImportRejection): string {
  const name = sanitizeCapabilityErrorText(fileName) || '未命名文件'
  switch (rejection.reason) {
    case 'unsupported-kind':
      return `${name}：这个入口不收这种文件（认出的种类：${rejection.kind ?? '认不出'}；收的是 ${rejection.accepted.join('/')}${rejection.narrowedBecause ? `，因为${rejection.narrowedBecause}` : ''}）。请改选支持的文件类型。`
    case 'no-disk-space':
      if (rejection.waitingForImports) return name + ' 未入库，请等同一磁盘上的其它素材导入完成再试。'
      if (rejection.fileBytes === undefined || rejection.freeBytes === undefined || rejection.neededBytes === undefined) {
        return name + ' 未入库，项目所在磁盘空间不足。请先腾出空间。'
      }
      return `${name}：磁盘放不下（文件 ${formatMediaBytes(rejection.fileBytes)}，可用 ${formatMediaBytes(rejection.freeBytes)}，这次导入需要 ${formatMediaBytes(rejection.neededBytes)}）。请先释放磁盘空间。`
    case 'decode-failed':
      return name + ' 无法打开，请换一个文件，或从原件重新导出。'
    case 'over-hard-cap':
      return `${name}：超过这个入口的上限（文件 ${formatMediaBytes(rejection.fileBytes)}，上限 ${formatMediaBytes(rejection.capBytes)}${rejection.because ? `，${rejection.because}` : ''}）。请压缩文件后再导入。`
    case 'unreadable-photo':
      return `${name}：这张照片打不开，文件可能已经损坏。请换一张，或让用户重新导出后再试。`
  }
}
