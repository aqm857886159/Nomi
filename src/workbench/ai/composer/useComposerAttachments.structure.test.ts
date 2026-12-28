// @vitest-environment jsdom
import { HeadlessMantineProvider } from '@mantine/core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { acceptAttrForSurface } from '../../../../electron/shared/contracts/mediaImportPolicy'
import { AssetFileButton } from '../../assets/AssetReferenceButton'

describe('resident composer attachment input contract', () => {
  it('keeps the picker filters aligned with every advertised attachment family', () => {
    const button = createElement(AssetFileButton, {
      attachment: true, onFiles: () => undefined,
      children: (open) => createElement('button', { onClick: open }),
    })
    const html = renderToStaticMarkup(createElement(HeadlessMantineProvider, { children: button }))
    const input = new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input.multiple).toBe(true)
    expect(input.accept).toBe(acceptAttrForSurface('agent-composer'))
    const filters = input.accept.split(',')
    expect(filters).not.toContain('.doc')
    expect(filters).not.toContain('.glb')
    for (const token of ['image/*', 'video/*', 'audio/*', '.pdf', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.md', '.markdown']) {
      expect(filters).toContain(token)
    }
  })
})
