import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWorld } from '../../tests/world'
import { readCatalog } from '../catalog/catalogStore'
import { catalogAfterWait } from '../catalog/executableModel'
import { spendReferenceKey } from '../shared/contracts/pendingSpendConfirm'
import { resolveProductionReferenceUrls } from './productionReferenceUrls'
import {
  createGenerationReferenceScopeGuard,
  generationReferenceScopeContext,
  generationReferenceScopeDeclarationSnapshot,
  generationReferenceScopeSnapshotFromContext,
  GENERATION_REFERENCE_SCOPE_DECLARATION,
} from './generationReferenceScope'
import type { ExecutionContractV1, PlanCandidate } from './executionContract'
import type { GenerationReferenceScopeGuardInput } from './generationReferenceScope'

const lease = { projectId: 'project-1', immutableProjectUuid: 'uuid-1', projectGeneration: 1, revocationEpoch: 0 }
const candidate: PlanCandidate = {
  candidateId: 'shot-1', revision: 1, moduleId: 'generation.single-shot', providerId: 'apimart', modelId: 'image-model', mode: 'text-to-image',
  prompt: 'a cat', parameters: { size: '1024x1024' }, references: [{ assetId: 'asset-1', contentHash: 'hash-1', version: 1, kind: 'image', role: 'reference' }],
}
const contract: ExecutionContractV1 = { schemaVersion: 1, candidateId: 'shot-1', candidateRevision: 1, moduleId: 'generation.single-shot', moduleVersion: '1.0.0', contractHash: 'contract-1', providerId: 'apimart', modelId: 'image-model', mode: 'text-to-image', prompt: candidate.prompt, parameters: candidate.parameters, references: candidate.references, warnings: [] }
const run = (overrides: Record<string, unknown> = {}) => ({
  runId: 'op-1', projectId: 'project-1', revision: 1, status: 'draft', stageId: 'generation', planVersion: 1,
  generationPlan: { state: 'draft', candidate, cardHidden: false }, jobs: [], ...overrides,
}) as never

const inputFor = (
  readProject: GenerationReferenceScopeGuardInput['readProject'],
  readRun: GenerationReferenceScopeGuardInput['readRun'],
  initialRun = run(),
): GenerationReferenceScopeGuardInput => ({
  lease, operation: { operationId: 'op-1', projectId: 'project-1', candidate, planVersion: 1 }, contract,
  initialRun, readProject, readRun,
})

const baseProject = () => ({ id: 'project-1', immutableProjectUuid: 'uuid-1', projectGeneration: 1, revision: 1, updatedAt: 'project-1' })

function setPath(source: unknown, path: readonly string[], value: unknown): unknown {
  const clone = structuredClone(source)
  let cursor = clone as Record<string, unknown>
  for (const segment of path.slice(0, -1)) cursor = cursor[segment] as Record<string, unknown>
  cursor[path[path.length - 1]] = value
  return clone
}

