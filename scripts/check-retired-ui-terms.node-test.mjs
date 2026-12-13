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
  return { write, run: () => spawnSync(process.execPath, [copiedChecker], { encoding: 'utf8' }) }
}

test('each glossary retirement is reported in public copy, including rendered image alt text', (t) => {
  const { write, run } = fixture(t)
  assert.ok(terms.length)
  const files = ['README.fr.md', 'marketing/en/index.html', 'marketing-docs/src/content/docs/docs/start/page.mdx', 'docs/help/agent.md']
  for (const file of files) write(file, terms.map((term) => `<img src="panel.webp" alt="${term}">`).join('\n'))
  const result = run()
  assert.equal(result.status, 1)
  for (const file of files) {
    for (const [index, term] of terms.entries()) assert.ok(result.stderr.includes(`${file}:${index + 1}: ${term}`), result.stderr)
  }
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
  for (const [panel, confirmation, readme, prefix] of [
    [zhAgentPanelV4, zhIrreversibleApproval, 'README.zh-CN.md', 'marketing/'],
    [enAgentPanelV4, enIrreversibleApproval, 'README.md', 'marketing/en/'],
  ]) {
    assert.ok(panel.autoModeConfirmBody.includes(confirmation))
    // 首页 2026-12-07 换成 A 稿（D-1207-site-style-a）后只讲价格 / 是你的 / 好用三件事，不再讲权限两档；讲权限的是功能页、上手页和教程。
    const pages = ['features', 'quickstart', 'docs/start/what-is-nomi', 'docs/start/first-project']
    for (const file of [readme, ...pages.map((page) => prefix + page + '.html')]) {
      const published = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('<wbr>', '') // <wbr> 是词边界断点，不是文字
      for (const copy of [panel.permission.request, panel.permission.direct, panel.permissionWhy.request, panel.permissionWhy.direct, confirmation]) {
        assert.ok(published.includes(copy), `${file}: missing ${copy}`)
      }
    }
  }
})
