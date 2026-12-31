import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import { isReferenceImageSlot, takesFramesOnly } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'

/**
 * 参考列的**格模型**（合同 v6 §4.1/§4.2，用户逐字拍板的两条硬规则）：
 *
 *   ① **一个槽一个格，不是一张图一个格**——首帧/尾帧/图片/视频/音频各一格；
 *      能放多张的槽画成叠放格 + 计数角标，点开是浮层网格。
 *   ② 参考列固定单行、最多三格、永不换行（列宽由 `REFERENCE_COLUMN_WIDTH` 从固定盒 derive）。
 *
 * v5 是"一张图一个格"（逐张渲染 tile），Seedance 全能参考那种 30 图槽会把行高撑爆。
 * 改成"槽是格的单位"之后，一个 image_ref 槽不管装 1 张还是 30 张，在参考列里永远只占一个格，
 * 行高因此稳定——这正是表格"批量扫视"能力的前提。
 *
 * 这一层是**纯 derive**：只画当前 mode 声明的槽（换 mode 整列重画，不留上一个 mode 的残留），
 * 必填只看 `min`（`ArchetypeReferenceSlot` 上没有 required 字段，别凭空发明），
 * `max` 缺省 = 供应商没公布上限 → 角标只显 N 不显分母（不能编造一个假上限）。
 */

/**
 * 模式的人话名字：**和这一行模式下拉显示的是同一个名字**（模型自己的叫法 vendorTerm，经 translateModelDisplayText
 * 带上中英两份），缺了才退回 id。凡是要在句子里提到「这一行的模式」，都从这里取，不许自己拼 id 或直接拼档案里的中文。
 */
export function modeDisplayLabel(mode: ArchetypeMode): string {
  return translateModelDisplayText(mode.vendorTerm.trim()) || mode.id
}

/**
 * 同一档案里另一个**吃参考**的模式。优先挑能挂首帧的那个——「切过去能干什么」
 * 要具体到槽，一句「换个模式」等于没说。
 */
export function referenceCapableSibling(
  mode: ArchetypeMode,
  archetype: ModelArchetype | null | undefined,
): { modeLabel: string; slotLabel: string } | undefined {
  // 现在的方式有画面格：放不下的参考要靠带真参考图格的方式，换到另一种首帧 / 首尾帧还是放不下。
  const framed = takesFramesOnly(mode.slots) || mode.slots.some((slot) => slot.kind === 'first_frame' || slot.kind === 'last_frame')
  const candidates = (archetype?.modes ?? []).filter((entry) => entry.id !== mode.id && entry.slots.length > 0
    && (!framed || entry.slots.some(isReferenceImageSlot)))
  const preferred = candidates.find((entry) => entry.slots.some((slot) => slot.kind === 'first_frame')) ?? candidates[0]
  if (!preferred) return undefined
  const slot = preferred.slots.find((entry) => entry.kind === 'first_frame') ?? preferred.slots[0]
  if (!slot) return undefined
  return { modeLabel: modeDisplayLabel(preferred), slotLabel: translateModelDisplayText(slot.label) }
}

