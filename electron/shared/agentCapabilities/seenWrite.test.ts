import { describe, expect, it } from 'vitest'
import { checkDraftRows, checkSeenWrite, createSeenWriteMemory, stamp, type Edit, type Evidence, type Target, type Origin, type Basis } from './seenWrite'

const scope = { immutableProjectUuid: 'a', projectGeneration: 12, sessionId: 'one' }
const desktop: Origin = { kind: 'desktop', scope }
const external: Origin = { kind: 'external', scope }
const row: Target = ['shot', 'doc', 'design', 'shot-1']
const another: Target = ['shot', 'doc', 'design', 'shot-2']
const canvas: Target = ['canvas', 'node-1']
const title: Target = ['timeline', 'title', 'title-1']
const text: Target = ['timeline', 'caption', 'caption-1']
const evidence = (target: Target, field: string, stamp: string | null, coverage: Evidence['coverage'] = 'full'): Evidence =>
  ({ target, field, stamp, coverage })
const change = (target: Target, field: string, stamp: string | null, next: string | null): Edit =>
  ({ target, field, stamp, next, effect: 'replace', result: 'exact' })
const keep = (target: Target, field: string, stamp: string | null): Edit => ({ target, field, stamp, effect: 'keep' })
const oldText = '阿桥推门'
const hand = '阿桥用缠着纱布的手推门'
const stale = '夜里，阿桥推门'
const corrected = '夜里，' + hand

