// @vitest-environment jsdom
import i18next from 'i18next'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { enGenerationCommon, zhGenerationCommon } from '../../../i18n/locales/generationCommon'
import { resolveSendCostLowBalance } from '../spend/sendCostLowBalance'
import { ComposerSendButton } from './ComposerSendButton'
import { COMPOSER_FIT_MARGIN, COMPOSER_YIELD_NONE, ComposerBarYieldContext, composerYieldPick, modeHasIcon, type ComposerYieldStep } from './composerBarYield'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

/**
 * 生成钮的第①步让法（2026-11-14 协调约束）：
 * 1) context 默认 = 不收：底栏外的用法（没有 provider）渲染和今天逐字相同；
 * 2) 只有收成「↑」时才有提示，提示写钮上原来的字，读屏名不变；
 * 3) 让到第几步只由 InlineParameterBar 经 context 发来，钮自己不量宽。
 */
const props = { label: '生成', ariaLabel: '生成第 3 镜', onClick: () => undefined }
const render = (node: React.ReactElement, sendIconOnly?: boolean, sendCostHidden = false): string => renderToStaticMarkup(
  sendIconOnly === undefined ? node : <ComposerBarYieldContext.Provider value={{ sendIconOnly, sendCostHidden, statusIconOnly: false }}>{node}</ComposerBarYieldContext.Provider>,
)

describe('ComposerSendButton 让法', () => {
  it('没有 provider = provider 给「不收」：带字钮、圆钮、忙态都逐字相同，没话说就没有提示', () => {
    for (const node of [
      <ComposerSendButton key="a" {...props} />,
      <ComposerSendButton key="b" {...props} busy />,
      <ComposerSendButton key="c" ariaLabel="生成" onClick={() => undefined} />,
      <ComposerSendButton key="d" {...props} title="缺提示词" disabled />,
    ]) {
      const html = render(node)
      expect(render(node, false)).toBe(html)
      expect(html).toMatch(/<button\b[^>]*data-composer-action="generate"/)
      expect(html).not.toContain('aria-describedby')
    }
    expect(render(<ComposerSendButton {...props} />)).toContain('>生成<svg')
  })

  it('收成「↑」：钮上没有字，读屏名不变，提示写「生成」（不是读屏名）', () => {
    const html = render(<ComposerSendButton {...props} />, true)
    expect(html).toContain('aria-label="生成第 3 镜"')
    expect(html).not.toMatch(/>生成</)
    expect(html).toContain('data-icon-only=""')
    expect(html).toMatch(/<button\b[^>]*data-composer-action="generate"/)
    expect(html).toContain('data-state="closed"')
  })

  it('圆钮（画布，不带字）没有可收的字：收不收都一样', () => {
    const node = <ComposerSendButton ariaLabel="生成" onClick={() => undefined} />
    expect(render(node, true)).toBe(render(node))
  })
})

const amount = zhGenerationCommon.composer.sendCost.amount
const about = (value: string) => amount.about.replace('{{amount}}', value)
const pricedCredits = about(amount.credits.replace('{{value}}', '12'))

describe('带字钮上的约价（分镜行、参考卡）', () => {
  const labelCost = { text: pricedCredits + ' + ' + about('¥0.60'), description: '这次约 12 积分。' }
  const priced = { ...props, labelCost }
  const buttonText = (html: string): string => html.replace(/<[^>]*>/g, '')

  it('字后面印合计，只留箭头，读屏多听到一句价从哪来', () => {
    const html = render(<ComposerSendButton {...priced} />)
    expect(buttonText(html)).toBe(props.label + '· ' + labelCost.text)
    expect(html.match(/<svg/g)).toHaveLength(1)
    expect(html).toContain('aria-label="生成第 3 镜"')
    expect(html).toContain('aria-description="这次约 12 积分。"')
  })

  it('窄了先让价、再让字；忙着只写「生成中」；没有价和今天逐字一样', () => {
    expect(buttonText(render(<ComposerSendButton {...priced} />, false, true))).toBe('生成')
    expect(buttonText(render(<ComposerSendButton {...priced} />, true, true))).toBe('')
    expect(render(<ComposerSendButton {...priced} busy />)).toBe(render(<ComposerSendButton {...props} busy />))
    expect(render(<ComposerSendButton {...props} labelCost={undefined} />)).toBe(render(<ComposerSendButton {...props} />))
  })
})

