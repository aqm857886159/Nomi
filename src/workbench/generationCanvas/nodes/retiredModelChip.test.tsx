// 画布节点 / 分镜行模型格的「原名 + 已下线」取值（2026-12-06 用户拍板 RetiredModels 板）。
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { useRetiredModelChip } from './retiredModelChip'

function chipOf(option: ModelOption | null, vendorKey: string, modelKey: string): { label: string } | undefined {
  let out: { label: string } | undefined
  function Probe(): null { out = useRetiredModelChip(option, vendorKey, modelKey); return null }
  renderToStaticMarkup(React.createElement(Probe))
  return out
}

describe('useRetiredModelChip', () => {
  it('正例：目录里找不到、下架表登记过 → 下架表的原名', () => {
    expect(chipOf(null, 'apimart', 'gemini-2.5-flash-image-preview')).toEqual({ label: 'Nano Banana' })
    expect(chipOf(null, 'apimart', 'suno-sounds-v5.5')?.label).toBe('Suno Sounds V5.5')
  })

  it('反例：目录里还找得到这一行 → 原样（不印已下线）', () => {
    const live = { value: 'x', label: 'X', vendor: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' } as ModelOption
    expect(chipOf(live, 'apimart', 'gemini-2.5-flash-image-preview')).toBeUndefined()
  })

  it('反例：没登记的 key / 同 key 换一家 → 原样', () => {
    expect(chipOf(null, 'apimart', 'some-unknown-model')).toBeUndefined()
    expect(chipOf(null, 'someone-else', 'gemini-2.5-flash-image-preview')).toBeUndefined()
  })
})
