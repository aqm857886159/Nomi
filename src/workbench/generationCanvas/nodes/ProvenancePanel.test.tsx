// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import ProvenancePanel from './ProvenancePanel'

function makeNode(overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'image',
    title: 'Harbour',
    prompt: 'harbour sunset',
    position: { x: 0, y: 0 },
    status: 'success',
    categoryId: 'shots',
    references: [],
    runs: [],
    result: {
      type: 'image',
      url: 'https://example.com/out.png',
      provenance: {
        provider: 'apimart',
        modelKey: 'test-image-model',
        timestamp: 1700000000000,
        prompt: 'harbour sunset',
        seed: 42,
        params: { aspectRatio: '16:9' },
      },
    },
    ...overrides,
  } as GenerationCanvasNode
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function mountInTransformedStage(ui: React.ReactElement) {
  act(() => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <MantineProvider>
          <div
            data-testid="transformed-stage"
            style={{ transform: 'translate(120px, 80px) scale(0.5)' }}
          >
            {ui}
          </div>
        </MantineProvider>
      </I18nextProvider>,
    )
  })
}

describe('ProvenancePanel', () => {
  it('portals dialog outside CSS-transformed canvas ancestor so it is not clipped to node bounds', () => {
    const onClose = vi.fn()
    mountInTransformedStage(<ProvenancePanel node={makeNode()} open={true} onClose={onClose} />)

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
    const transformedStage = document.body.querySelector<HTMLElement>('[data-testid="transformed-stage"]')
    expect(dialog).not.toBeNull()
    expect(transformedStage).not.toBeNull()
    expect(transformedStage!.contains(dialog)).toBe(false)
    expect(dialog!.textContent).toContain('apimart')
    expect(dialog!.textContent).toContain('test-image-model')
    expect(dialog!.textContent).toContain('42')
  })

  it('closes on Escape keydown', () => {
    const onClose = vi.fn()
    mountInTransformedStage(
      <ProvenancePanel node={makeNode({ result: undefined })} open={true} onClose={onClose} />,
    )

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    act(() => {
      dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalled()
  })
})
