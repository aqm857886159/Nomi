import type { TranslationKey } from '../../i18n/translationKey'
import i18n from '../../i18n'

/**
 * 要桌面端（主进程、模型、密钥、本机文件）才能做的按钮：演示里点了不能悄悄没反应。在捕获阶段先接住，弹应用自己的
 * 确认框说清楚，并给出下载入口（外层页面收到消息后走它自己的下载按钮）。按界面名字认，名字来自同一份词典。
 * 清单由走查（scratch sweep：逐个点舞台上每个按钮，记下没反应的）得出；新增「没反应」的按钮先进这里。
 */
type DesktopOnlyWhy = 'spend' | 'local' | 'elsewhere'
const DESKTOP_ONLY: Array<{ by: 'aria' | 'text'; key: TranslationKey; why: DesktopOnlyWhy } | { by: 'selector'; selector: string; why: DesktopOnlyWhy }> = [
  { by: 'aria', key: 'generationCommon.composer.generateAsset', why: 'spend' },
  { by: 'aria', key: 'generationCommon.composer.regenerate', why: 'spend' },
  { by: 'text', key: 'generationList.generateAll', why: 'spend' },
  { by: 'aria', key: 'generationList.generateAll', why: 'spend' },
  { by: 'aria', key: 'generationCommon.translator.aria', why: 'local' },
  { by: 'aria', key: 'generationCommon.optimizer.aria', why: 'local' },
  { by: 'aria', key: 'generationCommon.imageToolbar.removeBackground', why: 'local' },
  { by: 'aria', key: 'generationCommon.clipNode.export', why: 'local' },
  { by: 'aria', key: 'canvas.importFileAction', why: 'local' },
  { by: 'text', key: 'canvas.importFileAction', why: 'local' },
  { by: 'text', key: 'canvas.importFile', why: 'local' },
  // 列表「新建」菜单里的导入：文字后面跟着说明（图 · 视频 · 音频），按它自己的意图标记认。
  { by: 'selector', selector: '[data-add-intent="import-file"]', why: 'local' },
  // 列表分组「更多操作 → 打开方案」：去分镜方案页，演示里只有生成页这一面。
  { by: 'text', key: 'generationList.openPlan', why: 'elsewhere' },
]
export function desktopOnlyAction(target: EventTarget | null): { why: DesktopOnlyWhy } | null {
  const button = target instanceof Element ? target.closest('button,[role=menuitem]') : null
  if (!button) return null
  const aria = button.getAttribute('aria-label')
  const text = button.textContent?.trim()
  return DESKTOP_ONLY.find((item) => (item.by === 'selector' ? button.matches(item.selector) : i18n.t(item.key) === (item.by === 'aria' ? aria : text))) ?? null
}
