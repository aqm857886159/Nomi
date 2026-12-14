// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { zhGenerationCommon } from '../../src/i18n/locales/generationCommon'
import { clickTarget } from './uiDriverLocators.mjs'

const label = zhGenerationCommon.error.technicalDetails
const hint = zhGenerationCommon.observability.error.unknown.detailHint

describe('driver click targets', () => {
  async function resolve(spec, markup) {
    document.body.innerHTML = `<p>${hint}</p>` + markup
    const first = { element: document.querySelector('p'), waitFor: vi.fn() }
    const page = {
      locator(selector) {
        const elements = Array.from(document.querySelectorAll(selector.replace(':visible', ''))).filter(el => !el.hidden)
        return {
          filter({ hasText }) {
            const matches = elements.filter(el => hasText.test(el.textContent))
            return { first: () => ({ element: matches[0], isVisible: () => Boolean(matches.length) }) }
          },
        }
      },
    }
    const target = await clickTarget(page, spec, first, 700)
    if (spec === label || spec.startsWith('text:')) expect(first.waitFor).toHaveBeenCalledWith({ state: 'visible', timeout: 700 })
    return target.element
  }
  it.each([label, `text:${label}`])('prefers the exact visible button over the hint and substring for %s', async spec => {
    const el = await resolve(spec, `<a>查看${label}</a><button hidden>${label}</button><button> ${label} </button>`)
    expect(el.tagName).toBe('BUTTON')
    expect(el.hidden).toBe(false)
  })
  it('falls through to a substring control, then prose', async () => {
    expect((await resolve(label, `<div role="menuitemcheckbox">查看${label}</div>`)).tagName).toBe('DIV')
    expect((await resolve(label, '<button>重试</button>')).tagName).toBe('P')
  })
  it.each(['css:p', `aria:${label}`, `role:button=${label}`])('leaves explicit locator %s alone', async spec => {
    expect((await resolve(spec, `<button>${label}</button>`)).tagName).toBe('P')
  })
})
