import assert from 'node:assert/strict'
import test from 'node:test'
import { fontProblems, fontTags, neededFonts, pageFonts, titleLetters } from './fonts.mjs'
import { makeTempDir } from '../_test-temp.mjs'
import { titleSelectors } from '../lib/siteStyleRules.mjs'

const page = (lang, body) => `<html lang="${lang}"><head><title>t</title></head><body>${body}</body></html>`
const lettersOf = (html) => Object.fromEntries(pageFonts(html).map(({ name, text }) => [name, text]))

test('每页只带自己标题里的字：大字、小标题分开，正文不算', () => {
  const { big, title } = titleLetters('<h1>价格 $2</h1><h2>常见问题</h2><p>正文不算</p><p class="t-big">大字</p>')
  assert.equal([...big].sort().join('').trim(), '$2价大字格')
  assert.equal([...title].join(''), '常见问题')
})

// 2027-01-01 功能页：<h3 class="t-title"> 没收到，「选中就改」里「选」「就」是自带的字，另外两个字是电脑自带的。
test('收字照 tokens.css 的选择器：任何标签、里面再套几层、没开脚本才露出来的标题都收；那边写了收字看不懂的选择器，当场停', () => {
  const { big, title } = titleLetters('<h3 class="t-title"><span>选</span><b>中</b></h3><h2 class="t-big">大</h2><span class="t-title x"><span>就</span><span>改</span></span><noscript><h2>载</h2></noscript><h3>不算</h3>')
  assert.equal([...title].join(''), '选中就改载')
  assert.equal([...big].join(''), '大')
  assert.deepEqual(titleSelectors('.t-new { font: var(--type-title); }'), [{ name: '.t-new', not: '', big: false }])
  assert.throws(() => titleSelectors('main > h4 { font: var(--type-title); }'), /收字时看不懂/)
})

test('日文页上的简体字由中文那份画，假名和日文汉字由日文那份画', () => {
  const fonts = lettersOf(page('ja', '<h2>先锁定任务で広告</h2>'))
  assert.equal(fonts['serif-sc-700'], '务锁')
  assert.ok([...'先定任で広告'].every((char) => fonts['serif-jp-700'].includes(char)))
})

test('种坏样子：一页忘了带字体，生成当场停；盘上少一份、多一份都报出来', () => {
  const bare = page('zh-CN', '<h1>价格</h1>')
  assert.throws(() => neededFonts([bare]), /没带自己标题要用的字/)
  const needed = neededFonts([bare.replace('</title>', `</title>${fontTags(bare)}`)])
  assert.equal(needed.size, 2)
  assert.equal(fontProblems(needed, makeTempDir('site-fonts-')).filter((line) => line.includes('盘上没有')).length, 2 + 4)
})
