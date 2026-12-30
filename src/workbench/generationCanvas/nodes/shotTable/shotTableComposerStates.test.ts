import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it, vi } from 'vitest'
import { zhRuntime } from '../../../../i18n/locales/runtime'
import { createDeconstructionShotTable } from './shotTableFacts'
import { ShotTableComposer } from './ShotTableComposer'
import { ShotTableFarCard } from './ShotTableFarCard'

// 2026-10-18 拆解前选模型 · 设计卡 ★4：选的模型用不了 → 标红说原因、「拆解」不可点（不悄悄换）；
// 一个能读图的模型都没有 → 下拉给「去接入」。

const catalog = vi.hoisted(() => ({
  text: [] as Array<Record<string, unknown>>,
  loading: false,
  status: undefined as string | undefined,
  error: null as Error | null,
  statusMessage: '',
}))
vi.mock('../../../../config/useModelOptions', () => ({
  useModelOptionsState: (kind?: string) => ({
    options: kind === 'text' ? catalog.text : [],
    error: catalog.error,
    healthError: null,
    loading: catalog.loading,
    status: catalog.status,
    statusMessage: catalog.statusMessage,
  }),
}))
vi.mock('../composerAnchor', () => ({ ComposerAnchor: ({ children, inFlow: _inFlow, anchorRef: _ref, visualSize: _size, ...rest }: Record<string, unknown>) => React.createElement('div', rest, children as React.ReactNode) }))

const gem = { value: 'g', label: 'Gemini 3.5 Flash', vendor: 'apimart', vendorName: 'APIMart', modelKey: 'gemini-3.5-flash', meta: { supportsImageInput: true, textProtocol: 'google-generative-ai' } }

function render(source: Record<string, unknown>, media: { sourceThumbnail?: string; sourceSeconds?: number } = {}): string {
  const base = createDeconstructionShotTable('video-1', '参考片')
  const table = { ...base, source: { ...base.source, ...source } }
  return renderToStaticMarkup(React.createElement(MantineProvider, null, React.createElement(ShotTableComposer, {
    nodeId: 'table-1', table, visualSize: { width: 920, height: 372 }, sourceAvailable: true, hasRows: false, ...media,
    selectedRowIds: [], onError: () => {},
  })))
}

const primary = (html: string) => /<button[^>]*data-testid="shot-table-restart-deconstruction"[^>]*>/.exec(html)?.[0] ?? ''

