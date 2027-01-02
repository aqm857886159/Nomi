import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const eslint = new ESLint({ cwd: repoRoot })

async function oneHome(relFile, code) {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relFile) })
  return result.messages.filter((message) => message.ruleId?.startsWith('one-home/'))
}

test('主人之外又写一份就红，红字说清归哪个文件管', async () => {
  const [found, ...rest] = await oneHome('src/workbench/probeMoney.ts', 'export const quote = publicEstimateUsd({ unit: "usd", usd: 1 }, "en")\n')
  assert.equal(found?.ruleId, 'one-home/own-money-format')
  assert.equal(rest.length, 0)
  assert.match(found.message, /归 src\/workbench\/generationCanvas\/spend\/sendCostFormat\.ts 管，改成调它/)
})

test('主人自己怎么写都行', async () => {
  assert.deepEqual(await oneHome('src/workbench/generationCanvas/spend/sendCostFormat.ts', 'export const quote = publicEstimateUsd({ unit: "usd", usd: 1 }, "en")\n'), [])
})

test('认报错原话和认错误代码分得开', async () => {
  const words = await oneHome('electron/probeFailure.ts', 'export const f = (error: Error) => error.message.includes("timed out")\n')
  assert.deepEqual(words.map((message) => message.ruleId), ['one-home/own-error-by-text'])
  assert.deepEqual(await oneHome('electron/probeFailure.ts', 'export const f = (error: Error) => /\\b(EACCES|EPERM)\\b/.test(error.message)\n'), [])
})

test('主人文件没了直接报错，不会悄悄数成 0', async () => {
  const { assertOwnersExist } = await import('./one-home.mjs')
  assert.throws(() => assertOwnersExist([{ id: 'x', owners: ['electron/no-such-owner.ts'] }]), /主人不在了：electron\/no-such-owner\.ts/)
})
