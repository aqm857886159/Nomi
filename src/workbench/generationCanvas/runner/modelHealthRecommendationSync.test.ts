import { afterEach, describe, expect, it, vi } from 'vitest'
import { installModelHealthRecommendationSync, recordModelFailure, recordModelSuccess, resetModelHealthMemory } from './modelHealthMemory'

const STORAGE_KEY = 'nomi:model-health:v2'
const DAY = 24 * 60 * 60 * 1000
const failing = { vendor: 'kie', modelKey: 'gpt-image-2' }
const peer = { vendor: 'apimart', modelKey: failing.modelKey }
let cleanup: (() => void) | undefined

function setup(initial: Record<string, unknown> = {}) {
  const values = new Map([[STORAGE_KEY, JSON.stringify(initial)]])
  const update = vi.fn(async (_entries: unknown) => undefined)
  const target = Object.assign(new EventTarget(), { nomiDesktop: { modelCatalog: { updateRecommendationHealth: update } } })
  vi.stubGlobal('window', target)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  cleanup = installModelHealthRecommendationSync()
  const storageEvent = (key: string | null) => target.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: '{}' }))
  return { update, values, storageEvent }
}

afterEach(() => {
  cleanup?.()
  vi.unstubAllGlobals()
  resetModelHealthMemory()
})

describe('main-process generation recommendation health', () => {
  it('publishes newly ailing identities and recovery from the existing attempt recorder', () => {
    const { update } = setup()
    expect(update.mock.calls).toEqual([[[]]])
    const now = Date.now()
    recordModelFailure(failing, now)
    expect(update).toHaveBeenCalledTimes(1)
    recordModelFailure(failing, now)
    expect(update).toHaveBeenLastCalledWith([{ legacyKey: 'kie::gpt-image-2', until: now + DAY }])
    recordModelFailure(peer, now)
    expect(update).toHaveBeenCalledTimes(2)
    recordModelSuccess(peer)
    expect(update).toHaveBeenCalledTimes(2)
    recordModelSuccess(failing)
    expect(update).toHaveBeenLastCalledWith([])
    expect(update).toHaveBeenCalledTimes(3)
    recordModelFailure(failing, now)
    recordModelFailure(failing, now)
    resetModelHealthMemory()
    expect(update).toHaveBeenLastCalledWith([])
    expect(update).toHaveBeenCalledTimes(5)
  })

  it('publishes existing v2 memory on startup and rereads shared storage on other-window updates', () => {
    const now = Date.now()
    const { update, values, storageEvent } = setup({
      'relay::model::variant': { fails: 2, lastFailAt: now },
      'kie::gpt-image-2': { fails: 1, lastFailAt: now },
      'apimart::gpt-image-2': { fails: 3, lastFailAt: now - DAY - 1 },
    })
    expect(update.mock.calls).toEqual([[[{ legacyKey: 'relay::model::variant', until: now + DAY }]]])
    values.set(STORAGE_KEY, JSON.stringify({ 'apimart::gpt-image-2': { fails: 2, lastFailAt: now } }))
    storageEvent('other-preference')
    expect(update).toHaveBeenCalledTimes(1)
    storageEvent(STORAGE_KEY)
    expect(update).toHaveBeenLastCalledWith([{ legacyKey: 'apimart::gpt-image-2', until: now + DAY }])
    storageEvent(STORAGE_KEY)
    expect(update).toHaveBeenCalledTimes(2)
    values.clear()
    storageEvent(null)
    expect(update).toHaveBeenLastCalledWith([])
    expect(update).toHaveBeenCalledTimes(3)
  })
})