describe('The same gate for all three owners', () => {
  for (const [target, field] of [[row, 'prompt'], [canvas, 'body'], [title, 'text']] as const) {
    it(target[0] + ' protects a hand edit and allows the first informed follow-up', () => {
      const ledger = createSeenWriteMemory(scope)
      ledger.delivered([evidence(target, field, oldText)])
      const prior = ledger.capture([target])
      const attempt = change(target, field, hand, stale)
      const result = checkSeenWrite(desktop, prior, [attempt])
      expect(result).toEqual({ action: 'refresh', conflicts: [{ target, field, why: 'changed' }], unseenOnly: false, changedSinceSeen: true })
      // The next precomputed call from the same assistant has not read the refusal.
      expect(checkSeenWrite(desktop, ledger.capture([target]), [attempt]).action).toBe('refresh')
      // Receiving no visible reply, an internal probe, or a canceled refresh grants no access.
      ledger.delivered([])
      expect(checkSeenWrite(desktop, ledger.capture([target]), [attempt]).action).toBe('refresh')
      ledger.delivered([evidence(target, field, hand)])
      expect(checkSeenWrite(desktop, prior, [attempt]).action).toBe('refresh')
      expect(checkSeenWrite(desktop, ledger.capture([target]), [change(target, field, hand, corrected)]).action).toBe('apply')
    })

    it(target[0] + ' allows three unchanged own writes, then a new manual edit wins', () => {
      const ledger = createSeenWriteMemory(scope)
      ledger.delivered([evidence(target, field, oldText)])
      let current = oldText
      for (const next of ['清晨', '正午', '夜晚']) {
        const gate = checkSeenWrite(desktop, ledger.capture([target]), [change(target, field, current, next)])
        if (gate.action !== 'apply') throw new Error('the previous own write was not remembered')
        current = next
        expect(gate.permit.writes).toEqual([evidence(target, field, current)])
        ledger.delivered(gate.permit.writes)
      }
      const before = ledger.capture([target])
      expect(checkSeenWrite(desktop, before, [change(target, field, current, '替换')]).action).toBe('apply')
      expect(checkSeenWrite(desktop, before, [change(target, field, hand, '替换')]).action).toBe('refresh')
    })

    it(target[0] + ' has no implicit authority after restore, with a preview, or with hidden metadata', () => {
      const ledger = createSeenWriteMemory(scope)
      const attempt = change(target, field, hand, stale)
      const decision = () => checkSeenWrite(desktop, ledger.capture([target]), [attempt])
      expect(decision()).toMatchObject({ action: 'refresh', conflicts: [{ why: 'unseen' }], unseenOnly: true })
      for (const visibility of ['partial', 'notice-only'] as const) {
        ledger.delivered([evidence(target, field, hand, visibility)])
        expect(decision()).toMatchObject({ action: 'refresh', conflicts: [{ why: 'incomplete' }], unseenOnly: false })
        expect(decision()).not.toHaveProperty('changedSinceSeen')
        const preview = { origin: desktop, fields: [evidence(target, field, oldText, visibility)] }
        expect(checkSeenWrite(desktop, preview, [attempt])).not.toHaveProperty('changedSinceSeen')
      }
      ledger.delivered([evidence(target, field, hand)])
      expect(decision().action).toBe('apply')
      const reopened = createSeenWriteMemory(scope)
      expect(checkSeenWrite(desktop, reopened.capture([target]), [attempt]).action).toBe('refresh')
    })
  }

  it('independent duration is kept and named, other shot or caption do not block or warn', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(row, 'prompt', oldText), evidence(row, 'durationSec', '5', 'notice-only'),
      evidence(another, 'prompt', 'old'), evidence(text, 'text', 'subtitle')])
    const result = checkSeenWrite(desktop, ledger.capture([row, another, text]), [
      keep(another, 'prompt', 'new'), keep(row, 'durationSec', '7'), change(row, 'prompt', oldText, stale), keep(text, 'text', hand),
    ])
    if (result.action !== 'apply') throw new Error('unrelated changes blocked a valid edit')
    expect(result.permit.changedElsewhere).toEqual([{ target: row, field: 'durationSec' }])
    expect(result.permit.writes).toEqual([evidence(row, 'prompt', stale)])
    ledger.delivered(result.permit.writes)
    expect(checkSeenWrite(desktop, ledger.capture([row]), [change(row, 'durationSec', '7', '3')]).action).toBe('refresh')
  })

  it('calls it merely unseen only when nothing seen has changed', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(row, 'prompt', oldText)])
    expect(checkSeenWrite(desktop, ledger.capture([row, another]),
      [change(row, 'prompt', hand, stale), change(another, 'prompt', '2', '3')])).toMatchObject({ action: 'refresh', unseenOnly: false })
  })

  it('treats partial timeline inspection as evidence for that range alone', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(title, 'text', oldText), evidence(text, 'text', 'caption')])
    ledger.delivered([evidence(text, 'text', 'another')])
    const basis = ledger.capture([title, text])
    expect(checkSeenWrite(desktop, basis, [change(title, 'text', hand, stale)]).action).toBe('refresh')
    expect(checkSeenWrite(desktop, basis, [change(title, 'text', oldText, stale), keep(text, 'text', hand)]).action).toBe('apply')
  })

  it('rejects an entire dependent batch if one field is stale, including secondary effects', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(row, 'prompt', oldText), evidence(row, 'promptSegments', 'initial'), evidence(another, 'prompt', '2')])
    const result = checkSeenWrite(desktop, ledger.capture([row, another]), [change(row, 'prompt', oldText, stale),
      change(row, 'promptSegments', 'manual', null), change(another, 'prompt', '2', '3')])
    expect(result).toEqual({ action: 'refresh', conflicts: [{ target: row, field: 'promptSegments', why: 'changed' }], unseenOnly: false, changedSinceSeen: true })
    expect('permit' in result).toBe(false)
  })

  it('allows appending to an unseen tail without granting a future whole-body replacement', () => {
    const ledger = createSeenWriteMemory(scope)
    const huge = '木'.repeat(800) + hand
    const appended = huge + '\n后续'
    ledger.delivered([evidence(canvas, 'body', huge, 'partial')])
    const result = checkSeenWrite(desktop, ledger.capture([canvas]), [
      { target: canvas, field: 'body', stamp: huge, effect: 'append', result: 'exact', next: appended },
    ])
    if (result.action !== 'apply') throw new Error('append was blocked')
    expect(result.permit.writes).toEqual([evidence(canvas, 'body', appended, 'partial')])
    ledger.delivered(result.permit.writes)
    expect(checkSeenWrite(desktop, ledger.capture([canvas]), [change(canvas, 'body', appended, stale)]).action).toBe('refresh')
  })

  it('new rows work immediately, a failed commit and a normalized result never certify invisible data', () => {
    const ledger = createSeenWriteMemory(scope)
    const create: Edit = { target: row, field: 'prompt', stamp: null, effect: 'create', result: 'exact', next: oldText }
    const result = checkSeenWrite(desktop, ledger.capture([row]), [create])
    if (result.action !== 'apply') throw new Error('new row blocked')
    expect(checkSeenWrite(desktop, ledger.capture([row]), [change(row, 'prompt', oldText, stale)]).action).toBe('refresh')
    ledger.delivered(result.permit.writes)
    expect(ledger.capture([row]).fields).toEqual([evidence(row, 'prompt', oldText)])
    expect(checkSeenWrite(desktop, ledger.capture([row]), [change(row, 'prompt', 'normalized', stale)]).action).toBe('refresh')
    expect(checkSeenWrite(desktop, ledger.capture([row]), [{ ...create, stamp: 'normalized' }]).action).toBe('refresh')
  })

  it('uses exact field identities including named settings and canonical object identities', () => {
    const ledger = createSeenWriteMemory(scope)
    const otherPlan: Target = ['shot', 'doc', 'design-2', 'shot-1']
    ledger.delivered([evidence(row, 'params.size', '1080'), evidence(row, 'params.duration', '4')])
    const basis = ledger.capture([row, otherPlan])
    expect(checkSeenWrite(desktop, basis, [change(row, 'params.size', '1080', '720'), keep(row, 'params.duration', '6')]).action).toBe('apply')
    expect(checkSeenWrite(desktop, basis, [change(otherPlan, 'params.size', '1080', '720')]).action).toBe('refresh')
    expect(checkSeenWrite(desktop, basis, [change(row, 'params.duration', '6', null)]).action).toBe('refresh')
  })

  it('cannot promote a stale external, cross-session or stale project basis into desktop authority', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(row, 'prompt', oldText)])
    const basis = ledger.capture([row])
    const edit = change(row, 'prompt', oldText, stale)
    for (const changed of [{ sessionId: 'two' }, { immutableProjectUuid: 'b' }, { projectGeneration: 13 }]) {
      expect(() => checkSeenWrite({ kind: 'desktop', scope: { ...scope, ...changed } }, basis, [edit])).toThrow('wrong edit origin')
    }
    expect(() => checkSeenWrite(desktop, undefined as unknown as Basis, [edit])).toThrow('wrong edit origin')
    const channel = { origin: external, fields: [] }
    expect(() => checkSeenWrite(desktop, channel, [edit])).toThrow('wrong edit origin')
    const allowed = checkSeenWrite(external, channel, [edit])
    expect(allowed).toMatchObject({ action: 'apply', permit: { overwritten: [{ target: row, field: 'prompt' }] } })
  })

  it('eviction falls back to an informed retry and a malformed footprint cannot skip the gate', () => {
    const ledger = createSeenWriteMemory(scope, 1)
    ledger.delivered([evidence(row, 'prompt', oldText), evidence(another, 'prompt', oldText)])
    const basis = ledger.capture([row, another])
    const staleEdit = change(row, 'prompt', oldText, stale)
    expect(checkSeenWrite(desktop, basis, [staleEdit]).action).toBe('refresh')
    expect(() => checkSeenWrite(desktop, basis, [staleEdit, staleEdit])).toThrow('merge repeated edits')
    expect(() => checkSeenWrite(desktop, basis, [])).toThrow('missing edit footprint')
  })
})

