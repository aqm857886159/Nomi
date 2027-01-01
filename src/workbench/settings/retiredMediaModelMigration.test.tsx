// @vitest-environment jsdom
// 媒体模态退役全量迁移矩阵（Arch Wave W0-B）：覆盖下架表内每一条 image / video / audio 退役行，
// 验证三态（后继可用 / 后继停用或无钥匙 / 无后继）在设置页默认模型、新建节点默认判定、
// 节点已下线芯片与失败卡后继推荐四处门面上的统一闭环，不静默篡改老节点也不推荐不可用后继。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RETIRED_MODELS, type RetiredModel } from '../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../config/models'
import i18n from '../../i18n'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import type { GenerationModelDefaultMap } from '../generationCanvas/model/generationModelDefaults'
import { resolveSavedGenerationModel } from '../../config/autoGenerationModel'
import { publishRecommendationCatalog } from '../../../tests/parity/generationRecommendations.testkit'
import { resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import { resolveUnavailableModelChip } from '../generationCanvas/nodes/retiredModelChip'
import { pickRetiredSuccessor } from '../generationCanvas/nodes/sameCapabilityAlternative'
import { DefaultGenerationModelsSection } from './DefaultGenerationModelsSection'

const RETIRED_MEDIA_MODELS = RETIRED_MODELS.filter((row) => row.kind !== 'text')
const RETIRED_DEFAULT_MEDIA_MODELS = RETIRED_MEDIA_MODELS.filter(
  (row): row is RetiredModel & { kind: 'image' | 'video' } => row.kind === 'image' || row.kind === 'video',
)

const catalogRow = (
  vendorKey: string,
  modelKey: string,
  labelZh: string,
  kind: 'image' | 'video',
  usable: boolean,
  reason: 'model_disabled' | 'credential_missing' = 'model_disabled',
): ModelCatalogModelDto => ({
  vendorKey,
  modelKey,
  labelZh,
  kind,
  enabled: usable || reason !== 'model_disabled',
  published: true,
  publishedModes: kind === 'image' ? ['text_to_image', 'image_edit'] : ['text_to_video', 'image_to_video'],
  availability: usable ? { usable: true } : { usable: false, reason },
  createdAt: '2026-12-13T00:00:00Z',
  updatedAt: '2026-12-13T00:00:00Z',
})

const toModelOption = (vendorKey: string, modelKey: string, label: string, kind: 'image' | 'video' | 'audio'): ModelOption => ({
  value: modelKey,
  label,
  vendor: vendorKey,
  modelKey,
  kind,
} as ModelOption)

describe('媒体模态退役迁移闭环（image / video / audio 全量三态）', () => {
  it.each(RETIRED_MEDIA_MODELS.map((row) => [`${row.vendorKey}:${row.modelKey}`, row] as const))(
    '%s：节点离线芯片与失败卡后继推荐遵守三态（后继可用 / 后继不可用 / 无后继）',
    (_id, row) => {
      const chip = resolveUnavailableModelChip({
        selectedOption: null,
        vendorKey: row.vendorKey,
        modelKey: row.modelKey,
        candidateCount: 1,
      })
      expect(chip).toEqual({ label: row.label || row.modelKey, retired: true })

      const otherKind = row.kind as 'image' | 'video' | 'audio'
      const unrelatedOption = toModelOption(row.vendorKey, `unrelated-${otherKind}`, `Unrelated ${otherKind}`, otherKind)

      if (row.successor) {
        const successorOption = toModelOption(
          row.successor.vendorKey,
          row.successor.modelKey,
          `Successor ${row.successor.modelKey}`,
          otherKind,
        )
        // 1. 后继可用（在节点模型清单中）→ 精确命中后继
        expect(pickRetiredSuccessor([unrelatedOption, successorOption], { vendorKey: row.vendorKey, modelKey: row.modelKey }))
          .toEqual(successorOption)
        // 2. 后继停用 / 缺钥匙（不在可用清单中）→ 返回 null，绝不拿同能力其它模型顶替
        expect(pickRetiredSuccessor([unrelatedOption], { vendorKey: row.vendorKey, modelKey: row.modelKey }))
          .toBeNull()
      } else {
        // 3. 无后继（successor === null）→ 返回 null
        expect(pickRetiredSuccessor([unrelatedOption], { vendorKey: row.vendorKey, modelKey: row.modelKey }))
          .toBeNull()
      }
    },
  )

  describe('设置页默认生成模型 + 新建节点默认解析（覆盖全部 image / video 退役行）', () => {
    let container: HTMLDivElement
    let root: ReturnType<typeof createRoot>
    let initialLanguage: string

    beforeEach(async () => {
      initialLanguage = i18n.language
      await i18n.changeLanguage('zh-CN')
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
      vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
      vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      }))
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
    })

    afterEach(async () => {
      await act(async () => root.unmount())
      container.remove()
      document.body.innerHTML = ''
      vi.unstubAllGlobals()
      await i18n.changeLanguage(initialLanguage)
    })

    const renderSection = async (
      models: readonly ModelCatalogModelDto[],
      defaults: GenerationModelDefaultMap,
      onChange: (next: GenerationModelDefaultMap) => void = () => {},
    ) => {
      await act(async () => {
        resetCatalogStoreForTests()
        publishRecommendationCatalog(models, { schemaVersion: 2, byKind: defaults })
        root.render(
          <MantineProvider env="test">
            <DefaultGenerationModelsSection
              models={models}
              vendorNameOf={(v) => v}
              defaults={defaults}
              onChange={onChange}
            />
          </MantineProvider>,
        )
      })
    }

    it.each(RETIRED_DEFAULT_MEDIA_MODELS.map((row) => [`${row.vendorKey}:${row.modelKey}`, row] as const))(
      '%s：后继可用提供一键「换成」，后继停用/无钥匙与无后继均不误推、且新卡回退自动',
      async (_id, row) => {
        const autoFallback = catalogRow(
          'apimart',
          row.kind === 'image' ? 'gpt-image-2.6-sunburst' : 'doubao-seedance-2.5',
          row.kind === 'image' ? 'GPT Image 2.6 Sunburst' : 'Seedance 2.5',
          row.kind,
          true,
        )
        const defaults: GenerationModelDefaultMap = { [row.kind]: { vendorKey: row.vendorKey, modelKey: row.modelKey } }
        const rowAnchor = row.kind === 'image' ? 'policy.default-image-row' : 'policy.default-video-row'
        const taskKind = row.kind === 'image' ? 'text_to_image' : 'text_to_video'
        const autoOption = toModelOption(autoFallback.vendorKey, autoFallback.modelKey, autoFallback.labelZh, row.kind)

        // 新建节点默认解析：退役偏好不在可用候选里 → 返回 undefined，交由 resolveAutoGenerationModel 兜底
        expect(resolveSavedGenerationModel({ options: [autoOption], taskKind, recommendations: null })).toBeUndefined()

        if (row.successor) {
          const successorLabel = `Active ${row.successor.modelKey}`
          const successorUsable = catalogRow(row.successor.vendorKey, row.successor.modelKey, successorLabel, row.kind, true)

          // 1. 后继可用 → 展示「已下线 · 用自动（X）」+ 一键「换成〈后继〉」，不点不改，点了改写成后继
          const onChange = vi.fn()
          await renderSection([autoFallback, successorUsable], defaults, onChange)
          expect(container.querySelector(`[data-board="${rowAnchor}"] button`)?.textContent)
            .toBe(i18n.t('settings.ai.defaultModels.retired', { model: autoFallback.labelZh }))
          const switchBtn = container.querySelector<HTMLButtonElement>('[data-board="retired.settings-switch"]')
          expect(switchBtn?.textContent).toBe(i18n.t('settings.ai.defaultModels.switchTo', { model: successorLabel }))
          expect(onChange).not.toHaveBeenCalled()
          await act(async () => switchBtn!.click())
          expect(onChange).toHaveBeenCalledWith({ [row.kind]: { vendorKey: row.successor.vendorKey, modelKey: row.successor.modelKey } })

          // 2a. 后继停用 → 绝不出「换成」按钮
          const successorDisabled = catalogRow(row.successor.vendorKey, row.successor.modelKey, successorLabel, row.kind, false, 'model_disabled')
          await renderSection([autoFallback, successorDisabled], defaults)
          expect(container.querySelector(`[data-board="${rowAnchor}"] button`)?.textContent)
            .toBe(i18n.t('settings.ai.defaultModels.retired', { model: autoFallback.labelZh }))
          expect(container.querySelector('[data-board="retired.settings-switch"]')).toBeNull()

          // 2b. 后继供应商缺钥匙 → 绝不出「换成」按钮
          const successorNoKey = catalogRow(row.successor.vendorKey, row.successor.modelKey, successorLabel, row.kind, false, 'credential_missing')
          await renderSection([autoFallback, successorNoKey], defaults)
          expect(container.querySelector('[data-board="retired.settings-switch"]')).toBeNull()
        } else {
          // 3. 无后继（successor === null）→ 展示「已下线 · 用自动（X）」，无「换成」按钮
          await renderSection([autoFallback], defaults)
          expect(container.querySelector(`[data-board="${rowAnchor}"] button`)?.textContent)
            .toBe(i18n.t('settings.ai.defaultModels.retired', { model: autoFallback.labelZh }))
          expect(container.querySelector('[data-board="retired.settings-switch"]')).toBeNull()

          // 且无任何可用自动模型时展示 retiredNoAuto
          await renderSection([], defaults)
          expect(container.querySelector(`[data-board="${rowAnchor}"] button`)?.textContent)
            .toBe(i18n.t('settings.ai.defaultModels.retiredNoAuto'))
          expect(container.querySelector('[data-board="retired.settings-switch"]')).toBeNull()
        }
      },
    )
  })
})
