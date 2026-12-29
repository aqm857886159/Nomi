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

const isNonNegInt = n => Number.isSafeInteger(n) && n >= 0

// Input tokens the vendor served from its cache, read the way the app's own client (pi-ai, parseChunkUsage) reads them.
// A number that cannot be right counts as no hit, so the request is charged in full and the report says so.
export function cacheHit(usage) {
  const tokens = usage?.prompt_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? usage?.cached_tokens ?? 0
  const invalid = !isNonNegInt(tokens) || tokens > usage?.prompt_tokens
  return invalid ? { tokens: 0, invalid: true } : { tokens, invalid: false }
}

// Normalize OpenAI usage or Gemini native usageMetadata into one canonical billing shape.
// For Gemini native v1beta: promptTokenCount includes cachedContentTokenCount; toolUsePromptTokenCount is extra input;
// candidatesTokenCount normally excludes thoughtsTokenCount (output rate), with LiteLLM's inclusive check when totalTokenCount is present.
export function normalizeUsage(protocol, usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) throw Error('Missing usage')
  if (protocol === 'gemini') {
    const prompt = usage.promptTokenCount
    const candidates = usage.candidatesTokenCount
    if (!Number.isSafeInteger(prompt) || prompt <= 0 || !isNonNegInt(candidates)) throw Error('Missing usage')
    if (usage.thoughtsTokenCount !== undefined && !isNonNegInt(usage.thoughtsTokenCount)) throw Error('Invalid usage')
    if (usage.toolUsePromptTokenCount !== undefined && !isNonNegInt(usage.toolUsePromptTokenCount)) throw Error('Invalid usage')
    const thoughts = usage.thoughtsTokenCount ?? 0
    const toolUse = usage.toolUsePromptTokenCount ?? 0
    const input = prompt + toolUse
    if (!Number.isSafeInteger(input) || input <= 0) throw Error('Invalid usage')
    let completion = candidates + thoughts
    if (usage.totalTokenCount !== undefined) {
      const total = usage.totalTokenCount
      if (!isNonNegInt(total)) throw Error('Invalid usage')
      if (total === input + candidates + thoughts) completion = candidates + thoughts
      else if (thoughts > 0 && candidates >= thoughts && total === input + candidates) completion = candidates
      else throw Error('Invalid usage')
    }
    const cachedRaw = usage.cachedContentTokenCount === null ? -1 : usage.cachedContentTokenCount ?? 0
    const hit = cacheHit({ prompt_tokens: prompt, cached_tokens: cachedRaw })
    return { prompt: input, completion, cached: hit.tokens, reasoning: thoughts, badCache: hit.invalid }
  }
  const hit = cacheHit(usage)
  return { prompt: usage.prompt_tokens, completion: usage.completion_tokens, cached: hit.tokens, badCache: hit.invalid }
}

const geminiPartKeys = new Set(['text', 'thought', 'thoughtSignature', 'functionCall', 'functionResponse', 'inlineData'])
// Gemini 3+ attaches tool media under functionResponse.parts, outside the ordinary JSON response.
const validToolResponse = (reply, image) => reply === undefined || (
  reply && typeof reply === 'object' && !Array.isArray(reply) &&
  (reply.parts === undefined || (Array.isArray(reply.parts) && reply.parts.every(p =>
    p && Object.keys(p).length === 1 && image(p.inlineData))))
)
const isAllowedGeminiContent = (content, image) =>
  content && typeof content === 'object' && !Array.isArray(content) &&
  Array.isArray(content.parts) && content.parts.every(part =>
    part && typeof part === 'object' && !Array.isArray(part) &&
    Object.keys(part).every(key => geminiPartKeys.has(key)) &&
    (part.inlineData === undefined || image(part.inlineData)) &&
    validToolResponse(part.functionResponse, image) &&
    (part.text === undefined || typeof part.text === 'string'))

// One caller sends product photos and asks for a whole film in one reply. It opts in on `model`; everyone else keeps text only and 4096.
// Replace only canonical base64 payload bytes (bounded to <= 5.6 MB base64) with one allowance per image.
export const IMAGE_TOKENS = 4096
const MAX_IMAGE_BASE64_CHARS = 5_600_000

