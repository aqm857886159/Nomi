import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { DESIGN_BYPASS_SECTIONS } from './lib/designBypassScan.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: path.join(repoRoot, 'eslint.config.mjs') })

async function lint(relFile, code) {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relFile) })
  return result.messages.filter((message) => message.ruleId === 'design-loading-one-home/no-restricted-syntax')
}

test('旧案迁移：IconLoader2 + animate-spin、div/cn/模板字符串 animate-spin、别名导入与 vendor 入口全部报红', async () => {
  const iconAndSpin = await lint(
    'src/workbench/probe.tsx',
    "import { IconLoader2 } from '@tabler/icons-react'\nexport const A = () => busy ? <IconLoader2 size={16} className=\"animate-spin motion-reduce:animate-none\" /> : null\n",
  )
  assert.ok(iconAndSpin.length >= 1)

  const divSpin = await lint(
    'src/workbench/probe.tsx',
    'export const A = () => <div className="size-4 animate-spin rounded-full border-2" />\n',
  )
  assert.equal(divSpin.length, 1)

  const cnSpin = await lint(
    'src/workbench/probe.tsx',
    'export const A = () => <div className={cn("size-4", busy && "animate-spin")} />\n',
  )
  assert.equal(cnSpin.length, 1)

  const templateSpin = await lint(
    'src/workbench/probe.tsx',
    'export const A = () => <div className={`size-4 ${busy ? "animate-spin" : ""}`} />\n',
  )
  assert.equal(templateSpin.length, 1)

  const templateRawSpin = await lint(
    'src/workbench/probe.tsx',
    'export const A = () => <div className={`size-4 animate-spin ${extra}`} />\n',
  )
  assert.equal(templateRawSpin.length, 1)

  const aliasedVendor = await lint(
    'src/workbench/probe.tsx',
    "import { IconLoader2 as Spinner } from '../../vendor/tablerIcons'\nexport const A = () => <Spinner />\n",
  )
  assert.equal(aliasedVendor.length, 1)
})

test('IconLoader 开头的其它图标（IconLoader / IconLoader3 / IconLoaderQuarter）与 animate-pulse / <progress> 全部报红', async () => {
  for (const icon of ['IconLoader', 'IconLoader2', 'IconLoader3', 'IconLoaderQuarter']) {
    const direct = await lint(
      'src/workbench/probe.tsx',
      `import { ${icon} } from '@tabler/icons-react'\nexport const A = () => <${icon} size={16} />\n`,
    )
    assert.equal(direct.length, 2, `${icon} 的导入与渲染都应报红`)

    const aliased = await lint(
      'src/workbench/probe.tsx',
      `import { ${icon} as BusyIcon } from '../../vendor/tablerIcons'\nexport const A = () => <BusyIcon size={16} />\n`,
    )
    assert.equal(aliased.length, 1, `${icon} 经 vendor 别名导入也应报红`)
  }

  const pulse = await lint('src/workbench/probe.tsx', 'export const A = () => <div className={`h-4 ${"animate-pulse"}`} />\n')
  assert.equal(pulse.length, 1)

  const progress = await lint('src/workbench/probe.tsx', 'export const A = () => <progress value={50} max={100} />\n')
  assert.equal(progress.length, 1)

  const uiProgress = await lint('src/ui/probe.tsx', 'export const A = () => <progress value={20} max={100} />\n')
  assert.equal(uiProgress.length, 1)
})

test('正例：src/design/（含 identity.tsx）、NomiLoadingMark / NomiSkeleton / DesignProgress、motion-reduce:animate-none 与其它图标放行', async () => {
  const inDesign = await lint('src/design/identity.tsx', 'export const M = () => <span className="animate-spin animate-pulse" />\n')
  assert.equal(inDesign.length, 0)

  const clean = await lint(
    'src/workbench/probe.tsx',
    "import { IconX } from '@tabler/icons-react'\nimport { NomiLoadingMark, NomiSkeleton, DesignProgress } from '../design'\nexport const A = () => <><NomiLoadingMark size={18} /><NomiSkeleton /><DesignProgress value={50} /><IconX size={16} className=\"motion-reduce:animate-none\" /></>\n",
  )
  assert.equal(clean.length, 0)
})

test('加新必删旧：designBypassScan 不再保留重复的 loadingSpinners 段', () => {
  assert.equal(DESIGN_BYPASS_SECTIONS.includes('loadingSpinners'), false)
})
