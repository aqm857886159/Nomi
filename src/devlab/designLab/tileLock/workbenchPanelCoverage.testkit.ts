import fs from 'node:fs'
import path from 'node:path'

/**
 * 检查 `src/workbench` 里被页面/外壳直接挂的面板组件，是否至少被 design-lab 某一格用到。
 *
 * 规则：
 * - 页面/外壳宿主 = `NomiStudioApp.tsx`、`WorkbenchShell.tsx`、`ShellRail.tsx` 与所有 `*Workspace.tsx` / `*Page.tsx`；
 * - 直接挂的面板组件 = 被上述宿主通过静态 import 或动态 `import(...)` 引入的 `src/workbench/**` 下面板级 `.tsx`；
 * - 是否进样张 = 从 `src/devlab/designLab/labScreens.ts` 可达的样张源码（`src/devlab/**`）里直接引入了该组件
 *   （不走 `WorkbenchShell.tsx` 传递闭包，避免 `CreationColumnsStage` 误把未渲染的剪辑页算作已有格）。
 * - 不建豁免名单：当前先对 `ENFORCED_WORKBENCH_DIRS` 生效，其余目录随后续单子逐页放开。
 */

// 只收「现在已经全有格」的目录，保证这道门本身是绿的、新增面板没格立刻红。
// preview/、library/ 里还有页面直接挂着、没有任何样张格的面板（FirstFilmScreen、PreviewWorkspace、TimelinePreview），
// 由 #509 补格；补齐的同一个提交把目录加回这里。红着的测试不能进主线，所以先不收，不是豁免。
export const ENFORCED_WORKBENCH_DIRS = [
  'src/workbench/assets/',
] as const

const PANEL_COMPONENT_RE = /(?:Panel|Workspace|Page|View|Inspector|Preview|Drawer|Content|Tree|Screen)\.tsx$/

function walkSourceFiles(rootDir: string, relDir: string): string[] {
  const absDir = path.join(rootDir, relDir)
  if (!fs.existsSync(absDir)) return []
  const out: string[] = []
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(rootDir, rel))
    } else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      out.push(rel)
    }
  }
  return out
}

function resolveRelativeImport(rootDir: string, fromRel: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(rootDir, path.dirname(fromRel), spec)
  for (const candidate of [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, 'index.tsx'),
    path.join(base, 'index.ts'),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.relative(rootDir, candidate).split(path.sep).join('/')
    }
  }
  return null
}

function parseValueImports(rootDir: string, relFile: string): string[] {
  const abs = path.join(rootDir, relFile)
  if (!fs.existsSync(abs)) return []
  const text = fs.readFileSync(abs, 'utf8')
  const out: string[] = []
  for (const match of text.matchAll(/^(?:import|export)\s+(?!type\b)[\s\S]*?\bfrom\s+['"](\.[^'"]+)['"]/gm)) {
    const resolved = resolveRelativeImport(rootDir, relFile, match[1])
    if (resolved) out.push(resolved)
  }
  for (const match of text.matchAll(/^import\s+['"](\.[^'"]+)['"]/gm)) {
    const resolved = resolveRelativeImport(rootDir, relFile, match[1])
    if (resolved) out.push(resolved)
  }
  for (const match of text.matchAll(/\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const resolved = resolveRelativeImport(rootDir, relFile, match[1])
    if (resolved) out.push(resolved)
  }
  return out
}

export type PanelCoverageEntry = Readonly<{
  component: string
  hosts: readonly string[]
  labFiles: readonly string[]
  covered: boolean
}>

export function scanWorkbenchPanelCoverage(rootDir: string): PanelCoverageEntry[] {
  const reachableLab = new Set<string>()
  const queue = ['src/devlab/designLab/labScreens.ts']
  while (queue.length > 0) {
    const current = queue.pop()!
    if (reachableLab.has(current)) continue
    if (!fs.existsSync(path.join(rootDir, current))) continue
    reachableLab.add(current)
    for (const next of parseValueImports(rootDir, current)) {
      if (next.startsWith('src/devlab/') && !reachableLab.has(next)) queue.push(next)
    }
  }

  const labRefsByComponent = new Map<string, string[]>()
  for (const labFile of reachableLab) {
    for (const imported of parseValueImports(rootDir, labFile)) {
      if (!imported.startsWith('src/workbench/')) continue
      const list = labRefsByComponent.get(imported) ?? []
      list.push(labFile)
      labRefsByComponent.set(imported, list)
    }
  }

  const pageHosts = Array.from(
    new Set([
      'src/workbench/NomiStudioApp.tsx',
      'src/workbench/WorkbenchShell.tsx',
      'src/ui/app-shell/shell/ShellRail.tsx',
      ...walkSourceFiles(rootDir, 'src/workbench').filter((file) => /(?:Workspace|Page)\.tsx$/.test(file)),
    ]),
  )
    .filter((file) => fs.existsSync(path.join(rootDir, file)))
    .sort()

  const hostsByComponent = new Map<string, Set<string>>()
  for (const host of pageHosts) {
    for (const imported of parseValueImports(rootDir, host)) {
      if (!imported.startsWith('src/workbench/') || !PANEL_COMPONENT_RE.test(imported)) continue
      const set = hostsByComponent.get(imported) ?? new Set<string>()
      set.add(host)
      hostsByComponent.set(imported, set)
    }
  }

  return [...hostsByComponent.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([component, hosts]) => {
      const labFiles = (labRefsByComponent.get(component) ?? []).sort()
      return {
        component,
        hosts: [...hosts].sort(),
        labFiles,
        covered: labFiles.length > 0,
      }
    })
}

export function missingWorkbenchPanels(
  entries: readonly PanelCoverageEntry[],
  dirs: readonly string[] = ENFORCED_WORKBENCH_DIRS,
): PanelCoverageEntry[] {
  return entries.filter(
    (entry) => !entry.covered && dirs.some((dir) => entry.component.startsWith(dir)),
  )
}
