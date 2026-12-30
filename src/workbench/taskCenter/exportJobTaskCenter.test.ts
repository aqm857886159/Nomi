import { describe, expect, it } from 'vitest'

import type { ExportJobSnapshot } from '../../../electron/export/exportJobManager'
import { buildExportJobTaskRows, withPreviewExport } from './exportJobTaskCenter'
import i18n from '../../i18n'

function snapshot(overrides: Partial<ExportJobSnapshot> = {}): ExportJobSnapshot {
  return {
    id: 'job-a',
    projectId: 'project-a',
    projectIdentity: {
      projectId: 'project-a',
      immutableProjectUuid: '11111111-1111-4111-8111-111111111111',
      projectGeneration: 1,
      canonicalRootDigest: 'root-a',
    },
    projectDir: '/private/project-a',
    jobDir: '/private/project-a/.nomi/exports/job-a',
    manifest: {
      version: 1,
      projectId: 'project-a',
      createdAt: '2026-08-29T00:00:00.000Z',
      timeline: { fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 }, tracks: [] },
      profile: { preset: 'publish', container: 'mp4', quality: 'standard', width: 1920, height: 1080, fps: 30, videoCodec: 'h264', pixelFormat: 'yuv420p', audioCodec: 'none', audioMode: 'mute' },
      assets: {},
      execution: { backend: 'filtergraph' },
    },
    manifestIntegrity: 'canonical',
    outputName: 'final-cut',
    status: 'encoding',
    progress: { ratio: 0.375, stage: 'encoding', message: 'private encoder detail' },
    cancelled: false,
    createdAt: '2026-08-29T00:00:00.000Z',
    updatedAt: '2026-08-29T00:00:01.000Z',
    ...overrides,
  }
}

const labels = {
  title: 'Export',
  failed: 'Reason unavailable. Return to export and retry.',
  missingFile: 'Source file missing', diskFull: 'Disk full', permissionDenied: 'Access denied', mediaUnreadable: 'Media cannot be read',
  statuses: {
    queued: 'Queued', preparing: 'Preparing', planning: 'Planning', rendering: 'Rendering', encoding: 'Encoding',
    muxing: 'Muxing', finalizing: 'Finalizing', succeeded: 'Exported', failed: 'Failed', cancelled: 'Cancelled',
  },
} as const

describe('ExportJob TaskCenter projection', () => {
  it('joins by the exact job, keeps unrelated jobs and drops cancel on settlement', () => {
    const run = { projectId: 'project-a', signal: new AbortController().signal, jobId: 'job-a' }
    const preview = { status: 'converting' as const, progress: 0.12, run }
    const rows = buildExportJobTaskRows([snapshot({ id: 'other' }), snapshot()], labels)
    const joined = withPreviewExport(rows, run.projectId, preview, i18n.t)
    expect(joined).toHaveLength(2)
    expect(joined[0]).toMatchObject({ id: 'export-job:job-a', phaseText: labels.statuses.encoding, percent: 37.5, action: { kind: 'cancel_preview_export', signal: run.signal } })
    expect(joined[1]).toBe(rows[0])
    expect(withPreviewExport(rows, 'another', preview, i18n.t)).toBe(rows)
    expect(withPreviewExport(rows, run.projectId, { ...preview, cancelling: true }, i18n.t)[0].action).toBeNull()
    const done = buildExportJobTaskRows([snapshot({ status: 'cancelled' })], labels)
    expect(withPreviewExport(done, run.projectId, preview, i18n.t)).toBe(done)
  })

  it('projects the real ratio and existing exact cancel action without copied paths or ETA', () => {
    const [row] = buildExportJobTaskRows([snapshot()], labels)

    expect(row).toEqual({
      id: 'export-job:job-a',
      kind: 'export_job',
      jobId: 'job-a',
      title: 'Export · final-cut',
      group: 'running',
      recoverable: false,
      percent: 37.5,
      phaseText: 'Encoding',
      cancel: 'interrupt',
      target: { kind: 'export_job', jobId: 'job-a' },
      action: { kind: 'cancel_export_job', jobId: 'job-a' },
    })
    expect(JSON.stringify(row)).not.toContain('/private')
    expect(JSON.stringify(row)).not.toContain('private encoder detail')
    expect(JSON.stringify(row)).not.toContain('eta')
  })

  it('maps queued and terminal snapshots without inventing active work', () => {
    const rows = buildExportJobTaskRows([
      snapshot({ id: 'queued', status: 'queued', progress: { ratio: 0, stage: 'queued', message: 'Queued' } }),
      snapshot({ id: 'done', status: 'succeeded', progress: { ratio: 1, stage: 'succeeded', message: 'Succeeded' } }),
      snapshot({ id: 'failed', status: 'failed', progress: { ratio: 0.4, stage: 'failed', message: 'Failed' }, error: { message: '/private/input.webm failed' } }),
      snapshot({ id: 'cancelled', status: 'cancelled', progress: { ratio: 0.1, stage: 'cancelled', message: 'Cancelled' } }),
    ], labels)

    expect(rows.map((row) => ({ id: row.jobId, group: row.group, outcome: row.outcome, action: row.action, error: row.error }))).toEqual([
      { id: 'queued', group: 'queued', outcome: undefined, action: { kind: 'cancel_export_job', jobId: 'queued' }, error: undefined },
      { id: 'done', group: 'done', outcome: 'success', action: { kind: 'return_to_export', projectId: 'project-a' }, error: undefined },
      { id: 'failed', group: 'done', outcome: 'error', action: { kind: 'return_to_export', projectId: 'project-a' }, error: labels.failed },
      { id: 'cancelled', group: 'done', outcome: 'cancelled', action: { kind: 'return_to_export', projectId: 'project-a' }, error: undefined },
    ])
  })
})

it('projects known safe causes without copying private messages, across current and legacy jobs', () => {
  for (const [code, reason] of [['ENOSPC', labels.diskFull], ['EACCES', labels.permissionDenied], ['ENOENT', labels.missingFile], ['missing_file', labels.missingFile], ['probe_failed', labels.mediaUnreadable], ['unknown', labels.failed]]) {
    const [row] = buildExportJobTaskRows([snapshot({ status: 'failed', error: { code, message: '/private/input secret-provider-response' } })], labels)
    expect(row.error).toBe(reason)
    expect(row.action).toEqual({ kind: 'return_to_export', projectId: 'project-a' })
    expect(JSON.stringify(row)).not.toContain('/private')
    expect(JSON.stringify(row)).not.toContain('secret-provider-response')
  }
})

it.each(['ExportFailedError', 'ExportClipError'])('主进程写给创作者的整句（%s）原样显示，和预览页是同一句', (name) => {
  const message = '导出失败，时间轴没有变：0:03 处的「a.mp4」已经不在原来的位置'
  const [row] = buildExportJobTaskRows([snapshot({ status: 'failed', error: { name, code: 'missing_file', message } })], labels)
  expect(row.error).toBe(message)
})

it('offers the verified relative output as a real file action', () => {
  const [row] = buildExportJobTaskRows([snapshot({ status: 'succeeded', result: { outputPath: '/private/project-a/exports/final.mp4', relativeOutputPath: 'exports/final.mp4', execution: { auditManifestDigest: 'audit', correlationDigest: 'correlation', input: { kind: 'filtergraph' } } } })], labels)
  expect(row.action).toEqual({ kind: 'reveal_export_output', projectId: 'project-a', relativePath: 'exports/final.mp4' })
  expect(JSON.stringify(row)).not.toContain('/private')
})
