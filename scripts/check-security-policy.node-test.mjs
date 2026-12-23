import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkSecurityPolicy } from './check-security-policy.mjs'

function fixture(t, { code = '', walk = 'tests/ux/valid.walk.mjs' } = {}) {
  const tmp = fileURLToPath(new URL('../.tmp/', import.meta.url))
  fs.mkdirSync(tmp, { recursive: true })
  const root = fs.mkdtempSync(path.join(tmp, 'security-policy-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const files = {
    'electron/security/permissionPolicy.ts': `
      const PERMISSION_POLICY = [
        { sessionRole: 'default', permission: 'media', mode: 'allow', originRule: 'app-only', positiveWalk: '${walk}' },
        { sessionRole: 'browser-profile', permission: '*', mode: 'deny', originRule: 'none', positiveWalk: '' },
      ] as const satisfies readonly PermissionPolicyEntry[]
      ses.setPermissionCheckHandler(() => false)
    `,
    'electron/rogue.ts': code,
    'tests/ux/valid.walk.mjs': '',
    'tests/ux/manual.walk.mjs': '',
    'tests/ux/nightly-ci-exclusions.json': JSON.stringify({ exclusions: [{ path: 'tests/ux/manual.walk.mjs' }] }),
  }
  for (const [file, content] of Object.entries(files)) {
    const dest = path.join(root, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, content)
  }
  return checkSecurityPolicy(root, Object.keys(files))
}

test('rejects a raw permission request handler outside the owner', (t) => {
  const errors = fixture(t, { code: 'ses.setPermissionRequestHandler((_wc, _p, cb) => cb(true))' })
  assert.match(errors.join('\n'), /electron\/rogue.ts.*setPermissionRequestHandler/)
})

test('rejects the former browser check and computed calls inside template expressions', (t) => {
  const code = 'viewSession.setPermissionCheckHandler(() => false); `status: ${ses["setPermissionRequestHandler"](fn)}`'
  const errors = fixture(t, { code })
  assert.equal(errors.length, 2)
})

for (const walk of ['tests/ux/missing.walk.mjs', 'tests/ux/manual.walk.mjs', 'tests/ux/../ux/manual.walk.mjs']) {
  test(`rejects allow without a nightly walk at ${walk}`, (t) => {
    const errors = fixture(t, { walk })
    assert.ok(errors.some((error) => error.includes('positiveWalk') && error.includes(walk)))
  })
}

test('rejects hex-escaped calls and computed destructuring outside the owner', (t) => {
  const code = 'ses["\\x73etPermissionRequestHandler"](fn); const { ["setPermissionRequestHandler"]: bound } = ses'
  const errors = fixture(t, { code })
  assert.equal(errors.length, 2)
  assert.match(errors.join('\n'), /setPermissionRequestHandler/)
})

test('accepts a nightly allow and ignores comments and string literals', (t) => {
  const code = `// ses.setPermissionCheckHandler(fn)
    /* ses.setPermissionRequestHandler(fn) */
    const url = "https://site.test/setPermissionRequestHandler(fn)"
    const sample = \`ses.setPermissionCheckHandler(fn)\``
  assert.deepEqual(fixture(t, { code }), [])
})
