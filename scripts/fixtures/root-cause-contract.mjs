import { validateRootCauseChange } from '../root-cause-contracts.mjs'

export const completeContract = {
  __file: 'docs/fixes/fixture-media-boundary.root-cause.json',
  schema_version: 3,
  id: 'fixture-media-boundary',
  problem_type: 'provider_media_boundary',
  symptom: 'The provider receives an invalid image URL.',
  direct_cause: 'An upload URL dereferences to HTML.',
  class_root: 'Uploaded media URLs were trusted by shape instead of verified by bytes.',
  affected_population: ['video tasks with locally uploaded reference images'],
  scope_paths: ['electron/catalog/assetLocalization.ts'],
  entry_points: ['localizeAssetsForVendor'],
  external_sources: [
    { kind: 'official-doc', url: 'https://example.com/docs', checked_at: '2026-08-27', purpose: 'fixture' },
  ],
  invariants: ['HTML is never sent as an image.'],
  regression_tests: ['electron/catalog/assetLocalization.test.ts'],
  generality_proof: 'Every local and inline provider image converges on one byte-verification boundary before upload.',
  shared_boundaries: [
    {
      path: 'electron/catalog/assetLocalization.ts',
      symbol: 'localizeAssetsForVendor',
      responsibility:
        'Reject declared images whose bounded bytes do not match the media contract before any provider request.',
    },
  ],
  same_class_entry_points: [
    {
      path: 'electron/catalog/assetLocalization.ts',
      entry_point: 'localize local-file image',
      disposition: 'enforced',
      evidence: 'Local files pass through localizeAssetsForVendor.',
    },
    {
      path: 'electron/catalog/assetLocalization.ts',
      entry_point: 'localize inline image',
      disposition: 'enforced',
      evidence: 'Inline data payloads pass through the same byte verification.',
    },
  ],
  recurrence: {
    classification: 'recurring',
    reason: 'Every equivalent upload can cross the same unchecked byte boundary.',
    same_class_scan: ['Scanned local files and inline media entering the provider upload boundary.'],
  },
  prevention: {
    kind: 'centralized-boundary',
    enforcement_path: 'electron/catalog/assetLocalization.ts',
    invariant: 'Unverified bytes never reach an upload strategy.',
    failure_mode: 'The shared boundary rejects before network activity.',
    exception_policy: 'none',
    strategy: 'Enforce verified bytes at the shared upload boundary.',
    artifacts: ['electron/catalog/assetLocalization.ts', 'electron/catalog/assetLocalization.test.ts'],
  },
  class_regression_tests: ['electron/catalog/assetLocalization.test.ts'],
  legacy_paths: {
    status: 'not-applicable',
    removed_paths: [],
    rationale:
      'The defect was a missing invariant at the existing shared boundary, not a parallel legacy implementation.',
  },
  dependency_lifecycle: {
    decision: 'not-applicable',
    rationale: 'No third-party runtime or protocol version controls this internal byte boundary.',
    exit_criteria: [],
  },
  migration: 'Existing stored values are validated on their next upload.',
  residual_risks: ['Provider-owned URLs outside the upload boundary are not re-fetched.'],
}

const STRUCTURAL_CONTRACT_FILE = 'docs/fixes/fixture-structural-change.root-cause.json'
export const STRUCTURAL_PATH = 'electron/productionRun/productionRunProjections.ts'
const STRUCTURAL_TEST = 'tests/example/structural-contract.node-test.mjs'
const structuralSource = [
  'export function projectProductionRun() {}',
  'function internalProjection() {}',
  'export { internalProjection as projectInternalProjection };',
].join('\n')
const structuralFiles = new Set([STRUCTURAL_CONTRACT_FILE, STRUCTURAL_PATH, STRUCTURAL_TEST])
export const structuralContract = {
  __file: STRUCTURAL_CONTRACT_FILE,
  schema_version: 3,
  change_kind: 'structural',
  id: 'fixture-structural-change',
  scope_paths: ['electron/productionRun/'],
  regression_tests: [STRUCTURAL_TEST],
  structural_evidence: {
    affected_paths: [STRUCTURAL_PATH],
    preserved_exports: [
      { path: STRUCTURAL_PATH, name: 'projectProductionRun' },
      { path: STRUCTURAL_PATH, name: 'projectInternalProjection' },
    ],
    behavior_preservation: 'The refactor preserves the existing observable behavior.',
    verification_limits:
      'The path/export checks are machine-verified; behavioral equivalence remains supported by the changed test and is a declared claim.',
  },
}

export function validateStructural(
  contract = structuralContract,
  fileContents = new Map([[STRUCTURAL_PATH, structuralSource]]),
) {
  return validateRootCauseChange({
    changedFiles: [STRUCTURAL_PATH, STRUCTURAL_TEST, contract.__file],
    contracts: [contract],
    existingFiles: new Set([...structuralFiles, contract.__file]),
    fileContents,
  })
}
