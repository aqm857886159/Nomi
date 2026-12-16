import type { JSX } from 'react'
import { IconCards, IconPhotoVideo, IconStack2, IconTypography } from '@tabler/icons-react'
import type { NomiSelectOption } from '../../../../design'
import { MODE_GLYPH_SIZE } from '../composerBarYield'
import { modeRowName, renderModeMenuText, type ModeDisplayKind, type ModeMenuRow } from './modeMenuModel'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** 方式的图标（§6 登记）：文生视频 / 图生视频 / 首尾帧 / 全能参考。 */
function modeGlyph(kind: Exclude<ModeDisplayKind, 'other'>): JSX.Element {
  const Icon = kind === 'text' ? IconTypography : kind === 'image' ? IconPhotoVideo : kind === 'firstLast' ? IconCards : IconStack2
  return <Icon size={MODE_GLYPH_SIZE} stroke={1.6} aria-hidden />
}

/**
 * 图片方式（文生图 / 改图）的下拉行：没有输入槽的是「文」类、要给图的是「图」类，图标取上面同一份登记，
 * 名字仍是档案自己的叫法（`vendorTerm`）。图标只属于收起态（`collapsedGlyph`）：底栏挤的时候方式格才能和视频方式一样只剩图标
 * （composerBarYield ③），不必拿模型名去换位置（2026-12-11 起 GPT Image 2.6 多出「高级设置」钮，名字被省略）；宽的时候触发器只有字，
 * 与没有图标时逐像素相同（下拉里的行也只有字）。
 */
export function imageModeOptions(choices: readonly { id: string; vendorTerm: string; needsImage: boolean }[]): NomiSelectOption[] {
  return choices.map((choice) => ({ value: choice.id, label: choice.vendorTerm, collapsedGlyph: modeGlyph(choice.needsImage ? 'image' : 'text') }))
}

/** 底栏方式格的下拉行：名字、一句说明、置灰、图标（归不了类的行不配图标）。 */
export function modeMenuOptions(t: Translate, rows: readonly ModeMenuRow[]): NomiSelectOption[] {
  return rows.map((row) => ({
    value: row.id,
    label: modeRowName(t, row),
    description: renderModeMenuText(t, row.description),
    disabled: row.disabled,
    ...(row.kind === 'other' ? {} : { glyph: modeGlyph(row.kind) }),
  }))
}
