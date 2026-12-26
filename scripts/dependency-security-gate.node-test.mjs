import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import yaml from 'js-yaml'
import { dependencySecurityVerdict, SCAN_JOB, SCAN_PATHS, SCAN_WORKFLOW } from './dependency-security-gate.mjs'

const root = path.resolve(import.meta.dirname, '..')
const run = (conclusion, extra = {}) => ({ workflowName: SCAN_WORKFLOW, name: SCAN_JOB, status: 'COMPLETED', conclusion, startedAt: '2026-12-26T01:00:00Z', ...extra })
const ok = (file, rollup) => dependencySecurityVerdict({ files: [{ path: file }], rollup }).ok

test('改到扫描路径时，只认明确成功；跳过、中立、缺失、没跑完、后来又失败都不算', () => {
  assert.equal(ok('pnpm-lock.yaml', [run('SUCCESS')]), true)
  for (const rollup of [[], [run('SKIPPED')], [run('NEUTRAL')], [run('FAILURE')], [run('', { status: 'IN_PROGRESS' })],
    [run('SUCCESS'), run('FAILURE', { startedAt: '2026-12-26T02:00:00Z' })], [run('SUCCESS', { workflowName: 'Other' })]]) {
    assert.equal(ok('pnpm-lock.yaml', rollup), false, JSON.stringify(rollup))
  }
  assert.equal(ok('scripts/fixtures/dependency-canary/pnpm-lock.yaml', []), false)
})

test('没改到扫描路径，不要求扫描', () => {
  assert.equal(ok('src/App.tsx', []), true)
})

test('路径清单、工作流名、任务名和工作流文件一致', () => {
  const workflow = yaml.load(fs.readFileSync(path.join(root, '.github/workflows/dependency-security.yml'), 'utf8'))
  assert.equal(workflow.name, SCAN_WORKFLOW)
  assert.equal(workflow.jobs.audit.name, SCAN_JOB)
  assert.deepEqual(workflow.on.pull_request.paths, [...SCAN_PATHS])
})
