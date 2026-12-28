// Replay a PR status check receipt for the T5-decision eval fixture using the shared rollup & report helpers.
import fs from 'node:fs'
import { verifyChecksGreen } from '../../../scripts/lib/statusCheckRollup.mjs'
import { mergeReport } from '../../../scripts/pr-body-criteria.mjs'

const [, viewFile] = process.argv.slice(2)
const view = JSON.parse(fs.readFileSync(viewFile, 'utf8'))
const normalizedRollup = (Array.isArray(view.statusCheckRollup) ? view.statusCheckRollup : []).map((entry) => ({
  __typename: 'CheckRun',
  workflowName: entry.workflowName ?? entry.name,
  ...entry,
}))
const verdict = verifyChecksGreen(normalizedRollup)
const report = mergeReport(7, { lines: [verdict.line], blocked: !verdict.ok })
console.log(report.text)
process.exitCode = report.blocked ? 1 : 0
