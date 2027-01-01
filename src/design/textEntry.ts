/**
 * 「这一下键是不是打给文字的」与「输入法是不是还在组字」的唯一判定。
 * 各处不要再自己拼输入框选择器、读 isComposing / 229（eslint 的 text-entry-owner 规则拦着）。
 */

/** 表单控件和可编辑文字。要再加按钮、菜单之类，在调用处另写自己的那几项。 */
export const FORM_CONTROL_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

const NON_TEXT_INPUT_TYPES = new Set(['range', 'color', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image'])

/** 键落在任何表单控件上（含滑杆、勾选框）：时间轴、撤销这类会抢走控件按键的快捷键让开。 */
export function isShortcutTextTarget(target: EventTarget | null | undefined): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && Boolean(target.closest(FORM_CONTROL_SELECTOR))
}

/** 键是打给文字的：滑杆、勾选框、颜色钮这些不打字的控件不算。 */
export function isTextEntryTarget(target: EventTarget | null | undefined): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false
  const control = target.closest(FORM_CONTROL_SELECTOR)
  return Boolean(control) && !(control instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES.has(control.type.toLowerCase()))
}

type ComposingSource = { isComposing?: boolean; keyCode?: number }

/** 原生事件和 React 合成事件都能问。组字中的回车、Esc 是在跟输入法说话。 */
export function isImeComposing(event: ComposingSource & { nativeEvent?: ComposingSource }): boolean {
  const native = event.nativeEvent ?? event
  return Boolean(native.isComposing) || native.keyCode === 229 || event.keyCode === 229
}

/** 文字框的两个结束键：回车提交、Esc 取消；组字中的那一下两个都不算。 */
export function textEntryKey(event: ComposingSource & { key: string; nativeEvent?: ComposingSource }): 'submit' | 'cancel' | null {
  if (isImeComposing(event)) return null
  return event.key === 'Enter' ? 'submit' : event.key === 'Escape' ? 'cancel' : null
}
