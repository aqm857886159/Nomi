import { expect, it, type MockInstance } from 'vitest'
import * as taskApi from './taskApi'

// The three canvas retrieval suites still expose a negative spy in their own vi.mock factories.
// Describe only their reset method, never a callable renderer API. Remove with those fixtures.
declare module './taskApi' {
  const mintSpendGrant: Pick<MockInstance, 'mockClear'>
}

it('has no renderer spend authority even though retrieval fixtures track forbidden calls', () => {
  expect(taskApi).not.toHaveProperty('mintSpendGrant')
})
