// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { zhAgentResident } from '../../../i18n/locales/agentResident'
import { ResidentThreadMenu, type ResidentThreadEntry } from './ResidentThreadMenu'

const AT = new Date(2026, 11, 26, 17, 49).getTime()
const lane = (laneName: string, title?: string, updatedAt = AT): ResidentThreadEntry => ({ laneName, sessionId: laneName, updatedAt, ...(title === undefined ? {} : { title }) })

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

function open(lanes: readonly ResidentThreadEntry[]) {
  const onClose = vi.fn()
  const anchorRef = { current: host }
  act(() => root.render(<ResidentThreadMenu anchorRef={anchorRef} lanes={lanes} activeLane={lanes[0].laneName}
    onNewThread={vi.fn()} onActivateThread={vi.fn()} onRemoveThread={vi.fn()} onClose={onClose} />))
  const rows = () => [...document.querySelectorAll('[data-agent-thread-row]')].map((row) => [...row.querySelector('button')!.children].map((part) => part.textContent))
  return { rows, onClose }
}

describe('历史小窗认得出是哪一条', () => {
  it('名字是他说的第一句；只贴了图写「图片」；没说过话的写还没有名字', () => {
    const { rows } = open([lane('a', '给这条片子起五个名字'), lane('b', ''), lane('c')])
    expect(rows()).toEqual([['给这条片子起五个名字'], ['图片', '12/26 17:49'], [zhAgentResident.untitledThread, '12/26 17:49']])
  })

  it('开头一样的几条补上日期，别的不补', () => {
    const same = '先不生成。把这 6 条镜头放到画布上，'
    const { rows } = open([lane('a', `${same}每条 5 秒`), lane('b', `${same}每条 8 秒`, AT + 60_000), lane('c', '换成球鞋')])
    expect(rows().map((parts) => parts[1])).toEqual(['12/26 17:49', '12/26 17:50', undefined])
  })
})
