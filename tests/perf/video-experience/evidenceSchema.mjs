import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomicSync } from '../../../scripts/lib/atomicFile.mjs'
import { readNodeMetricRuns } from '../../../scripts/perf-scenarios-lib.mjs'

const statuses = ['passed', 'failed', 'capability_unavailable', 'stale_mismatch', 'cancelled']
const privateLocation = /[\\/]+(?:users|home)[\\/]+|[.]gemini|file:\/\/|(?:^|[^a-z0-9])[a-z]:[\\/]|(?:^|["\s])\/(?:private|tmp|var|opt|usr|mnt)\//i

export function assertLeakFreeJson(payload) {
  const text = JSON.stringify(payload, (_, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('non_finite_evidence')
    return value
  })
  if (privateLocation.test(text)) throw new Error('private_location_in_evidence')
}

export function writeJsonAtomic(filePath, payload) {
  assertLeakFreeJson(payload)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileAtomicSync(filePath, JSON.stringify(payload, null, 2) + '\n')
}

export function validateEnvelope(payload) {
  assertLeakFreeJson(payload)
  const { measurement, variant, head, machine, status, runs, metrics, noisy, evidence } = payload
  assert.equal(payload.schemaVersion, 1)
  assert.ok(['M1', 'M3', 'acceptance'].includes(measurement))
  assert.ok(statuses.includes(status))
  assert.match(variant, /\S/)
  assert.match(machine, /\S/)
  assert.match(head, /^[a-f0-9]{40}$/)
  assert.equal(payload.commitSHA, head)
  assert.ok(Number.isInteger(runs) && runs >= 1)
  assert.equal(typeof noisy, 'boolean')
  assert.ok(evidence && typeof evidence === 'object' && !Array.isArray(evidence))
  for (const binary of ['ffmpeg', 'ffprobe']) {
    const version = payload[binary + 'Version'], hash = payload[binary + 'Sha256']
    if (status === 'passed' || version !== null) assert.match(version, /\S/)
    if (status === 'passed' || hash !== null) assert.match(hash, /^[a-f0-9]{64}$/)
  }
  if (status === 'passed') {
    assert.ok(!Object.hasOwn(payload, 'failure'))
    // These rounds compare variants with each other, not with a budget: busy noise cannot be told apart here.
    assert.equal(noisy, false)
    readNodeMetricRuns(payload, ['response'], runs)
  } else {
    assert.ok(payload.failure && typeof payload.failure === 'object')
    assert.deepEqual(metrics, { response: [] })
  }
  return payload
}

export function buildEnvelope({ metadata, measurement, variant, runs, noisy = false, response = [],
  evidence = {}, status = 'passed', failure }) {
  const payload = {
    ...metadata, schemaVersion: 1, measurement, variant, runs, noisy, status, evidence,
    metrics: { response: status === 'passed' ? response : [] },
  }
  if (status !== 'passed') payload.failure = failure ?? { code: status }
  return validateEnvelope(payload)
}

// Keep the registry's interpolation but defer display rounding until after the strict budget check.
export function quantile(samples, q) {
  assert.ok(samples.length && samples.every(Number.isFinite) && q >= 0 && q <= 1)
  const sorted = [...samples].sort((a, b) => a - b)
  const h = (sorted.length - 1) * q
  const i = Math.floor(h)
  return sorted[i] + (h - i) * (sorted[Math.ceil(h)] - sorted[i])
}

export function summarizeSamples(samples) {
  return { runs: samples.length, median: quantile(samples, 0.5), p95: quantile(samples, 0.95), max: Math.max(...samples) }
}