describe('generation reference scope guard', () => {
  it('derives the guard matrix from one declaration of approved and Nomi-owned fields', () => {
    const currentProject: unknown = baseProject()
    const currentRun: unknown = run({ revision: 1, updatedAt: 'run-1', snapshotCursor: 1, generationPlan: { state: 'draft', candidate, cardHidden: false, updatedAt: 'plan-1', nodeId: 'node-1', canvasDetached: false } })
    const input = inputFor(() => currentProject as never, () => currentRun as never, currentRun as never)
    const baseline = generationReferenceScopeDeclarationSnapshot(input, currentProject as never, currentRun as never)
    const context = generationReferenceScopeContext(input as never, currentProject as never, currentRun as never)

    for (const field of GENERATION_REFERENCE_SCOPE_DECLARATION) {
      const mutatedContext = setPath(context, field.path, `changed:${field.key}`)
      const mutated = generationReferenceScopeSnapshotFromContext(mutatedContext as never)
      if (field.owner === 'user-approved') expect(mutated).not.toEqual(baseline)
      else expect(mutated).toEqual(baseline)
    }

    expect(Object.keys(baseline).sort()).toEqual(
      GENERATION_REFERENCE_SCOPE_DECLARATION.filter((field) => field.owner === 'user-approved').map((field) => field.key).sort(),
    )
  })

  it('ignores Nomi-owned project and canvas projection revision changes during delayed upload', () => {
    let project = baseProject()
    let currentRun = run()
    const assertCurrent = createGenerationReferenceScopeGuard({
      lease, operation: { operationId: 'op-1', projectId: 'project-1', candidate, planVersion: 1 }, contract, initialRun: currentRun,
      readProject: () => project, readRun: () => currentRun,
    })
    project = { ...project, revision: 2 }
    currentRun = run({ revision: 2, generationPlan: { state: 'draft', candidate, cardHidden: false, nodeId: 'node-1' } })
    expect(() => assertCurrent()).not.toThrow()
  })

  it('rejects a user change to the selected shot while upload is in flight', () => {
    let currentRun = run()
    const assertCurrent = createGenerationReferenceScopeGuard({
      lease, operation: { operationId: 'op-1', projectId: 'project-1', candidate, planVersion: 1 }, contract, initialRun: currentRun,
      readProject: () => ({ id: 'project-1', immutableProjectUuid: 'uuid-1', projectGeneration: 1, revision: 1 }), readRun: () => currentRun,
    })
    currentRun = run({ revision: 2, generationPlan: { state: 'draft', candidate: { ...candidate, revision: 2, prompt: 'a fox' }, cardHidden: false } })
    expect(() => assertCurrent()).toThrow('generation_reference_scope_changed')
  })

  it('rejects a user change to the selected reference identity', () => {
    let currentRun = run()
    const assertCurrent = createGenerationReferenceScopeGuard({
      lease, operation: { operationId: 'op-1', projectId: 'project-1', candidate, planVersion: 1 }, contract, initialRun: currentRun,
      readProject: () => ({ id: 'project-1', immutableProjectUuid: 'uuid-1', projectGeneration: 1 }), readRun: () => currentRun,
    })
    currentRun = run({
      generationPlan: {
        state: 'draft',
        cardHidden: false,
        candidate: { ...candidate, references: [{ ...candidate.references![0], assetId: 'asset-2', contentHash: 'hash-2' }] },
      },
    })
    expect(() => assertCurrent()).toThrow('generation_reference_scope_changed')
  })

  it('rejects another process advancing the selected Run state', () => {
    let currentRun = run()
    const assertCurrent = createGenerationReferenceScopeGuard({
      lease, operation: { operationId: 'op-1', projectId: 'project-1', candidate, planVersion: 1 }, contract, initialRun: currentRun,
      readProject: () => ({ id: 'project-1', immutableProjectUuid: 'uuid-1', projectGeneration: 1, revision: 1 }), readRun: () => currentRun,
    })
    currentRun = run({ revision: 2, status: 'submitted' })
    expect(() => assertCurrent()).toThrow('generation_reference_scope_changed')
  })

  it('keeps the old whole-revision criterion red for a Nomi-owned self-write', () => {
    const initialProjectRevision: number = 1
    const currentProjectRevision: number = 2
    const initialRunRevision: number = 1
    const currentRunRevision: number = 2
    const legacyAssertCurrent = () => {
      if (currentProjectRevision !== initialProjectRevision || currentRunRevision !== initialRunRevision) {
        throw new Error('generation_reference_scope_changed')
      }
    }
    expect(legacyAssertCurrent).toThrow('generation_reference_scope_changed')
  })
})

