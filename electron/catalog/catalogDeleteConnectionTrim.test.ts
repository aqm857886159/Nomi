import { safeStorage } from 'electron'
import { expect, it, vi } from 'vitest'
import { buildWorld } from '../../tests/world'
import { mutateCatalog, readCatalog } from './catalogStore'

it('also trims at the transaction boundary for direct catalog callers, including suppression', () => {
  const world = buildWorld({ builtinSeeds: false, projects: [] })
  const restore = world.activate()
  const encryption = vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true)
  try {
    const vendorKey = 'relay'
    mutateCatalog(tx => {
      for (const key of [vendorKey, 'other']) {
        tx.upsertVendor({ key, name: 'Provider ' + key, baseUrlHint: 'https://example.test/v1', authType: 'bearer' })
        tx.upsertApiKey(key, { apiKey: 'private-' + key })
        for (const modelKey of ['a', 'b', 'keep']) {
          tx.upsertModel({ vendorKey: key, modelKey, labelZh: 'Image ' + modelKey, kind: 'image' })
          tx.upsertMapping({ vendorKey: key, modelKey, taskKind: 'text_to_image', create: { method: 'POST', path: '/images' } })
        }
      }
    })
    const before = readCatalog()
    mutateCatalog(tx => tx.deleteConnection('  relay  ', true))
    const after = readCatalog()
    expect(after.suppressedBuiltinVendors).toContain(vendorKey)
    expect(after.vendors.map(row => row.key)).toEqual(['other'])
    expect(after.apiKeysByVendor[vendorKey]).toBeUndefined()
    expect(after.models.every(row => row.vendorKey === 'other')).toBe(true)
    expect(after.apiKeysByVendor.other).toEqual(before.apiKeysByVendor.other)
    expect(after.models).toEqual(before.models.filter(row => row.vendorKey === 'other'))
    expect(after.mappings).toEqual(before.mappings.filter(row => row.vendorKey === 'other'))
  } finally {
    encryption.mockRestore()
    restore()
    world.cleanup()
  }
})
