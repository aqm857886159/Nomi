import { expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { pickedModelName } from '../../generationCanvas/spend/nodeMadeWith'

const seedance = { value: 'doubao-seedance-2.0', label: 'Seedance 2.0', modelKey: 'doubao-seedance-2.0', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'seedance-2-apimart' } } as unknown as ModelOption

// 2026-12-27 走查看到的：节点上选的是 Seedance 2.0 Mini，付费卡写「Seedance 2.0 · 720p」，他以为要按标准档花钱。
it('选的是哪一档就写到哪一档；没点过档位的写它真会用的那一档', () => {
  const chose = (variantId: string) => pickedModelName([seedance], seedance, { archetype: { id: 'seedance-2-apimart', modeId: 'omni', variantId } })
  expect([chose('mini'), chose('fast'), chose('standard'), pickedModelName([seedance], seedance, {})])
    .toEqual(['Seedance 2.0 Mini', 'Seedance 2.0 Fast', 'Seedance 2.0', 'Seedance 2.0 Fast'])
})