// Prototype at the first transport boundary. No review API, real media or credentials.
describe('single selected character reference before transport', () => {
  const providerId = candidate.providerId
  const a = { ...candidate.references[0]!, role: 'character' as const }
  const b = { ...a, assetId: 'asset-2', contentHash: 'hash-2' }
  const url = (id: string) => `nomi-local://asset/project-1/${id}.png`
  const connection = (baseUrlHint: string) => ({
    key: providerId, name: 'Fixture', baseUrlHint, enabled: true, authType: 'none',
  })

  let settingsDir: string
  beforeEach(() => {
    const world = buildWorld({
      projects: [], builtinSeeds: false, catalog: { vendors: [connection('https://first.invalid')] },
    })
    settingsDir = world.settingsDir
    const leave = world.activate()
    return () => {
      leave()
      world.cleanup()
    }
  })

  function selectedA(options?: { identity?: (project: string, id: string) => typeof a | undefined | Promise<typeof a | undefined> }) {
    const pinned = { ...candidate, references: [a] }
    const plan = { state: 'draft', candidate: pinned, cardHidden: false }
    let current = run({ generationPlan: plan })
    const scope = inputFor(baseProject, () => current, current)
    const checkScope = createGenerationReferenceScopeGuard({
      ...scope, operation: { ...scope.operation, candidate: pinned },
      contract: { ...contract, references: pinned.references },
    })
    const shown = readCatalog('shared')
    const cancel = new AbortController()
    // Both pictures remain intact. The index alone cannot tell which one was chosen.
    const assets = {
      list: () => [a, b].map(({ assetId }) => ({ id: assetId, data: { url: url(assetId), contentType: 'image/png' } })),
      identity: options?.identity ?? ((_project: string, id: string) => [a, b].find(ref => ref.assetId === id)),
    }
    const localize = vi.fn(async (_provider: string, urls: readonly string[]) => urls)
    const resolve = () => resolveProductionReferenceUrls({
      projectId: lease.projectId, providerId, references: pinned.references,
      assertCurrent() {
        cancel.signal.throwIfAborted()
        checkScope()
        catalogAfterWait(shown, providerId)
      },
    }, { assets, localize })
    return {
      resolve, localize,
      selectB() { current = run({ generationPlan: { ...plan, candidate: { ...pinned, references: [b] } } }) },
      reconnect() {
        // Change the same provider in the active world's catalog, without swapping projects.
        buildWorld({
          settingsDir, projects: [], builtinSeeds: false, catalog: { vendors: [connection('https://second.invalid')] },
        }).cleanup()
        const endpoint = (catalog: typeof shown) => catalog.vendors.find(row => row.key === providerId)?.baseUrlHint
        expect(endpoint(shown)).toBe('https://first.invalid')
        expect(endpoint(readCatalog('shared'))).toBe('https://second.invalid')
      },
      dismiss() { cancel.abort(new Error('cancelled')) },
      expire() {
        current = run({ generationPlan: plan, status: 'needs_attention',
          stop: { reason: 'consent_expired', at: '2026-01-01T00:00:00Z' } })
      },
    }
  }

  it('passes only A once, even with B in the same project', async () => {
    const attempt = selectedA()
    expect(await attempt.resolve()).toEqual({ [spendReferenceKey(a)]: url(a.assetId) })
    expect(attempt.localize.mock.calls).toEqual([[providerId, [url(a.assetId)]]])
  })

  it.each([
    ['selectB', 'generation_reference_scope_changed'],
    ['reconnect', 'model-config'],
    ['dismiss', 'cancelled'],
    ['expire', 'generation_reference_scope_changed'],
  ] as const)('refuses %s before even the first transport call', async (change, reason) => {
    const attempt = selectedA()
    attempt[change]()
    const result = attempt.resolve()
    if (change === 'reconnect') await expect(result).rejects.toMatchObject({ refusalCode: reason })
    else await expect(result).rejects.toThrow(reason)
    expect(attempt.localize).not.toHaveBeenCalled()
  })

  it('refuses switching to B while async identity hashing is in flight before calling transport', async () => {
    let releaseHash!: () => void
    let hashStarted!: () => void
    const hashing = new Promise<void>((resolve) => { hashStarted = resolve })
    const attempt = selectedA({
      identity: (_project, id) => {
        hashStarted()
        return new Promise((resolve) => {
          releaseHash = () => resolve([a, b].find((ref) => ref.assetId === id))
        })
      },
    })
    const result = attempt.resolve()
    await hashing
    attempt.selectB()
    releaseHash()
    await expect(result).rejects.toThrow('generation_reference_scope_changed')
    expect(attempt.localize).not.toHaveBeenCalled()
  })

  it('discards a late A result after switching to B without sending B', async () => {
    let releaseTransport!: () => void
    let transportStarted!: () => void
    const inFlight = new Promise<void>((resolve) => { transportStarted = resolve })
    const attempt = selectedA()
    attempt.localize.mockImplementationOnce((_provider, urls) => {
      transportStarted()
      return new Promise((resolve) => {
        releaseTransport = () => resolve(urls)
      })
    })
    const result = attempt.resolve()
    await inFlight
    expect(attempt.localize).toHaveBeenCalledTimes(1)
    attempt.selectB()
    releaseTransport()
    await expect(result).rejects.toThrow('generation_reference_scope_changed')
    expect(attempt.localize.mock.calls).toEqual([[providerId, [url(a.assetId)]]])
  })
})
