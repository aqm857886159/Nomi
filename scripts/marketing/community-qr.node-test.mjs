import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { communityQrReminder } from '../check-community-qr.mjs'
import { cropQr } from './crop-community-qr.mjs'
import { EXPIRES_AT_SUFFIX, expiryInstant, fillTemplate, formatExpiry, groupQrExpiredForBuild, isExpired, QR_STATE_ENV } from './community-qr.mjs'
import { shared } from './content.mjs'

test('the group QR lapses at 00:00 Beijing time on its expiry date', () => {
  assert.equal(EXPIRES_AT_SUFFIX, 'T00:00:00+08:00')
  assert.equal(expiryInstant('2026-12-17'), Date.parse('2026-12-16T16:00:00Z'))
  assert.equal(isExpired('2026-12-17', Date.parse('2026-12-16T15:59:59Z')), false)
  assert.equal(isExpired('2026-12-17', Date.parse('2026-12-16T16:00:00Z')), true)
  assert.throws(() => expiryInstant('12/17'), /YYYY-MM-DD/)
  assert.equal(groupQrExpiredForBuild('2000-01-01', { check: false }), true)
  assert.equal(groupQrExpiredForBuild('2999-01-01', { check: false }), false)
})

test('the printed date and template placeholders come from the data', () => {
  assert.equal(formatExpiry('2026-12-17', 'zh-CN'), '12 月 17 日')
  assert.equal(formatExpiry('2026-12-17', 'en'), 'Dec 17')
  assert.equal(fillTemplate('群码更新中 · {wechatId}', { wechatId: shared.wechatId }), `群码更新中 · ${shared.wechatId}`)
  assert.throws(() => fillTemplate('{missing}', {}), /placeholder/)
})

test('the reminder speaks up at one day left and stays quiet before that', () => {
  const at = (iso) => Date.parse(iso)
  assert.equal(communityQrReminder({ expires: '2026-12-17', now: at('2026-12-10T00:00:00Z') }).lines.length, 0)
  assert.equal(communityQrReminder({ expires: '2026-12-17', now: at('2026-12-16T01:00:00Z') }).lines.length, 1)
  assert.match(communityQrReminder({ expires: '2026-12-17', now: at('2026-12-18T00:00:00Z') }).lines[0], /已于 2026-12-17/)
})

// 裁码：把已裁好的纯码放进一张带杂物的「微信截图」里，裁出来的必须是同一个码、四周只剩留白。
test('cropQr finds the code inside a busy screenshot and returns a clean white-margin square', () => {
  const clean = PNG.sync.read(fs.readFileSync(new URL('../../marketing/assets/community/group-qr.png', import.meta.url)))
  const shot = new PNG({ width: clean.width + 200, height: clean.height + 500 })
  shot.data.fill(255)
  for (let y = 0; y < 90; y += 1) for (let x = 0; x < shot.width; x += 1) shot.data[(y * shot.width + x) * 4 + 1] = 120 // 顶部有色横条代替头像和群名
  PNG.bitblt(clean, shot, 0, 0, clean.width, clean.height, 100, 200)
  const { png, text, size } = cropQr(PNG.sync.write(shot))
  const cropped = PNG.sync.read(png)
  assert.equal(cropped.width, cropped.height)
  assert.equal(cropped.width, size)
  assert.ok(size <= clean.width + 20, `cropped to roughly the code: ${size}`)
  assert.match(text, /^https:\/\/weixin\.qq\.com\//)
  assert.deepEqual([...cropped.data.subarray(0, 4)], [255, 255, 255, 255], 'the corner is white quiet zone')
})

test('cropQr refuses an image with no QR code', () => {
  const blank = new PNG({ width: 200, height: 200 })
  blank.data.fill(255)
  assert.throws(() => cropQr(PNG.sync.write(blank)), /没有找到/)
})

// 钉死「检查路径拿不到墙上时间」：钉子 = committed 时，写盘构建也只看已提交首页，不看日期。
test('the committed-state pin ignores the wall clock; the plain write build does not', () => {
  const pin = { [QR_STATE_ENV]: 'committed' }
  const committed = groupQrExpiredForBuild('2999-01-01', { check: true, env: {} })
  // 旧案：到期日（本次 2026-12-17）已过——钉住后结果只取决于已提交首页
  assert.equal(groupQrExpiredForBuild('2026-12-17', { check: false, env: pin }), committed)
  // 正例：未到期日期的写盘构建照常是未过期，过期日期照常是过期（不误伤换码流程）
  assert.equal(groupQrExpiredForBuild('2999-01-01', { check: false, env: {} }), false)
  assert.equal(groupQrExpiredForBuild('2000-01-01', { check: false, env: {} }), true)
})

test('the reminder starts three days ahead', () => {
  const at = (iso) => Date.parse(iso)
  assert.equal(communityQrReminder({ expires: '2026-12-17', now: at('2026-12-13T00:00:00Z') }).lines.length, 0)
  assert.equal(communityQrReminder({ expires: '2026-12-17', now: at('2026-12-14T16:30:00Z') }).lines.length, 1)
})
