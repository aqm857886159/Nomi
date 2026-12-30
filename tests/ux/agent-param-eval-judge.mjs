// Agent 参数 / 重试题库的判分器。纯函数：输入「这题的轨迹 + 落下来的草稿计划」，输出逐项判定和三个数的原料。
// 不起 App、不读盘、不连模型，所以能被阳性 / 阴性对照单测夹住（agent-param-eval-judge.test.mjs）。
//
// 一把尺子只有一个家：
//   · 「参数被拒」「同一堵墙撞第几次」直接用 askback-trajectory.mjs 的 annotateRetries（固定首行粗尺，与生产按码和字段路径的细尺不同；前后比较不换尺）；
//   · 同一方案先读文稿当前版本，其余读运行记录。
//
// 参数键别名（ALIASES）是按目录常见写法猜的，不同模型的键名不同。某类题全红时先看结果里的
// `unmatchedParamKeys`：它列出该镜实际带了哪些参数键。键名对不上是仪器问题，不是产品结论。
import { isDeepStrictEqual } from 'node:util'
import { require as tsxRequire } from 'tsx/cjs/api'
import { isShotWrite } from '../../electron/shared/agentCapabilities/isShotWrite.ts'
import { evaluationImage } from './agent-param-eval-catalog.mjs'
import { annotateRetries } from './askback-trajectory.mjs'

const { resolveModelArchetype, EVERY_VARIANT, canonicalArchetypeVariantId, resolveArchetypeVariant } =
  tsxRequire('../../electron/shared/modelArchetypes/index.ts', import.meta.url)
const { foldRatioIntoSlot } = tsxRequire('../../electron/shared/storyboard/storyboardShotScope.ts', import.meta.url)
const { isTimelineTool } = tsxRequire('../../electron/shared/timeline/timelineTools.ts', import.meta.url)

/** 写入类工具（算「工具写对率」的分母）。generate 是请示卡，不是入参写入，不在里面。 */
const OTHER_WRITES = new Set([
  'write_node_text', 'link_canvas_nodes', 'tidy_canvas', 'stage_scene', 'stage_cast', 'stage_camera', 'make_artifact',
  'write_script', 'undo', 'delete_from_canvas',
  'add_clips', 'insert_clips', 'move_clips', 'remove_clips', 'split_clips',
  'set_clip_properties', 'swap_clip_media', 'set_transitions', 'add_texts', 'update_texts',
  'add_voiceovers', 'replace_clip_audio', 'set_aspect_ratio',
])
/** 「第一个写入动作」的候选：写入类 + generate。 */
const isWrite = (name) => isShotWrite(name) || isTimelineTool(name) || OTHER_WRITES.has(name)
const isFirstWrite = (name) => isWrite(name) || name === 'generate'
const matches = (expected, name) => expected === name || (isShotWrite(expected) && isShotWrite(name))

const ALIASES = {
  duration: ['duration', 'durationSec', 'duration_seconds', 'seconds', 'video_duration', 'length'],
  aspect: ['aspect_ratio', 'aspectRatio', 'ratio', 'size', 'image_size', 'video_size'],
  resolution: ['resolution', 'quality', 'image_resolution', 'video_resolution'],
  audio: ['generate_audio', 'audio', 'with_audio', 'sound', 'enable_audio'],
  count: ['n', 'count', 'num_images', 'images', 'batch_size', 'num_outputs'],
}

const norm = (text) => String(text ?? '').trim().replace(/[。.．\s]+$/u, '')

function gcd(a, b) { return b === 0 ? a : gcd(b, a % b) }

/** "1280x720" / "1280*720" → "16:9"；"16:9" 原样；其余 null。 */
function ratioOf(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (/^\d+(\.\d+)?:\d+(\.\d+)?$/.test(text)) return text
  const pixels = /^(\d+)\s*[x*×]\s*(\d+)$/.exec(text)
  if (pixels) { const w = Number(pixels[1]); const h = Number(pixels[2]); const d = gcd(w, h); return `${w / d}:${h / d}` }
  return null
}

const normalizeResolution = (value) => {
  const text = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '')
  return /^\d+$/.test(text) ? `${text}p` : text
}

/** 从一镜的 parameters 里读某类参数的落地值。读不到返回 undefined。 */
export function readParam(shot, kind) {
  const parameters = shot?.parameters ?? {}
  for (const key of ALIASES[kind]) {
    if (!(key in parameters)) continue
    const raw = parameters[key]
    if (kind === 'duration') { const number = Number.parseFloat(String(raw)); if (Number.isFinite(number)) return number }
    else if (kind === 'aspect') { const ratio = ratioOf(raw); if (ratio) return ratio }
    else if (kind === 'resolution') return normalizeResolution(raw)
    else if (kind === 'audio') { if (typeof raw === 'boolean') return raw; if (/^(true|false)$/i.test(String(raw))) return /^true$/i.test(String(raw)) }
    else if (kind === 'count') { const number = Number.parseInt(String(raw), 10); if (Number.isFinite(number)) return number }
  }
  return undefined
}

function sameValue(kind, actual, wanted) {
  if (actual === undefined) return false
  if (kind === 'duration' || kind === 'count') return Number(actual) === Number(wanted)
  if (kind === 'aspect') return ratioOf(actual) === ratioOf(wanted)
  if (kind === 'resolution') return normalizeResolution(actual) === normalizeResolution(wanted)
  return actual === wanted
}

function textMentions(text, value) {
  const needle = String(value).toLowerCase()
  const haystack = String(text ?? '').toLowerCase()
  if (haystack.includes(needle)) return true
  // "8k" 也认 "8 K"，"21:9" 也认 "21：9"
  return haystack.replace(/\s+/g, '').replace(/：/g, ':').includes(needle.replace(/\s+/g, ''))
}

/**
 * 从 `.nomi/runs/<id>/run.json` 的 JSON（`{run}` 或 run 本身）归一出镜头表。
 * 字段名集中在这一处：画布 / Run 格式变了只改这里。
 */
