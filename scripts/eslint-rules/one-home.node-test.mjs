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

test('接一个模型：另写 baseUrl 比对或媒体类型兼容例外会红，主人文件放行', async () => {
  const direct = await oneHome('electron/providerAdapter/probeUrl.ts', 'export const f = (a: { baseUrl: string }, b: { baseUrl: string }) => a.baseUrl !== b.baseUrl\n')
  assert.deepEqual(direct.map((message) => message.ruleId), ['one-home/own-base-url-compare'])
  const origin = await oneHome('electron/providerAdapter/probeUrl.ts', 'export const f = (baseUrl: string, expectedOrigin: string) => new URL(baseUrl).origin !== expectedOrigin\n')
  assert.deepEqual(origin.map((message) => message.ruleId), ['one-home/own-base-url-compare'])
  const host = await oneHome('src/ui/onboarding/probeHost.ts', 'declare function connectionHostScope(u: string): string; export const f = (u: string, host: string) => connectionHostScope(u) === host\n')
  assert.deepEqual(host.map((message) => message.ruleId), ['one-home/own-base-url-compare'])
  assert.deepEqual(await oneHome('electron/shared/builtinVendorIdentity.ts', 'export const f = (a: { baseUrl: string }, b: { baseUrl: string }) => a.baseUrl === b.baseUrl\n'), [])

  const media = await oneHome('electron/providerAdapter/probeMedia.ts', 'export const f = (declaredType: string, detectedType: string) => declaredType === "audio/ogg" && detectedType === "audio/opus"\n')
  assert.deepEqual(media.map((message) => message.ruleId), ['one-home/own-media-type-match', 'one-home/own-media-type-match'])
  assert.deepEqual(await oneHome('electron/assets/mediaTypes.ts', 'export const f = (declaredType: string, detectedType: string) => declaredType === "audio/ogg" && detectedType === "audio/opus"\n'), [])
})
