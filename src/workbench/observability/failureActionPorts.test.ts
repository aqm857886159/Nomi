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

  it('跳到视野外的节点：先出现的屏外副本被卸载，只点落到画布上的那一颗', async () => {
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    const stage = document.body.appendChild(document.createElement('section'))
    stage.className = 'generation-canvas-v2__stage'
    stage.getBoundingClientRect = () => new DOMRect(60, 48, 900, 650)
    const pressed = vi.fn()
    const mount = (top: number) => {
      const node = document.createElement('article')
      node.dataset.nodeId = 'far'
      node.getBoundingClientRect = () => new DOMRect(340, top, 270, 310)
      const trigger = node.appendChild(document.createElement('button'))
      trigger.setAttribute('aria-label', i18n.t('generationCommon.parameters.model'))
      trigger.scrollIntoView = () => undefined
      trigger.addEventListener('click', () => pressed(top))
      stage.replaceChildren(node)
      return trigger
    }
    let frame = 0
    let landed: HTMLButtonElement | undefined
    const focus = vi.fn(() => { mount(3543) })
    const waitFrame = async () => {
      frame += 1
      if (frame === 2) stage.replaceChildren()
      if (frame === 3) landed = mount(115)
    }
    await expect(openNodeModelPickerWhenReady('far', { focus, waitFrame, maxAttempts: 6 })).resolves.toBe(true)
    expect(pressed.mock.calls).toEqual([[115]])
    expect(document.activeElement).toBe(landed)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('对焦结束也没进入画布的目标不能接收点击', async () => {
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    document.body.innerHTML = '<section class="generation-canvas-v2__stage"><article data-node-id="far"><button></button></article></section>'
    const stage = document.querySelector('section')!
    stage.getBoundingClientRect = () => new DOMRect(60, 48, 900, 650)
    stage.querySelector('article')!.getBoundingClientRect = () => new DOMRect(1000, 50, 200, 180)
    const trigger = stage.querySelector('button')!
    trigger.setAttribute('aria-label', i18n.t('generationCommon.parameters.model'))
    trigger.scrollIntoView = () => undefined
    const click = vi.fn()
    trigger.addEventListener('click', click)
    await expect(openNodeModelPickerWhenReady('far', { focus: vi.fn(), waitFrame: async () => undefined, maxAttempts: 4 })).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })
})
