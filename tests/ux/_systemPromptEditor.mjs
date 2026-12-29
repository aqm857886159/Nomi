// 系统提示词编辑器的真人路径（2026-12-27 从 Agent 面板的权限菜单搬到设置）：
//   点「设置」→ 左边「自动化与权限」→ 「系统提示词」那一行 → 这一页就是编辑器。
// 走查一律走这条路，不派事件、不灌状态（tests-must-drive-ui-like-a-human）。
import { clickOrFail, expectVisible } from './_assert.mjs'

export const SYSTEM_PROMPT_EDITOR = '[data-system-prompt-editor]'

export async function openSystemPromptEditor(win, { timeout = 10_000 } = {}) {
  await clickOrFail(win.getByRole('button', { name: /^(设置|Settings)$/ }).first(), '设置', { timeout })
  await clickOrFail(win.locator('[data-settings-tab-id="automation"]'), '设置里的「自动化与权限」', { timeout })
  await clickOrFail(win.locator('[data-settings-action="edit-system-prompt"]'), '「系统提示词」那一行', { timeout })
  const editor = win.locator(SYSTEM_PROMPT_EDITOR).first()
  await expectVisible(editor, '点了「系统提示词」但编辑器没出现', timeout)
  return editor
}
