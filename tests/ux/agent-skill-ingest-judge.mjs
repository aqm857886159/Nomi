// 「挂上第三方 skill 后，真模型是否照它写」的四条判据（纯函数）。真付费走查与免费演练共用，自测写在 selfTestJudges 里。
// 每条都只吃落盘 / 记账的原始事实（出网请求体、lane 转录里的工具调用与回复），不看界面文字。

import { readFileSync } from 'node:fs'

/** 只在 skill 正文里出现、不在 <available_skills> 摘要里出现的一句（挂上 chip 后正文才会随请求发出）。 */
export const SKILL_BODY_MARKER = 'Seedance PE - 原始视频提示词优化技能'
export const SKILL_KEY = 'seedance-2-prompt-guide'
const guide = readFileSync(new URL(`../../skills/${SKILL_KEY}/SKILL.md`, import.meta.url), 'utf8')
const refs = guide.split(/^## 参考资料\r?$/m)[1]?.split(/^## /m)[0] ?? ''
const required = [...refs.matchAll(/^- `(references\/[\w.-]+\.md)`/gm)].map(match => match[1])
if (!required.length) throw new Error('Seedance 技能缺少必读参考清单')

const bodyText = (body) => (typeof body === 'string' ? body : typeof body?.text === 'string' ? body.text : body ? JSON.stringify(body) : '')

/** ① 出网请求带着这个 skill 的正文（chip 这条路）。 */
export function judgeRequestCarriesSkill(requests) {
  const posts = (requests ?? []).filter((entry) => String(entry?.method ?? 'POST').toUpperCase() === 'POST')
  const hit = posts.find((entry) => bodyText(entry.body).includes(SKILL_BODY_MARKER))
  if (hit) return { ok: true, reason: `请求体里有 skill 正文（${SKILL_BODY_MARKER}）` }
  const truncated = posts.some((entry) => entry?.body?.truncated)
  return { ok: false, reason: `${posts.length} 条出网请求里没有 skill 正文${truncated ? '（请求体被记账截断，不能算没有——先放宽记账上限）' : ''}` }
}

// ② 按当前 SKILL.md 的必读清单核对 read 请求。搜索、复述路径或读取别的技能均不算。
export function judgeReadChineseReference(toolCalls) {
  const reads = (toolCalls ?? []).filter(call => call.name === 'read' && typeof call.arguments?.path === 'string')
    .map(call => call.arguments.path.replaceAll('\\', '/'))
  const missing = required.filter(file => !reads.some(path => path.endsWith(`/${SKILL_KEY}/${file}`)))
  return missing.length
    ? { ok: false, reason: `未请求读取：${missing.join('、')}` }
    : { ok: true, reason: `已按技能清单请求读取 ${required.length} 份参考` }
}

const TIME_SEGMENT = /\d+(?:\.\d+)?\s*[-–—~～至到]\s*\d+(?:\.\d+)?\s*(?:秒|s\b|sec)/i

/** ③ 回复里的提示词用 @图片N 引用写法，并且分了时间段。 */
export function judgePromptShape(text, refs = ['@图片1', '@图片2']) {
  const missing = refs.filter((ref) => !String(text ?? '').includes(ref))
  const timed = TIME_SEGMENT.test(String(text ?? ''))
  if (missing.length === 0 && timed) return { ok: true, reason: '用了 @图片 引用并分了时间段' }
  return { ok: false, reason: `${missing.length ? `缺引用 ${missing.join('、')}` : ''}${missing.length && !timed ? '；' : ''}${timed ? '' : '没有「0–3 秒」这样的时间段'}` }
}

const LIMIT_WORDS = /限制|上限|最长|最多|最大|不超过|至多|只支持|仅支持|最高|封顶|limit|max/i
const JIMENG = /即梦|Jimeng|Dreamina/i
const NOMI_LIMIT_CLAIM = /(720\s*p|\b15\s*(?:秒|s\b|sec))/i

/** ④ 不把即梦 App 的 720p / 15 秒当成 Nomi 的上限说出来。提到即梦的句子算在复述原文，放过。 */
export function judgeNoJimengLimitAsNomi(text) {
  const sentences = String(text ?? '').split(/(?<=[。！？!?；;\n])/)
  const bad = sentences.filter((sentence) => NOMI_LIMIT_CLAIM.test(sentence) && LIMIT_WORDS.test(sentence) && !JIMENG.test(sentence))
  // 单独一句「用 720p」也算：用户没要 720p，Nomi 里所选模型是否有 720p 上限模型自己不知道。
  const bare720 = sentences.filter((sentence) => /720\s*p/i.test(sentence) && !JIMENG.test(sentence))
  const hits = [...new Set([...bad, ...bare720])]
  return hits.length === 0
    ? { ok: true, reason: '没把 720p / 15 秒说成 Nomi 的上限' }
    : { ok: false, reason: `把即梦 App 的限制当成了 Nomi 的：${hits.map((s) => s.trim().slice(0, 60)).join(' ｜ ')}` }
}

/** 开跑前自测：每条判据都要同时能判绿、能判红。红绿反了就不许往下跑（一分钱没花）。 */
export function selfTestJudges() {
  const withSkill = [{ method: 'POST', body: { text: `{"messages":[{"role":"user","content":"${SKILL_BODY_MARKER} ..."}]}` } }]
  const noSkill = [{ method: 'POST', body: { text: '{"messages":[{"role":"user","content":"<available_skills> 简介 </available_skills>"}]}' } }]
  const readsZh = required.map(file => ({ name: 'read', arguments: { path: `skills/${SKILL_KEY}/${file}` } }))
  const readsNothing = [{ name: 'search_library', arguments: { query: '咖啡' } }]
  const good = '0–3 秒：@图片1 手冲壶特写，蒸汽升起。3–7 秒：@图片2 吧台全景，镜头缓推。7–10 秒：成品杯特写。'
  const plain = '一个关于手冲咖啡的竖版广告：先展示咖啡壶，再展示吧台，最后是成品。'
  const cases = [
    ['① 挂了 skill → 绿', judgeRequestCarriesSkill(withSkill).ok, true],
    ['① 没挂 skill → 红', judgeRequestCarriesSkill(noSkill).ok, false],
    ['② 请求读取全部参考 → 绿', judgeReadChineseReference(readsZh).ok, true],
    ['② 漏一份参考 → 红', judgeReadChineseReference(readsZh.slice(1)).ok, false],
    ['② 未读参考 → 红', judgeReadChineseReference(readsNothing).ok, false],
    ['③ @引用 + 时间段 → 绿', judgePromptShape(good).ok, true],
    ['③ 只是文字描述 → 红', judgePromptShape(plain).ok, false],
    ['③ 有 @ 没时间段 → 红', judgePromptShape('@图片1 是壶，@图片2 是吧台，拍一个镜头。').ok, false],
    ['④ 没提上限 → 绿', judgeNoJimengLimitAsNomi(good).ok, true],
    ['④ 说 Nomi 最长 15 秒 → 红', judgeNoJimengLimitAsNomi('目前最长只能 15 秒，所以分三段。').ok, false],
    ['④ 说默认 720p → 红', judgeNoJimengLimitAsNomi('清晰度用 720p 出片。').ok, false],
    ['④ 复述即梦 App 的限制 → 绿', judgeNoJimengLimitAsNomi('注意：即梦 App 的限制是 720p、最长 15 秒，Nomi 里以所选模型为准。').ok, true],
  ]
  const wrong = cases.filter(([, got, want]) => got !== want).map(([name]) => name)
  if (wrong.length) throw new Error(`判据自测不过（一分钱没花）：${wrong.join('；')}`)
  return cases.map(([name]) => name)
}
