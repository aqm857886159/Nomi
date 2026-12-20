import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { ensureFreshElectronDist, isElectronDistStale } from './ensureFreshElectronDist.mjs'

const cleanups = []
afterEach(() => {
  for (const dir of cleanups.splice(0)) cleanupTestTemp(dir)
})

const ARTIFACT = 'dist-electron/agentLane/laneToolInputBoundary.mjs'
const fresh = () => ({})
const stale = () => { throw new Error('stamp mismatch') }

function setupFixture({ withArtifact = true } = {}) {
  const root = makeTempDir('nomi-fresh-electron-dist-')
  cleanups.push(root)
  if (withArtifact) {
    const distFile = path.join(root, ARTIFACT)
    fs.mkdirSync(path.dirname(distFile), { recursive: true })
    fs.writeFileSync(distFile, 'export const v = 1\n')
  }
  return root
}

describe('ensureFreshElectronDist', () => {
  it('产物齐全且主戳与源码一致时不重建', () => {
    const root = setupFixture()
    let rebuilt = 0
    expect(ensureFreshElectronDist({ repoRoot: root, requiredArtifacts: [ARTIFACT], verify: fresh, rebuild: () => { rebuilt += 1 } })).toBe(false)
    expect(rebuilt).toBe(0)
  })

  it('主戳与源码不一致（或没有主戳）时判定过期并走整包重建，不再另写自己的戳', () => {
    const root = setupFixture()
    let rebuilt = 0
    expect(isElectronDistStale({ repoRoot: root, requiredArtifacts: [ARTIFACT], verify: stale })).toBe(true)
    expect(ensureFreshElectronDist({ repoRoot: root, requiredArtifacts: [ARTIFACT], verify: stale, rebuild: () => { rebuilt += 1 } })).toBe(true)
    expect(rebuilt).toBe(1)
    expect(fs.existsSync(path.join(root, 'dist-electron/.source-tree'))).toBe(false)
  })

  it('主戳没问题，只要任一必需产物缺失仍触发重建', () => {
    const root = setupFixture({ withArtifact: false })
    let rebuilt = 0
    expect(ensureFreshElectronDist({ repoRoot: root, requiredArtifacts: [ARTIFACT], verify: fresh, rebuild: () => { rebuilt += 1 } })).toBe(true)
    expect(rebuilt).toBe(1)
  })
})
