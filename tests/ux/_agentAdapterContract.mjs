// 走查扮演驱动 Agent 交「说明卡」（proposal.adapterDraft），和真 Agent 走同一条路：
// 读产品回包里的 compileRequest.contractSchema，照它写，不手写一份整卡常量。
//
// 谁说了算：
// - 结构归 contractSchema：哪些字段必填、怎么嵌套、数组至少几项、常量、几选一的分支，全从 schema 读。
// - 身份归 compileRequest.models：modelKey / kind 由产品锁定，答案表从回包取。
// - 领域事实归「读文档答案表」：这家文档写的方法、路径、任务类型、回包映射。schema 推不出这些，
//   真 Agent 也得去读文档。答案表的键是 schema 路径（数组项写 `[]`，数组长度写 `.length`），
//   值是字面量，或按数组下标取值的函数。
//
// 合同一改，红在「填」这一步，并且指到路径：
// - 新增必填字段、答案表没答 → 「填不出来：<路径>」
// - 答案表答了合同已经不收的字段 → 「合同里没有：<路径>」
// - 答的值不合 schema（常量 / 枚举 / 类型）→ 「不合合同：<路径>」
// 最后整份草稿再用 ajv 按同一份 schema 验一遍。
import { isDeepStrictEqual } from 'node:util'
import Ajv from 'ajv'

export class ContractFillError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ContractFillError'
  }
}

function jsonType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (Number.isInteger(value)) return 'integer'
  return typeof value
}

function matchesType(type, value) {
  const actual = jsonType(value)
  return actual === type || (type === 'number' && actual === 'integer')
}

export function fillAdapterContract(contractSchema, answers) {
  if (!contractSchema || typeof contractSchema !== 'object')
    throw new ContractFillError('填不出来：产品回包里没有 compileRequest.contractSchema')
  const used = new Set()
  const answered = (key) => Object.prototype.hasOwnProperty.call(answers, key)
  const answersUnder = (key) => Object.keys(answers).some((candidate) => candidate === key || candidate.startsWith(`${key}.`) || candidate.startsWith(`${key}[]`))
  const answerAt = (key, at) => {
    used.add(key)
    const value = answers[key]
    return typeof value === 'function' ? value(at) : value
  }
  const deref = (node, key) => {
    let current = node
    for (let hop = 0; current && typeof current.$ref === 'string'; hop += 1) {
      if (hop > 32 || !current.$ref.startsWith('#/')) throw new ContractFillError(`看不懂的 schema 形状：${key || '<根>'} 引用 ${current.$ref}`)
      current = current.$ref.slice(2).split('/').reduce((acc, part) => acc?.[part], contractSchema)
    }
    if (!current || typeof current !== 'object') throw new ContractFillError(`看不懂的 schema 形状：${key || '<根>'}`)
    return current
  }

  function conform(node, key, value) {
    if (value === undefined) throw new ContractFillError(`填不出来：${key}（答案表给了 undefined）`)
    if ('const' in node && !isDeepStrictEqual(value, node.const))
      throw new ContractFillError(`不合合同：${key} 要 ${JSON.stringify(node.const)}，答的是 ${JSON.stringify(value)}`)
    if (Array.isArray(node.enum) && !node.enum.some((option) => isDeepStrictEqual(option, value)))
      throw new ContractFillError(`不合合同：${key}=${JSON.stringify(value)} 不在 ${JSON.stringify(node.enum)} 里`)
    const types = [node.type].flat().filter(Boolean)
    if (types.length > 0 && !types.some((type) => matchesType(type, value)))
      throw new ContractFillError(`不合合同：${key} 要 ${types.join('|')}，答的是 ${jsonType(value)}`)
    return value
  }

  function fill(rawNode, key, at) {
    const node = deref(rawNode, key)
    if (key && answered(key)) return conform(node, key, answerAt(key, at))
    const branches = node.anyOf || node.oneOf
    if (branches) {
      const reasons = []
      for (const branch of branches) {
        const before = new Set(used)
        try {
          return fill(branch, key, at)
        } catch (error) {
          if (!(error instanceof ContractFillError)) throw error
          reasons.push(error.message)
          used.clear()
          for (const entry of before) used.add(entry)
        }
      }
      throw new ContractFillError(`填不出来：${key}（${branches.length} 个分支都填不上：${reasons.join(' / ')}）`)
    }
    if ('const' in node) return node.const
    if (Array.isArray(node.enum) && node.enum.length === 1) return node.enum[0]
    if (node.type === 'object') {
      const properties = node.properties || {}
      const required = node.required || []
      for (const name of required)
        if (!(name in properties)) throw new ContractFillError(`看不懂的 schema 形状：${key ? `${key}.` : ''}${name} 必填却没有定义`)
      const out = {}
      for (const [name, child] of Object.entries(properties)) {
        const childKey = key ? `${key}.${name}` : name
        if (required.includes(name) || answersUnder(childKey)) out[name] = fill(child, childKey, at)
      }
      return out
    }
    if (node.type === 'array') {
      if (!node.items || Array.isArray(node.items)) throw new ContractFillError(`看不懂的 schema 形状：${key} 的数组项`)
      const lengthKey = `${key}.length`
      const minItems = node.minItems ?? 0
      const length = answered(lengthKey) ? answerAt(lengthKey, at) : minItems
      if (!Number.isInteger(length) || length < minItems || length > (node.maxItems ?? Number.POSITIVE_INFINITY))
        throw new ContractFillError(`不合合同：${lengthKey}=${JSON.stringify(length)}（要 ${minItems}–${node.maxItems ?? '不限'} 项）`)
      return Array.from({ length }, (_, index) => fill(node.items, `${key}[]`, [...at, index]))
    }
    const shape = [node.type, node.format].filter(Boolean).join(' ') || JSON.stringify(Object.keys(node))
    throw new ContractFillError(`填不出来：${key}（${shape}，schema 推不出值，答案表也没答）`)
  }

  const draft = fill(contractSchema, '', [])
  const stale = Object.keys(answers).filter((key) => !used.has(key))
  if (stale.length > 0) throw new ContractFillError(`合同里没有：${stale.join('、')}（答案表答了，这份 contractSchema 已经不收）`)
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false })
  const validate = ajv.compile(contractSchema)
  if (!validate(draft)) throw new ContractFillError(`不合合同：${ajv.errorsText(validate.errors, { dataVar: 'adapterDraft' })}`)
  return draft
}

