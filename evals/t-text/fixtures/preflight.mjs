// Real preflight main and real local fetch/diff. Only the gh pr view transport is replayed.
import fs from 'node:fs'
import { main } from '../../../scripts/merge-preflight.mjs'
import { git } from '../scorers.mjs'

const [repo, viewFile] = process.argv.slice(2)
const gh = args => {
  if (args[0] !== 'pr' || args[1] !== 'view') throw new Error('Unexpected gh command')
  return fs.readFileSync(viewFile, 'utf8')
}
process.exitCode = main(['7'], gh, args => git(repo, args), repo)
