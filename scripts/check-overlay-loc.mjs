import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { judgeBaselineGrowth, readJsonAtRevision, readTreeTexts, resolveMergeBase } from './lib/walkthroughBaselineGuard.mjs'

const baselineFile = 'scripts/overlay-loc-baseline.json'

// Physical lines, including comments and blank lines. A missing final newline saves no LOC.
export function countLines(text) {
  return text === '' ? 0 : text.split('\n').length - Number(text.endsWith('\n'))
}

export function overlayLocErrors({ baseline, previous, currentLines, baseLines }) {
  const errors = judgeBaselineGrowth({
    ruleIds: Object.keys(baseline), baseline, baseBaseline: previous,
    measureOnBase: file => baseLines[file],
  })
  for (const file of Object.keys(previous)) {
    if (Object.hasOwn(currentLines, file) && !Object.hasOwn(baseline, file)) {
      errors.push(`${file}: cannot drop the overlay LOC limit while the file exists`)
    }
  }
  for (const [file, limit] of Object.entries(baseline)) {
    // An earlier reduction still counts even if the JSON was left unchanged.
    const ceiling = Math.min(limit, baseLines[file] ?? 0)
    if (!Number.isSafeInteger(limit) || limit < 0) errors.push(`${file}: invalid overlay LOC limit`)
    else if (!Object.hasOwn(currentLines, file)) errors.push(`${file}: remove the obsolete overlay LOC entry`)
    else if (currentLines[file] > ceiling) errors.push(`${file}: ${currentLines[file]} LOC exceeds ${ceiling}`)
  }
  return errors
}

export function checkOverlayLoc(root, base = resolveMergeBase(root)) {
  if (!base) return ['Cannot verify overlay LOC without a merge base with origin/main']
  const baseline = JSON.parse(fs.readFileSync(path.join(root, baselineFile), 'utf8'))
  const previous = readJsonAtRevision(root, base, baselineFile) ?? {}
  const files = Object.keys({ ...previous, ...baseline })
  const currentLines = {}
  for (const file of files) {
    const source = path.join(root, file)
    if (fs.existsSync(source)) currentLines[file] = countLines(fs.readFileSync(source, 'utf8'))
  }
  const baseLines = Object.fromEntries(readTreeTexts(root, base, files, /\.tsx?$/)
    .map(({ path: file, text }) => [file, countLines(text)]))
  return overlayLocErrors({ baseline, previous, currentLines, baseLines })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkOverlayLoc(fileURLToPath(new URL('../', import.meta.url)))
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  }
}
