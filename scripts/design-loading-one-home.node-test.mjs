import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: path.join(repoRoot, 'eslint.config.mjs') })

async function lint(relFile, code) {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relFile) })
  return result.messages.filter((message) => message.ruleId === 'design-loading-one-home/no-restricted-syntax')
}

test('src/design/ 以外手写 animate-spin、animate-pulse、<progress>、IconLoader2 全部报红', async () => {
  const spin = await lint('src/workbench/probe.tsx', 'export const A = () => <span className="size-4 animate-spin" />\n')
  assert.equal(spin.length, 1)

  const pulse = await lint('src/workbench/probe.tsx', 'export const A = () => <div className={`h-4 ${"animate-pulse"}`} />\n')
  assert.equal(pulse.length, 1)

  const progress = await lint('src/workbench/probe.tsx', 'export const A = () => <progress value={50} max={100} />\n')
  assert.equal(progress.length, 1)

  const loader = await lint('src/workbench/probe.tsx', 'import { IconLoader2 } from "@tabler/icons-react"\nexport const A = () => <IconLoader2 size={16} />\n')
  assert.equal(loader.length, 2)

  const uiProgress = await lint('src/ui/probe.tsx', 'export const A = () => <progress value={20} max={100} />\n')
  assert.equal(uiProgress.length, 1)
})

test('src/design/ 主人目录内与正常使用 NomiLoadingMark / NomiSkeleton / DesignProgress 放行', async () => {
  const inDesign = await lint('src/design/probe.tsx', 'export const A = () => <span className="animate-spin animate-pulse" />\n')
  assert.equal(inDesign.length, 0)

  const clean = await lint(
    'src/workbench/probe.tsx',
    'import { NomiLoadingMark, NomiSkeleton, DesignProgress } from "../design"\nexport const A = () => <><NomiLoadingMark /><NomiSkeleton /><DesignProgress value={50} /></>\n',
  )
  assert.equal(clean.length, 0)
})
