// one-home-project 规则测试夹具
import path from 'node:path'

declare function readProject(id: string): { lastKnownRootPath?: string } | null
declare function listRecentWorkspaces(): Array<{ id: string }>
declare function sanitizeName(name: unknown, fallback?: string): string
declare function backfillShotIndexes(nodes: unknown[]): unknown[]
declare const PROJECT_FILE: string

export function testProjectRules(
  filePath: string,
  root: string,
  raw: { name?: unknown },
  bridge: { projects: { listAsync: () => Promise<unknown> } },
) {
  // ruleid: one-home-find-project-root
  const p1 = readProject('id')?.lastKnownRootPath
  // ruleid: one-home-find-project-root
  const p2 = listRecentWorkspaces().find((w) => w.id === 'x')
  // ok: one-home-find-project-root
  const p3 = readProject('id')

  // ruleid: one-home-root-plus-sep
  const r1 = filePath.startsWith(`${root}${path.sep}`)
  // ruleid: one-home-root-plus-sep
  const r2 = filePath.startsWith(root + path.sep)
  // ok: one-home-root-plus-sep
  const r3 = filePath.startsWith('..' + path.sep)
  // ruleid: one-home-root-plus-sep
  const rootWithSep = `${root}/`

  // ruleid: one-home-same-folder-by-relative
  const same = path.relative(root, filePath) === ''
  // ok: one-home-same-folder-by-relative
  const rel = path.relative(root, filePath)

  // ruleid: one-home-untitled-project-name
  const u1 = 'Untitled Project'
  // ruleid: one-home-untitled-project-name
  const u2 = sanitizeName(raw.name)
  // ok: one-home-untitled-project-name
  const u3 = sanitizeName('demo')

  // ruleid: one-home-own-atomic-write
  const tempPath = `${filePath}.tmp`
  // ok: one-home-own-atomic-write
  const normalPath = `${filePath}.json`

  // ruleid: one-home-project-address-bypass
  const b1 = bridge.projects.listAsync()
  // ruleid: one-home-project-address-bypass
  const b2 = path.join(root, '.nomi', PROJECT_FILE)
  // ruleid: one-home-project-address-bypass
  const b3 = path.join(root, '.nomi', 'project.json')
  // ok: one-home-project-address-bypass
  const b4 = path.join(root, '.nomi', 'cache')

  // ruleid: one-home-shot-backfill-again
  const bf = backfillShotIndexes([])

  return { p1, p2, p3, r1, r2, r3, rootWithSep, same, rel, u1, u2, u3, tempPath, normalPath, b1, b2, b3, b4, bf }
}
