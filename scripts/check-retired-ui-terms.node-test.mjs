import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'

const checker = fileURLToPath(new URL('./check-retired-ui-terms.mjs', import.meta.url))
const glossary = fs.readFileSync(new URL('../docs/GLOSSARY.md', import.meta.url), 'utf8')
const table = glossary.split('## 已退役的界面词')[1].split(/^## /m)[0]
const terms = [...table.matchAll(/^\| ([^|]+?) \| [^|]+ \| \d{4}-\d{2}-\d{2} \|$/gm)].map((row) => row[1])

function fixture(t) {
  const cwd = makeTempDir('nomi-public-terms-')
  t.after(() => cleanupTestTemp(cwd))
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), text)
  }
  write('docs/GLOSSARY.md', glossary)
  const copiedChecker = path.join(cwd, 'scripts', path.basename(checker))
  fs.mkdirSync(path.dirname(copiedChecker))
  fs.copyFileSync(checker, copiedChecker)
  write('scripts/marketing/html-scan.mjs', fs.readFileSync(new URL('./marketing/html-scan.mjs', import.meta.url), 'utf8'))
  return { write, run: () => spawnSync(process.execPath, [copiedChecker], { encoding: 'utf8' }) }
}

test('each glossary retirement is reported in public copy, including rendered image alt text', (t) => {
  const { write, run } = fixture(t)
  assert.ok(terms.length)
  const files = ['docs/readme/README.fr.md', 'marketing/en/index.html', 'marketing-docs/src/content/docs/docs/start/page.mdx', 'docs/help/agent.md']
  for (const file of files) write(file, terms.map((term) => `<img src="panel.webp" alt="${term}">`).join('\n'))
  const result = run()
  assert.equal(result.status, 1)
  for (const file of files) {
    for (const [index, term] of terms.entries()) assert.ok(result.stderr.includes(`${file}:${index + 1}: ${term}`), result.stderr)
  }
})

test('a break mark inside a retired term does not hide it', (t) => {
  const { write, run } = fixture(t)
  write('marketing/index.html', `<p>${terms[0].slice(0, 1)}<wbr>${terms[0].slice(1)}</p>`)
  assert.equal(run().status, 1)
})

test('historical designs and the glossary can describe every retired term', (t) => {
  const { write, run } = fixture(t)
  write('docs/design/agent.md', terms.join('\n'))
  write('README.md', 'Nomi')
  const result = run()
  assert.equal(result.status, 0, result.stderr)
})

test('a missing or malformed glossary table fails the gate', (t) => {
  const { write, run } = fixture(t)
  for (const text of ['# Glossary', glossary.replace(terms[0] + ' |', ' |')]) {
    write('docs/GLOSSARY.md', text)
    const result = run()
    assert.equal(result.status, 1)
    assert.match(result.stderr, /GLOSSARY\.md/)
  }
})

test('both published tiers retain the panel’s explanations and the irreversible-action confirmation', async () => {
  const { zhAgentPanelV4, enAgentPanelV4, zhIrreversibleApproval, enIrreversibleApproval } = await import('../src/i18n/locales/agentPanelV4.ts')
  const { agentPermissions } = await import('./marketing/agent-permissions.mjs')
  const { readRelative, withoutBreakMarks } = await import('./marketing/html-scan.mjs')
  const repoRoot = fileURLToPath(new URL('../', import.meta.url))
  let renderedCache = null
  const renderPage = (locale, page) => {
    if (!renderedCache) {
      const out = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
            import { shared } from './scripts/marketing/content.mjs'
            import { renderFeatures } from './scripts/marketing/features.mjs'
            import { renderQuickstart } from './scripts/marketing/template.mjs'
            console.log(JSON.stringify({
              'zh-CN:features': renderFeatures('zh-CN', shared),
              'zh-CN:quickstart': renderQuickstart('zh-CN', shared),
              'en:features': renderFeatures('en', shared),
              'en:quickstart': renderQuickstart('en', shared),
            }))
          `,
        ],
        { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      )
      assert.equal(out.status, 0, out.stderr)
      renderedCache = JSON.parse(out.stdout.trim().split(/\r?\n/).at(-1))
    }
    return renderedCache[`${locale}:${page}`]
  }
  for (const [locale, panel, confirmation, prefix] of [
    ['zh-CN', zhAgentPanelV4, zhIrreversibleApproval, 'marketing/'],
    ['en', enAgentPanelV4, enIrreversibleApproval, 'marketing/en/'],
  ]) {
    assert.ok(panel.permissionStillAsks.includes(confirmation))
    const requiredCopy = [panel.permission.request, panel.permission.direct, panel.permissionWhy.request, panel.permissionWhy.direct, confirmation]
    // 首页 2026-12-07 换成 A 稿（D-1207-site-style-a）后只讲价格 / 是你的 / 好用三件事，不再讲权限两档；README 2026-12-31 重写后也只说「默认要你点头才花钱」。讲权限的是功能页、上手页和教程。
    const pages = ['features', 'quickstart', 'docs/start/what-is-nomi', 'docs/start/first-project']
    for (const page of pages) {
      const file = prefix + page + '.html'
      const url = new URL('../' + file, import.meta.url)
      if (fs.existsSync(url)) {
        const published = readRelative(repoRoot, file)
        for (const copy of requiredCopy) assert.ok(published.includes(copy), `${file}: missing ${copy}`)
      } else if (page === 'features' || page === 'quickstart') {
        const published = withoutBreakMarks(renderPage(locale, page))
        for (const copy of requiredCopy) assert.ok(published.includes(copy), `${file} (rendered): missing ${copy}`)
      } else {
        // 未构建教程 HTML 时直接核对源 MDX 与其引用的 agentPermissions 单源
        const mdxFile = `marketing-docs/src/content/docs/${locale === 'en' ? 'en/' : ''}${page}.mdx`
        const mdx = fs.readFileSync(new URL('../' + mdxFile, import.meta.url), 'utf8')
        assert.ok(mdx.includes('agent-permissions.mjs'), `${mdxFile}: must import agent-permissions.mjs`)
        const perm = agentPermissions[locale]
        const combined = `${perm.defaultLabel}\n${perm.requestWhy}\n${perm.direct}\n${perm.directWhy}`
        for (const copy of requiredCopy) assert.ok(combined.includes(copy), `${mdxFile}: agentPermissions missing ${copy}`)
      }
    }
  }
})
