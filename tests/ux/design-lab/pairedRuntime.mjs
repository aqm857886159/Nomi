// Same-run artifacts only. Keep pnpm's relative links and executable bits.
// Ship the runtime roots used by the spec and by the original Vite preview
// config, never project settings, the package store or an entire checkout.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const browserPackages = ['@playwright/test', 'playwright', 'vite', '@vitejs/plugin-react', 'marked', 'zod', 'parse5']
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
export const lockId = root => digest(path.join(root, 'pnpm-lock.yaml'))

export function runtimePaths(root, packages) {
  const entries = new Set()
  function visit(link) {
    const rel = path.relative(root, fs.realpathSync(link)).split(path.sep)
    if (rel[0] !== 'node_modules' || rel[1] !== '.pnpm' || !rel[2] || rel[3] !== 'node_modules') {
      throw new Error('Expected an isolated pnpm dependency: ' + link)
    }
    const folder = rel.slice(0, 3).join('/')
    if (entries.has(folder)) return
    entries.add(folder)
    // pnpm exposes each dependency by a link next to its consumer. Scoped
    // packages have one more directory level. Do not traverse package contents.
    function links(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) visit(path.join(dir, entry.name))
        else if (entry.isDirectory() && entry.name.startsWith('@')) links(path.join(dir, entry.name))
      }
    }
    links(path.join(root, folder, 'node_modules'))
  }
  for (const name of packages) {
    entries.add('node_modules/' + name)
    visit(path.join(root, 'node_modules', name))
  }
  return [...entries].sort()
}

export function preparedLab(repo, hashes = {}) {
  const directory = path.join(repo, 'outputs/lab-prepared')
  const modules = root => 'runtime-' + lockId(root) + '.tar'
  const bundle = (root, sha) => {
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Expected a full lab revision')
    return 'lab-' + sha + '-' + lockId(root) + '.tar'
  }
  const pack = (name, root, paths) => {
    const target = path.join(directory, name)
    fs.mkdirSync(directory, { recursive: true })
    execFileSync('tar', ['-cf', target, ...paths], { cwd: root })
    hashes[name] = digest(target)
  }
  const unpack = (name, root) => {
    const target = path.join(directory, name)
    if (!hashes[name] || digest(target) !== hashes[name]) throw new Error('Unverified lab artifact: ' + name)
    execFileSync('tar', ['-xf', target], { cwd: root })
  }
  return {
    hashes,
    saveDependencies: root => pack(modules(root), root, runtimePaths(root, browserPackages)),
    saveReview: () => pack('review.tar', repo, runtimePaths(repo, ['@napi-rs/canvas'])),
    saveBundle: (root, sha) => pack(bundle(root, sha), root, ['.tmp/design-lab-bundle']),
    restoreBundle: (root, sha) => unpack(bundle(root, sha), root),
    restoreDependencies: root => unpack(modules(root), root),
    restoreReview: () => unpack('review.tar', repo),
  }
}

if (import.meta.main) {
  const { artifacts } = JSON.parse(fs.readFileSync('outputs/design-lab/selection.json', 'utf8'))
  const prepared = preparedLab(process.cwd(), artifacts)
  if (process.argv[2] === '--review') prepared.restoreReview()
  else if (process.argv[2] === '--capture') prepared.restoreDependencies(process.cwd())
  else throw new Error('Expected --review or --capture')
}
