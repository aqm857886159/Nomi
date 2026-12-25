// Preloaded only in the isolated CLI child. Never forward a request or read a profile.
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'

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
  return read(file, ...args)
}

globalThis.fetch = async (url, init = {}) => {
  const { hostname } = new URL(url)
  const body = init.body && JSON.parse(init.body)
  const auth = new Headers(init.headers).has('authorization')
  console.log('HTTP', JSON.stringify({ method: init.method ?? 'GET', url, auth, model: body?.model }))
  if (body) return Response.json({ choices: [{ message: { content: 'Hi' } }] })
  const data = {
    'docs.kie.ai': '- Image Models [Fixture](https://docs.kie.ai/market/fixture.md)',
    'docs.apimart.ai': '- [Fixture](https://docs.apimart.ai/en/api-reference/images/fixture/generation.md)',
    'api.apimart.ai': JSON.stringify({ data: [{ id: 'fixture' }], description: 'x'.repeat(200) }),
    'api.higgsfield.ai': JSON.stringify({ items: [{ slug: 'fixture' }], description: 'x'.repeat(200) }),
  }[hostname]
  return new Response(hostname.startsWith('docs.') ? data + '\n' + 'x'.repeat(200) : data)
}
