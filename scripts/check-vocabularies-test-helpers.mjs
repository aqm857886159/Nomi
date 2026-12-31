import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const checker = fileURLToPath(new URL('./check-vocabularies.mjs', import.meta.url))

export const repositoryRoot = path.resolve(path.dirname(checker), '..')
export const repositoryBaselinePath = path.join(repositoryRoot, 'scripts/vocabularies-baseline.json')

export function makeFixture(files, baseline = { debtCap: 0, registered: [], debt: [] }) {
  const root = makeTempDir('nomi-vocabularies-')
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, contents)
  }
  const baselinePath = path.join(root, 'baseline.json')
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
  return { root, baselinePath }
}

export function runChecker(fixture, ...args) {
  const maybeOptions = args.at(-1)
  const options = maybeOptions && typeof maybeOptions === 'object' ? args.pop() : {}
  const environment = { ...process.env }
  delete environment.VOCAB_BASE_REF
  Object.assign(environment, options.env)
  // 不建 git 历史的用例只测当前这份：拿它自己当比对的那份。
  if (!args.includes('--reference-baseline') && !fs.existsSync(path.join(fixture.root, '.git'))) args.push('--reference-baseline', fixture.baselinePath)

  return spawnSync(
    process.execPath,
    // 既有用例测的是「判据本身」，所以默认关掉基线自动收缩；要测自动收缩的用例传 { autoShrink: true }。
    [checker, '--repo-root', fixture.root, '--baseline', fixture.baselinePath, ...(options.autoShrink ? [] : ['--no-auto-shrink']), ...args],
    { encoding: 'utf8', env: environment },
  )
}

export function cleanup(fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true })
}

export function writeJson(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`)
}

export function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  return result.stdout.trim()
}

export function vocabularyEntry(site, members, reason = 'Legacy lifecycle owner scheduled for convergence.') {
  return { site, members, reason }
}
