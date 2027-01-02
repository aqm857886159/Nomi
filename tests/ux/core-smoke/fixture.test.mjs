import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { closeCoreSmoke } from './fixture.mjs'

const temps = []
afterEach(() => { for (const dir of temps.splice(0)) cleanupTestTemp(dir) })

describe('core smoke fixture teardown', () => {
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('uses launcher cleanup and preserves close errors (launcher=%s, provider=%s)', async (launcherFails, providerFails) => {
    const tempRoot = makeTempDir('nomi-core-smoke-teardown-')
    const evidenceRoot = makeTempDir('nomi-core-smoke-evidence-')
    temps.push(tempRoot, evidenceRoot)
    const evidence = path.join(evidenceRoot, 'walk.json')
    fs.writeFileSync(evidence, '{}')
    const calls = []
    const launcherError = new Error('isolated launcher close failed')
    const providerError = new Error('synthetic provider close failed')
    const launched = {
      app: { async close() { calls.push('raw app close') } },
      async close() {
        calls.push('launcher close')
        cleanupTestTemp(tempRoot)
        if (launcherFails) throw launcherError
      },
    }
    const provisioned = {
      async close() {
        calls.push('provider close')
        if (providerFails) throw providerError
      },
    }

    const closing = closeCoreSmoke(launched, provisioned)
    if (launcherFails && providerFails) {
      await expect(closing).rejects.toMatchObject({ errors: [launcherError, providerError] })
    } else if (launcherFails || providerFails) {
      await expect(closing).rejects.toBe(launcherFails ? launcherError : providerError)
    } else {
      await expect(closing).resolves.toBeUndefined()
    }
    expect(calls).toEqual(['launcher close', 'provider close'])
    expect(fs.existsSync(tempRoot)).toBe(false)
    expect(fs.readFileSync(evidence, 'utf8')).toBe('{}')
  })
})
