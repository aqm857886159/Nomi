// @vitest-environment jsdom
// 编辑框里「对白」那一行：写的是原话、能改，改完谁说的还在；没存过这一格的节点（老项目）没有这一行。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { NodeDialogueLine } from './NodeDialogueLine'

let host: HTMLDivElement
let root: Root

const node = (meta: Record<string, unknown>, kind = 'video') => ({
  id: 'n1', kind, title: '', prompt: '雨夜', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle',
  meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', ...meta },
} as unknown as GenerationCanvasNode)

async function show(value: GenerationCanvasNode): Promise<HTMLTextAreaElement | null> {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [value], edges: [], groups: [] }, 'p1')
  await act(async () => root.render(<MantineProvider env="test"><NodeDialogueLine node={value} graph={{ nodes: [value], edges: [] }} readOnly={false} onBlur={() => undefined} /></MantineProvider>))
  return host.querySelector('textarea')
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('写原话，改完存回去谁说的还在', async () => {
  const input = (await show(node({ dialogue: '阿泽：走。' })))!
  expect(input.value).toBe('走。')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '别走。')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(useGenerationCanvasStore.getState().nodes[0]!.meta).toMatchObject({ dialogue: '阿泽：别走。', modelKey: 'doubao-seedance-2.0' })
})

it('声音关着写明不会念；没存过对白的节点、图片节点没有这一行', async () => {
  await show(node({ dialogue: '阿泽：走。', generate_audio: false }))
  expect(host.querySelector('[data-node-dialogue-silent]')).not.toBeNull()
  expect(await show(node({}))).toBeNull()
  expect(await show(node({ dialogue: '阿泽：走。' }, 'image'))).toBeNull()
})