describe('带字钮从按下到「生成中」是同一颗钮', () => {
  const labelCost = { text: pricedCredits, description: '这次约 12 积分。' }
  const mount = async (first: React.ReactElement) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const button = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')!
    await act(() => root.render(first))
    return {
      button,
      rerender: (node: React.ReactElement) => act(() => root.render(node)),
      done: async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() },
    }
  }
  /** 浏览器只在按下和松开落在同一个元素上时才发 click；钮被拆掉重建，这一下就没了。 */
  const press = (element: HTMLElement) => act(() => { element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })); element.focus() })
  const release = (pressed: HTMLElement, current: HTMLElement) => act(() => {
    current.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    if (pressed === current && pressed.isConnected) current.click()
  })

  it('手按着的时候价格到了：松开只发一次，前后同一个元素；变「生成中」后焦点还在', async () => {
    const onClick = vi.fn()
    const view = await mount(<ComposerSendButton {...props} onClick={onClick} />)
    try {
      const pressed = view.button()
      await press(pressed)
      await view.rerender(<ComposerSendButton {...props} onClick={onClick} labelCost={labelCost} />)
      expect(view.button().textContent).toBe(props.label + '· ' + labelCost.text)
      await release(pressed, view.button())
      expect(onClick).toHaveBeenCalledTimes(1)
      expect(view.button()).toBe(pressed)
      await view.rerender(<ComposerSendButton {...props} onClick={onClick} labelCost={labelCost} busy />)
      expect(view.button()).toBe(pressed)
      expect(document.activeElement).toBe(pressed)
      // 真浏览器把焦点从 `disabled` 的钮上拿走（jsdom 不会，所以直接看属性）；不禁用，就得自己挡住第二下。
      expect(pressed.disabled).toBe(false)
      expect(pressed.getAttribute('aria-disabled')).toBe('true')
      await act(() => pressed.click())
      expect(onClick).toHaveBeenCalledTimes(1)
    } finally { await view.done() }
  })

  it('说明、让位、缺提示词来来去去，也还是那一颗；没话说时一个提示都不弹', async () => {
    const view = await mount(<ComposerSendButton {...props} />)
    try {
      const first = view.button()
      await act(() => first.focus())
      expect(document.querySelector('[role="tooltip"]')).toBeNull()
      for (const change of [{ title: '缺提示词', disabled: true }, { labelCost }, { busy: true }, {}]) {
        await view.rerender(<ComposerSendButton {...props} {...change} />)
        expect(view.button()).toBe(first)
        expect(document.querySelector('[role="tooltip"]')).toBeNull()
      }
      await act(() => first.blur())
      await view.rerender(<ComposerSendButton {...props} labelCost={labelCost} />)
      await act(() => first.focus())
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('这次约 12 积分。')
    } finally { await view.done() }
  })
})

