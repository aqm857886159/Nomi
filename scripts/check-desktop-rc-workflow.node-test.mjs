import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workflow = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/desktop-rc.yml'), 'utf8'))

test('desktop RC gives gates and journeys independent budgets and requires both before packaging', () => {
  const { validate, 'validate-journeys': journeys, macos, windows, finalize } = workflow.jobs
  assert.equal(validate['timeout-minutes'], 100)
  assert.equal(journeys['timeout-minutes'], 45)
  assert.equal(validate.needs, undefined)
  assert.equal(journeys.needs, undefined)
  assert.ok(validate.steps.some(step => step.run === 'pnpm run gates'))
  // `verify:` 不在每次请求都跑的那一串里，发版这里不点名就没人跑了
  assert.ok(validate.steps.some(step => step.run === 'pnpm run verify:icons && pnpm run verify:release-notes'))
  assert.ok(!validate.steps.some(step => step.run?.includes('xvfb-run')))
  assert.ok(!journeys.steps.some(step => step.run === 'pnpm run gates'))
  const install = journeys.steps.findIndex(step => step.run === 'pnpm install --frozen-lockfile')
  const build = journeys.steps.findIndex(step => step.run === 'pnpm run build')
  assert.ok(install >= 0 && install < build)
  assert.ok(build < journeys.steps.findIndex(step => step.run?.includes('xvfb-run')))
  for (const job of [macos, windows, finalize]) {
    assert.ok(Array.isArray(job.needs))
    assert.ok(job.needs.includes('validate'))
    assert.ok(job.needs.includes('validate-journeys'))
  }
  for (const platform of ['macos', 'windows']) assert.ok(finalize.needs.includes(platform))
})

test('desktop RC collects every release-critical journey before deciding', () => {
  const steps = workflow.jobs['validate-journeys'].steps
  const names = [
    'Electron smoke journeys',
    'Real user journey suite',
    'Clip editing journey',
    'Production MCP journey',
    'MCP journey suite',
    'MCP elicitation journey',
    'Canvas performance RC journey',
  ]
  for (const name of names) {
    const step = steps.find((candidate) => candidate.name === name)
    assert.ok(step, `${name} must remain in the RC workflow`)
    assert.equal(step.if, undefined, `${name} must run on every candidate`)
    assert.equal(step['continue-on-error'], true, `${name} must not hide later release-critical failures`)
    assert.equal(step['timeout-minutes'], 20, `${name} needs a bounded timeout so a hang cannot hide later evidence`)
    assert.ok(step.id, `${name} needs an id for the final outcome summary`)
    assert.equal(typeof step.run, 'string')
  }

  const summary = steps.find((step) => step.name === 'Release-critical journey summary')
  assert.ok(summary)
  assert.equal(summary.if, 'always()')
  assert.equal(summary.run, 'node scripts/summarize-e2e-chain.mjs')
  assert.equal(summary['continue-on-error'], undefined)
  const ids = steps.filter(step => names.includes(step.name)).map(step => step.id)
  assert.equal(new Set(ids).size, names.length)
  assert.equal(summary.env.CHAIN, ids.map(id => `${id}:\${{ steps.${id}.outcome }}`).join(' '))

  const upload = steps.find((step) => step.name === 'Upload release-critical evidence')
  assert.ok(upload)
  assert.equal(upload.if, 'always()')
  assert.equal(upload.uses, 'actions/upload-artifact@v4')
})

test('desktop RC canvas performance journey opts into the foreground its instrument declares', () => {
  const step = workflow.jobs['validate-journeys'].steps.find((candidate) => candidate.name === 'Canvas performance RC journey')
  // 量具声明了前台：CI 虚拟屏上不显式放行就整条按 125 跳过，continue-on-error 下发版前看不出来
  assert.equal(step.env?.NOMI_WALK_FOREGROUND_OK, '1')
})