describe('Older-session compatibility and owner obligations', () => {
  it('原稿有、新稿没有 · 只对照获准替换的内容，不给外部写入者旧稿，也不复述链接', () => {
    const prompt = '旧稿保留。https://fixture.invalid/private.jpg\n夜幕落下。'
    const change = { target: row, before: { prompt }, after: { prompt: '旧稿保留。' } }
    const fields = [evidence(row, 'prompt', stamp(prompt))]
    const saved = checkDraftRows([change], { origin: desktop, fields })
    expect(saved).toMatchObject({ status: 'ready', omissions: [{ shotId: 'shot-1', field: 'prompt', parts: ['夜幕落下'] }] })
    if (saved.status !== 'ready') throw new Error('expected a committed write')
    expect(JSON.stringify([saved.notice, saved.written])).not.toMatch(/夜幕落下|fixture.invalid/)
    expect(JSON.stringify(checkDraftRows([change], { origin: external, fields: [] }))).not.toContain('夜幕落下')
    expect(checkDraftRows([change], { origin: desktop, fields: [] })).toMatchObject({ status: 'changed' })
    expect(checkDraftRows([change], { origin: external, fields: [] })).toMatchObject({ status: 'ready', notice: 'Replaced shot-1 prompt' })
    expect(checkDraftRows([{ ...change, after: change.before }], { origin: desktop, fields })).toEqual({ status: 'ready', written: [] })
  })

  it('protects a blind append on reopen and an append to a body changed after preview', () => {
    const ledger = createSeenWriteMemory(scope)
    const append: Edit = { target: canvas, field: 'body', stamp: hand, effect: 'append', result: 'exact', next: hand + '\n后续' }
    const decide = () => checkSeenWrite(desktop, ledger.capture([canvas]), [append])
    expect(decide()).toMatchObject({ action: 'refresh', conflicts: [{ why: 'unseen' }] })
    ledger.delivered([evidence(canvas, 'body', oldText, 'partial')])
    expect(decide()).toMatchObject({ action: 'refresh', conflicts: [{ why: 'changed' }] })
    ledger.delivered([evidence(canvas, 'body', hand)])
    expect(decide().action).toBe('apply')
  })

  it('accepts first content in a genuinely empty node, then refuses stale resurrection after deletion', () => {
    const ledger = createSeenWriteMemory(scope)
    const create: Edit = { target: canvas, field: 'body', stamp: null, next: oldText, effect: 'create', result: 'exact' }
    const before = checkSeenWrite(desktop, ledger.capture([canvas]), [create])
    if (before.action !== 'apply') throw new Error('empty node blocked')
    ledger.delivered(before.permit.writes)
    expect(checkSeenWrite(desktop, ledger.capture([canvas]), [create]).action).toBe('refresh')
  })

  it('a failed post-write capture cannot substitute the appended snippet for the full body', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(canvas, 'body', oldText)])
    const append: Edit = { target: canvas, field: 'body', stamp: oldText, effect: 'append', result: 'exact', next: oldText + '\n片段' }
    const before = checkSeenWrite(desktop, ledger.capture([canvas]), [append])
    if (before.action !== 'apply') throw new Error('valid append blocked')
    expect(before.permit.writes).toEqual([evidence(canvas, 'body', oldText + '\n片段')])
    ledger.delivered(before.permit.writes)
    expect(checkSeenWrite(desktop, ledger.capture([canvas]), [change(canvas, 'body', '片段', stale)]).action).toBe('refresh')
  })

  it.each(['base', 'suffix'])('keeps append provenance private and requires the %s to remain visible', missing => {
    const ledger = createSeenWriteMemory(scope)
    const base = Symbol(), suffix = Symbol()
    ledger.delivered([evidence(canvas, 'body', oldText)], base)
    const next = oldText + '\n片段'
    const write = checkSeenWrite(desktop, ledger.capture([canvas]), [
      { target: canvas, field: 'body', stamp: oldText, effect: 'append', result: 'exact', next },
    ])
    if (write.action !== 'apply') throw new Error('valid append blocked')
    expect(Reflect.ownKeys(write.permit.writes[0])).toEqual(Reflect.ownKeys(evidence(canvas, 'body', next)))
    ledger.delivered(write.permit.writes, suffix)
    const replace = () => checkSeenWrite(desktop, ledger.capture([canvas]), [change(canvas, 'body', next, corrected)])
    expect(replace().action).toBe('apply')
    ledger.retain(new Set([missing === 'base' ? suffix : base]))
    expect(replace().action).toBe('refresh')
  })

  it('a summary of an unchanged own write cannot downgrade its already exact basis', () => {
    const ledger = createSeenWriteMemory(scope)
    ledger.delivered([evidence(row, 'prompt', oldText)])
    const write = checkSeenWrite(desktop, ledger.capture([row]), [change(row, 'prompt', oldText, hand)])
    if (write.action !== 'apply') throw new Error('valid write blocked')
    ledger.delivered(write.permit.writes)
    ledger.delivered([evidence(row, 'prompt', hand, 'partial')])
    expect(checkSeenWrite(desktop, ledger.capture([row]), [change(row, 'prompt', hand, corrected)]).action).toBe('apply')
  })
})

// The signature remains mandatory even for unmodified content and external callers.
function cannotOmitBasis() {
  // @ts-expect-error Missing the host basis cannot be papered over with a list of edits.
  checkSeenWrite(desktop, [change(row, 'prompt', oldText, hand)])
  // @ts-expect-error The owner must say whether an effect is exact or derived.
  checkSeenWrite(desktop, { origin: desktop, fields: [] }, [{ effect: 'replace', target: row, field: 'prompt', stamp: hand, next: 'new' }])
}
void cannotOmitBasis