describe('ComposerSendButton 约价（板 ModelSurfaces：cost.send-pill / cost.hover）', () => {
  const round = { ariaLabel: '生成这一格', onClick: () => undefined }
  const priced = { credits: '约 19.5 积分', description: '这次约 19.5 积分（$1.95）。' }
  const unitOptions = [
    { unit: 'credits' as const, label: '积分', formatted: '19.5' },
    { unit: 'cny' as const, label: '人民币', formatted: '¥13.09' },
    { unit: 'usd' as const, label: '美元', formatted: '$1.95' },
  ]
  /** 去掉标签后剩下的字：键面上创作者读得到的全部文字。 */
  const visibleText = (html: string): string => html.replace(/<[^>]*>/g, '')
  const svgClasses = (html: string): string[] => [...html.matchAll(/<svg[^>]*class="([^"]*)"/g)].map(m => m[1])

  it('估价更新、单位切换、提示开合和忙态共用同一颗生成钮', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(() => root.render(<ComposerSendButton {...round} />))
      const selector = 'button[data-composer-action="generate"]'
      const buttonElBefore = host.querySelector<HTMLButtonElement>(selector)
      expect(buttonElBefore).toBeInstanceOf(HTMLButtonElement)
      const parent = buttonElBefore?.parentElement
      expect(parent).toBeInstanceOf(HTMLSpanElement)
      const checkIdentity = (): void => {
        const buttonElAfter = host.querySelector(selector)
        expect(buttonElAfter).toBe(buttonElBefore)
        expect(buttonElAfter?.parentElement).toBe(parent)
      }
      const rerender = async (node: React.ReactElement): Promise<void> => {
        await act(() => root.render(node))
        checkIdentity()
      }

      await rerender(<ComposerSendButton {...round} cost={{ description: '暂时估不出' }} />)
      expect(parent?.hasAttribute('data-send-cost-trigger')).toBe(true)
      await rerender(<ComposerSendButton {...round} cost={{
        ...priced, unit: 'credits', unitOptions, unitMenuHeading: '预计', onUnitChange: () => undefined,
      }} />)
      expect(parent?.hasAttribute('data-send-cost-group')).toBe(true)
      expect(host.querySelectorAll(selector)).toHaveLength(1)
      await rerender(<ComposerSendButton {...round} cost={priced} />)
      expect(parent?.hasAttribute('data-send-cost-group')).toBe(false)
      expect(buttonElBefore?.textContent).toBe('约 19.5 积分')
      await act(() => buttonElBefore?.focus())
      expect(parent?.hasAttribute('aria-describedby')).toBe(true)
      checkIdentity()
      await act(() => buttonElBefore?.blur())
      expect(parent?.hasAttribute('aria-describedby')).toBe(false)
      checkIdentity()
      await rerender(<ComposerSendButton {...round} busy cost={priced} />)
      expect(buttonElBefore?.textContent).toBe('···')
      await rerender(<ComposerSendButton {...round} title="缺提示词" disabled />)
      expect(parent?.title).toBe('缺提示词')
      expect(parent?.hasAttribute('data-send-cost-trigger')).toBe(false)
      expect(parent?.hasAttribute('data-state')).toBe(false)
      expect(parent?.hasAttribute('aria-describedby')).toBe(false)
    } finally {
      await act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it('有价：一颗钮里只有「约 19.5 积分」和 ↑，不画硬币；悬停那一句进读屏描述，不再挂原生 title', () => {
    const html = render(<ComposerSendButton {...round} title="生成" cost={priced} />)
    expect(html.match(/<button/g)).toHaveLength(1)
    // 键面上的字只有这一句价——多塞任何一段文字（另起一行、加个说明）都在这里红。
    expect(visibleText(html)).toBe('约 19.5 积分')
    // 图标只有一枚 ↑：硬币回来、或多加一枚都红。
    const icons = svgClasses(html)
    expect(icons).toHaveLength(1)
    expect(icons[0]).toMatch(/\btabler-icon-arrow-up\b/)
    expect(html).toMatch(/data-send-cost="credits"[^>]*>约 19\.5 积分<\/span>/)
    expect(html).toContain('aria-description="这次约 19.5 积分（$1.95）。"')
    expect(html).not.toContain('title="生成"')
    // 最挤态也不折行：数字那一段不换行、胶囊不缩。
    expect(html).toMatch(/data-send-cost="credits" class="[^"]*whitespace-nowrap/)
    expect(html).toMatch(/<button[^>]*class="[^"]*shrink-0[^"]*"/)
  })

  it('禁用 + 有价：钮是禁用的，数字仍在（不拿忙态顶替）', () => {
    const html = render(<ComposerSendButton {...round} title="缺首帧时的提示" disabled cost={priced} />)
    expect(html).toMatch(/<button[^>]*disabled=""/)
    expect(html).not.toContain('aria-busy="true"')
    expect(visibleText(html)).toBe('约 19.5 积分')
  })

  it('估不出：钮上只剩 ↑，不印数、不印 0、不印横杠；悬停那一句仍在', () => {
    const html = render(<ComposerSendButton {...round} cost={{ description: '估不出时的那一句' }} />)
    expect(html).not.toContain('data-send-cost=')
    expect(visibleText(html)).toBe('')
    expect(svgClasses(html)).toHaveLength(1)
    expect(svgClasses(html)[0]).toMatch(/\btabler-icon-arrow-up\b/)
    expect(html).toContain('aria-description="估不出时的那一句"')
    expect(html).toContain('data-send-cost-trigger=""')
  })

  it('忙着 / 不传：和没有约价时逐字相同；带字钮（分镜行、镜头条）传了也不接', () => {
    expect(render(<ComposerSendButton {...round} busy cost={priced} />)).toBe(render(<ComposerSendButton {...round} busy />))
    expect(render(<ComposerSendButton {...round} busy title="生成中…" cost={priced} />)).toBe(render(<ComposerSendButton {...round} busy title="生成中…" />))
    expect(render(<ComposerSendButton {...round} />)).not.toContain('data-send-cost')
    for (const yieldIcon of [undefined, true]) {
      expect(render(<ComposerSendButton {...props} cost={priced} />, yieldIcon)).toBe(render(<ComposerSendButton {...props} />, yieldIcon))
      expect(render(<ComposerSendButton {...props} busy cost={priced} />, yieldIcon)).toBe(render(<ComposerSendButton {...props} busy />, yieldIcon))
    }
  })

  it('带单位切换：左侧为独立真触发器按钮（带 data-[state=open]:bg-nomi-ink-20 且不覆盖全局焦点环），右侧为独立 ↑ 发送钮', () => {
    const creditsHtml = render(
      <ComposerSendButton
        {...round}
        cost={{
          credits: '约 19.5 积分',
          unit: 'credits',
          unitOptions,
          unitMenuHeading: '预计',
          unitSwitchAriaLabel: '这次约 19.5 积分，点击切换显示单位',
          onUnitChange: () => undefined,
          description: priced.description,
        }}
      />,
    )
    expect(creditsHtml.match(/<button/g)).toHaveLength(2)
    expect(creditsHtml).toContain('data-send-cost-group=""')
    expect(creditsHtml).toContain('data-send-cost-unit="credits"')
    expect(creditsHtml).toContain('aria-haspopup="menu"')
    expect(creditsHtml).toContain('data-[state=open]:bg-nomi-ink-20')
    expect(creditsHtml).not.toContain('focus:outline-none')
    expect(visibleText(creditsHtml)).toBe('约 19.5 积分')
    expect(svgClasses(creditsHtml)).toHaveLength(1)
    expect(svgClasses(creditsHtml)[0]).toMatch(/\btabler-icon-arrow-up\b/)

    const cnyHtml = render(
      <ComposerSendButton
        {...round}
        cost={{
          credits: '约 ¥13.09',
          unit: 'cny',
          unitOptions,
          unitMenuHeading: '预计',
          onUnitChange: () => undefined,
          description: '这次约 ¥13.09（19.5 积分）。',
        }}
      />,
    )
    expect(cnyHtml).toContain('data-send-cost-unit="cny"')
    expect(visibleText(cnyHtml)).toBe('约 ¥13.09')
    expect(svgClasses(cnyHtml)).toHaveLength(1)
    expect(svgClasses(cnyHtml)[0]).toMatch(/\btabler-icon-arrow-up\b/)
  })

  it('花钱前价钱必须一眼看得见：画布圆钮无论是否带币种切换菜单，在 sendCostHidden 下都始终保留可见约价，生成钮 DOM 实例与键盘焦点不变且零误发', async () => {
    const plainHtml = render(<ComposerSendButton {...round} cost={priced} />, false, true)
    expect(visibleText(plainHtml)).toBe('约 19.5 积分')
    expect(plainHtml).toContain('data-send-cost="credits"')
    expect(plainHtml.match(/<button/g)).toHaveLength(1)
    expect(plainHtml).toContain('data-send-cost-trigger=""')
    expect(plainHtml).toContain(`aria-description="${priced.description}"`)
    expect(svgClasses(plainHtml)).toHaveLength(1)
    expect(svgClasses(plainHtml)[0]).toMatch(/\btabler-icon-arrow-up\b/)

    const costWithMenu = {
      ...priced, unit: 'credits' as const, unitOptions, unitMenuHeading: '预计', onUnitChange: () => undefined,
    }
    const menuHtml = render(<ComposerSendButton {...round} cost={costWithMenu} />, false, true)
    expect(menuHtml.match(/<button/g)).toHaveLength(2)
    expect(menuHtml).toContain('data-send-cost-group=""')
    expect(menuHtml).toContain('data-send-cost-unit="credits"')
    expect(visibleText(menuHtml)).toBe('约 19.5 积分')

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const onSend = vi.fn()
    try {
      const renderWrap = (hidden: boolean, costProp: typeof priced | typeof costWithMenu) => (
        <ComposerBarYieldContext.Provider value={{ sendIconOnly: false, sendCostHidden: hidden, statusIconOnly: false }}>
          <ComposerSendButton ariaLabel={round.ariaLabel} onClick={onSend} cost={costProp} />
        </ComposerBarYieldContext.Provider>
      )
      await act(() => root.render(renderWrap(false, costWithMenu)))
      const genButton = host.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
      const unitButton = host.querySelector<HTMLButtonElement>('[data-send-cost-group] button[aria-haspopup="menu"]')
      expect(genButton).toBeInstanceOf(HTMLButtonElement)
      expect(unitButton).toBeInstanceOf(HTMLButtonElement)
      await act(() => { unitButton!.focus() })
      expect(document.activeElement).toBe(unitButton)
      await act(() => root.render(renderWrap(true, costWithMenu)))
      expect(host.querySelector('button[data-composer-action="generate"]')).toBe(genButton)
      expect(host.querySelector('[data-send-cost-group] button[aria-haspopup="menu"]')).toBe(unitButton)
      expect(unitButton!.isConnected).toBe(true)
      expect(document.activeElement).toBe(unitButton)
      expect(onSend).not.toHaveBeenCalled()

      await act(() => root.render(renderWrap(false, priced)))
      expect(host.querySelector('[data-send-cost="credits"]')?.textContent).toBe('约 19.5 积分')
      await act(() => root.render(renderWrap(true, priced)))
      expect(host.querySelector('button[data-composer-action="generate"]')).toBe(genButton)
      expect(host.querySelector('[data-send-cost="credits"]')?.textContent).toBe('约 19.5 积分')
      expect(onSend).not.toHaveBeenCalled()
    } finally {
      await act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it('余额不足（板 ModelSurfaces cost.low-balance）：同一行换成「还差 N 积分 · 去充值 ↗」，缺额用 text-nomi-warning-ink 保证对比度，忙着时仍走忙态', () => {
    const lowBalance = {
      shortfallText: '还差 7.6 积分',
      topUpLabel: '去充值',
      topUpAriaLabel: '去 APIMart 充值（还差 7.6 积分）',
      description: '当前余额约 2.4 积分，这次约需 10 积分，还差 7.6 积分。充值后返回即可继续生成。',
      onTopUp: () => undefined,
    }
    const html = render(<ComposerSendButton {...round} cost={priced} lowBalance={lowBalance} />)
    expect(html).toContain('data-send-cost-low-balance=""')
    expect(html).toContain('data-send-cost="shortfall"')
    expect(html).toContain('text-nomi-warning-ink')
    expect(html).not.toMatch(/text-nomi-warning(?!-ink)/)
    expect(html).toContain('data-send-cost-action="top-up"')
    expect(html).not.toContain('data-composer-action="generate"')
    expect(html).toContain('data-bar-segment="generate"')
    expect(visibleText(html)).toBe('还差 7.6 积分去充值')
    expect(svgClasses(html)).toHaveLength(1)
    expect(svgClasses(html)[0]).toMatch(/\btabler-icon-external-link\b/)
    // 忙着时不替换成去充值；带字钮（分镜行）不接 lowBalance。
    expect(render(<ComposerSendButton {...round} busy cost={priced} lowBalance={lowBalance} />)).toBe(render(<ComposerSendButton {...round} busy />))
    expect(render(<ComposerSendButton {...props} lowBalance={lowBalance} />)).toBe(render(<ComposerSendButton {...props} />))
  })

  it.each(['zh-CN', 'en'] as const)('%s：余额不足时充值按钮的 aria-label 按供应商名或缺省名留空', async (locale) => {
    const inst = i18next.createInstance()
    const generationCommon = locale === 'en' ? enGenerationCommon : zhGenerationCommon
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon } } } })
    const { sendCost, sendCostLowBalance } = generationCommon.composer
    for (const [vendor, label] of [
      [{ vendorName: 'Acme Cloud' }, locale === 'zh-CN' ? ' Acme Cloud ' : 'Acme Cloud'],
      [{ vendorName: 'APIMart' }, locale === 'zh-CN' ? ' APIMart ' : 'APIMart'],
      [{ vendorName: '秘塔 AI' }, locale === 'zh-CN' ? '秘塔 AI ' : '秘塔 AI'],
      [{}, sendCost.vendorFallback],
    ] as const) {
      const resolved = resolveSendCostLowBalance(
        { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-15', unit: 'credits', credits: 10, ...vendor, source: 'test' },
        { remainCredits: 2.4, remainUsd: null, unlimited: false, topUpUrl: 'https://acme-cloud.example/topup', fetchedAt: 1_763_800_000_000 },
        inst.t.bind(inst),
        locale,
      )!
      expect(resolved).not.toBeNull()
      const container = document.createElement('div')
      container.innerHTML = render(<ComposerSendButton {...round} cost={priced} lowBalance={{ ...resolved, onTopUp: () => undefined }} />)
      const button = container.querySelector('button[data-send-cost-action="top-up"]')
      expect(button?.getAttribute('aria-label')).toBe(sendCostLowBalance.topUpAria.replace('{{vendor}}', label).replace('{{value}}', '7.6'))
      if (!label.includes('APIMart')) expect(container.innerHTML).not.toContain('APIMart')
    }
  })

  it('带价发送键（画布圆钮与分镜带字钮）拦下 Shift/Ctrl/Alt/⌘+空格及连按，单按空格与回车仍放行', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      for (const element of [
        <ComposerSendButton {...round} cost={priced} />,
        <ComposerSendButton {...props} labelCost={{ text: '约 12 积分', description: '估算' }} />,
      ]) {
        await act(() => root.render(element))
        const button = host.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')!
        for (const key of [' ', 'Enter'] as const) {
          for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
            const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })
            await act(() => { button.dispatchEvent(event) })
            expect(event.defaultPrevented, `${key} ${JSON.stringify(extra)}`).toBe(true)
          }
          const plain = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
          await act(() => { button.dispatchEvent(plain) })
          expect(plain.defaultPrevented, `plain ${key}`).toBe(false)
        }
      }
    } finally {
      await act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })
})

