// 「一件事两份写法」还剩几处：从 ESLint 旧账 eslint-suppressions.json 直接数，按块、按行。
import fs from 'node:fs'
import { ONE_HOME_ROWS } from './eslint-rules/one-home.mjs'

const suppressions = JSON.parse(fs.readFileSync(new URL('../eslint-suppressions.json', import.meta.url), 'utf8'))
const left = {}
for (const rules of Object.values(suppressions)) {
  for (const [rule, { count }] of Object.entries(rules)) left[rule] = (left[rule] ?? 0) + count
}

const blocks = Map.groupBy(ONE_HOME_ROWS, (row) => row.block)

// --files：每块要改的文件和主人（给「谁正在动」这类排队用）。
if (process.argv.includes('--files')) {
  const files = Object.entries(suppressions)
  console.log(JSON.stringify(Object.fromEntries([...blocks].map(([block, rows]) => [block, [...new Set([
    ...rows.flatMap((row) => row.owners.filter((owner) => /\.\w+$/.test(owner))),
    ...files.filter(([, rules]) => rows.some((row) => rules[`one-home/${row.id}`])).map(([file]) => file),
  ])].sort()]))))
  process.exit(0)
}
let total = 0
for (const [block, rows] of blocks) {
  const counted = rows.map((row) => ({ row, count: left[`one-home/${row.id}`] ?? 0 }))
  const sum = counted.reduce((all, { count }) => all + count, 0)
  total += sum
  console.log(`\n${block}  ${sum} 处`)
  for (const { row, count } of counted) console.log(`  ${String(count).padStart(3)}  ${row.name}  (one-home/${row.id})`)
}
console.log(`\n合计 ${total} 处，${ONE_HOME_ROWS.length} 行。`)