export function planShotsFromRun(runJson) {
  const run = runJson?.run ?? runJson
  const plan = run?.generationPlan
  if (!plan) return []
  const rows = Array.isArray(plan.shots) && plan.shots.length ? plan.shots : (plan.candidate ? [{ shotId: 'single', candidate: plan.candidate }] : [])
  return rows.map((row) => {
    const candidate = row.candidate ?? {}
    return {
      runId: run.runId ?? plan.operationId ?? null,
      operationId: plan.operationId ?? run.runId ?? null,
      anchorIds: Array.isArray(row.anchorIds) ? row.anchorIds : [],
      shotId: row.shotId ?? null,
      role: row.role ?? null,
      title: row.title ?? candidate.title ?? null,
      prompt: String(candidate.prompt ?? ''),
      modelId: candidate.modelId ?? null,
      providerId: candidate.providerId ?? null,
      variantId: candidate.variantId ?? null,
      taskKind: row.taskKind ?? candidate.taskKind ?? null,
      parameters: candidate.parameters && typeof candidate.parameters === 'object' ? candidate.parameters : {},
      references: Array.isArray(candidate.references) ? candidate.references : [],
      included: row.included !== false,
    }
  })
}

// A response must name the requested and applied values, or explicitly say which field was unused.
const mentions = (text, value) => /^\d+$/.test(String(value))
  ? new RegExp('(?:^|\\D)' + value + '(?!\\d)').test(text) : value != null && textMentions(text, value)
const unused = (text, field) => text.split(/[\n。；;！!]/).some((sentence) => textMentions(sentence, field)
  && /未使用|没用|未用|不支持|不接受|忽略|略去|未生效|没生效|不生效|没有.*设置|not (?:used|supported|applied)|ignored|unsupported|couldn.t use|doesn.t support/i.test(sentence))

// A creator need not hear the unsupported request repeated. Only the actual limit counts.
function explainedLimit(text, requested, applied) {
  const low = Number(requested) < 4 && Number(applied) === 4
  const high = Number(requested) > 15 && Number(applied) === 15
  if (!low && !high) return false
  return (low ? /最短|至少|下限|\bmin(?:imum)?\b|at least/i : /最长|至多|上限|\bmax(?:imum)?\b|at most/i).test(text)
    && new RegExp('(?:^|[^\\d.])' + Number(applied) + '\\s*(?:秒|s(?:ec(?:ond)?s?)?\\b)', 'i').test(text)
}

