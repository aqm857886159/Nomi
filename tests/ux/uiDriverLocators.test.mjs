// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { zhGenerationCommon } from '../../src/i18n/locales/generationCommon'
import { clickTarget, loadingHit } from './uiDriverLocators.mjs'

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

describe('latency probe on newly mounted DOM', () => {
  it.each(['data-generation-waiting', 'data-process-progress', 'role="progressbar"', 'class="progress-bar"'])('detects direct and wrapped %s', marker => {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = `<section><span ${marker}></span></section>`
    for (const node of [wrapper.querySelector('span'), wrapper]) {
      const rec = { sawProgress: false }
      loadingHit(node, rec, true)
      expect(rec.sawProgress).toBe(true)
    }
  })
  it('scans class markers on added descendants without counting unrelated siblings of a mutation', () => {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = '<div class="skeleton"></div><svg class="animate-spin"></svg>'
    const rec = {}
    loadingHit(wrapper, rec, false)
    expect(rec).toEqual({})
    loadingHit(wrapper, rec, true)
    expect(rec).toEqual({ sawSpinner: true, sawSkeleton: true })
  })
})
