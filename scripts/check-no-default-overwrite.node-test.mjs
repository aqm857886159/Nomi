import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'

function check(source, site) {
  const root = makeTempDir('nomi-default-overwrite-')
  for (const dir of ['electron', 'scripts']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'electron/config.ts'), source)
  const registered = site ? [{ site, reason: '本次运行的报告' }] : []
  fs.writeFileSync(path.join(root, 'scripts/no-default-overwrite-baseline.json'), JSON.stringify({ registered }))
  const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-no-default-overwrite.mjs'), `--root=${root}`], { encoding: 'utf8' })
  return { status: result.status, output: result.stdout + result.stderr }
}

test('同名参数与块内变量遮蔽读结果', () => {
  const result = check(`const data = readJson()
    function other(data) { if (!data) writeCatalog({}) }
    { const data = getDefaults(); if (!data) writeCatalog({}) }`)
  assert.equal(result.status, 0, result.output)
})

test('闭包引用外层 await 读取，透明表达式不掩盖写回', () => {
  const result = check(`async function load() {
    const data = (await readJson())! as Config
    return () => { if (!(data as Config)) writeJsonFileAtomic(file, {}) }
  }`)
  assert.equal(result.status, 1)
  assert.match(result.output, /falsy-read-result.*writeJsonFileAtomic/)
})

test('空行不影响登记，写入不同目标仍会红', () => {
  const site = 'electron/config.ts::run::report catch → writeJsonFileAtomic'
  const code = 'function run() { try {} catch { writeJsonFileAtomic(report, {}) } }'
  const result = check('\n\n' + code, site)
  assert.equal(result.status, 0, result.output)
  assert.equal(check(code.replace('report', 'settings'), site).status, 1)
})
