import { expect, it } from 'vitest'
import { compile, type JsonSchema } from '@earendil-works/pi-schema'
import { formats } from '@earendil-works/pi-schema/formats'
import { collectStandardSchemaFailures } from '../capabilityCore/modelSchemaStandardCheck'
import { z } from 'zod'
import { transportSchemaFromZod } from '../capabilityCore/mcpTransportSchemaFromZod'
import { toRuntimeJsonSchema, toStandardModelSchema } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { assertModelVisibleSchemaLossless, toModelVisibleSchema } from './laneToolSchema.mts'

const options = { toolName: 'probe' }

it('keeps small shapes and schema-like data inline and avoids orphaned definitions', () => {
  const small = { type: 'array', items: { type: 'boolean' } }
  const leaf = { type: 'object', properties: { flags: small }, additionalProperties: false }
  const parent = { type: 'array', items: leaf }
  const raw = { type: 'object', properties: { a: parent, b: parent, x: small, y: small, data: { enum: [leaf] } } }
  const result = toStandardModelSchema(raw)
  expect(result).toEqual({
    type: 'object', $defs: { d0: parent },
    properties: { a: { $ref: '#/$defs/d0' }, b: { $ref: '#/$defs/d0' }, x: small, y: small, data: { enum: [leaf] } },
  })
  expect(JSON.stringify(result).length).toBeLessThan(JSON.stringify(raw).length)
})

it('shares nested branches without losing constraints or replacing the root signature', () => {
  const leaf = z.strictObject({ title: z.string().trim().min(1).describe('Required title') })
  const branch = z.strictObject({ list: z.array(leaf).min(1), choice: z.union([leaf, z.boolean()]) })
  const schema = z.strictObject({ left: branch, right: branch, index: z.record(z.string(), leaf) })
  const raw = toRuntimeJsonSchema(schema)
  const json = toStandardModelSchema(raw)
  expect(json.type).toBe('object')
  expect(json).not.toHaveProperty('$ref')
  expect(Object.keys(json.$defs as object)).toEqual(['d0', 'd1'])
  expect(JSON.stringify(json.$defs)).toContain('#/$defs/d1')
  expect(JSON.stringify(json).length).toBeLessThan(JSON.stringify(raw).length)
  expect(toStandardModelSchema(json)).toEqual(json)
  const failures: string[] = []
  collectStandardSchemaFailures(json, '', failures, 'mcp')
  expect(failures).toEqual([])
  assertModelVisibleSchemaLossless(schema, json, options)
  const validator = compile(json as JsonSchema, { formats, coerce: true, unresolvedRefs: 'reject' })
  const item = { title: 'ok' }
  const side = { list: [item], choice: item }
  const valid = { left: side, right: side, index: { a: item } }
  expect(validator.parse(valid).ok).toBe(true)
  expect(validator.parse({ ...valid, right: { ...side, choice: { title: ' ' } } }).ok).toBe(false)
  expect(validator.parse({ ...valid, left: { ...side, list: [{}] } }).ok).toBe(false)
  expect(validator.parse({ ...valid, index: { a: {} } }).ok).toBe(false)
})

it('reserves existing names and resolves pointers into repeated objects with different key order', () => {
  const value = { type: 'string', pattern: '^x$' }
  const part = { type: 'object', properties: { value }, required: ['value'], additionalProperties: false }
  const raw = { type: 'object', $defs: { d0: { type: 'boolean' }, saved: part }, properties: {
    a: part, b: Object.fromEntries(Object.entries(part).reverse()), link: { $ref: '#/properties/a/properties/value' },
  } }
  const json = toStandardModelSchema(raw)
  expect(json.$defs).toMatchObject({ d0: { type: 'boolean' }, d1: part })
  expect(JSON.stringify(json).length).toBeLessThan(JSON.stringify(raw).length)
  const failures: string[] = []
  collectStandardSchemaFailures(json, '', failures)
  expect(failures).toEqual([])
  const validator = compile(json as JsonSchema, { formats, coerce: true, unresolvedRefs: 'reject' })
  expect(validator.parse({ link: 'x' }).ok).toBe(true)
  expect(validator.parse({ link: 'y' }).ok).toBe(false)
})

it.each([
  [z.string().min(1), '[\\s\\S]'],
  [z.string().trim().min(1), '\\S'],
  [z.string().min(1).trim(), '[\\s\\S]'],
] as const)('preserves the effective lower bound and detects a stripped pattern %#', (field, pattern) => {
  const schema = z.object({ value: field })
  const json = toModelVisibleSchema(schema, options)
  expect(json.properties).toEqual({ value: { type: 'string', pattern } })
  for (const input of ['', ' ', '\n', ' x ']) {
    expect(new RegExp(pattern).test(input)).toBe(field.safeParse(input).success)
  }
  const stripped = { ...json, properties: { value: { type: 'string' } } }
  expect(() => assertModelVisibleSchemaLossless(schema, stripped, options)).toThrow('minLength=1')
})

it('shares wrapped string constraints across internal and transport publication', () => {
  const field = z.string().trim().min(1)
  const schema = z.strictObject({
    name: field.optional(), label: field.nullable(), title: field.default('title'),
    body: z.string().min(1), longer: z.string().trim().min(2).max(8),
    code: field.regex(/^x/), address: z.email().min(1),
  })
  const published = toModelVisibleSchema(schema, options)
  expect(toStandardModelSchema(toRuntimeJsonSchema(schema))).toEqual(published)
  expect(transportSchemaFromZod(schema, { label: 'probe' }).properties).toMatchObject({
    name: { pattern: '\\S' }, title: { pattern: '\\S' }, body: { pattern: '[\\s\\S]' },
  })
  expect(published.properties).toMatchObject({
    name: { pattern: '\\S' }, label: { anyOf: [{ pattern: '\\S' }, { type: 'null' }] },
    title: { pattern: '\\S', description: 'default="title".' },
    longer: { pattern: '\\S', description: 'minLength=2.\nmaxLength=8.' },
    code: { pattern: '^x', description: 'minLength=1.' },
    address: { format: 'email', description: 'minLength=1.' },
  })
  expect(published.properties).toHaveProperty('address.pattern', z.toJSONSchema(z.email()).pattern)
  expect(toRuntimeJsonSchema(schema).properties).toMatchObject({
    name: { minLength: 1 }, body: { minLength: 1 }, title: { default: 'title' },
  })
})

it('publishes the strict input before a transform and keeps defaults optional for MCP and pi', () => {
  const schema = z.strictObject({
    prompt: z.string().trim().min(1).transform(text => text.length),
    count: z.int().min(1).default(1),
  })
  const raw = toRuntimeJsonSchema(schema)
  expect(raw.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
  for (const view of [raw, transportSchemaFromZod(schema, { label: 'probe' }), toModelVisibleSchema(schema, options)]) {
    expect(view).toMatchObject({
      type: 'object', additionalProperties: false, required: ['prompt'],
      properties: { prompt: { type: 'string', pattern: '\\S' }, count: { type: 'integer', minimum: 1 } },
    })
    const validator = compile(view as JsonSchema, { formats, unresolvedRefs: 'reject' })
    expect(validator.check({ prompt: 'go' })).toBe(true)
    expect(validator.check({ prompt: ' ' })).toBe(false)
    expect(validator.check({ prompt: 'go', extra: true })).toBe(false)
  }
  expect(schema.parse({ prompt: ' go ' })).toEqual({ prompt: 2, count: 1 })
})