/**
 * 一只底栏的宽（量具替身）：模型和固定件 100，方式名 +76.5，摘要「5s」50.8 →「720p · 5s」+40.3 →「16:9 · 720p · 5s」+36.5，
 * 钮上的字 +31.9。数取自 2026-11-21 方向复盘的真窗口 / 实验室量数。`slack` = 全收之后还剩多宽。
 */
const SUMMARY = [50.8 + 40.3 + 36.5, 50.8 + 40.3, 50.8]
const barWidth = (step: ComposerYieldStep): number => 100 + (step.modeIconOnly ? 0 : 76.5) + SUMMARY[step.summaryIndex] + (step.sendIconOnly ? 0 : 31.9)
const pick = (slack: number, { send = true, mode = true }: { send?: boolean; mode?: boolean } = {}): ComposerYieldStep => composerYieldPick({
  sendCollapsible: send, costCollapsible: false, modeCollapsible: mode, statusCollapsible: false, summaryCandidates: 3,
  lines: (step) => [barWidth(step)],
  // 主人每一行留半像素余量（COMPOSER_FIT_MARGIN）：这里把它加回去，slack 就是「全收之后真剩多宽」。
  available: barWidth({ sendIconOnly: send, sendCostHidden: false, modeIconOnly: mode, summaryIndex: 2, statusIconOnly: false, wrapped: false }) + slack + COMPOSER_FIT_MARGIN,
})

