import { describe, expect, it } from 'vitest'
import { quote } from './budget.mjs'

const model = { provider: 'p', modelKey: 'm', inlineImages: true }
const rates = {
  date: new Date().toISOString().slice(0, 10),
  'p/m': { input: 1, output: 1 },
}

const img = data => ({
  inlineData: { mimeType: 'image/webp', data },
})

const tool = data => ({
  functionResponse: {
    name: 'inspect',
    response: { output: 'ok' },
    parts: [img(data)],
  },
})

const gemini = (...parts) => ({
  contents: [{ role: 'user', parts }],
})

const cases = [
  ['OpenAI', 'openai', 1, data => ({
    model: 'm',
    messages: [{
      role: 'user',
      content: [{
        type: 'image_url',
        image_url: { url: `data:image/webp;base64,${data}` },
      }],
    }],
  })],
  ['Gemini direct', 'gemini', 1, data => gemini(img(data))],
  ['Gemini tool', 'gemini', 1, data => gemini(tool(data))],
  ['Gemini mixed', 'gemini', 2, data => gemini(img(data), tool(data))],
]

describe.each(cases)('%s reservation', (_, protocol, count, make) => {
  it('replaces payload bytes with exactly 4096 per image', () => {
    const results = ['AAAA', 'AAAA'.repeat(1025)].map(data => {
      const body = make(data)
      const { upper } = quote(rates, model, body, protocol)
      const wire = JSON.stringify(body)

      expect(upper).toBe(
        Buffer.byteLength(wire) + count * (4096 - data.length)
        + 32 + 4096,
      )
      expect(wire.split(data).length - 1).toBe(count)
      return upper
    })
    expect(results[0]).toBe(results[1])
  })

  it('requires explicit image opt-in', () => {
    expect(() => quote(
      rates, { ...model, inlineImages: false }, make('AAAA'), protocol,
    )).toThrow(/Unquoted request/)
  })

  it.each(['', '%%%', 'AA==!'])('rejects invalid base64 %j', data => {
    expect(() => quote(rates, model, make(data), protocol))
      .toThrow(/Unquoted request/)
  })
})

it('charges ordinary tool response data as text', () => {
  const upper = data => quote(rates, model, gemini({
    functionResponse: { name: 'inspect', response: { data } },
  }), 'gemini').upper

  expect(upper('AAAA'.repeat(1025)) - upper('AAAA')).toBe(4096)
})

it('rejects mixed tool image and file references', () => {
  const part = tool('AAAA')
  part.functionResponse.parts[0].fileData = {
    fileUri: 'https://example.com/a',
  }
  expect(() => quote(rates, model, gemini(part), 'gemini'))
    .toThrow(/Unquoted request/)
})

it('keeps system instructions image-free', () => {
  const body = gemini({ text: 'edit' })
  body.systemInstruction = { parts: [img('AAAA')] }
  expect(() => quote(rates, model, body, 'gemini'))
    .toThrow(/Unquoted request/)
})

it('rejects non-image Gemini attachments', () => {
  const part = img('AAAA')
  part.inlineData.mimeType = 'audio/wav'
  expect(() => quote(rates, model, gemini(part), 'gemini'))
    .toThrow(/Unquoted request/)
})

it('rejects oversized inline images fail-closed (> 5.6M base64 chars)', () => {
  const huge = 'A'.repeat(5_600_004)
  expect(() => quote(rates, model, gemini(img(huge)), 'gemini'))
    .toThrow(/Unquoted request/)
  expect(() => quote(rates, model, {
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/webp;base64,${huge}` } }] }],
  }, 'openai')).toThrow(/Unquoted request/)
})
