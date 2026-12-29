import i18n from '../../../../i18n'
import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import ShotComposerBar from './ShotComposerBar'
import { seedModelCatalogForTests } from '../../../../config/modelCatalogCache'
import type { ModelCatalogModelDto } from '../../../api/modelCatalogApi'

/**
 * 分镜镜头行记着的模型已下架（2026-12-06 用户拍板 RetiredModels 板）：模型格和画布节点同一个说法——原名 +「已下线」，
 * 不再印「默认模型」冒充。量法同 ShotComposerBar.imageMode.test：把设计系统下拉换成记属性的替身，取模型那一颗。
 */
type SelectOption = { value: string; label: string; disabled?: boolean; trailing?: string; trailingTone?: string; boardAnchor?: string }
type SelectProps = { ariaLabel?: string; value: string; options: SelectOption[]; triggerBadge?: { text: string } }
const selects: SelectProps[] = []

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../../../design', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../design')>(),
  NomiSelect: (props: SelectProps) => { selects.push(props); return null },
}))

const GPT_IMAGE = { value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', modelKey: 'gpt-image-2', kind: 'image' } as ModelOption

const shot = (modelKey: string): PlanShot => ({
  index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 3, anchorIds: [], prompt: '雨夜巷口', modelKey, modelVendor: 'apimart',
})

function renderShot(modelKey: string, modelOptions: ModelOption[] = [GPT_IMAGE]) {
  selects.length = 0
  const html = renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
    shot: shot(modelKey), modelOptions, onGenerate: vi.fn(), aspect: '16:9', onChangeAspect: () => {}, onUpdate: () => {},
  })))
  const select = selects.find((candidate) => candidate.ariaLabel === 'generationCommon.parameters.model')
  if (!select) throw new Error('分镜行没有模型格')
  return { select, html }
}

const row = (vendorKey: string, modelKey: string, labelZh: string, kind: 'image' | 'video' = 'image', availability?: { usable: boolean; reason?: string }) => ({ vendorKey, modelKey, labelZh, kind, enabled: Boolean(availability), ...(availability ? { availability } : {}), createdAt: '', updatedAt: '' }) as unknown as ModelCatalogModelDto
beforeAll(() => seedModelCatalogForTests({ ok: true, counts: { vendors: 1, enabledVendors: 0, models: 3, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] } as Parameters<typeof seedModelCatalogForTests>[0], [], [row('apimart', 'doubao-seedance-2.5', 'Seedance 2.5', 'video'), row('relay-b', 'zz-shared', 'Shared B'), row('apimart', 'paused-img', 'Paused Img', 'image', { usable: false, reason: 'model_paused' })]))

describe('分镜行：记着的模型已下架 → 原名 +「已下线」', () => {
  it('正例：Nano Banana 第一代（下架表登记、目录已无）→ 格子印原名带小标，下拉顶上一行置灰', () => {
    const { select } = renderShot('gemini-2.5-flash-image-preview')
    expect(select.triggerBadge?.text).toBe('generationCommon.parameters.retired')
    expect(select.options[0]).toMatchObject({ label: 'Nano Banana', disabled: true, trailing: 'generationCommon.parameters.retired' })
    expect(select.value).toBe(select.options[0]!.value)
  })

  it('反例：目录里还有的模型 → 原样，没有下架行', () => {
    const { select } = renderShot('gpt-image-2')
    expect(select.triggerBadge).toBeUndefined()
    expect(select.value, '选中的是目录里那一行').not.toBe('')
    expect(select.options.find((option) => option.value === select.value)?.disabled).toBeFalsy()
    expect(select.options.some((option) => option.disabled && option.trailing === 'generationCommon.parameters.retired')).toBe(false)
  })

  it('记着供应商、目录里没有、下架表也没登记 → 写「原来的模型」（不可点），不露 id、不冒称已下线', () => {
    const { select } = renderShot('some-unknown-model')
    expect(select.triggerBadge).toBeUndefined()
    expect(select.options.find((option) => option.value === select.value)).toMatchObject({ label: i18n.t('generationCommon.parameters.originalModel'), disabled: true })
  })

  it.each([
    { key: 'seedream-4-0', label: i18n.t('generationCommon.parameters.originalModel'), retired: false },
    { key: 'gemini-2.5-flash-image-preview', label: 'Nano Banana', retired: true },
  ])('空目录仍显示 $label 并保留生成按钮', ({ key, label, retired }) => {
    const { select, html } = renderShot(key, [])
    const row = select.options.find((option) => option.value === select.value)
    expect(row).toMatchObject({ label, disabled: true })
    const badge = retired ? 'generationCommon.parameters.retired' : undefined
    expect(select.triggerBadge?.text).toBe(badge)
    expect(row?.trailing).toBe(badge)
    expect(row?.trailingTone).toBe(retired ? 'danger' : undefined)
    expect(row?.boardAnchor).toBe(retired ? 'retired.node-model-row' : undefined)
    expect(html).toContain('data-storyboard-generate-state="idle"')
    expect(html).not.toContain('data-composer-connect')
  })
})

describe('分镜行：模型胶囊只显示目录显示名（没接供应商也一样）', () => {
  it('目标：镜头存的是内置 key、没有任何已接模型 → 胶囊文字是目录显示名，不是原始 id，也不是空', () => {
    const { select } = renderShot('doubao-seedance-2.5', [])
    const row = select.options.find((option) => option.value === select.value)
    expect(row?.label).toBe('Seedance 2.5')
    expect(row?.label).not.toBe('doubao-seedance-2.5')
    expect(select.triggerBadge).toBeUndefined()
  })

  it('还有别家候选、但这个模型那家没接 → 仍看得见是哪个模型（不退成「选择模型」）', () => {
    const { select } = renderShot('doubao-seedance-2.5', [GPT_IMAGE])
    expect(select.options.find((option) => option.value === select.value)?.label).toBe('Seedance 2.5')
  })

  it('已删供应商与其他候选同型号，也不能写成另一家的名字', () => {
    const other: ModelOption = { ...GPT_IMAGE, modelKey: 'zz-shared', vendor: 'relay-b', value: 'zz-shared', label: 'Shared B' }
    const { select } = renderShot('zz-shared', [other])
    expect(select.options.find((option) => option.value === select.value)).toMatchObject({
      label: i18n.t('generationCommon.parameters.originalModel'), disabled: true,
    })
  })

  it('目录里找不到（真下架 / 第三方已删）写「原来的模型」，不露 id', () => {
    const { select } = renderShot('some-removed-third-party-model', [])
    expect(select.options.find((option) => option.value === select.value)?.label).toBe(i18n.t('generationCommon.parameters.originalModel'))
  })

  it('分镜行选中的模型被名单停住：胶囊带停用标，按张出图按钮置灰且写停用原因', () => {
    const { select, html } = renderShot('paused-img', [GPT_IMAGE])
    expect(select.triggerBadge?.text).toBe('common.pausedWord')
    expect(select.options[0]).toMatchObject({ label: 'Paused Img', disabled: true })
    expect(html).toContain('disabled=""')
    expect(html).toContain('title="common.modelPaused"')
  })
})
