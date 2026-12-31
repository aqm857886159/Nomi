import assert from 'node:assert/strict'
import test from 'node:test'
import { fontProblems, fontTags, neededFonts, pageFonts, titleLetters } from './fonts.mjs'
import { makeTempDir } from '../_test-temp.mjs'

const page = (lang, body) => `<html lang="${lang}"><head><title>t</title></head><body>${body}</body></html>`
const lettersOf = (html) => Object.fromEntries(pageFonts(html).map(({ name, text }) => [name, text]))

test('每页只带自己标题里的字：大字、小标题分开，正文不算；总价那种会变的数给全十个数字', () => {
  const { big, title } = titleLetters('<h1>价格 $2</h1><h2>常见问题</h2><p>正文不算</p><p class="calc-total t-big">$7.08</p>')
  assert.equal([...big].sort().join('').trim(), '$,.0123456789价格')
  assert.equal([...title].join(''), '常见问题')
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
  assert.equal(needed.size, 3)
  assert.equal(fontProblems(needed, makeTempDir('site-fonts-')).filter((line) => line.includes('盘上没有')).length, 3 + 4)
})