test('desktop RC verifies both checkouts against the dispatched commit before validation', () => {
  for (const job of ['validate', 'validate-journeys']) {
    const steps = workflow.jobs[job].steps
    assert.equal(steps[0].with.ref, '${{ inputs.ref }}')
    const guardIndex = steps.findIndex((step) => step.name === 'Verify workflow ref matches dispatched commit')
    assert.equal(guardIndex, 1, 'the ref guard must be the first step after checkout')
    const guard = steps[guardIndex]
    assert.equal(guard.run, 'node scripts/verify-workflow-ref.mjs')
    assert.equal(guard.env.WORKFLOW_REF, '${{ inputs.ref }}')
    assert.equal(guard.env.WORKFLOW_SHA, '${{ github.sha }}')
    assert.equal(guard.env.TRIGGER_REF, '${{ github.ref }}')
    assert.equal(guard.env.TRIGGER_EVENT, '${{ github.event_name }}')
  }
})

test('desktop RC audits every packaged platform against its budget before uploading the candidate', () => {
  // docs/plan/2026-09-28-release-audit.md §3 A：包体审计是候选包能不能出门的判据之一。
  // 它红了必须让作业红（不许 continue-on-error），报告无论红绿都要上传，审计必须排在候选包上传之前。
  const expectations = {
    windows: { upload: 'rc-windows', reports: ['release/package-audit-win32-x64.json'], packaged: ['release/win-unpacked --installer release/Nomi-win-x64.exe'] },
    macos: {
      upload: 'rc-macos',
      reports: ['release/package-audit-darwin-arm64.json', 'release/package-audit-darwin-x64.json'],
      packaged: [
        'release/mac-arm64/Nomi.app --installer release/Nomi-mac-arm64.dmg --installer release/Nomi-mac-arm64.zip',
        'release/mac/Nomi.app --installer release/Nomi-mac-x64.dmg --installer release/Nomi-mac-x64.zip',
      ],
    },
  }
  for (const [jobName, expected] of Object.entries(expectations)) {
    const steps = workflow.jobs[jobName].steps
    const auditIndex = steps.findIndex((step) => typeof step.run === 'string' && step.run.includes('node scripts/audit-package.mjs'))
    assert.ok(auditIndex >= 0, `${jobName} must run scripts/audit-package.mjs`)
    const audit = steps[auditIndex]
    assert.equal(audit['continue-on-error'], undefined, `${jobName}: an over-budget package must fail the job`)
    assert.equal(audit.if, undefined, `${jobName}: the audit must run on every candidate`)
    for (const target of expected.packaged) assert.ok(audit.run.includes(`node scripts/audit-package.mjs ${target}`), `${jobName} audits ${target}`)
    for (const report of expected.reports) assert.ok(audit.run.includes(`--report ${report}`), `${jobName} writes ${report}`)
    const reportUpload = steps.find((step) => step.uses === 'actions/upload-artifact@v4' && step.with?.path === 'release/package-audit-*.json')
    assert.ok(reportUpload, `${jobName} uploads the audit report`)
    assert.equal(reportUpload.if, 'always()', `${jobName}: the report must be uploaded even when the audit fails`)
    const candidateIndex = steps.findIndex((step) => step.uses === 'actions/upload-artifact@v4' && step.with?.name === expected.upload)
    assert.ok(candidateIndex > auditIndex, `${jobName}: the candidate is uploaded only after the audit passed`)
    // ffmpeg/ffprobe 平台目标检查已并进包体审计，不许再留一个并行的入口。
    assert.ok(!steps.some((step) => typeof step.run === 'string' && step.run.includes('audit-packaged-media.cjs')), `${jobName}: media target check lives inside audit-package`)
  }
})

test('desktop RC audits every lockfile and a finding stops the candidate', () => {
  const { 'dependency-audit': audit, finalize } = workflow.jobs
  assert.equal(audit?.uses, './.github/workflows/dependency-security.yml')
  assert.equal(audit.if, undefined, '每个候选版都扫')
  assert.equal(audit.with, undefined, '不给比对提交')
  assert.ok(finalize.needs.includes('dependency-audit'))
  assert.equal(finalize.if, undefined, '上游红了 finalize 不跑')
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch'], '被调用的扫描按 workflow_dispatch 扫全部')
})
