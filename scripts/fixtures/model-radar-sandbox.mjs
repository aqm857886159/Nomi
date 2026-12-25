// Preloaded only in the isolated CLI child. Never forward a request or read a profile.
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'

// Exercise the CLI's first baseline update without touching checked-in snapshots.
const snapshots = path.resolve(import.meta.dirname, '../../docs/research/model-radar')
const inSandbox = file => process.argv.includes('--update-baseline') && typeof file === 'string' && path.dirname(file) === snapshots
  ? path.join(process.env.NOMI_INTAKE_CACHE, path.basename(file)) : file
const exists = fs.existsSync
const write = fs.writeFileSync
fs.existsSync = file => exists(inSandbox(file))
fs.writeFileSync = (file, ...args) => write(inSandbox(file), ...args)

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Fail even if a new caller loads realNomiProfile but skips the file read.
    const result = nextResolve(specifier, context)
    if (result.url.endsWith('/_realProfile.mjs')) console.log('PROFILE lookup')
    return result
  },
})
const read = fs.readFileSync
fs.readFileSync = (file, ...args) => {
  if (path.basename(String(file)) === 'model-catalog.json') {
    console.log('PROFILE read')
    throw new Error('Profile reads forbidden')
  }
  if (path.basename(String(file)) === 'liveness.json') console.log('RECEIPTS read')
  return read(inSandbox(file), ...args)
}

// Simulate a disk failure on publication, without interfering with the lock or temp file cleanup.
const rename = fs.renameSync
let posts = 0
fs.renameSync = (source, target) => {
  if (path.basename(target) === 'liveness.json' && process.env.FAIL_AFTER_POSTS === String(posts)) {
    throw new Error(`Cannot write ${target}`)
  }
  rename(source, target)
}

globalThis.fetch = async (url, init = {}) => {
  const { hostname } = new URL(url)
  const body = init.body && JSON.parse(init.body)
  const expected = hostname === 'api.higgsfield.ai' ? 'Key stub-id:stub-secret' : 'Bearer stub-secret'
  // Record the call before header validation, but never print the actual header.
  const auth = init.headers ? (init.headers.Authorization === expected ? 'exact' : 'wrong') : false
  console.log('HTTP', JSON.stringify({ method: init.method ?? 'GET', url, auth, model: body?.model, redirect: init.redirect }))
  if (body) posts++
  if (body && process.env.CRASH_AT_POST === String(posts)) process.kill(process.pid, 'SIGKILL')
  if (init.headers && process.env.THROW_HEADER_ERROR) {
    throw new TypeError(`Invalid header value: ${init.headers.Authorization}`)
  }
  new Headers(init.headers)
  if (body) return Response.json({ choices: [{ message: { content: 'Hi' } }] })
  const data = {
    'docs.kie.ai': '- Image Models [Fixture](https://docs.kie.ai/market/fixture.md)',
    'docs.apimart.ai': '- [Fixture](https://docs.apimart.ai/en/api-reference/images/fixture/generation.md)',
    'api.apimart.ai': JSON.stringify({ data: [{ id: 'fixture' }], description: 'x'.repeat(200) }),
    'api.higgsfield.ai': process.env.HIGGSFIELD_CATALOG ?? JSON.stringify({ items: [{ slug: 'fixture' }], description: 'x'.repeat(200) }),
  }[hostname]
  return new Response(hostname.startsWith('docs.') ? data + '\n' + 'x'.repeat(200) : data)
}
