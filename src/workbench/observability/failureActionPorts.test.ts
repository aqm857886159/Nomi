// @vitest-environment jsdom
// 节点没选中时底栏（模型下拉住在那里）没挂载：「换个模型」要先对焦再点开，不能什么都不发生。
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { openNodeModelPickerWhenReady } from './failureActionPorts'

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals() })

describe('openNodeModelPickerWhenReady', () => {
  it('节点在屏上但没选中：对焦后下拉挂载，点开它', async () => {
    document.body.innerHTML = '<div data-node-id="n1"></div>'
    vi.stubGlobal('CSS', { escape: (value: string) => value }) // jsdom 没有 CSS.escape
    const clicked = vi.fn()
    const focus = vi.fn(() => {
      const trigger = document.createElement('button')
      trigger.setAttribute('aria-label', i18n.t('generationCommon.parameters.model'))
      trigger.scrollIntoView = () => undefined
      trigger.addEventListener('click', clicked)
      document.querySelector('[data-node-id="n1"]')!.appendChild(trigger)
    })
    expect(await openNodeModelPickerWhenReady('n1', { focus, waitFrame: async () => undefined })).toBe(true)
    expect(focus).toHaveBeenCalledWith('n1')
    expect(clicked).toHaveBeenCalledTimes(1)
  })
})