/**
 * mcp-key-window 的那家供应商（api.kling.example，域名不解析，走查从不发请求）的「文档」，
 * 由走查扮演的 Agent 读出来的答案。形状照可灵公开接口的常见写法：提交拿 task_id，再按 task_id 轮询。
 * 身份（modelKey / kind）一律取产品回包的 compileRequest.models。
 */
export function klingVideoDocAnswers(compileRequest) {
  const models = compileRequest?.models
  if (!Array.isArray(models) || models.length === 0)
    throw new ContractFillError('填不出来：compileRequest.models 是空的，没有要声明的模型')
  const docsUrl = 'https://docs.kling.example/api/videos'
  const model = (at) => models[at[0]]
  return {
    'sources.length': 1,
    'sources[].url': docsUrl,
    'sources[].evidence': 'POST /videos/text2video {model_name, prompt} -> data.task_id; GET /videos/text2video/{task_id} -> data.task_status (submitted | processing | succeed | failed), data.task_result.videos[0].url',
    'models.length': models.length,
    'models[].modelKey': (at) => model(at).modelKey,
    'models[].labelZh': (at) => model(at).modelKey,
    'models[].kind': (at) => model(at).kind,
    'models[].modes.length': 1,
    'models[].modes[].taskKind': (at) => {
      if (model(at).kind !== 'video') throw new ContractFillError(`填不出来：models[${at[0]}].modes[].taskKind（文档只写了视频接口，回包要的是 ${model(at).kind}）`)
      return 'text_to_video'
    },
    'models[].modes[].delivery': 'asynchronous',
    'models[].modes[].create.method': 'POST',
    'models[].modes[].create.path': '/videos/text2video',
    'models[].modes[].create.body': { model_name: '{{model.modelKey}}', prompt: '{{request.prompt}}' },
    'models[].modes[].create.response_mapping': { task_id: 'data.task_id' },
    'models[].modes[].create.provider_meta_mapping': { task_id: 'data.task_id' },
    'models[].modes[].query.method': 'GET',
    'models[].modes[].query.path': '/videos/text2video/{{providerMeta.task_id}}',
    'models[].modes[].query.response_mapping': { status: 'data.task_status', video_url: 'data.task_result.videos.0.url' },
    'models[].modes[].statusMapping': { queued: ['submitted'], running: ['processing'], succeeded: ['succeed'], failed: ['failed'] },
    'models[].modes[].sourceUrls.length': 1,
    'models[].modes[].sourceUrls[]': docsUrl,
    'assetIngestion.strategy': 'none',
    'assetIngestion.sourceUrl': docsUrl,
  }
}
