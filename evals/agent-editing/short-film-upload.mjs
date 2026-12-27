// Offline adapter only. No origin, credentials, HTTP client, retry or real
// quote. The synthetic vendor's entire tariff is one test unit per POST,
// independent of images, cache, thinking and length. Never use it for fetch.
import { classifyPaidRequest, recordChatResponse } from './chat.mjs'
import { photoTrial } from './short-film-capture.mjs'
import { defaultModel, photoPrompts, prompts } from './short-film-metrics.mjs'

export function openPhotoUpload({ trial, provider, modelKey, protocol, via, arm }) {
  if (via !== 'rehearsal-vendor') throw Error('No proved upper bound for a real POST')
  if (provider !== 'apimart' || modelKey !== 'gemini-4-neon' || modelKey !== defaultModel ||
      protocol !== 'gemini' || !['photo', 'text', 'film'].includes(arm)) throw Error('Unknown photo fixture')
  const identity = { provider, model: modelKey, protocol, via }
  const wire = []
  let closed = false, pending
  function stop() {
    closed = true
    wire.length = 0
    pending?.()
  }
  function post({ method, path, turn, bytes, signal }) {
    if (closed || pending) throw Error('Closed or busy photo fixture')
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw Error('Invalid cancellation signal')
    let hold, reader, output
    const fail = () => {
      if (pending !== fail) return
      pending = undefined
      closed = true
      wire.length = 0
      signal?.removeEventListener('abort', fail)
      output?.error(Error('Incomplete photo stream'))
      if (reader) void reader.cancel().catch(() => {})
      hold?.fail()
    }
    pending = fail
    try {
      if (signal?.aborted || classifyPaidRequest(path, method, { modelKey })?.protocol !== protocol ||
          !path.endsWith('?alt=sse') || !(bytes instanceof Uint8Array) ||
          !Number.isInteger(turn) || turn < 1 || turn > (arm === 'film' ? prompts.length : photoPrompts.length) || turn < (wire.at(-1)?.turn ?? 1) || (!wire.length && turn !== 1)) throw Error()
      const fixtureBytes = Uint8Array.from(bytes)
      const requestBody = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fixtureBytes)
      const body = JSON.parse(requestBody)
      if (!Array.isArray(body?.contents) || !body.contents.length ||
          (body.model !== undefined && body.model !== modelKey) || (body.generationConfig?.candidateCount ?? 1) !== 1) throw Error()
      // The caller cannot supply a quote, rate, transport callback or URL.
      hold = trial.reserve({ ...identity, upperMicroUsd: 1 })
      if (typeof hold?.settle !== 'function' || typeof hold?.fail !== 'function') { hold = undefined; throw Error() }
      if (signal?.aborted) throw Error()
      const channel = new TransformStream()
      reader = channel.readable.getReader()
      const startedAt = Date.now(), index = wire.filter(r => r.turn === turn).length
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let raw = ''
      const stream = new ReadableStream({
        start(controller) { output = controller },
        async pull(controller) {
          try {
            const { done, value } = await reader.read()
            if (pending !== fail) return
            if (!done) {
              if (!(value instanceof Uint8Array)) throw Error()
              raw += decoder.decode(value, { stream: true })
              controller.enqueue(value)
              return
            }
            const endedAt = Date.now()
            raw += decoder.decode()
            if (!/\r?\n\r?\n$/.test(raw)) throw Error()
            // Reuse the one response parser after delivering the chunks.
            // The parser's provisional callback must not settle a real hold.
            const receipt = { finishReasons: [], usage: [] }
            let usageMetadata, estimatedMicroUsd
            const type = recordChatResponse(receipt, raw, {
              protocol, actual(usage) { usageMetadata = usage; return 1 },
            }, estimate => { estimatedMicroUsd = estimate })
            if (type !== 'text/event-stream' || receipt.finishReasons[0] !== 'STOP' || receipt.badCacheCounts) throw Error()
            const final = hold
            hold = undefined // a failed settle is terminal too
            final.settle({ estimatedMicroUsd })
            wire.push({ ...identity, turn, index, startedAt, endedAt, requestBody, usageMetadata,
              bodySource: 'raw-utf8', redacted: false, truncated: false })
            signal?.removeEventListener('abort', fail)
            reader.releaseLock()
            pending = undefined
            controller.close()
          } catch { fail() }
        },
        cancel() { fail() },
      }, { highWaterMark: 0 })
      signal?.addEventListener('abort', fail, { once: true })
      const response = new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
      return { fixtureBytes, fixtureReply: channel.writable, response }
    } catch {
      fail()
      throw Error('Rejected photo POST before stream')
    }
  }
  function read({ events, transcript, requests }) {
    if (closed || pending) throw Error('Incomplete or already read photo trial')
    try {
      if (arm !== 'film') return photoTrial({ arm, events, wire, transcript })
      // Only a generated film is re-encoded. Its own panel clock and cuts
      // are verified separately by the original reader.
      if (!wire.length || wire.length !== requests.length) throw Error('Incomplete film stream')
      return wire.map((row, i) => {
        const expected = requests[i]
        if (row.turn !== expected.turn || row.requestBody !== expected.body ||
            JSON.stringify(row.usageMetadata) !== JSON.stringify(expected.usageMetadata)) throw Error('Different film stream')
        return Buffer.byteLength(row.requestBody)
      })
    } finally { stop() }
  }
  return { post, read, stop }
}