describe('composerYieldPick 重要性清单（模型名 > 钮上的字 > 方式名 > 摘要从后往前的值 > 状态小标）', () => {
  it('英文带价默认宽：方式名差 3px 放不下就跳过，摘要「720p · 5s」放得回就放回', () => {
    expect(pick(73.5, { send: false })).toEqual({ sendIconOnly: false, sendCostHidden: false, modeIconOnly: true, summaryIndex: 1, statusIconOnly: false, wrapped: false })
  })

  it('中文带价默认宽：方式名放下后剩 21.5px，放不下一个整值就留白，不拿方式名去换「720p」', () => {
    const zhMode = 51.9
    const step = composerYieldPick({
      sendCollapsible: false, costCollapsible: false, modeCollapsible: true, statusCollapsible: false, summaryCandidates: 3,
      lines: (s) => [(s.modeIconOnly ? 0 : zhMode) + SUMMARY[s.summaryIndex]!],
      available: SUMMARY[2]! + zhMode + 21.5,
    })
    expect(step).toEqual({ sendIconOnly: false, sendCostHidden: false, modeIconOnly: false, summaryIndex: 2, statusIconOnly: false, wrapped: false })
  })

  it('要紧的先放：两件各自放得下、合起来放不下时，留更要紧的那件', () => {
    // 方式名 76.5 和「720p」40.3 各自都放得下 80，一起放不下：留方式名。
    expect(pick(80, { send: false })).toMatchObject({ modeIconOnly: false, summaryIndex: 2 })
    // 「720p」40.3 和钮上的字 31.9 各自都放得下 45，一起放不下：钮上的字是主按钮的标签，留它（12-16 验收：别的格还能收时它不许先收）。
    expect(pick(45, { mode: false })).toMatchObject({ summaryIndex: 2, sendIconOnly: false })
    // 钮上的字 31.9 之后方式名 76.5 放不下 80：方式名先收成图标，字留着。
    expect(pick(80)).toMatchObject({ sendIconOnly: false, modeIconOnly: true })
    // 只要还有别的格能收，钮上的字就不收：逐宽扫，字一旦收了，方式名和摘要必定都已收到底。
    for (let slack = 0; slack <= 200; slack += 0.5) {
      const step = pick(slack)
      if (step.sendIconOnly) expect(step).toMatchObject({ modeIconOnly: true, summaryIndex: 2 })
    }
  })

  it('放回以后，每件还缩着的东西放回要的宽都大于剩下的空位（G6 的同一条，逐宽扫）', () => {
    const costs = (step: ComposerYieldStep): number[] => [
      step.modeIconOnly ? 76.5 : Infinity,
      step.summaryIndex > 0 ? SUMMARY[step.summaryIndex - 1] - SUMMARY[step.summaryIndex] : Infinity,
      step.sendIconOnly ? 31.9 : Infinity,
    ]
    const minimal = barWidth({ sendIconOnly: true, sendCostHidden: false, modeIconOnly: true, summaryIndex: 2, statusIconOnly: false, wrapped: false })
    for (let slack = 0; slack <= 200; slack += 0.5) {
      const step = pick(slack)
      const left = minimal + slack - barWidth(step)
      expect(left).toBeGreaterThanOrEqual(-0.001)
      for (const need of costs(step)) expect(need).toBeGreaterThan(left)
    }
  })

  it('全放得下 = 什么都不让；全收一行也放不下 = 折两行、模型名写全，两行各按自己的宽放回', () => {
    expect(pick(1000)).toEqual(COMPOSER_YIELD_NONE)
    // 身份 100 + 方式名 76.5；后半组 = 摘要 + 钮上的字；整条 150：一行全收 100 + 50.8 = 150.8 放不下。
    const cramped = composerYieldPick({
      sendCollapsible: true, costCollapsible: false, modeCollapsible: true, statusCollapsible: false, summaryCandidates: 3,
      lines: (s) => {
        const identity = 100 + (s.modeIconOnly ? 0 : 76.5)
        const tail = SUMMARY[s.summaryIndex]! + (s.sendIconOnly ? 0 : 31.9)
        return s.wrapped ? [identity, tail] : [identity + tail]
      },
      available: 150,
    })
    expect(cramped).toEqual({ sendIconOnly: false, sendCostHidden: false, modeIconOnly: true, summaryIndex: 1, statusIconOnly: false, wrapped: true })
  })

  it('方式格有图标就收（撞图标也收），没图标保留文字', () => {
    const A = (): null => null
    const B = (): null => null
    const opts = [{ value: 't2v', glyph: <A /> }, { value: 'ref', glyph: <B /> }, { value: 'edit', glyph: <B /> }, { value: 'img', collapsedGlyph: <B /> }, { value: 'x' }]
    expect(modeHasIcon(opts, 't2v')).toBe(true)
    expect(modeHasIcon(opts, 'ref')).toBe(true)
    expect(modeHasIcon(opts, 'edit')).toBe(true)
    expect(modeHasIcon(opts, 'img')).toBe(true)
    expect(modeHasIcon(opts, 'x')).toBe(false)
    expect(modeHasIcon(undefined, 't2v')).toBe(false)
  })

  it('状态小标最后放回：它是状态不是选择，模型名之外别的都放得下它才放', () => {
    const step = composerYieldPick({
      sendCollapsible: false, costCollapsible: false, modeCollapsible: true, statusCollapsible: true, summaryCandidates: 1,
      lines: (s) => [100 + (s.modeIconOnly ? 0 : 76.5) + (s.statusIconOnly ? 12 : 60)],
      available: 190,
    })
    expect(step).toMatchObject({ modeIconOnly: false, statusIconOnly: true })
  })

  it('没有可收的钮 / 方式格时那一件不进清单，永远照原样画', () => {
    const lines = (s: ComposerYieldStep): number[] => s.wrapped ? [300, s.summaryIndex === 0 ? 260 : 60] : [400]
    const step = composerYieldPick({ sendCollapsible: false, costCollapsible: false, modeCollapsible: false, statusCollapsible: false, summaryCandidates: 2, lines, available: 200 })
    expect(step).toEqual({ sendIconOnly: false, sendCostHidden: false, modeIconOnly: false, summaryIndex: 1, statusIconOnly: false, wrapped: true })
    expect(composerYieldPick({ sendCollapsible: false, costCollapsible: false, modeCollapsible: false, statusCollapsible: false, summaryCandidates: 1, lines: () => [10], available: 200 })).toEqual(COMPOSER_YIELD_NONE)
  })
})
