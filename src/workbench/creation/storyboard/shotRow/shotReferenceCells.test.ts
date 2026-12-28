import { describe, expect, it } from 'vitest'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { modeDisplayLabel } from './shotReferenceCells'

const modeOf = (slots: ArchetypeMode['slots']): ArchetypeMode => ({
  id: 'm', intent: 'character', vendorTerm: 'x', hint: '', slots, params: [], promptRequired: true,
})

describe('句子里提到模式 / 槽：名字和模式下拉显示的是同一个（不拼 id、不直接拼档案里的中文）', () => {
  const t2i: ArchetypeMode = { ...modeOf([]), id: 't2i', vendorTerm: '文生图' }

  it('中文界面：用档案里的叫法，不是 t2i', async () => {
    expect(modeDisplayLabel(t2i)).toBe('文生图')
  })

})
