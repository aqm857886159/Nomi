// 一件事只留一处写法：主人之外又写一份就红。
// 每行一条 ESLint 规则（one-home/<id>），旧的几处记在 eslint-suppressions.json，只减不增；
// 还剩几处跑 `pnpm run lint:left`，从那份旧账直接数。
// 主人文件挪走或删掉时这里直接抛错，不会让规则指着一个不存在的地方、悄悄数成 0。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { errorTextRules } from './one-home-errors.mjs'
import { ROWS } from './one-home-rows.mjs'
import { FLOW_ROWS } from './one-home-rows-flow.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CODE = '{ts,tsx,mts,cts,js,mjs,cjs}'
const NOT_PRODUCT = ['**/*.test.*', '**/*.spec.*', '**/*.node-test.*', '**/__tests__/**', '**/testkit/**', '**/*.testkit.*',
  '**/*TestUtils*', '**/tests/**', '**/siteDemo/**', '**/i18n/**', 'src/devlab/**']
const toGlob = (entry) => (/\.\w+$/.test(entry) ? entry : `${entry.replace(/\/$/, '')}/**/*.${CODE}`)

export const ONE_HOME_ROWS = [...errorTextRules, ...ROWS, ...FLOW_ROWS]

export const messageFor = (row) => `${row.name}：这件事归 ${row.owners.join('、')} 管，改成调它。`

export function assertOwnersExist(rows) {
  for (const row of rows) {
    for (const owner of row.owners) {
      if (!fs.existsSync(path.join(REPO_ROOT, owner))) throw new Error(`one-home/${row.id} 的主人不在了：${owner}（改这一行指向新的主人）`)
    }
  }
}
assertOwnersExist(ONE_HOME_ROWS)

const native = builtinRules.get('no-restricted-syntax')
const plugin = {
  rules: Object.fromEntries(ONE_HOME_ROWS.map((row) => [row.id, row.create
    ? { meta: { schema: [] }, create: (context) => row.create(context, messageFor(row)) }
    : native])),
}

export const oneHomeBlocks = ONE_HOME_ROWS.map((row) => ({
  files: row.files.map(toGlob),
  // 主人文件本身不查；checkOwner = 旧写法就在主人文件里，收完才算完。
  ignores: [...NOT_PRODUCT, ...(row.checkOwner ? [] : row.owners), ...Object.keys(row.except ?? {})],
  plugins: { 'one-home': plugin },
  rules: {
    [`one-home/${row.id}`]: row.create
      ? 'error'
      : ['error', ...row.selectors.map((selector) => ({ selector, message: messageFor(row) }))],
  },
}))
