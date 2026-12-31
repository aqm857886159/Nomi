// 「一条短片从头到尾是同一个模型」这条规矩的唯一 owner：画面上的字怎么认成模型名、清单里记什么、怎么判红。
// 认字在本机做（scripts/site/clips-screen.mjs，macOS Vision，片子不进仓库）；结果记进清单的 screen 字段，
// 门岗 check-site-works 只读记录，所以 CI 不需要片子也不需要认字引擎。
//
// screen = { sha256: 认字时那个成片的指纹, names: [[第几秒, 画面上含模型名的那行字], ...] }

/** [家族, 画面上的写法, 归这个家族的页面 slug]。新模型上短片墙而这里没有它的家族时，门岗会红。 */
const FAMILIES = [
  ['agnes', /agnes/i, /^agnes-/],
  ['dop', /higgsfield\s*dop/i, /^dop$/],
  ['flux', /(?<![a-z])flux(?![a-z])/i, /^flux-/],
  ['google', /gemini|(?:nano\s*)?banana/i, /^(gemini|nano-banana)/],
  ['gpt', /gpt[\s-]*image|chatgpt\s*images?/i, /^gpt-image/],
  ['grok', /grok/i, /^grok-/],
  ['happyhorse', /happy\s*horse/i, /^happyhorse/],
  ['happywan', /happy\s*wan/i, /^happywan/],
  ['kling', /kling|可灵/i, /^kling/],
  ['luma', /(?<![a-z])luma(?![a-z])/i, /^luma/],
  ['magi', /(?<![a-z])magi(?![a-z])/i, /^magi-/],
  ['midjourney', /midjourney/i, /^midjourney/],
  ['minimax', /hailuo|minimax|海螺/i, /^(hailuo|minimax)/],
  ['muse', /muse\s*image/i, /^muse-/],
  ['pika', /(?<![a-z])pika(?![a-z])/i, /^pika/],
  ['pixverse', /pixverse/i, /^pixverse/],
  ['qwen', /qwen|通义/i, /^qwen-/],
  // 只认带代号的写法：单写 runway 多是平台角标，归人审的「弱」一类
  ['runway', /runway\s*(?:gen|aleph)/i, /^runway-/],
  ['seedance', /seedance/i, /^seedance/],
  ['seedream', /seedream/i, /^seedream/],
  ['soul', /soul\s*cinema/i, /^soul-/],
  ['sora', /(?<![a-z])sora(?![a-z])/i, /^sora/],
  ['veo', /(?<![a-z])veo(?![a-z])/i, /^veo-/],
  ['vidu', /(?<![a-z])vidu(?![a-z])/i, /^vidu-/],
  ['wan', /(?<![a-z])wan(?![a-z])|万相/i, /^wan-/],
]

/** 画面写「其他模型 1」时没有名字可认，但照样是中途换了模型。 */
const OTHER_MODEL = /其他模型|别的模型|other\s+models?(?![a-z])/i

/** 版本号只比数字串：可灵 3.0 在画面上常被认成「30」，3.0 与 3 是同一版。 */
const versionKey = (value) => String(value).replace(/\./g, '').replace(/0+$/, '')

export function familyOfSlug(slug) {
  return FAMILIES.find(([, , slugs]) => slugs.test(slug))?.[0] ?? null
}

/** slug 里跟在家族名后面的版本号（seedance-2-5 → 2.5）；没有数字版本的返回 null。 */
function versionOfSlug(slug) {
  const match = /(?:^|-)(\d+)(?:-(\d+))?(?=-|$)/.exec(slug)
  return match ? [match[1], match[2]].filter(Boolean).join('.') : null
}

/** 这行字里写着哪些模型名（家族，带版本号）。 */
function hitsOf(line) {
  return FAMILIES.flatMap(([family, pattern]) => {
    const match = pattern.exec(line)
    if (!match) return []
    // 版本号后面紧跟字母数字（「1.al」是「1.1」认坏了）就当没写版本
    const version = /^[\s\-_]*v?(\d+(?:\.\d+)?)(?!\.?[a-z0-9])/i.exec(line.slice(match.index + match[0].length))?.[1]
    return [{ family, version: version ? versionKey(version) : null }]
  })
}

/** 认字结果按「写着哪些模型」归并，同一个意思只记第一次；没有模型名回空串。 */
export function modelKey(line) {
  const names = hitsOf(line).map(({ family, version }) => `${family}@${version ?? ''}`)
  return [...(OTHER_MODEL.test(line) ? ['other'] : []), ...names].join('+')
}

/** 这行字指着别的模型吗：别的家族，或同一家族写着别的版本号。 */
export function namesAnotherModel(line, slug) {
  if (OTHER_MODEL.test(line)) return true
  const own = familyOfSlug(slug)
  const expected = versionOfSlug(slug)
  return hitsOf(line).some(({ family, version }) => family !== own || Boolean(version && expected && version !== versionKey(expected)))
}

export function validateClipScreen(clip, slug, at) {
  if (!familyOfSlug(slug)) return [`${at}: scripts/marketing/library/clip-screen.mjs 里没有 ${slug} 的模型家族，先补上写法`]
  const screen = clip?.screen
  if (!screen || screen.sha256 !== clip.sha256 || !Array.isArray(screen.names)) {
    return [`${at}: 这个成片还没认过画面上的字（跑 pnpm run site:clips -- read-screen ${clip?.id}）`]
  }
  return screen.names
    .filter(([, line]) => namesAnotherModel(line, slug))
    .map(([second, line]) => `${at}: ${clip.id} 画面第 ${second} 秒写着「${line}」，不是从头到尾同一个模型（${slug}），请 takedown`)
}
