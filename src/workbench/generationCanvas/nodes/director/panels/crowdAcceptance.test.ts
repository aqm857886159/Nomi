import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'
import { enDirector, zhDirector } from '../../../../../i18n/locales/director'
import { DirectorStoreContext } from '../DirectorEditorContext'
import { createDirectorStore } from '../model/directorStore'
import type { CharacterPlacementApi } from '../scene/creation/useCharacterPlacement'
import { SceneObjectsTab } from './side/SceneObjectsTab'
import { PlacementHud } from './viewport/ViewportOverlays'

// 服务端渲染只读 store 的初始快照；这里让订阅直接读现值，才能在同一个 store 上先选中、再渲染
vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>()
  return {
    ...actual,
    useStore: (api: { getState: () => unknown }, selector: (state: unknown) => unknown) => selector(api.getState()),
  }
})

const languages = [['zh-CN', zhDirector], ['en', enDirector]] as const
async function directorRenderer(lng = 'zh-CN', director: typeof zhDirector | typeof enDirector = zhDirector) {
  const i18n = createInstance()
  const t = await i18n.init({ lng, fallbackLng: false, resources: { [lng]: { translation: { director } } } })
  const render = (node: React.ReactElement) => renderToStaticMarkup(React.createElement(I18nextProvider, { i18n }, node))
  return { render, t }
}

const IDENTITY = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
const crowdSpec = { transform: IDENTITY, rows: 2, cols: 3, spacing: 2, actionId: 'standing_idle', groupName: 'G', memberName: 'M' }
const placing = (crowd: boolean, headingDeg = 0): CharacterPlacementApi => ({ active: true, gender: 'female', headingDeg, crowd: crowd ? { rows: 2, cols: 3, spacing: 2, actionId: 'standing_idle' } : null } as unknown as CharacterPlacementApi)
const boxDraw = { active: false } as never
const h = (placement: CharacterPlacementApi) => React.createElement(PlacementHud, { placement, boxDraw })
const tab = (store: ReturnType<typeof createDirectorStore>) => React.createElement(DirectorStoreContext.Provider, { value: store }, React.createElement(SceneObjectsTab))

describe('placement HUD keeps the instruction short and distinguishes a crowd', () => {
  it.each(languages)('%s: only a crowd needs a label, only a turn needs a heading', async (lng, dict) => {
    const { render, t } = await directorRenderer(lng, dict)
    for (const crowd of [true, false]) {
      const heading = crowd ? -23 : 37
      const initial = render(h(placing(crowd)))
      const turned = render(h(placing(crowd, heading)))
      for (const hud of [initial, turned]) {
        expect(hud).toContain(dict.hud.placementHint)
        expect(hud).not.toContain(dict.creation.female)
        expect(hud).not.toContain(dict.creation.male)
        if (crowd) expect(hud).toContain(dict.creation.crowd)
        else expect(hud).not.toContain(dict.creation.crowd)
      }
      expect(initial).not.toContain('°')
      expect(turned).toContain(t('director.hud.placementHeading', { heading: String(heading) }))
      expect(turned).toContain(String(heading) + '°')
    }
  })
})

describe('outliner shows a crowd group as one folded row', () => {
  it('lists the group only, members stay hidden until the arrow opens them', async () => {
    const { render } = await directorRenderer()
    const store = createDirectorStore({ defaultSceneName: 'S1' })
    store.getState().batchCreateCrowd(crowdSpec)
    expect(store.getState().activeScene().objects).toHaveLength(7)
    const html = render(tab(store))
    expect(html.match(/data-testid="director-outliner-row"/g)).toHaveLength(1)
    expect(html).toContain('>G<')
    expect(html).not.toContain('>M 1<')
  })

  it.each(languages)('%s: group fold arrow button exposes hover title, aria-label, and aria-expanded', async (lng, dict) => {
    const { render } = await directorRenderer(lng, dict)
    const store = createDirectorStore({ defaultSceneName: 'S1' })
    store.getState().batchCreateCrowd(crowdSpec)
    const html = render(tab(store))
    const outliner = dict.outliner as Record<string, string>
    expect(outliner.expandGroup).toBeTruthy()
    expect(outliner.collapseGroup).toBeTruthy()
    expect(html).toContain(`aria-label="${outliner.expandGroup}"`)
    expect(html).toContain(`title="${outliner.expandGroup}"`)
    expect(html).toContain('aria-expanded="false"')
  })
})

describe('outliner keeps the selection visible (every fold state)', () => {
  // 行的 class 写在 data-testid 之前：取「含名字的块」的前一块尾部（该行开标签）加本块
  const rowOf = (markup: string, name: string) => {
    const chunks = markup.split('data-testid="director-outliner-row"')
    const at = chunks.findIndex((chunk) => chunk.includes(`>${name}<`))
    return at < 1 ? '' : chunks[at - 1].slice(chunks[at - 1].lastIndexOf('<div')) + chunks[at].slice(0, 40)
  }

  it.each(languages)('%s: picking a member in the viewport opens its group and highlights the row', async (lng, dict) => {
    const { render } = await directorRenderer(lng, dict)
    const store = createDirectorStore({ defaultSceneName: 'S1' })
    const groupId = store.getState().batchCreateCrowd(crowdSpec)!
    const member = store.getState().activeScene().objects.find((item) => item.parentId === groupId)!
    expect(render(tab(store)).match(/director-outliner-row/g)).toHaveLength(1)
    store.getState().select({ objectId: member.id, multiObjectIds: [], cameraId: null, lightId: null })
    const markup = render(tab(store))
    expect(markup.match(/director-outliner-row/g)).toHaveLength(1 + 6)
    expect(rowOf(markup, member.name)).toContain('bg-nomi-accent-soft')
  })

  it('selecting something outside a group leaves that group folded', async () => {
    const { render } = await directorRenderer()
    const store = createDirectorStore({ defaultSceneName: 'S1' })
    store.getState().batchCreateCrowd(crowdSpec)
    const loose = store.getState().addObject({ type: 'cube', name: 'Loose' } as never)
    store.getState().select({ objectId: loose, multiObjectIds: [], cameraId: null, lightId: null })
    const markup = render(tab(store))
    expect(markup.match(/director-outliner-row/g)).toHaveLength(2)
    expect(rowOf(markup, 'Loose')).toContain('bg-nomi-accent-soft')
  })
})