export function quote(rates, model, body, protocol = 'openai') {
  const price = rates[model.provider + '/' + model.modelKey]
  if (rates.date !== new Date().toISOString().slice(0, 10) ||
      ![price?.input, price?.output, price?.cacheRead ?? price?.input].every(n => Number.isFinite(n) && n > 0) || price.cacheRead > price.input) throw Error('Need current USD/MTok rates')
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Unquoted request')
  const outputLimit = model.maxOutputTokens ?? 4096
  let framingCount, max, imageAdjustment = 0
  const image = blob => {
    const data = blob?.data
    if (model.inlineImages !== true || typeof blob?.mimeType !== 'string' ||
        !/^image\/[\w.+-]+$/i.test(blob.mimeType) || typeof data !== 'string' ||
        !data || data.length > MAX_IMAGE_BASE64_CHARS || Buffer.from(data, 'base64').toString('base64') !== data) return false
    imageAdjustment += IMAGE_TOKENS - data.length
    return true
  }
  if (protocol === 'gemini') {
    const gen = body.generationConfig ?? {}
    if ((body.model !== undefined && body.model !== model.modelKey) ||
        body.cachedContent !== undefined ||
        !gen || typeof gen !== 'object' || Array.isArray(gen) ||
        (gen.candidateCount ?? 1) !== 1 ||
        !Array.isArray(body.contents) || !body.contents.length ||
        !body.contents.every(c => isAllowedGeminiContent(c, image)) ||
        (body.systemInstruction !== undefined && !isAllowedGeminiContent(body.systemInstruction, () => false))) {
      throw Error('Unquoted request')
    }
    max = Math.min(gen.maxOutputTokens ?? outputLimit, outputLimit)
    if (!Number.isSafeInteger(max) || max <= 0) throw Error('Invalid output limit')
    const nextGen = { ...gen, maxOutputTokens: max }
    if (gen.thinkingConfig !== undefined) {
      if (!gen.thinkingConfig || typeof gen.thinkingConfig !== 'object' || Array.isArray(gen.thinkingConfig)) {
        throw Error('Unquoted request')
      }
      const thinkingConfig = { ...gen.thinkingConfig }
      if (thinkingConfig.thinkingBudget !== undefined) {
        if (!Number.isSafeInteger(thinkingConfig.thinkingBudget) || thinkingConfig.thinkingBudget < -1) {
          throw Error('Invalid output limit')
        }
        if (thinkingConfig.thinkingBudget > max) thinkingConfig.thinkingBudget = max
      }
      nextGen.thinkingConfig = thinkingConfig
    }
    body.generationConfig = nextGen
    framingCount = body.contents.length + (body.systemInstruction ? 1 : 0)
  } else if (protocol === 'openai') {
    if (body.model !== model.modelKey || (body.stream !== undefined && typeof body.stream !== 'boolean') ||
        (body.n ?? 1) !== 1 || !Array.isArray(body.messages)) throw Error('Unquoted request')
    const attached = body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(part => part?.type !== 'text')
    for (const part of attached) {
      const url = part?.image_url?.url
      const match = typeof url === 'string' && /^data:(image\/[\w.+-]+);base64,(.*)$/i.exec(url)
      if (part?.type !== 'image_url' || !match || !image({ mimeType: match[1], data: match[2] })) throw Error('Unquoted request')
    }
    max = Math.min(body.max_tokens ?? body.max_completion_tokens ?? outputLimit, outputLimit)
    if (!Number.isSafeInteger(max) || max <= 0) throw Error('Invalid output limit')
    delete body.max_completion_tokens
    body.max_tokens = max
    if (body.stream) body.stream_options = { include_usage: true }
    else delete body.stream_options
    framingCount = body.messages.length
  } else {
    throw Error('Unsupported protocol')
  }
  const cost = (input, output, cached = 0) => {
    if (!Number.isSafeInteger(input) || input <= 0 || !Number.isSafeInteger(output) || output < 0) throw Error('Missing usage')
    return Math.ceil((input - cached) * price.input + cached * (price.cacheRead ?? price.input) + output * price.output)
  }
  const normalize = usage => normalizeUsage(protocol, usage)
  return {
    protocol,
    // The reservation never assumes a cache hit: it is what stops an overspend before the request leaves.
    upper: cost(Buffer.byteLength(JSON.stringify(body)) + 32 * framingCount + imageAdjustment, max),
    normalize,
    actual: usage => {
      const normalized = normalize(usage)
      return cost(normalized.prompt, normalized.completion, normalized.cached)
    },
  }
}
