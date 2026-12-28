// node:test 红了的那条报成注解：哪份文件、哪条、原话。vitest 自带这一手（github-actions reporter），node:test 没有，
// 于是红在 Node 套件里的只看得到「Node test suites」这一步的名字（近 60 轮红里有 6 轮）。用法是 node --test 官方的自定义 reporter。
import path from 'node:path'

import { escapeData, escapeProperty } from '../vitest-flaky-reporter.mjs'

export default async function* nodeTestAnnotations(events) {
  for await (const { type, data } of events) {
    // 外层因为里头红了才红的不报，报里头那条就够。
    if (type !== 'test:fail' || data.details.error?.failureType === 'subtestsFailed') continue
    const file = path.relative(process.cwd(), data.file).replaceAll('\\', '/')
    const said = data.details.error?.cause?.message ?? data.details.error?.message ?? ''
    yield `::error file=${escapeProperty(file)},line=${data.line},title=${escapeProperty(`${file} > ${data.name}`)}::${escapeData(said)}\n`
  }
}
