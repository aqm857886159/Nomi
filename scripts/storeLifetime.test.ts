import { expect, it } from 'vitest'
import { useAssetImportProgressStore } from '../src/workbench/generationCanvas/store/assetImportProgressStore'
import { releaseWorkbenchProjectRuntimeState } from '../src/workbench/project/releaseWorkbenchProjectSession'
import { storeLifetimeRegistry } from '../src/workbench/project/storeLifetime'

it('clears active imports and allows the next project to reuse a settled node ID', () => {
  for (const entry of storeLifetimeRegistry()) {
    if (Object.values(entry.fields).includes('project')) expect(typeof entry.releaseProject, entry.store).toBe('function')
  }
  const { report, clear } = useAssetImportProgressStore.getState()
  const progress = { copiedBytes: 1, totalBytes: 2 }
  report('active', progress)
  clear('settled')
  expect(useAssetImportProgressStore.getState().byNode.active).toEqual(progress)
  expect(useAssetImportProgressStore.getState().settled.settled).toBe(true)
  releaseWorkbenchProjectRuntimeState()
  expect(useAssetImportProgressStore.getState().byNode).toEqual({})
  expect(useAssetImportProgressStore.getState().settled).toEqual({})
  report('settled', progress)
  expect(useAssetImportProgressStore.getState().byNode.settled).toEqual(progress)
  releaseWorkbenchProjectRuntimeState()
})
