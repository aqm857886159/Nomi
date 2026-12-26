// @vitest-environment jsdom
import i18n from '../../../i18n'
import { resources } from '../../../i18n/resources'
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { confirmGenerationGateForAgent } from '../../capability/generationGateConfirm'
import { SpendConfirmDialog } from './SpendConfirmDialog'
import { confirmGenerationResend, useSpendConfirmStore } from './spendConfirm'

it.each([
  ['zh-CN', '取消', 'single'],
  ['en', 'Cancel', 'single'],
  ['zh-CN', '取消', 'batch'],
  ['en', 'Cancel', 'batch'],
] as const)('UX-B4 %s · %s declines the pending %s generation and leaves the next decision open', async (locale, label, kind) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await i18n.changeLanguage(locale)
    const shots = [1, 2].map(index => ({
      shotId: String(index), index, sceneOneLiner: `Shot ${index}`, providerModelText: 'Model',
      durationSeconds: 5, price: { known: false } as const, degradations: [],
    }))
    const payload = kind === 'batch' ? { shots: { shots } } : {}
    const first = confirmGenerationGateForAgent({ ...payload, challengeId: 'first' })
    const next = confirmGenerationGateForAgent({ ...payload, challengeId: 'next' })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    const cancel = container.querySelector<HTMLButtonElement>(kind === 'batch'
      ? '[data-production-action="ignore"]' : '[data-spend-confirm-action="cancel"]')
    expect(cancel?.textContent).toBe(label)
    await act(() => cancel!.click())
    await expect(first).resolves.toEqual({ confirmed: false, challengeId: 'first' })
    const confirm = container.querySelector<HTMLButtonElement>(kind === 'batch'
      ? '[data-production-action="confirm"]' : '[data-spend-confirm-action="confirm"]')
    await act(() => confirm!.click())
    await expect(next).resolves.toEqual({ confirmed: true, challengeId: 'next' })
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})

it('G1: the real spend shell preserves the two risk lines and explicit decision buttons', async () => {
 const decision=confirmGenerationResend({kind:'image',resultUnknown:true})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  expect(html).toContain('whitespace-pre-line');expect(html).toContain(i18n.t('generationCommon.spend.resend.unknown'))
  expect(html).toContain('data-spend-confirm-action="cancel"');expect(html).toContain('data-spend-confirm-action="confirm"')
 } finally { server.pending=saved;useSpendConfirmStore.getState().resolvePending(false);await decision }
})
it.each(['zh-CN', 'en'] as const)('#189 (%s): unretrieved resend copy tells the creator the old order can still be retrieved', async (locale) => {
 const previous=i18n.language
 await i18n.changeLanguage(locale)
 const decision=confirmGenerationResend({kind:'image',resultUnknown:true,unretrieved:true})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const expected=resources[locale].translation.generationCommon.spend.resend.unretrieved
  expect(i18n.t('generationCommon.spend.resend.unretrieved')).toBe(expected)
  expect(expected.split('\n')).toHaveLength(2)
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  const text=new DOMParser().parseFromString(html,'text/html').body.textContent??''
  expect(html).toContain('whitespace-pre-line')
  expect(text).toContain(expected)
  expect(text).not.toContain(i18n.t('generationCommon.spend.resend.unknown'))
  expect(html).toContain('data-spend-confirm-action="cancel"')
  expect(html).toContain('data-spend-confirm-action="confirm"')
 } finally {
  server.pending=saved
  useSpendConfirmStore.getState().resolvePending(false)
  await decision
  await i18n.changeLanguage(previous)
 }
})
it('G2: Agent 发起的卡，对话框的名字只是标题（副标不并进名字里），副标看得见、紧跟名字', async () => {
 const title='在画布落一套方案（测试标题）'
 const decision=useSpendConfirmStore.getState().requestConfirm({title,message:'测试正文',source:'agent',kind:'plan'})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  const notice=i18n.t('generationCommon.spend.agentNoticePlan')
  // 对话框的名字来自外壳给的标题元素（Mantine 的 aria-labelledby 指向 h2）：h2 里只有标题一句，不靠 aria-label 顶替。
  const heading=/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)
  expect(heading?.[1]).toBe(title)
  expect(heading?.[0]).not.toContain('aria-label')
  // 副标在标题栏里、名字后面，看得见（不藏给读屏、也不另抄一份 sr-only）
  const after=html.slice(html.indexOf('</h2>'))
  expect(after).toMatch(new RegExp(`<span class="[^"]*text-micro[^"]*">${notice}</span>`))
  expect(html).not.toContain('aria-hidden="true" class="block text-micro')
  expect(html).not.toContain('sr-only')
 } finally { server.pending=saved;useSpendConfirmStore.getState().resolvePending(false);await decision }
})
