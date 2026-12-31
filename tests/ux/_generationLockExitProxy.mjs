import { redact } from './_paidEnvKey.mjs'
import http from 'node:http'
import https from 'node:https'
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib'

// Fast provider receipts must be held so the journey can reach the concurrency limit.
export const LOCK_EXIT_JOURNEY_REPLY_HOLD_MS = 2500

export function createLockExitJourneyProxy({ target, imageModel, maxImages }) {
  return createGenerationLockExitProxy({ target, imageModel, maxImages, fakeDelayMs: LOCK_EXIT_JOURNEY_REPLY_HOLD_MS })
}

/** Test-only fault boundary: forward bytes unchanged, refuse an image, or discard one accepted reply. */
export async function createGenerationLockExitProxy({ target, imageModel, fakeDelayMs = 0, maxImages = 14 }) {
  const records = []
  let active = 0
  let dropNext = false
  let dropMatch = null
  let limit = 2
  let rateLimitFrom = 0, rateLimitUntil = 0
  // Every request still open (any path): the away walk only moves the clocks while nothing is in flight.
  let open = 0
  const server = http.createServer(async (req, res) => {
    open++
    res.once('close', () => { open-- })
    const parts = []
    for await (const part of req) parts.push(part)
    const body = Buffer.concat(parts)
    const media = req.method === 'POST' && /\/images\/generations/.test(req.url)
    let record
    if (media) {
      let parsed
      try { parsed = JSON.parse(body.toString()) } catch { res.writeHead(400).end(); return }
      if (parsed.model !== imageModel || records.filter(r => r.forwarded).length >= maxImages) { res.writeHead(403).end(); return }
      // A busy provider queues the shot. A plain 429 exercises the terminal failure surface.
      const rateLimited = records.length >= rateLimitFrom && records.length < rateLimitUntil
      const references = parsed.image ?? parsed.images ?? parsed.image_urls
      record = { at: Date.now(), sequence: records.length + 1, model: parsed.model, resolution: parsed.resolution, prompt: redact(parsed.prompt), referenceCount: Array.isArray(references) ? references.length : references ? 1 : 0, forwarded: false, rejected: rateLimited || active >= limit, dropped: false }
      records.push(record)
      if (record.rejected) {
        const message = rateLimited ? 'rate limited' : 'concurrency limit exceeded; too many simultaneous requests'
        res.writeHead(429, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message } }))
        return
      }
      active++
      record.forwarded = true
      record.dropped = dropNext || (dropMatch !== null && String(parsed.prompt).includes(dropMatch))
      if (record.dropped) { dropNext = false; dropMatch = null }
    }
    const origin = new URL(target)
    const upstream = (origin.protocol === 'https:' ? https : http).request(new URL(req.url, origin), { method: req.method, headers: { ...req.headers, host: origin.host } }, async response => {
      const chunks = []
      for await (const chunk of response) chunks.push(chunk)
      if (media && fakeDelayMs) await new Promise(resolve => setTimeout(resolve, fakeDelayMs))
      if (media) active--
      const reply = Buffer.concat(chunks)
      if (record) {
        record.upstreamStatus = response.statusCode
        try {
          const decode = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync }[response.headers['content-encoding']]
          const payload = JSON.parse((decode ? decode(reply) : reply).toString('utf8'))
          const data = Array.isArray(payload.data) ? payload.data[0] : payload.data
          const id = data?.task_id ?? data?.id
          if (typeof id === 'string' && id.trim()) record.providerTaskId = id
        } catch { /* Observation never changes forwarded response bytes. */ }
        // Refusals must reach Nomi unchanged; simulate loss only after an accepted task receipt.
        record.dropped = record.dropped && response.statusCode >= 200 && response.statusCode < 300 && Boolean(record.providerTaskId)
      }
      if (record?.dropped) { res.destroy(); return }
      res.writeHead(response.statusCode, response.headers)
      res.end(reply)
    })
    upstream.on('error', () => { if (media) active--; res.destroy() })
    upstream.end(body)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${server.address().port}`, records,
    setLimit(value) { limit = value }, dropNextReply() { dropNext = true }, dropNextReplyMatching(value) { dropMatch = value },
    // Count eligible image POSTs relative to this action, independently of receipt timing.
    rateLimitNextImages(count = 1, { after = 0 } = {}) {
      rateLimitFrom = records.length + after
      rateLimitUntil = rateLimitFrom + count
    },
    inFlight: () => open,
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) },
  }
}
