import i18n from '../../../i18n'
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

  it('没登记下架的那一行也不装作没选过：记着供应商就显示记着的模型（不算下架）', () => {
    expect(resolveUnavailableModelChip({ ...retiredSelection, modelKey: 'some-unknown-model' })).toEqual({ label: i18n.t('generationCommon.parameters.originalModel'), retired: false })
    expect(resolveUnavailableModelChip({ ...retiredSelection, vendorKey: 'someone-else' })).toEqual({ label: i18n.t('generationCommon.parameters.originalModel'), retired: false })
    expect(resolveUnavailableModelChip({ ...retiredSelection, vendorKey: '', modelKey: 'some-unknown-model' })).toBeUndefined()
  })

  it('目录认得（没接供应商的内置行）→ 显示目录名，候选空不空都一样；目录不认得就用存下的名字，再没有写「原来的模型」，不露 id', () => {
    const saved = { ...retiredSelection, modelKey: 'seedream-4-0' }
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 0, catalogLabel: 'Seedream 4.0' })).toEqual({ label: 'Seedream 4.0', retired: false })
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 3, catalogLabel: 'Seedream 4.0' })).toEqual({ label: 'Seedream 4.0', retired: false })
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 0 })).toEqual({ label: i18n.t('generationCommon.parameters.originalModel'), retired: false })
    expect(resolveUnavailableModelChip({ ...saved, candidateCount: 0, storedName: 'Seedream 4.0' })).toEqual({ label: 'Seedream 4.0', retired: false })
  })
})
