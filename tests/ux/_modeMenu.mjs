// 视频节点底栏的方式格（2026-11-12 起「生成方式」只住这里，参数面板里那一段删了）。
// 走查要读方式、切方式都从这里拿，名字按词典键取（不手抄「全能参考」这类文案），中英都能用。
//
//   import { modeName, readModeCell, openModeMenu, pickMode, closeModeMenu } from './_modeMenu.mjs'
//   await pickMode(win, composer, 'zh', 'firstLast')        // 打开方式格 → 点「首尾帧」那一行
//   const rows = await openModeMenu(win, composer, 'zh')    // [{ name, description, disabled, checked, icon }]
//   await closeModeMenu(win)
//   await readModeCell(composer, 'zh')                      // 方式格上的字；只有一种方式（不显示方式格）时 null
//
// kind：'text'（文生视频）| 'image'（图生视频）| 'firstLast'（首尾帧）| 'reference'（全能参考）。
// 档案自带的方式名归不进这四类的行，按档案原名显示——用 pickModeByName。
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'

export const MODE_KINDS = ['text', 'image', 'firstLast', 'reference']

/** locale：'zh' / 'zh-CN' / 'en'（词典按 zh-CN / en 存）。 */
const dict = (locale) => (locale === 'zh' ? 'zh-CN' : locale)

/** 方式的名字（按词典键取）。 */
export const modeName = (locale, kind) => uiText(dict(locale), `generationCommon.modeMenu.name.${kind}`)

/** 方式格的无障碍名 = 菜单小标题「生成方式」/ "Generation mode"。 */
export const modeCellLabel = (locale) => uiText(dict(locale), 'generationCommon.modeMenu.heading')

/** composer：节点生成框（`.generation-canvas-v2-node__composer` 或含它的 locator）。 */
export const modeCell = (composer, locale) => composer.locator(`[data-node-composer-footer] button[aria-label="${modeCellLabel(locale)}"]`).first()

/** 方式格上显示的方式名；方式格不在（模型只有一种方式 / 图片节点）时 null。 */
export async function readModeCell(composer, locale) {
  const cell = modeCell(composer, locale)
  if (!(await cell.count())) return null
  const label = (await cell.getAttribute('aria-description'))?.trim()
  if (label) return label
  return ((await cell.textContent()) ?? '').trim()
}

const ANY_DROPDOWN = '[data-nomi-select-dropdown]'

async function openModeDropdown(win, composer, locale) {
  const cell = modeCell(composer, locale)
  await bringButtonIntoReach(win, cell, '底栏方式格')
  await clickOrFail(cell, '底栏方式格')
  await expect(cell, '底栏方式格点击后未展开菜单').toHaveAttribute('aria-controls', /.+/)
  const listId = await cell.getAttribute('aria-controls')
  if (!listId) throw new Error('底栏方式格展开后缺少 aria-controls')
  const listbox = win.locator(`[id="${listId}"]`)
  const dropdown = win.locator(ANY_DROPDOWN).filter({ has: listbox }).first()
  await expect(dropdown, '方式菜单弹出层未出现').toBeVisible()
  await expect(listbox.locator('[role="option"]:visible').first(), '方式菜单选项未出现').toBeVisible()
  return { listId, dropdown, listbox }
}

function readModeRows(win, listId) {
  return win.evaluate((id) => {
    const root = document.getElementById(id)
    if (!root) return []
    return [...root.querySelectorAll('[role="option"]')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => {
        const check = el.querySelector('svg.tabler-icon-check')?.closest('span')
        return {
          name: el.querySelector('[data-nomi-select-option-label]')?.textContent?.trim() ?? '',
          description: el.querySelector('[data-nomi-select-option-description]')?.textContent?.trim() ?? '',
          disabled: el.hasAttribute('data-combobox-disabled') || el.getAttribute('aria-disabled') === 'true',
          checked: Boolean(check) && !check.classList.contains('invisible'),
          icon: Boolean(el.querySelector('svg.tabler-icon:not(.tabler-icon-check)')),
        }
      })
  }, listId)
}

/** 打开方式格，返回菜单每一行（只读这次点开的那份下拉）。打不开就红。 */
export async function openModeMenu(win, composer, locale) {
  const { listId } = await openModeDropdown(win, composer, locale)
  return readModeRows(win, listId)
}

export async function closeModeMenu(win) {
  const dropdowns = win.locator(`${ANY_DROPDOWN}:visible`)
  const heading = dropdowns.locator('[data-nomi-select-heading]:visible')
  const modeHeading = heading.and(win.getByText(modeCellLabel('zh'), { exact: true }).or(
    win.getByText(modeCellLabel('en'), { exact: true }),
  ))
  const provenBy = await proveProbe(modeHeading, '关闭前方式菜单标题可见')
  await win.keyboard.press('Escape')
  await expectAbsent(dropdowns, { provenBy, message: '按 Escape 后下拉菜单未收起' })
}

/** 打开方式格并点名字正好是 label 的那一行（置灰的行点不动 → 红）。返回点之前读到的全部行。 */
export async function pickModeByName(win, composer, locale, label) {
  const { listId, dropdown, listbox } = await openModeDropdown(win, composer, locale)
  const rows = await readModeRows(win, listId)
  const row = rows.find((candidate) => candidate.name === label)
  if (!row) throw new Error(`方式菜单里没有「${label}」：${JSON.stringify(rows.map((r) => r.name))}`)
  if (row.disabled) throw new Error(`方式菜单里「${label}」是置灰的：${row.description}`)
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const option = listbox.locator('[role="option"]:visible').filter({ has: win.locator('[data-nomi-select-option-label]', { hasText: new RegExp(`^${escaped}$`) }) }).first()
  await clickOrFail(option, `方式菜单「${label}」`)
  await expect(dropdown, `点完方式菜单「${label}」后弹出层未收起`).toBeHidden()
  return rows
}

/** 按四类之一切方式（名字按词典键取）。 */
export const pickMode = (win, composer, locale, kind) => pickModeByName(win, composer, locale, modeName(locale, kind))
