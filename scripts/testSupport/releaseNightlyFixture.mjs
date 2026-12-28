export const repository = 'example/Nomi'
export const candidateSha = 'b841fe1f26707ea1ca12f1ab470cfea28800755c'
export const evaluationDate = '2026-12-20'

// PR #1924, issuecomment-7879418307 and #1121: the eight new reds as of Dec 19,
// first observed on Dec 17 (4), Dec 18 (3), Dec 19 (1). Replay together, not a single run.
export const eight = [
  'tests/ux/mcp-connection-status.walk.mjs',
  'tests/ux/mcp-connection-truthfulness.walk.mjs',
  'tests/ux/mcp-key-window.walk.mjs',
  'tests/ux/windows-freeze-sweep.walk.mjs',
  'tests/ux/agent-conversation-follow.walk.mjs',
  'tests/ux/generation-lock-exit-late-result.walk.mjs',
  'tests/ux/generation-lock-exit.walk.mjs',
  'tests/ux/apimart-text-brains-real.rehearsal.walk.mjs',
]
export const packaged = 'tests/ux/packaged-mcp-smoke.e2e.mjs'
export const perf = 'document-long-typing'
export const waiver = { walk: eight[0], reason: 'Fixture-only assertion', owner: '@test-owner', expires_on: '2026-12-21' }

export function fixture(reds = [], waivers = [], walks = eight) {
  const run = {
    id: 50470088904, run_number: 86, run_attempt: 1, head_sha: candidateSha,
    path: '.github/workflows/nightly-walkthroughs.yml', head_repository: { full_name: repository },
    event: 'schedule', status: 'completed', conclusion: reds.length ? 'failure' : 'success',
  }
  const jobStart = '2026-12-20T06:00:00Z'
  const jobEnd = '2026-12-20T06:30:00Z'
  const receipt = { sha: candidateSha, run: String(run.id), attempt: '1' }
  const expected = [
    { batch: '0', walks }, { batch: 'packaged-mac', walks: [packaged] }, { batch: 'perf-smoke', walks: [perf] },
    { batch: 'paid-rehearsal', walks: [] },
  ]
  const manifests = expected.map((entry) => ({ ...receipt, time: '2026-12-20T06:01:00Z', ...structuredClone(entry) }))
  const sentinels = expected.map(({ batch, walks }) => ({
    ...receipt, time: '2026-12-20T06:29:00Z', batch, result: walks.some((walk) => reds.includes(walk)) ? 'failure' : 'success',
  }))
  const rows = expected.flatMap(({ batch, walks }) => walks.map((walk) => ({
    batch, walk, status: reds.includes(walk) ? 1 : 0, seconds: 9, log: 'walk.log',
  })))
  function job(name, conclusion, step) {
    return {
      name, run_id: run.id, run_attempt: run.run_attempt, head_sha: candidateSha, status: 'completed', conclusion,
      started_at: jobStart, completed_at: jobEnd,
      steps: [{ name: step, status: 'completed', conclusion }],
    }
  }
  const jobs = [
    job('Walk batch 0', sentinels[0].result, 'Run non-paid walkthrough batch'),
    job('Packaged smoke (macOS)', sentinels[1].result, 'Package macOS app and run packaged smoke'),
    job('Perf scenario smoke', sentinels[2].result, 'Run perf scenario smoke (one run each, data or no-data)'),
    job('Walk batch paid-rehearsal', sentinels[3].result, 'Run paid-walk rehearsals (no key, zero spend)'),
    job('List baseline rows that can be removed', 'success', 'Run node scripts/report-shrunk-baselines.mjs'),
    { ...job('Perf compare', 'skipped'), steps: [] },
    job('Summarize nightly walkthroughs', 'success', 'Publish summary and update issue'),
  ]
  return { candidateSha, repository, run, expected, manifests, sentinels, rows, jobs, waiverFile: { waivers }, evaluationDate }
}