describe('拆解栏：选的模型用不了时不悄悄换、不让拆', () => {
  it('读图选了一个已不在清单里的模型：主按钮不可点、写明原因', () => {
    catalog.text = [gem]
    const html = render({ visionModel: { vendorKey: 'relay', modelKey: 'retired-vl' } })
    expect(primary(html)).toMatch(/ disabled=""/)
    expect(html).toContain('data-testid="shot-table-model-stale"')
  })

  it('选的模型还在：主按钮可点、没有原因行', () => {
    catalog.text = [gem]
    const html = render({ visionModel: { vendorKey: 'apimart', modelKey: 'gemini-3.5-flash' } })
    expect(primary(html)).not.toMatch(/ disabled=""/)
    expect(html).not.toContain('data-testid="shot-table-model-stale"')
  })

  it('兼容协议的 Gemini 被读图腿过滤（选中则标失效），原生 Gemini 与非 Gemini 兼容行照常', () => {
    catalog.text = [
      { value: 'gc', label: 'Gemini Compat', vendor: 'relay', vendorName: 'Relay', modelKey: 'google/gemini-4-neon', meta: { supportsImageInput: true, textProtocol: 'openai-compatible' } },
      { value: 'gn', label: 'Gemini Native', vendor: 'apimart', vendorName: 'APIMart', modelKey: 'gemini-4-neon', meta: { supportsImageInput: true, textProtocol: 'google-generative-ai' } },
      { value: 'cc', label: 'Claude Compat', vendor: 'relay', vendorName: 'Relay', modelKey: 'claude-sonnet-5-5', meta: { supportsImageInput: true } },
    ]
    expect(render({ visionModel: { vendorKey: 'relay', modelKey: 'google/gemini-4-neon' } })).toContain('data-testid="shot-table-model-stale"')
    expect(render({ visionModel: { vendorKey: 'apimart', modelKey: 'gemini-4-neon' } })).not.toContain('data-testid="shot-table-model-stale"')
    expect(render({ visionModel: { vendorKey: 'relay', modelKey: 'claude-sonnet-5-5' } })).not.toContain('data-testid="shot-table-model-stale"')
  })

  it('没选过（自动）且读图目录已确认为空：主按钮切为「连接模型」，不标失效、不放行拆解或改用云端', () => {
    catalog.text = []
    catalog.loading = false
    catalog.status = undefined
    catalog.error = null
    catalog.statusMessage = ''
    const html = render({ status: 'failed', failureKind: 'local-speech' })
    expect(html).not.toContain('data-testid="shot-table-model-stale"')
    expect(html).toContain('data-testid="shot-table-connect-model"')
    expect(html).not.toContain('data-testid="shot-table-restart-deconstruction"')
    expect(html).not.toContain('data-testid="shot-table-retry-cloud"')
  })

  it('目录已确认为空但表上存着旧读图模型：仍给可点的「连接模型」出口', () => {
    catalog.text = []
    catalog.loading = false
    catalog.status = undefined
    catalog.error = null
    catalog.statusMessage = ''
    const html = render({ visionModel: { vendorKey: 'relay', modelKey: 'retired-vl' } })
    expect(html).toContain('data-testid="shot-table-connect-model"')
    expect(html).not.toContain('data-testid="shot-table-restart-deconstruction"')
  })

  it('目录还在加载或读取失败时，不误切到「去接入」，也不把已选模型误报为失效', () => {
    catalog.text = []
    catalog.loading = true
    catalog.status = 'loading'
    catalog.error = null
    catalog.statusMessage = ''
    const loadingEmptyHtml = render({})
    expect(primary(loadingEmptyHtml)).toMatch(/ disabled=""/)
    expect(loadingEmptyHtml).toContain(zhRuntime.modelCatalog.loading)
    expect(loadingEmptyHtml).not.toContain('未连接平台')
    const loadingChosenHtml = render({ visionModel: { vendorKey: 'apimart', modelKey: 'gemini-3.5-flash' } })
    expect(loadingChosenHtml).not.toContain('data-testid="shot-table-model-stale"')

    catalog.loading = false
    catalog.status = 'api_unreachable'
    catalog.error = new Error('ipc down')
    catalog.statusMessage = '模型目录加载失败：ipc down'
    const errorHtml = render({})
    expect(primary(errorHtml)).toMatch(/ disabled=""/)
    expect(errorHtml).toContain(zhRuntime.modelCatalog.loadFailed)
    expect(errorHtml).not.toContain('未连接平台')

    catalog.loading = false
    catalog.status = undefined
    catalog.error = null
    catalog.statusMessage = ''
  })
})

// 拍板稿图 1 下方栏首行：源视频 poster +「拆这条视频：<名> · m:ss」；没有 poster / 时长就不画、不编。
describe('拆解栏首行：源视频', () => {
  const sourceLine = (html: string) => /data-testid="shot-table-source-line"[^>]*>([^<]*)</.exec(html)?.[1] ?? ''
  it('有 poster 与时长：缩略图 + 名字 · m:ss（先取整再拆分，59.6 秒写 1:00）', () => {
    catalog.text = []
    const html = render({}, { sourceThumbnail: 'nomi-local://poster.jpg', sourceSeconds: 59.6 })
    expect(html).toContain('data-testid="shot-table-source-thumbnail"')
    expect(sourceLine(html)).toMatch(/参考片 · 1:00$/)
  })
  it('没有时长：只写名字，不编一个 0:00', () => {
    catalog.text = []
    const html = render({})
    expect(html).not.toContain('data-testid="shot-table-source-thumbnail"')
    expect(sourceLine(html)).not.toContain(':0')
  })
})

// 拍板稿图 4 远档：标题 · 镜数 · 时长 · 没读出几镜 · 关键帧条（最多 6 张）。
describe('远档卡片', () => {
  const row = (index: number, over: Record<string, unknown> = {}) => ({ id: `r${index}`, index, prompt: '', thumbnail: `nomi-local://k${index}.jpg`, ...over })
  const card = (rows: ReturnType<typeof row>[], totalSeconds?: number) => renderToStaticMarkup(React.createElement(ShotTableFarCard, { title: '雨夜参考片', rows, totalSeconds, remade: [] }))
  it('有没读出的镜：写出几镜，关键帧条最多 6 张', () => {
    const html = card(Array.from({ length: 10 }, (_, i) => row(i + 1, i === 2 ? { visionFailed: true } : {})), 15)
    expect(html).toContain('雨夜参考片')
    expect((html.match(/<img /g) ?? []).length).toBe(6)
    expect(html).toMatch(/15s/)
    expect(html).toContain('data-testid="shot-table-far-card"')
  })
  it('全读出：不写问题数（那一行不标红）', () => {
    expect(card([row(1)], 3)).not.toContain('text-nomi-danger')
    expect(card([row(1, { visionFailed: true })], 3)).toContain('text-nomi-danger')
  })
})
