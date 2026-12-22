import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { resolveUnavailableModelChip } from './retiredModelChip'

const retiredSelection = {
  selectedOption: null, vendorKey: 'apimart', modelKey: 'gemini-2.5-flash-image-preview', candidateCount: 1,
}

describe('resolveUnavailableModelChip', () => {
  it.each([0, 1])('候选数为 %i 时，下架表的原名优先于已存名称', (candidateCount) => {
    expect(resolveUnavailableModelChip({ ...retiredSelection, catalogLabel: 'old label', candidateCount }))
      .toEqual({ label: 'Nano Banana', retired: true })
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelKey: 'suno-sounds-v5.5', candidateCount }))
      .toEqual({ label: 'Suno Sounds V5.5', retired: true })
  })

  it('下架表的旧变体没有登记名称时仍保留下架身份', () => {
    const modelKey = 'doubao-seedance-2.0-fast'
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelKey })).toEqual({ label: modelKey, retired: true })
  })

  it('有选中项、自动模型或没有模型键时沿用正常模型格', () => {
    const selectedOption = { value: 'x', label: 'X', vendor: 'apimart', modelKey: retiredSelection.modelKey } as ModelOption
    expect(resolveUnavailableModelChip({ ...retiredSelection, selectedOption })).toBeUndefined()
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelAuto: true, candidateCount: 0 })).toBeUndefined()
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelKey: '', candidateCount: 0 })).toBeUndefined()
  })

  it('仍有候选且没登记的 key / 同 key 换一家 → 原样', () => {
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelKey: 'some-unknown-model' })).toBeUndefined()
    expect(resolveUnavailableModelChip({ ...retiredSelection, vendorKey: 'someone-else' })).toBeUndefined()
  })

  it('目录认得（没接供应商的内置行）→ 显示目录名，候选空不空都一样；目录不认得且空候选才退回 id', () => {
    const saved = { ...retiredSelection, modelKey: 'seedream-4-0' }
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 0, catalogLabel: 'Seedream 4.0' })).toEqual({ label: 'Seedream 4.0', retired: false })
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 3, catalogLabel: 'Seedream 4.0' })).toEqual({ label: 'Seedream 4.0', retired: false })
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 0 })).toEqual({ label: 'seedream-4-0', retired: false })
  })
})
