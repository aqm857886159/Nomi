import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  cleanup,
  git,
  makeFixture,
  runChecker,
  vocabularyEntry,
  writeJson,
} from './check-vocabularies-test-helpers.mjs'

test('reference baseline prevents cap growth, new debt, reclassification, and untightened reduction', async (t) => {
  const sites = {
    a: 'src/a.ts::type:AStatus/type-union',
    b: 'src/b.ts::type:BStatus/type-union',
    c: 'src/c.ts::type:CStatus/type-union',
    d: 'src/d.ts::type:DStatus/type-union',
  }
  const entries = {
    a: vocabularyEntry(sites.a, ['queued', 'running']),
    b: vocabularyEntry(sites.b, ['failed', 'pending']),
    c: vocabularyEntry(sites.c, ['active', 'waiting']),
  }
  const sources = {
    a: `type AStatus = 'queued' | 'running'`,
    b: `type BStatus = 'pending' | 'failed'`,
    c: `type CStatus = 'waiting' | 'active'`,
  }
  const reference = { debtCap: 2, registered: [], debt: [entries.a, entries.b] }
  const cases = [
    {
      name: 'cap cannot increase',
      files: { 'src/a.ts': sources.a, 'src/b.ts': sources.b },
      baseline: { debtCap: 3, registered: [], debt: [entries.a, entries.b] },
      error: /historical debt cap increased/,
    },
    {
      name: 'equal-size replacement is still new debt',
      files: { 'src/a.ts': sources.a, 'src/c.ts': sources.c },
      baseline: { debtCap: 2, registered: [], debt: [entries.a, entries.c] },
      error: /historical new debt site.*src\/c\.ts/s,
    },
    {
      name: 'the identity includes normalized members, not only the site',
      files: {
        'src/a.ts': `type AStatus = 'queued' | 'completed'`,
        'src/b.ts': sources.b,
      },
      baseline: {
        debtCap: 2,
        registered: [],
        debt: [vocabularyEntry(sites.a, ['completed', 'queued']), entries.b],
      },
      error: /historical new debt site.*src\/a\.ts/s,
    },
    {
      name: 'debt cannot be relabelled registered while source remains',
      files: { 'src/a.ts': sources.a, 'src/b.ts': sources.b },
      baseline: { debtCap: 1, registered: [entries.a], debt: [entries.b] },
      error: /historical debt reclassified as registered.*src\/a\.ts/s,
    },
    {
      name: 'changing members cannot disguise registration at the same debt site',
      files: {
        'src/a.ts': `type AStatus = 'queued' | 'completed'`,
        'src/b.ts': sources.b,
      },
      baseline: {
        debtCap: 1,
        registered: [vocabularyEntry(sites.a, ['completed', 'queued'])],
        debt: [entries.b],
      },
      error: /historical debt reclassified as registered.*src\/a\.ts/s,
    },
    {
      name: 'a real reduction must tighten its cap',
      files: { 'src/a.ts': sources.a },
      baseline: { debtCap: 2, registered: [], debt: [entries.a] },
      error: /historical debt reduction must tighten cap/,
    },
    {
      name: 'renaming old debt into registered is still promotion',
      files: {
        'src/b.ts': sources.b,
        'src/c.ts': `type CStatus = 'queued' | 'running'`,
      },
      baseline: {
        debtCap: 1,
        registered: [vocabularyEntry(sites.c, ['queued', 'running'])],
        debt: [entries.b],
      },
      error: /historical debt reclassified as registered.*renamed promotion.*src\/c\.ts/s,
    },
  ]

  for (const scenario of cases) {
    await t.test(scenario.name, () => {
      const fixture = makeFixture(scenario.files, scenario.baseline)
      const referencePath = path.join(fixture.root, 'reference-baseline.json')
      writeJson(referencePath, reference)
      try {
        const result = runChecker(fixture, '--reference-baseline', referencePath)
        assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
        assert.match(result.stderr, scenario.error)
      } finally {
        cleanup(fixture)
      }
    })
  }

  await t.test('deleting debt and tightening the cap is a valid reduction', () => {
    const fixture = makeFixture({ 'src/a.ts': sources.a }, { debtCap: 1, registered: [], debt: [entries.a] })
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stdout, /historical debt ratchet checked/)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('moving an existing canonical owner to neutral shared while deleting its exact debt is valid', () => {
    const canonicalReference = {
      debtCap: 1,
      registered: [entries.a],
      debt: [vocabularyEntry(sites.b, ['queued', 'running'])],
    }
    const fixture = makeFixture(
      { 'src/c.ts': `type CStatus = 'queued' | 'running'` },
      { debtCap: 0, registered: [vocabularyEntry(sites.c, ['queued', 'running'])], debt: [] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, canonicalReference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stdout, /historical debt ratchet checked/)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('one retired canonical cannot excuse two exact-member debts', () => {
    const sharedMembers = ['queued', 'running']
    const canonicalReference = {
      debtCap: 2,
      registered: [entries.a],
      debt: [vocabularyEntry(sites.b, sharedMembers), vocabularyEntry(sites.c, sharedMembers)],
    }
    const fixture = makeFixture(
      { 'src/d.ts': `type DStatus = 'queued' | 'running'` },
      { debtCap: 0, registered: [vocabularyEntry(sites.d, sharedMembers)], debt: [] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, canonicalReference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /historical debt reclassified as registered.*src\/c\.ts/s)
    } finally {
      cleanup(fixture)
    }
  })
})

test('convergence records are explicit, live-verified, and scoped to historical owners', async (t) => {
  const sites = {
    retiredDebt: 'src/old-status.ts::type:OldStatus/type-union',
    retiredRegistered: 'src/old-schema.ts::variable:oldStatusSchema/z.enum',
    retiredDebtTwo: 'src/older-status.ts::type:OlderStatus/type-union',
    surviving: 'electron/shared/status.ts::variable:STATUS_VALUES/as-const',
  }
  const members = ['queued', 'running']
  const entries = {
    retiredDebt: vocabularyEntry(sites.retiredDebt, members),
    retiredRegistered: vocabularyEntry(sites.retiredRegistered, members),
    retiredDebtTwo: vocabularyEntry(sites.retiredDebtTwo, members),
    surviving: vocabularyEntry(sites.surviving, members, 'The shared status tuple is the single runtime and type owner.'),
  }
  const reference = {
    debtCap: 2,
    registered: [entries.retiredRegistered],
    debt: [entries.retiredDebt, entries.retiredDebtTwo],
  }
  const convergence = {
    retiredOwners: [sites.retiredDebt, sites.retiredRegistered, sites.retiredDebtTwo],
    survivingOwner: sites.surviving,
  }

  await t.test('a genuine merge passes when the record explains the retired debt owner', () => {
    const fixture = makeFixture(
      { 'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const` },
      { debtCap: 0, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a retired owner still in the live scan invalidates the record', () => {
    const fixture = makeFixture(
      {
        'src/old-status.ts': `type OldStatus = 'queued' | 'running'`,
        'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const`,
      },
      { debtCap: 0, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /convergence retired owner is still present.*src\/old-status\.ts/s)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a surviving owner absent from the live scan invalidates the record', () => {
    const fixture = makeFixture(
      {},
      { debtCap: 0, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /convergence surviving owner is absent.*electron\/shared\/status\.ts/s)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a retired owner absent from the reference baseline invalidates the record', () => {
    const fixture = makeFixture(
      { 'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const` },
      { debtCap: 0, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, {
      debtCap: 1,
      registered: [entries.retiredRegistered],
      debt: [entries.retiredDebtTwo],
    })
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /convergence retired owner is absent from reference baseline.*src\/old-status\.ts/s)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a record whose retired owners the reference never carried is inert, not invented', () => {
    // The state every record reaches one commit after it lands: the reduction it
    // explains already sits inside the reference, so the record grants nothing.
    // Failing here made a convergence live exactly one commit and turned `main`
    // red the commit after it merged.
    const fixture = makeFixture(
      { 'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const` },
      { debtCap: 0, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, { debtCap: 0, registered: [entries.surviving], debt: [] })
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a convergence record cannot grow the historical debt cap', () => {
    const fixture = makeFixture(
      { 'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const` },
      { debtCap: 3, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /historical debt cap increased/)
    } finally {
      cleanup(fixture)
    }
  })

  await t.test('a convergence record cannot leave a reduced historical cap untightened', () => {
    const fixture = makeFixture(
      { 'electron/shared/status.ts': `const STATUS_VALUES = ['queued', 'running'] as const` },
      { debtCap: 1, registered: [entries.surviving], debt: [], converged: [convergence] },
    )
    const referencePath = path.join(fixture.root, 'reference-baseline.json')
    writeJson(referencePath, reference)
    try {
      const result = runChecker(fixture, '--reference-baseline', referencePath)
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.match(result.stderr, /historical debt reduction must tighten cap/)
    } finally {
      cleanup(fixture)
    }
  })
})

test('没点名比哪份时和主线的分叉点比；分叉点读不到就红，不当成头一次建', () => {
  const entryA = vocabularyEntry('src/a.ts::type:AStatus/type-union', ['queued', 'running'])
  const entryC = vocabularyEntry('src/c.ts::type:CStatus/type-union', ['active', 'waiting'])
  const fixture = makeFixture({ 'src/a.ts': `type AStatus = 'queued' | 'running'` }, { debtCap: 1, registered: [], debt: [entryA] })
  try {
    git(fixture.root, 'init', '--quiet')
    git(fixture.root, 'config', 'user.email', 'vocabulary-gate@example.test')
    git(fixture.root, 'config', 'user.name', 'Vocabulary Gate Test')
    git(fixture.root, 'add', '.')
    git(fixture.root, 'commit', '--quiet', '-m', 'base')
    const unread = runChecker(fixture)
    assert.equal(unread.status, 1, unread.stdout)
    assert.match(unread.stderr, /读不到和主线的分叉点/)

    git(fixture.root, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    assert.equal(runChecker(fixture).status, 0)
    fs.rmSync(path.join(fixture.root, 'src/a.ts'))
    fs.writeFileSync(path.join(fixture.root, 'src/c.ts'), `type CStatus = 'waiting' | 'active'`)
    writeJson(fixture.baselinePath, { debtCap: 1, registered: [], debt: [entryC] })
    git(fixture.root, 'add', '-A')
    git(fixture.root, 'commit', '--quiet', '-m', 'swap debt')
    const grown = runChecker(fixture)
    assert.equal(grown.status, 1, grown.stdout)
    assert.match(grown.stderr, /historical new debt site.*src\/c\.ts/s)
  } finally {
    cleanup(fixture)
  }
})
