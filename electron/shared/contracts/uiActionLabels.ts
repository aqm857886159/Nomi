// 创作者可见按钮文案的唯一共享真源（零 Electron / Node 依赖，渲染层词典与主进程助手回执共用）：
// 界面按钮改名时，助手回执里引用的按钮名同步变化，结构上杜绝「界面叫放入画布、助手说成放到画布上」的漂移。
export type UiActionLocale = 'zh-CN' | 'en'

export const UI_ACTION_LABELS = Object.freeze({
  placeOnCanvas: Object.freeze({ 'zh-CN': '放入画布', en: 'Place on canvas' }),
  viewOnCanvas: Object.freeze({ 'zh-CN': '查看画布', en: 'View canvas' }),
  regionEditSend: Object.freeze({ 'zh-CN': '改这一块', en: 'Edit this area' }),
  directorProduce: Object.freeze({ 'zh-CN': '出成片', en: 'Produce' }),
  directorPreviewRerender: Object.freeze({ 'zh-CN': '重渲预演', en: 'Re-render preview' }),
  directorPreviewRetry: Object.freeze({ 'zh-CN': '重试预演', en: 'Retry preview' }),
} as const)

export type UiActionKey = keyof typeof UI_ACTION_LABELS

export function uiActionLabel(key: UiActionKey, locale: UiActionLocale): string {
  return UI_ACTION_LABELS[key][locale]
}
