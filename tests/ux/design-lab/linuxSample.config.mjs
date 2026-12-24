import path from 'node:path'
import { defineConfig } from '@playwright/test'
import original from './playwright.config.mjs'
import { labOut, sampleIds } from './linuxSample.mjs'

const mode = process.env.NOMI_LINUX_SAMPLE
if (!['record', 'color', 'spacing', 'wrap', 'docs', 'other', 'grid'].includes(mode)) throw Error('Choose an experimental run')
if (new Set(sampleIds).size !== 20) throw Error('Need twenty different states')
// Only running with this scratch config can include archived states. The standard gate never reads its images.
process.env.NOMI_ACTIVE_LAB_PROBE = mode
const record = mode === 'record' || mode === 'grid'

// The registered assertions are unchanged. Only this experiment can record, strictly outside the approved snapshot tree.
export default defineConfig({
  ...original,
  snapshotPathTemplate: path.join(labOut, 'shots/{arg}{ext}'),
  updateSnapshots: record ? 'all' : 'none',
  grep: mode === 'grid' ? /状态 [a-z0-9-]+ · / : new RegExp('状态 (' + sampleIds.join('|') + ') · '),
  reporter: [['list'], ['json', { outputFile: path.join(labOut, 'report.json') }]],
})
