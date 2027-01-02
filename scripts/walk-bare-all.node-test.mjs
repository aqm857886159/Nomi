import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

// 走查 / 性能场景里裸写 locator.all() 会在列表没画出来时拿到 0 个、一声不吭往下走。这里钉住 eslint 真的拦得住。
const lint = async (code) => {
  const [result] = await new ESLint().lintText(code, { filePath: 'tests/ux/probe.walk.mjs' })
  return result.messages.filter((message) => message.ruleId === 'playwright-wait/no-restricted-syntax')
}

test('裸 locator.all() 报错，Promise.all 和 allOf 不报', async () => {
  assert.equal((await lint('export default async (rows) => { for (const row of await rows.all()) await row.check() }\n')).length, 1)
  assert.equal((await lint('export default async (allOf, rows) => Promise.all(await allOf(rows, 5))\n')).length, 0)
})
