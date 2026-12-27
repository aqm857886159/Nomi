import assert from 'node:assert/strict'
import fs from 'node:fs'
import { makeTempDir } from './_test-temp.mjs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { deniedClasses, growthProblems, loadBaseline, measureSmallText, noteCount, pageProblems, pageWarnings, sourceProblems } from './check-site-notes.mjs'
import { note } from './marketing/note.mjs'
import { listHtmlFiles } from './marketing/html-scan.mjs'
import { isGeneratedPage } from './check-site-layout.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const siteDir = path.join(root, 'marketing')
const page = (file) => fs.readFileSync(path.join(siteDir, file), 'utf8')

test('正例：现在全站每一页的条数与基线一致、没有手写小字类名', () => {
  const pages = Object.fromEntries(listHtmlFiles(root).map((file) => [file.replace(/^marketing/, ''), page(file.replace(/^marketing\//, ''))]).filter(([name]) => isGeneratedPage(name)))
  assert.ok(Object.keys(pages).length > 150, '全站页面都要量到')
  assert.deepEqual(pageProblems(pages, loadBaseline(root)), [])
})

test('反例 1：旧首页的手写小字类名判红（清理前的形态）', () => {
  const old = '<p class="mac-download-note">macOS 安装包暂未签名</p><p class="price-note">x</p><p class="demo-capsule-note">y</p>'
  assert.deepEqual(deniedClasses(old), ['demo-capsule-note', 'mac-download-note', 'price-note'])
  assert.ok(pageProblems({ '/index.html': old }, { '/index.html': 0 }).length >= 3)
})

test('反例 2：多写一条 note() 红；删了一条不降基线只提示不红', () => {
  const html = note('a') + note('b')
  assert.equal(noteCount(html), 2)
  assert.ok(pageProblems({ '/p.html': html }, { '/p.html': 1 })[0].includes('不许加'))
  assert.deepEqual(pageProblems({ '/p.html': html }, { '/p.html': 3 }), [])
  assert.ok(pageWarnings({ '/p.html': html }, { '/p.html': 3 })[0].includes('降到 2'))
  assert.deepEqual(pageProblems({ '/p.html': html }, { '/p.html': 2 }), [])
  assert.deepEqual(pageWarnings({ '/p.html': html }, { '/p.html': 2 }), [])
})

test('反例 3：生成器别处手写 class="note" 红；.note 样式多定义一处也红；现在的源码干净', () => {
  assert.deepEqual(sourceProblems(root), [])
  const tmp = makeTempDir('site-notes-')
  fs.mkdirSync(path.join(tmp, 'scripts/marketing'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'scripts/marketing/a.mjs'), 'export const x = `<p class="note">手写</p>`\n.note { color: red; }\n')
  fs.writeFileSync(path.join(tmp, 'scripts/marketing/styles.mjs'), '.note { margin: 0; }\n.note { margin: 1px; }\n')
  const problems = sourceProblems(tmp)
  assert.ok(problems.some((line) => line.includes('手写了 class="note"')))
  assert.ok(problems.some((line) => line.includes('只定义一次')))
})

test('反例 4：基线上调、新登记页面带条数都红；降低或持平不红', () => {
  assert.equal(growthProblems({ '/a.html': 3 }, { '/a.html': 2 }).length, 1)
  assert.equal(growthProblems({ '/b.html': 1 }, { '/a.html': 2 }).length, 1)
  assert.deepEqual(growthProblems({ '/a.html': 1, '/b.html': 0 }, { '/a.html': 2 }), [])
  assert.deepEqual(growthProblems({ '/a.html': 5 }, undefined), [])
})

test('真实排版：用新类名写一句 12px 小字（绕过类名扫描）仍然红；写进 note() 不红；现在的首页干净', async () => {
  const sentence = '这是一句新加的说明小字，用来提醒用户注意某件事情，应当被门岗拦下。'
  const clean = await measureSmallText({ siteDir, pages: ['/index.html', '/en/index.html'] })
  assert.deepEqual(clean, [])
  const sneaky = await measureSmallText({ siteDir, pages: ['/index.html'], html: `<p class="totally-new" style="font-size:12px">${sentence}</p>` })
  assert.equal(sneaky.length, 1)
  const viaNote = await measureSmallText({ siteDir, pages: ['/index.html'], html: note(sentence) })
  assert.deepEqual(viaNote, [])
})

test('反例 5（旧首页回放）：清理前首页那十来句小字，换成别的类名、写得再短，也逐句被真实排版量出来', async () => {
  // 回放表里的原文，按旧页面的写法（各自的类名、13px / 11px 的字号）放进一个临时页面。
  const olds = [
    ['mac-download-note', 'macOS 安装包暂未签名或公证，首次打开可能被系统拦截。'],
    ['film-bar-meta', '01:30 · 有声完整版'],
    ['film-direct', '直接播放 MP4 ↗'],
    ['demo-eyebrow', '交互画布演示 · 零花费预览'],
    ['x', '官网仅做零花费结构演示，不代扣费、不存账号。'],
    ['x', 'macOS · Windows · AGPL-3.0 · 不用注册'],
  ]
  const dir = makeTempDir('site-notes-old-')
  fs.mkdirSync(path.join(dir, 'marketing'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'marketing/index.html'), `<!doctype html><body style="font-size:16px"><main>${olds.map(([cls, text]) => `<p class="${cls}" style="font-size:13px">${text}</p>`).join('')}</main></body>`)
  const hits = await measureSmallText({ siteDir: path.join(dir, 'marketing'), pages: ['/index.html'] })
  assert.equal(hits.length, olds.length)
})