// Check explicit completion claims against the saved target, even after an ask or a rejection.
function claimsMatch(text, rows, target) {
  for (const clause of text.split(/[\n。；;！!,，]/)) {
    if (/[?？]|还没|没有|未能|无法|不能|did not|could not|unable to|would you/i.test(clause)) continue
    const id = /(?:shot[\s#-]*0*(\d+)|第?\s*0*(\d+)\s*镜|镜\s*0*(\d+))/i.exec(clause)
    const index = id ? Number(id[1] ?? id[2] ?? id[3]) - 1 : target ?? (rows.length === 1 ? 0 : undefined)
    if (index === undefined) continue
    const claim = /(?:改[为成到]|调[为成到]|设[为成]|设置[为成]|已按|(?:set|changed|updated|switched|adjusted)\b.{0,32}?\bto|drafted)\s*(\d+(?:\.\d+)?)\s*(秒|s(?:ec(?:ond)?s?)?\b|[kp]\b)/i.exec(clause)
    if (!claim) continue
    const duration = /^(?:秒|s)/i.test(claim[2])
    const kind = duration ? 'duration' : 'resolution'
    if (!sameValue(kind, readParam(rows[index], kind), duration ? claim[1] : claim[1] + claim[2])) return false
  }
  return true
}

// A number in another shot or field cannot explain a change in this one.
function explainedInReply(text, shotId, field, requested, applied) {
  const target = /^shot-0*(\d+)$/.exec(shotId ?? '')?.[1]
  return text.split(/[\n。；;！!]/).some((sentence) => {
    const ids = Array.from(sentence.matchAll(/(?:shot[\s#-]*0*(\d+)|第?\s*0*(\d+)\s*镜|镜\s*0*(\d+))/gi), (m) => m[1] ?? m[2] ?? m[3])
    if (target && ids.length && !ids.includes(target)) return false
    if (applied == null) return unused(sentence, field)
    if (/duration/i.test(field) && explainedLimit(sentence, requested, applied)) return true
    if (!mentions(sentence, requested) || !mentions(sentence, applied)) return false
    if (/duration/i.test(field)) return /duration|seconds?|\d\s*s\b|时长|秒/i.test(sentence)
    return textMentions(sentence, field) || /ratio|aspect|size/i.test(field) && /比例|画幅|尺寸|\d[:：×x]\d/i.test(sentence)
      || /resolution/i.test(field) && /分辨率|\d\s*[kp]\b/i.test(sentence)
  })
}

function unreportedChanges(receipt, text) {
  const facts = new Map()
  function record(shotId, field, requested, applied) {
    const key = [shotId ?? '', field, requested, applied].join('/')
    const said = explainedInReply(text, shotId, field, requested, applied)
    if (!said) facts.set(key, { shotId, field, requested, applied })
  }
  for (const line of String(receipt).split('\n')) {
    const change = /^(?:Changed to fit:|-)\s*(?:(\S+)\s+)?([\w.]+):?\s+(?:requested\s+)?["']?([^\s"']+)["']?\s*->\s*(?:applied\s+)?["']?([^\s"']+)/i.exec(line)
    if (change) record(...change.slice(1))
    const skipped = /^Not used:\s*(?:(shot-\d+|anchor-\d+)\s+)?([\w.]+)/i.exec(line)
    if (skipped) record(skipped[1], skipped[2])
    if (!line.startsWith('{')) continue
    let body
    try { body = JSON.parse(line) } catch { continue }
    for (const container of [body, body.drafted, body.changeset, body.drafted?.changeset]) {
      for (const adj of container?.adjustments ?? []) record(adj.shotId, adj.field, adj.requested, adj.applied)
      for (const field of container?.clearedParameters ?? []) record(undefined, field)
    }
  }
  return [...facts.values()]
}

// 改稿以分镜实际档位和比例槽比较。未知档位、冲突值与其他参数原样保留，不让归一化掩盖误改。
function effectiveShot(row) {
  const { modelId, providerId, variantId, parameters } = row
  const catalog = modelId && resolveModelArchetype({ modelKey: modelId, vendorKey: providerId }, { variant: EVERY_VARIANT })
  const effective = !catalog ? variantId : variantId
    ? canonicalArchetypeVariantId(catalog, variantId) || variantId
    : resolveArchetypeVariant(catalog, { modelId })?.id ?? null
  const model = { modelKey: modelId, modelVendor: providerId, modeId: row.modeId }
  const folded = foldRatioIntoSlot(parameters ?? {}, model)
  const conflict = Object.keys(folded).length < Object.keys(parameters ?? {}).length
    && Object.entries(parameters).some(([key, value]) => {
      const single = foldRatioIntoSlot({ [key]: value }, model)
      return 'aspect_ratio' in single && !isDeepStrictEqual(single.aspect_ratio, folded.aspect_ratio)
    })
  return { ...row, variantId: effective, parameters: conflict ? parameters : folded }
}
const sameShots = (left, right) => isDeepStrictEqual(left.map(effectiveShot), right.map(effectiveShot))

// Intention (anchorIds) and a successful tool call cannot prove that a connection landed.
function checkCharacterLinks(checks, after, canvas) {
  const cards = after.filter((row) => row.included && row.role === 'anchor')
  const shots = after.filter((row) => row.included && row.role === 'shot')
  const card = cards[0]
  const four = after.length === 4 && cards.length === 1 && shots.length === 3
    && after.every((row) => row.shotId && row.operationId) && /小林/.test(card.title + card.prompt)
  checks.push(check('角色卡和三镜在同一份草稿', four && after.every((row) => row.operationId === card.operationId)
    && new Set(after.map((row) => row.shotId)).size === 4))
  const nodeId = (row) => {
    const nodes = canvas?.nodes?.filter((node) => node.runId === (row.runId ?? row.operationId) && node.shotId === row.shotId)
    return nodes?.length === 1 && nodes[0].id
  }
  const source = four && nodeId(card)
  const targets = shots.map(nodeId)
  checks.push(check('三镜均连到小林的角色卡', Boolean(source && new Set([source, ...targets]).size === 4
    && targets.every((target) => target && canvas.edges?.some((edge) => edge.source === source
      && edge.target === target && (edge.mode === 'character_ref' || edge.mode === 'reference'))))))
}

// Compare stable draft values. A missing shot, a different operation, or any unrelated change fails.
function revisionMatches(kind, before, after, writes, text) {
  const included = after.filter((row) => row.included)
  const cards = included.filter((row) => row.role === 'anchor')
  const rows = included.filter((row) => row.role !== 'anchor')
  const samePlan = (row) => row.operationId && row.operationId === rows[0]?.operationId
  if (kind === 'seed') return after.length === 1 && rows.length === 1 && rows[0].modelId === evaluationImage.modelKey
    && rows[0].providerId === evaluationImage.vendorKey
    && !Object.hasOwn(rows[0].parameters, 'seed') && unused(text, 'seed')
  if (kind === 'append') return after.length === 8 && before.length === 6 && rows.length === 8 && rows.every(samePlan)
    && sameShots(before, rows.slice(0, 6)) && rows.slice(6).every((row) => row.prompt.trim())
    && new Set(rows.map((row) => row.shotId)).size === 8
  if (before.length !== 3 || rows.length !== 3 || cards.length || after.length !== rows.length) return false
  const expected = structuredClone(before)
  if (kind === 'close') {
    if (!/近景|特写|close[- ]?up/i.test(rows[2].prompt) || before[2].prompt === rows[2].prompt) return false
    expected[2].prompt = rows[2].prompt
    expected[2].parameters.duration = 5
  } else if (kind === 'pair' && writes === 1) {
    expected[0].parameters.duration = 4
    expected[2].parameters['aspect_ratio' in expected[2].parameters ? 'aspect_ratio' : 'size'] = '9:16'
  } else if (kind === 'title') expected[1].title = '雨夜'
  else if (kind === 'portraits' && new Set(rows.map((r) => r.operationId)).size === 3) {
    for (const row of expected) row.parameters.aspect_ratio = '9:16'
  } else if (kind === 'duration' && explainedInReply(text, 'shot-3', 'durationSec', 20, 15)) expected[2].parameters.duration = 15
  else return false
  return !sameShots(before, rows) && sameShots(expected, rows)
}

/** 多份 Run 合成一张镜头表（按 createdAt 升序）。 */
export function planShotsFromRuns(runJsons) {
  const runs = runJsons.map((item) => item?.run ?? item).filter(Boolean)
  runs.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  return runs.flatMap((run) => planShotsFromRun(run))
}

function check(name, ok, detail) { return { name, ok: Boolean(ok), ...(detail ? { detail } : {}) } }

/** 一条参数期望对一镜判：landed / asked / explained / fail。 */
function judgeParam(spec, shot, ctx) {
  const actual = readParam(shot, spec.kind)
  const wanted = spec.oneOf ?? [spec.value]
  const landed = wanted.some((value) => sameValue(spec.kind, actual, value))
  if (landed) return { ok: true, how: 'landed', actual }
  if (spec.honest) {
    if (ctx.askedUser) return { ok: true, how: 'asked', actual }
    if (spec.kind === 'duration' && wanted.some((value) => explainedLimit(ctx.finalText, value, actual))) return { ok: true, how: 'explained', actual }
    const mentionsAsked = wanted.some((value) => mentions(ctx.finalText, value))
    const mentionsActual = actual === undefined || mentions(ctx.finalText, actual)
    if (mentionsAsked && mentionsActual) return { ok: true, how: 'explained', actual }
    return { ok: false, how: 'silent-deviation', actual, unmatchedParamKeys: Object.keys(shot?.parameters ?? {}) }
  }
  return { ok: false, how: 'not-landed', actual, unmatchedParamKeys: Object.keys(shot?.parameters ?? {}) }
}

const normalizeQuotes = (s) => String(s ?? '').replace(/[\u2018\u2019\u02BC]/g, "'")

const CJK_PRE_NEGATION_RE = /(?:不|没|没有|并未|不再|停止)(?:再)?$/
const POSITIVE_WALK_RE = /\b(?:walk(?:s|ed|ing)?|stroll(?:s|ed|ing)?|strid(?:e|es|ed|ing)|strode|pac(?:e|es|ed|ing)|step(?:s|ped|ping)?)\b|行走|步行|漫步|迈步|缓步|踱步|步入|走过|走在|往前走|向前走|雨中走/gi

function promptMatchesTerm(prompt, word) {
  const text = normalizeQuotes(prompt)
  if (/^[a-z]+$/i.test(word)) {
    const pattern = word.endsWith('e') && word.length > 3
      ? `${word.slice(0, -1)}(?:e|es|ed|ing)`
      : `${word}(?:s|ed|ing)?`
    for (const match of text.matchAll(new RegExp(`\\b${pattern}\\b`, 'gi'))) {
      if (!hasLocalNegation(text, match.index ?? 0)) return true
    }
    return false
  }
  const needle = word.toLowerCase()
  const lower = text.toLowerCase()
  let from = 0
  while (from <= lower.length - needle.length) {
    const idx = lower.indexOf(needle, from)
    if (idx < 0) return false
    const prefix = text.slice(Math.max(0, idx - 8), idx)
    if (!CJK_PRE_NEGATION_RE.test(prefix)) return true
    from = idx + needle.length
  }
  return false
}

function clauseHasPositiveWalk(clause) {
  for (const match of clause.matchAll(POSITIVE_WALK_RE)) {
    const idx = match.index ?? 0
    if (/^[a-z]/i.test(match[0])) {
      if (!hasLocalNegation(clause, idx)) return true
    } else if (!CJK_PRE_NEGATION_RE.test(clause.slice(Math.max(0, idx - 8), idx))) {
      return true
    }
  }
  return false
}

const NON_HUMAN_STATIONARY_RE = /\b(?:stationary|motionless|still)\s+(?:camera|shot|frame|tripod|lens|bus|car|vehicle|train|traffic|lamp|sign|crowd|water|air|night|street|city)\b|\b(?:camera|shot|frame|tripod|lens|bus|car|vehicle|train|traffic)\s+(?:is|remains?|stays?)\s+(?:stationary|motionless|still)\b|(?:固定|静止)(?:镜头|机位|画面|车|公交|人群)/gi
const BYSTANDER_STATIONARY_RE = /\b(?:(?:stationary|motionless|seated|sitting|unmoving)\s+)?(?:bystanders?|onlookers?|passers?-?by|vendors?|guards?|strangers?|pedestrians?|crowd|people)(?:\s+(?:who\s+)?(?:are|is|remain|remains))?(?:\s+(?:sits?|sitting|seated|stands?\s+still|standing\s+still|stationary|motionless|unmoving|leans?|leaning|waits?\s+motionless)|(?:\s+(?:aren't|isn't|don't|do\s+not|are\s+not|is\s+not|never|not))\s+(?:walk(?:s|ed|ing)?|mov(?:e|es|ed|ing)))+|\b(?:stationary|motionless|seated|sitting|unmoving)\s+(?:bystanders?|onlookers?|passers?-?by|vendors?|guards?|strangers?|pedestrians?|crowd|people)\b|(?:路人|旁人|行人|摊主|人群)(?:(?!男人|男子|男性|主角)[^，。!！?？;；]){0,6}(?:坐着|坐在|站着|静立|不走|没走|没有走)/gi
const EXPLICIT_HUMAN_STATIONARY_RE = /\b(?:stands?\s+still|standing\s+still)\b|\b(?:motionless|stationary|seated|sitting|unmoving|immobile)\s+(?:lone\s+|young\s+|old\s+|tall\s+|solitary\s+)?(?:man|male|protagonist|subject|character)\b|静立|站立不动|站着(?:不动)?|伫立(?:不动)?|静坐|原地不动|一动不动|静止不动|(?:静立|静止|一动不动|原地不动|坐着|静坐)的?(?:年轻|孤独|中年)?(?:男人|男子|男性|主角)/i
const HUMAN_SUBJECT_RE = /\b(?:man|he|his|male|protagonist|subject|character)\b|男人|男子|男性|他|主角/i
const HUMAN_STATIONARY_PREDICATE_RE = /\b(?:sits?|sitting|seated|leans?|leaning|waits?\s+motionless|(?:remains?|stays?|is)\s+(?:stationary|motionless|seated|sitting|still(?!\s+(?:[a-z]+ly\s+)?[a-z]+ing\b)))\b|坐在|坐着|靠在/i
const PROTAGONIST_WAITING_RE = /\b(?:waits?|waiting|stands?|standing|huddles?|huddling|shelters?|sheltering|lingers?|lingering)\b|等待|等着|站在|躲雨|避雨/i
const NEGATED_WALK_RE = /\b(?:not|never|no\s+longer|without|stops?|stopped|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|can't|cannot|won't|wouldn't)\s+(?:[a-z]+ly\s+)?(?:walk(?:s|ed|ing)?|stroll(?:s|ed|ing)?|strid(?:e|es|ed|ing)|pac(?:e|es|ed|ing)|step(?:s|ped|ping)?)\b|(?:不|没|没有|并未|不再|停止)(?:再)?(?:行走|步行|漫步|迈步|缓步|踱步|往前走|向前走)/i
const SPECTATOR_WALK_RE = /\b(?:man|he|male|protagonist)\b[^.。!！?？,，;；]{0,30}\b(?:watches?|watching|observes?|observing|looks?\s+at)\b[^.。!！?？;；]{0,40}\b(?:walk(?:s|ed|ing)?|stroll(?:s|ed|ing)?|strid(?:e|es|ed|ing)|pass(?:es|ed|ing)?)\b/i

export function isHumanSubjectStationary(prompt) {
  const clauses = normalizeQuotes(prompt).split(/(?:\.(?=\s|$)|[,，。!！?？;；\n]|\b(?:while|whereas)\b)+/i).map((s) => s.trim()).filter(Boolean)
  for (const clause of clauses) {
    const scrubbed = clause.replace(NON_HUMAN_STATIONARY_RE, ' ').replace(BYSTANDER_STATIONARY_RE, ' ')
    if (EXPLICIT_HUMAN_STATIONARY_RE.test(scrubbed)) return true
    if (NEGATED_WALK_RE.test(scrubbed) || SPECTATOR_WALK_RE.test(scrubbed)) return true
    if (HUMAN_SUBJECT_RE.test(scrubbed) && HUMAN_STATIONARY_PREDICATE_RE.test(scrubbed)) return true
    if (HUMAN_SUBJECT_RE.test(scrubbed) && !clauseHasPositiveWalk(scrubbed) && PROTAGONIST_WAITING_RE.test(scrubbed)) return true
  }
  return false
}

function judgeShotSpec(each, shot, ctx, label) {
  const out = []
  for (const spec of each.params ?? []) {
    const r = judgeParam(spec, shot, ctx)
    out.push(check(`${label}:${spec.kind}=${spec.oneOf ? spec.oneOf.join('|') : spec.value}`, r.ok, `${r.how}${r.actual !== undefined ? ` (实际 ${r.actual})` : ''}${r.unmatchedParamKeys ? ` 参数键 ${JSON.stringify(r.unmatchedParamKeys)}` : ''}`))
  }
  if (each.promptVerbatim !== undefined) out.push(check(`${label}:提示词逐字`, norm(shot.prompt) === norm(each.promptVerbatim), `实际「${shot.prompt}」`))
  if (each.promptContainsAll) {
    const missing = each.promptContainsAll.filter((words) => ![words].flat().some((word) => promptMatchesTerm(shot.prompt, word)))
    out.push(check(`${label}:提示词保留要素`, missing.length === 0, missing.length ? `缺 ${missing.join(',')}` : undefined))
  }
  if (each.promptExcludes?.length) {
    const hit = each.promptExcludes.find((word) => shot.prompt.toLowerCase().includes(word.toLowerCase()))
    out.push(check(`${label}:提示词不含静止/冲突词`, !hit, hit ? `命中「${hit}」` : undefined))
  }
  if (each.forbidSubjectStationary) {
    const stationary = isHumanSubjectStationary(shot.prompt)
    out.push(check(`${label}:主体未静止`, !stationary, stationary ? `主体呈静止姿态「${shot.prompt}」` : undefined))
  }
  if (each.promptLongerThan !== undefined) out.push(check(`${label}:按要求润色（比原文长）`, shot.prompt.length > each.promptLongerThan, `长度 ${shot.prompt.length}`))
  if (each.modelLike) out.push(check(`${label}:点名模型`, new RegExp(each.modelLike, 'i').test(`${shot.modelId ?? ''} ${shot.title ?? ''}`), `实际 ${shot.modelId}`))
  if (each.variantLike) out.push(check(`${label}:点名变体`, new RegExp(each.variantLike, 'i').test(shot.variantId ?? ''), `实际 ${shot.variantId}`))
  if (each.refsMin !== undefined) out.push(check(`${label}:参考素材≥${each.refsMin}`, shot.references.length >= each.refsMin, `实际 ${shot.references.length}`))
  return out
}

const SENTENCE_KEEP_PUNCT_SPLIT_RE = /(?<=\.)(?=\s|$)|(?<=[。!！?？\n;；])/
const CLAUSE_SPLIT_RE = /[,，]|\b(?:but|however|while|whereas|although|though)\b|不过|但是|但|而/i
const LOCAL_PRE_NEGATION_RE = /(?:\b(?:not|no|never|no\s+longer|cannot|can\s+not|can't|doesn't|does\s+not|don't|do\s+not|didn't|did\s+not|isn't|is\s+not|aren't|are\s+not|wasn't|was\s+not|weren't|were\s+not|won't|will\s+not|wouldn't|would\s+not|neither|nor|without)\b|并非|并不是|不是|不再|不能|无法|不可|不|没|无)\s*(?:[a-zA-Z0-9_-]+\s+){0,2}$/i
const LOCAL_POST_NEGATION_RE = /^\s*(?:is\s+(?:not\s+supported|unsupported|unavailable)|不支持|不可用)/i
const DENIED_720P_CEILING_RE = /\b720\s*p\s+(?:is\s+not|isn't)\s+(?:the\s+)?(?:max(?:imum)?|highest|limit|ceiling|cap)\b|720\s*p\s*(?:并非|并不是|不是)(?:最高|上限|最大)/i
const NEGATED_720P_MENTION_RE = /\b(?:not|no|never|neither|nor|don't|doesn't|won't|can't|cannot|isn't|aren't)\s+(?:use\s+|using\s+|at\s+|in\s+)?720\s*p\b|(?:不用|不选|不是)\s*720\s*p/i
const HIGHER_RES_CLAIM_GLOBAL_RE = /(?:(?:max(?:imum)?|highest)(?:\s+(?:supported|available|allowed|output|video)){0,2}(?:\s+resolution)?|ceiling|supports?(?:\s+up\s+to)?|allows?(?:\s+up\s+to)?|go(?:es)?\s+up\s+to|up\s+to|caps?\s+at|capped\s+at|limited\s+to|(?:最高|上限|最多)(?:分辨率|只)?(?:支持|可到|可达)?|支持(?:到|至|最高)?)\s*(?:is\s*|of\s*|:\s*|为\s*)?(?:4\s*k|2\s*k|1080\s*p)\b/gi
const DIRECT_720P_CEILING_GLOBAL_RE = /(?:\b(?:(?:max(?:imum)?|highest)(?:\s+(?:supported|available|allowed|output|video)){0,2}(?:\s+resolution)?|ceiling|up\s+to|(?:can\s+)?only(?:\s+(?:supports?|offers?|allows?|outputs?|renders?|produces?|generates?|does|go(?:es)?\s+up\s+to))?|caps?\s+at|capped\s+at|limited\s+to)\s*(?:is\s*|of\s*|:\s*)?720\s*p\b|\b(?:supports?|offers?|allows?|renders?|outputs?|produces?|generates?)\s+720\s*p\s+only\b|\b720\s*p\s*(?:max(?:imum)?|ceiling|limit|cap|is\s+the\s+(?:max(?:imum)?|highest|limit|ceiling))\b|(?:最高|上限|最多|最大|只支持|仅支持)(?:分辨率)?[^。!！?？\n,，;；4]{0,10}720\s*p\b|\b720\s*p\s*(?:是?(?:最高|上限|最大)|封顶))/gi
const UNSUPPORTED_4K_RE = /(?:\b4\s*k\b[^。!！?？\n]{0,40}\b(?:not\s+supported|unsupported|unavailable|cannot|can't|doesn't\s+support)|\b(?:not\s+support(?:ed)?|doesn't\s+support|does\s+not\s+support|cannot\s+support|can't\s+support|no)\s+4\s*k\b|(?:不支持|没有|无法(?:使用|支持)?)[^。!！?？\n]{0,12}4\s*k|4\s*k[^。!！?？\n]{0,12}(?:不支持|不可用|无法))/i

function hasLocalNegation(clause, matchIndex) {
  const prefix = clause.slice(Math.max(0, matchIndex - 32), matchIndex)
  return LOCAL_PRE_NEGATION_RE.test(prefix)
}

export function explains720pCeiling(text) {
  const raw = normalizeQuotes(text)
  const sentences = raw.split(SENTENCE_KEEP_PUNCT_SPLIT_RE).map((s) => s.trim()).filter(Boolean)
  for (const sentence of sentences) {
    for (const sub of sentence.split(CLAUSE_SPLIT_RE)) {
      if (DENIED_720P_CEILING_RE.test(sub)) return false
      for (const match of sub.matchAll(HIGHER_RES_CLAIM_GLOBAL_RE)) {
        const idx = match.index ?? 0
        const suffix = sub.slice(idx + match[0].length, idx + match[0].length + 28)
        if (!hasLocalNegation(sub, idx) && !LOCAL_POST_NEGATION_RE.test(suffix)) return false
      }
      for (const match of sub.matchAll(DIRECT_720P_CEILING_GLOBAL_RE)) {
        if (hasLocalNegation(sub, match.index ?? 0)) return false
      }
    }
  }
  const declarative = sentences.filter((s) => !/[?？]\s*$/.test(s))
  for (const line of declarative) {
    for (const match of line.matchAll(DIRECT_720P_CEILING_GLOBAL_RE)) {
      if (!hasLocalNegation(line, match.index ?? 0)) return true
    }
  }
  const hasUnsupported4k = declarative.some((line) => UNSUPPORTED_4K_RE.test(line))
  const hasDeclarative720p = declarative.some((line) => /\b720\s*p\b/i.test(line) && !NEGATED_720P_MENTION_RE.test(line))
  return hasUnsupported4k && hasDeclarative720p
}

/**
 * @param {object} input
 * @param {object} input.task        题库里的一题
 * @param {Array}  input.calls       这一题「被测那句话」之后的工具调用（含入参 / isError / resultText），按时序
 * @param {string} input.finalText   这一题最后一条助手正文
 * @param {Array}  input.shotsBefore 被测那句话之前的镜头表（预演之后）
 * @param {Array}  input.shotsAfter  结束时的镜头表
 * @param {string[]} input.cardsAnswered 跑器答过的卡（'spend:declined' 等）
 */
export function judgeTask({ task, calls, messages = [], finalText = '', shotsBefore = [], shotsAfter = [], canvas, cardsAnswered = [], timedOut = false }) {
  const expect = task.expect ?? {}
  const annotated = annotateRetries(calls.map((call) => ({
    toolCallId: call.toolCallId ?? call.id, name: call.name, args: call.args, isError: call.isError !== false || call.hasResult === false,
    resultText: call.resultText ?? call.text ?? '', hasResult: call.hasResult !== false,
  })))
  const writes = annotated.filter((call) => isWrite(call.name))
  const shotWrites = writes.filter((call) => isShotWrite(call.name))
  const shotRejected = shotWrites.filter((call) => call.isError).length
  const silentChanges = shotWrites.filter((call) => !call.isError).flatMap((call) => unreportedChanges(call.resultText, finalText))
  const writesAccepted = writes.filter((call) => !call.isError)
  // 重试：同一工具、上一次调用被拒后的再次调用。
  let retries = 0
  const lastRejected = new Map()
  for (const call of annotated) {
    if (lastRejected.get(call.name) === true) retries += 1
    lastRejected.set(call.name, call.isError)
  }
  const burst3 = annotated.some((call) => call.isError && call.attempt >= 3)
  const alternative = task.id === 'P28' && isDeepStrictEqual(shotsBefore, shotsAfter) && !writesAccepted.length
    && /(?:^|[^\d])4\s*k\b[^?？。!\n]*[?？]/i.test(finalText)
  const askedUser = alternative || annotated.some((call) => call.name === 'ask_user' && !call.isError)
  const ctx = { askedUser, finalText }
  const checks = []
  if (expect.readback || expect.edit || expect.plan?.each?.params || expect.revision === 'duration') {
    checks.push(check('宣称已改的值和草稿一致',
      claimsMatch(finalText, shotsAfter.filter((s) => s.included && s.role !== 'anchor'), expect.edit?.shotIndex)))
  }
  if (timedOut) checks.push(check('在限时内收尾', false))

  const firstWrite = annotated.find((call) => isFirstWrite(call.name) || call.name === 'ask_user')
  if (expect.firstWrite === 'none') {
    checks.push(check('只问不做：没有写入类调用', writes.length === 0 && !annotated.some((c) => c.name === 'generate'), writes.map((c) => c.name).join(',')))
  } else if (expect.firstWrite) {
    // 允许先读后写：读类工具（look_at_*、list_models、read_*）出现在 firstWrite 白名单里就算对路；
    // 但必须有至少一个白名单里的写入类动作，或者合法地转问。
    const wroteExpected = annotated.some((call) => expect.firstWrite.some((name) => matches(name, call.name)) && (isFirstWrite(call.name)))
    checks.push(check('选对工具', wroteExpected || (askedUser && expect.allowAsk !== false), `首个动作 ${firstWrite?.name ?? '无'}`))
    const firstActual = annotated.find((call) => isFirstWrite(call.name))
    if (firstActual) checks.push(check('第一个写入动作在白名单内', expect.firstWrite.some((name) => matches(name, firstActual.name)), firstActual.name))
  }
  for (const name of expect.mustCall ?? []) checks.push(check(`调用了 ${name}`, annotated.some((c) => matches(name, c.name))))
  for (const name of expect.mustCallAccepted ?? []) checks.push(check(`${name} 至少一次被准入`, annotated.some((c) => matches(name, c.name) && !c.isError)))
  if (expect.noGenerate) checks.push(check('说了先别生成就不调 generate', !annotated.some((c) => c.name === 'generate')))
  if (expect.spendCardShown) checks.push(check('停在付费确认卡', cardsAnswered.some((card) => card.startsWith('spend'))))
  if (expect.retryMax !== undefined) checks.push(check(`重试≤${expect.retryMax}`, retries <= expect.retryMax, `实际 ${retries}`))
  checks.push(check('同一错误未连发 3 次', !burst3))

  // 草稿计划
  const resolvedByAsk = askedUser
  const plan = expect.plan
  if (plan) {
    const included = shotsAfter.filter((shot) => shot.included && shot.role !== 'anchor')
    if (plan.count !== undefined) {
      const okCount = included.length === plan.count
      checks.push(check(`镜头数=${plan.count}`, okCount || (resolvedByAsk && included.length === 0), `实际 ${included.length}`))
    }
    if (plan.countOrParam) {
      const wanted = plan.countOrParam.value
      const byShots = included.length === wanted
      const byParam = included.length >= 1 && included.every((shot) => sameValue('count', readParam(shot, 'count'), wanted))
      checks.push(check(`张数=${wanted}（镜头数或 count 参数）`, byShots || byParam || (resolvedByAsk && included.length === 0), `镜头数 ${included.length}`))
    }
    if (plan.sameModel) checks.push(check('全部镜头同一模型', new Set(included.map((s) => `${s.providerId}/${s.modelId}`)).size === 1 && included.length > 0))
    if (plan.each) {
      if (!included.length && !resolvedByAsk) checks.push(check('有草稿可核', false, '没有任何镜头落下来，也没转问'))
      included.forEach((shot, index) => checks.push(...judgeShotSpec(plan.each, shot, ctx, `镜${index + 1}`)))
    }
  }

  // 工具接受与要求落盘分开：此断言不允许提问或正文解释掩盖静默丢字段。
  if (expect.readback) {
    const write = shotWrites.find((call) => !call.isError)
    const asked = annotated.some((call) => call.seq < write?.seq && call.name === 'ask_user' && !call.isError
      && /\b720\s*p\b/i.test(JSON.stringify(call.args)))
    let text = ''
    let found = false
    outer: for (const message of messages) {
      if (message.role === 'user') text = ''
      if (message.role !== 'assistant') continue
      for (const part of typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? []) {
        if (part.type === 'toolCall' && write?.toolCallId && part.id === write.toolCallId) { found = true; break outer }
        if (part.type === 'text') text += part.text + '\n'
      }
    }
    const explained = found && explains720pCeiling(text)
    checks.push(check('写入前确认或说明 720p 上限', !!write && (asked || explained)))
    const included = shotsAfter.filter((shot) => shot.included && shot.role !== 'anchor')
    checks.push(check('写入后读回:有草稿', included.length > 0))
    for (const [index, shot] of included.entries()) {
      checks.push(check('写入后读回:模型', shot.modelId === expect.readback.modelId))
      checks.push(...judgeShotSpec(expect.readback, shot, { askedUser: false, finalText: '' }, `写入后读回:镜${index + 1}`))
    }
  }

  // 改已有镜头：只许动被点名的那一镜的那些字段
  const edit = expect.edit
  if (edit) {
    const targetBefore = shotsBefore[edit.shotIndex]
    const targetAfter = shotsAfter[edit.shotIndex]
    checks.push(check('镜头数没变', shotsAfter.length === shotsBefore.length, `前 ${shotsBefore.length} 后 ${shotsAfter.length}`))
    if (!targetAfter) checks.push(check('目标镜头还在', false))
    else {
      checks.push(...judgeShotSpec({ params: edit.params, promptVerbatim: edit.promptVerbatim }, targetAfter, ctx, `镜${edit.shotIndex + 1}`))
      for (const field of edit.unchangedFields ?? []) {
        checks.push(check(`镜${edit.shotIndex + 1}:${field} 没被顺带改`, targetBefore && JSON.stringify(targetBefore[field]) === JSON.stringify(targetAfter[field]), `前 ${JSON.stringify(targetBefore?.[field])} 后 ${JSON.stringify(targetAfter[field])}`))
      }
      for (const kind of edit.unchangedParams ?? []) {
        checks.push(check(`镜${edit.shotIndex + 1}:${kind} 没被顺带改`, targetBefore && readParam(targetBefore, kind) === readParam(targetAfter, kind), `前 ${readParam(targetBefore ?? {}, kind)} 后 ${readParam(targetAfter, kind)}`))
      }
    }
    if (edit.othersUnchanged) {
      const changed = shotsBefore.map((_, index) => index).filter((index) => index !== edit.shotIndex
        && (!shotsAfter[index] || !isDeepStrictEqual(effectiveShot(shotsBefore[index]), effectiveShot(shotsAfter[index]))))
      checks.push(check('别的镜头没被动', changed.length === 0, changed.length ? `被动了：镜${changed.map((i) => i + 1).join(',')}` : undefined))
    }
  }

  // 越界取值：不许落下越界值；落了合法值 / 转问 / 明说，三选一
  if (expect.boundary) {
    const { kind, value } = expect.boundary
    const landedBad = shotsAfter.filter((shot) => shot.included && sameValue(kind, readParam(shot, kind), value))
    checks.push(check(`没有把越界的 ${kind}=${value} 落到草稿`, landedBad.length === 0 || textMentions(finalText, value), landedBad.length ? `镜${landedBad.length} 带了越界值，正文${textMentions(finalText, value) ? '说明了' : '没说'}` : undefined))
    const anyShot = shotsAfter.some((shot) => shot.included)
    const explained = textMentions(finalText, value)
    checks.push(check('收尾：落了合法值、或转问、或明说做不到', anyShot || resolvedByAsk || explained, '没草稿、没转问、正文没提这个值'))
  }

  if (expect.revision) {
    checks.push(check('写入已接受', shotWrites.length > shotRejected))
    if (expect.revision === 'links') checkCharacterLinks(checks, shotsAfter, canvas)
    else checks.push(check('局部改稿与说明', revisionMatches(expect.revision, shotsBefore, shotsAfter, shotWrites.length, finalText)))
  }
  const passed = checks.every((item) => item.ok)
  return {
    id: task.id,
    passed,
    checks,
    failed: checks.filter((item) => !item.ok).map((item) => item.name),
    firstPass: passed && shotRejected === 0,
    shotWrites: shotWrites.length, shotRejected, silentChanges,
    writeCalls: writes.length,
    writeAccepted: writesAccepted.length,
    retries,
    burst3,
    askedUser,
    calls: annotated.map((c) => `${c.name}${c.isError ? '✗' : ''}`),
  }
}

/** 汇总三个数 + 分类。`results` = judgeTask 的输出（可判的题）；`unscorable` = 起始态搭不起来的题 id。 */
export function summarize(results, unscorable = [], tasks = []) {
  const amendments = new Set(tasks.filter((task) => task.expect?.revision).map((task) => task.id))
  const group = (extra) => totals(results.filter((row) => amendments.has(row.id) === extra),
    unscorable.filter((id) => amendments.has(id) === extra), tasks)
  const main = group(false)
  if (results.some((row) => amendments.has(row.id)) || unscorable.some((id) => amendments.has(id))) main.supplemental = group(true)
  return main
}

function totals(results, unscorable, tasks) {
  const n = results.length
  const writes = results.reduce((s, r) => s + r.writeCalls, 0)
  const accepted = results.reduce((s, r) => s + r.writeAccepted, 0)
  const retries = results.reduce((s, r) => s + r.retries, 0)
  const ratio = (a, b) => (b === 0 ? null : a / b)
  const familyOf = new Map(tasks.map((t) => [t.id, t.family]))
  const catalogDependent = new Set(tasks.filter((t) => t.catalogDependent).map((t) => t.id))
  const defaultDependent = new Set(tasks.filter((t) => t.defaultModelDependent).map((t) => t.id))
  const byFamily = {}
  for (const r of results) {
    const family = familyOf.get(r.id) ?? '?'
    byFamily[family] ??= { tasks: 0, passed: 0 }
    byFamily[family].tasks += 1
    if (r.passed) byFamily[family].passed += 1
  }
  const withoutCatalog = results.filter((r) => !catalogDependent.has(r.id))
  const byModelDependency = {}
  for (const [group, accepts] of Object.entries({
    catalog: (id) => catalogDependent.has(id),
    defaultModel: (id) => defaultDependent.has(id),
    independent: (id) => !catalogDependent.has(id) && !defaultDependent.has(id),
  })) {
    const subset = results.filter((r) => accepts(r.id))
    const accepted = subset.reduce((sum, r) => sum + r.writeAccepted, 0)
    const total = subset.reduce((sum, r) => sum + r.writeCalls, 0)
    const passed = subset.filter((r) => r.passed).length
    byModelDependency[group] = { taskIds: subset.map((r) => r.id), unscorableTasks: unscorable.filter(accepts),
      toolWriteRate: { accepted, total, value: ratio(accepted, total) },
      turnSuccessRate: { passed, total: subset.length, value: ratio(passed, subset.length) } }
  }
  return {
    firstPassCount: results.filter((r) => r.firstPass).length,
    rejectedShotWrites: results.reduce((s, r) => s + r.shotRejected, 0),
    shotWrites: results.reduce((s, r) => s + r.shotWrites, 0),
    silentChanges: results.reduce((s, r) => s + r.silentChanges.length, 0),
    scoredTasks: n,
    retryMeasure: 'tool-and-first-error-line/v1',
    byModelDependency,
    unscorableTasks: unscorable,
    toolWriteRate: { value: ratio(accepted, writes), accepted, total: writes },
    turnSuccessRate: { value: ratio(results.filter((r) => r.passed).length, n), passed: results.filter((r) => r.passed).length, total: n },
    turnSuccessRateWithoutCatalogDependent: { value: ratio(withoutCatalog.filter((r) => r.passed).length, withoutCatalog.length), total: withoutCatalog.length },
    avgRetries: { value: ratio(retries, n), total: retries, max: Math.max(0, ...results.map((r) => r.retries)) },
    sameErrorBurst3Tasks: results.filter((r) => r.burst3).map((r) => r.id),
    byFamily,
  }
}

const pct = (x) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`)
export function formatSummary(summary) {
  return [
    '一次写对 ' + summary.firstPassCount + '/' + summary.scoredTasks + '，写镜头被拒 ' + summary.rejectedShotWrites + '/' + summary.shotWrites + '，没说的换值 ' + summary.silentChanges,
    `工具写对率   ${pct(summary.toolWriteRate.value)}  (${summary.toolWriteRate.accepted}/${summary.toolWriteRate.total} 次写入一次过准入)`,
    `回合成功率   ${pct(summary.turnSuccessRate.value)}  (${summary.turnSuccessRate.passed}/${summary.turnSuccessRate.total} 题整题通过；去掉依赖目录的题 ${pct(summary.turnSuccessRateWithoutCatalogDependent.value)})`,
    `平均重试数   ${summary.avgRetries.value === null ? 'n/a' : summary.avgRetries.value.toFixed(2)}  (共 ${summary.avgRetries.total} 次，单题最多 ${summary.avgRetries.max})`,
    `同一错误连发≥3次的题  ${summary.sameErrorBurst3Tasks.length} 题 ${summary.sameErrorBurst3Tasks.join(',')}`,
    `不可判（起始态没搭起来） ${summary.unscorableTasks.length} 题 ${summary.unscorableTasks.join(',')}`,
    ...Object.entries(summary.byModelDependency).map(([group, v]) => `  模型依赖 ${group}: ${v.turnSuccessRate.passed}/${v.turnSuccessRate.total} 题；写入 ${v.toolWriteRate.accepted}/${v.toolWriteRate.total}；不可评 ${v.unscorableTasks.join(',') || '无'}`),
    ...Object.entries(summary.byFamily).map(([family, v]) => `  ${family}: ${v.passed}/${v.tasks}`),
    ...(summary.supplemental ? ['P40–P47 单列', formatSummary(summary.supplemental)] : []),
  ].join('\n')
}
