import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { resolveLocalRuntimeAsset } from '../../electron/protocol/localRuntimeAssets'
import { ONBOARDING_DEMO_RUNTIME_URLS } from '../../src/ui/onboarding/apimartConnectRoute'

it.each(Object.entries(ONBOARDING_DEMO_RUNTIME_URLS))('%s resolves to a non-empty bundled demo file (%s)', (_, url) => {
  const fileName = path.posix.basename(new URL(url).pathname)
  expect(url).toBe(`nomi-local://runtime/onboarding-demo/${fileName}`)

  const target = resolveLocalRuntimeAsset(['onboarding-demo', fileName])
  const dir = path.resolve(__dirname, '../../resources/onboarding-demo')
  const filePath = path.join(dir, fileName)
  expect(target?.filePath).toBe(filePath)
  // Check the exact spelling even on case-insensitive development machines.
  expect(fs.readdirSync(dir)).toContain(fileName)
  const file = fs.lstatSync(filePath)
  expect(file.isFile()).toBe(true)
  expect(file.size).toBeGreaterThan(0)
})
