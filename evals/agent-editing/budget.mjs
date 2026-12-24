const limits = { smoke: 500_000, full: 10_000_000 }

function cap(value, max) {
  if (value === undefined) return max
  if (!/^(?:\d+|\d*\.\d{1,6})$/.test(value)) throw Error('Invalid USD cap')
  const [whole, frac = ''] = value.split('.')
  const n = Number(whole) * 1e6 + Number(frac.padEnd(6, '0'))
  if (!Number.isSafeInteger(n) || n > max) throw Error('Above approved USD cap')
  return n
}

export function budget(stage, singleCap, stageCap) {
  if (!Object.hasOwn(limits, stage)) throw Error('Expected smoke or full')
  return { single: cap(singleCap, 380_000), stage: cap(stageCap, limits[stage]), spent: 0, calls: 0 }
}

// Integer micro-USD. Reserve synchronously before every upstream request, including retries.
// A missing usage receipt leaves the reservation charged and stops the entire run.
export function reserve(ledger, trial, upper) {
  if (!Number.isSafeInteger(upper) || upper <= 0) throw Error('Invalid price')
  if (trial.spent + upper > ledger.single) throw Error('single_cap_exceeded')
  if (ledger.spent + upper > ledger.stage) throw Error('stage_cap_exceeded')
  ledger.spent += upper
  trial.spent += upper
  ledger.calls++
  let settled = false
  return actual => {
    if (settled || !Number.isSafeInteger(actual) || actual <= 0) throw Error('Invalid usage')
    settled = true
    ledger.spent += actual - upper
    trial.spent += actual - upper
    if (actual > upper) throw Error('Usage exceeded reservation')
  }
}

// Input tokens the vendor served from its cache, read the way the app's own client (pi-ai, parseChunkUsage) reads them.
// A number that cannot be right counts as no hit, so the request is charged in full and the report says so.
export function cacheHit(usage) {
  const tokens = usage?.prompt_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? usage?.cached_tokens ?? 0
  const invalid = !Number.isSafeInteger(tokens) || tokens < 0 || tokens > usage?.prompt_tokens
  return invalid ? { tokens: 0, invalid: true } : { tokens, invalid: false }
}

export function quote(rates, model, body) {
  const price = rates[model.provider + '/' + model.modelKey]
  if (rates.date !== new Date().toISOString().slice(0, 10) ||
      ![price?.input, price?.output, price?.cacheRead ?? price?.input].every(n => Number.isFinite(n) && n > 0) || price.cacheRead > price.input) throw Error('Need current USD/MTok rates')
  if (body.model !== model.modelKey || (body.stream !== undefined && typeof body.stream !== 'boolean') ||
      (body.n ?? 1) !== 1 || !Array.isArray(body.messages) ||
      body.messages.some(m => Array.isArray(m.content) && m.content.some(part => part.type !== 'text'))) throw Error('Unquoted request')
  // Text only. Reserve one input token per UTF-8 wire byte plus chat framing.
  const max = Math.min(body.max_tokens ?? body.max_completion_tokens ?? 4096, 4096)
  if (!Number.isSafeInteger(max) || max <= 0) throw Error('Invalid output limit')
  delete body.max_completion_tokens
  body.max_tokens = max
  if (body.stream) body.stream_options = { include_usage: true }
  else delete body.stream_options
  const cost = (input, output, cached = 0) => {
    if (!Number.isSafeInteger(input) || input <= 0 || !Number.isSafeInteger(output) || output < 0) throw Error('Missing usage')
    return Math.ceil((input - cached) * price.input + cached * (price.cacheRead ?? price.input) + output * price.output)
  }
  return {
    // The reservation never assumes a cache hit: it is what stops an overspend before the request leaves.
    upper: cost(Buffer.byteLength(JSON.stringify(body)) + 32 * body.messages.length, max),
    actual: usage => cost(usage?.prompt_tokens, usage?.completion_tokens, cacheHit(usage).tokens),
  }
}
