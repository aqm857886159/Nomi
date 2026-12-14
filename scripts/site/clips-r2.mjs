// R2 桶 nomi-site-clips：上传（内容一样就跳过）与删除。桶不开公开访问，只由站点 worker 绑定读取。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { sha256File } from './clips-media.mjs'

export const CLIPS_BUCKET = 'nomi-site-clips'
const wrangler = (args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } })

/** 远端同名对象内容与本地一样吗（读回来比 sha256；片子只有几 MB）。 */
function remoteSha(key) {
  const dir = makeTempDir('nomi-clips')
  const file = path.join(dir, 'obj')
  try {
    wrangler(['r2', 'object', 'get', `${CLIPS_BUCKET}/${key}`, '--file', file, '--remote'])
    return existsSync(file) ? sha256File(file) : null
  } catch {
    return null
  } finally {
    cleanupTestTemp(dir)
  }
}

export function uploadObject({ key, file, contentType, sha256 }) {
  if (remoteSha(key) === sha256) return 'skipped'
  wrangler(['r2', 'object', 'put', `${CLIPS_BUCKET}/${key}`, '--file', file, '--content-type', contentType, '--remote'])
  if (remoteSha(key) !== sha256) throw new Error(`上传后读回的内容与本地不一致：${key}`)
  return 'uploaded'
}

export function deleteObject(key) {
  wrangler(['r2', 'object', 'delete', `${CLIPS_BUCKET}/${key}`, '--remote'])
}
