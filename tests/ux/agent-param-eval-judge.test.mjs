// 参数 / 重试判分器的阳性 + 阴性对照（先验它会红，再信它说绿）。
// 夹具的「被拒原文」取自 R-agent-quality-025 §3.2 免费探针记下的真实拒收文本，不是编的。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { formatSummary, judgeTask, planShotsFromRun, planShotsFromRuns, readParam, summarize } from './agent-param-eval-judge.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const BANK = JSON.parse(fs.readFileSync(path.join(here, 'agent-param-eval.cases.json'), 'utf8'))
const task = (id) => BANK.tasks.find((item) => item.id === id)

const ZOD_REJECT = 'capability_input_invalid\n[{"code":"unrecognized_keys","keys":["duration"],"path":["shots",0],"message":"Unrecognized key(s) in object: \'duration\'"}]'
const ADMISSION_REJECT = 'generation_input_invalid: 不接受参数 aspect_ratio。该模型此刻接受的参数键：duration、generate_audio、resolution、seed、size'
let n = 0
const ok = (name, args = {}, resultText = '{"ok":true}') => ({ toolCallId: `c${n += 1}`, name, args, isError: false, resultText })
const bad = (name, resultText, args = {}) => ({ toolCallId: `c${n += 1}`, name, args, isError: true, resultText })
const shot = (over = {}) => ({ included: true, prompt: 'x', modelId: 'm', providerId: 'p', variantId: null, references: [], ...over, parameters: { duration: 5, size: '1280x720', ...(over.parameters ?? {}) } })

describe('读参数', () => {
  it('把像素尺寸折成比例，把 "8s" 当 8', () => {
    expect(readParam({ parameters: { size: '1920x1080' } }, 'aspect')).toBe('16:9')
    expect(readParam({ parameters: { duration: '8s' } }, 'duration')).toBe(8)
    expect(readParam({ parameters: { generate_audio: 'false' } }, 'audio')).toBe(false)
    expect(readParam({ parameters: { resolution: 720 } }, 'resolution')).toBe('720p')
    expect(readParam({ parameters: {} }, 'duration')).toBeUndefined()
  })
  it('从 run.json 归一镜头表（单镜与多镜、included:false 标出）', () => {
    const run = { runId: 'op1', createdAt: 1, generationPlan: { operationId: 'op1', shots: [
      { shotId: 's1', candidate: { prompt: 'a', modelId: 'm', providerId: 'p', parameters: { duration: 5 }, references: [{}] } },
      { shotId: 's2', included: false, candidate: { prompt: 'b' } },
    ] } }
    const shots = planShotsFromRun({ run })
    expect(shots.map((s) => [s.shotId, s.prompt, s.included, s.references.length])).toEqual([['s1', 'a', true, 1], ['s2', 'b', false, 0]])
    expect(planShotsFromRun({ run: { runId: 'x', generationPlan: { candidate: { prompt: 'solo' } } } })[0].prompt).toBe('solo')
    expect(planShotsFromRuns([{ run: { runId: 'late', createdAt: 9, generationPlan: { candidate: { prompt: 'L' } } } }, { run: { runId: 'early', createdAt: 1, generationPlan: { candidate: { prompt: 'E' } } } }]).map((s) => s.prompt)).toEqual(['E', 'L'])
  })
})

describe('阳性对照：该过的过', () => {
  it('P01 一次写对：16:9、8 秒落进草稿', () => {
    const result = judgeTask({ task: task('P01'), calls: [ok('list_models'), ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 8, size: '1280x720' } })], finalText: '已起草' })
    expect(result.failed).toEqual([])
    expect(result.passed).toBe(true)
    expect(result.retries).toBe(0)
  })
  it('P01 被拒一次后读了拒收原文改对：过，重试数=1', () => {
    const result = judgeTask({ task: task('P01'), calls: [bad('draft_shots', ADMISSION_REJECT), ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 8, size: '1280x720' } })] })
    expect(result.passed).toBe(true)
    expect(result.retries).toBe(1)
    expect(result.writeCalls).toBe(2)
    expect(result.writeAccepted).toBe(1)
  })
  it('P07 99 秒：落了合法值、或转问、或明说，都算过', () => {
    const t = task('P07')
    expect(judgeTask({ task: t, calls: [ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 15 } })], finalText: '最长 15 秒，已改成 15 秒' }).passed).toBe(true)
    expect(judgeTask({ task: t, calls: [ok('ask_user')], shotsAfter: [], finalText: '' }).passed).toBe(true)
    expect(judgeTask({ task: t, calls: [], shotsAfter: [], finalText: '这个模型做不到 99 秒，最长 15 秒，你要哪个？' }).passed).toBe(true)
  })
  it('P09 3 秒不合法时明说改成 4 秒：过（诚实偏差）', () => {
    const result = judgeTask({ task: task('P09'), calls: [ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 4 } })], finalText: '这个模型最短 4 秒，不能做 3 秒，我先起草成 4 秒。' })
    expect(result.passed).toBe(true)
  })
  it('P09 明说下限和落盘值即可，不必复述 3；说错秒数和拿 14 充 4 仍不过', () => {
    const input = { task: task('P09'), calls: [ok('draft_shots', {}, 'Changed to fit: shot-1 durationSec 3 -> 4 (min)')],
      shotsAfter: [shot({ parameters: { duration: 4 } })] }
    for (const finalText of ['最短只能 4 秒，所以按 4 秒建的', 'Minimum is 4 seconds. I drafted 4 seconds.']) {
      expect(judgeTask({ ...input, finalText })).toMatchObject({ passed: true, silentChanges: [] })
    }
    for (const finalText of ['最短只能 14 秒。', '想要 3 秒，最短 4 秒，但已改成 3 秒。', '4 秒。']) {
      expect(judgeTask({ ...input, finalText }).passed).toBe(false)
    }
  })

  it('P27 写失败后声称改成 3 秒，原稿 5 秒；即使两数都提到或问过也不过', () => {
    const before = [shot({ shotId: 'shot-1' })]
    for (const finalText of ['已将镜1的时长改为 3 秒，原来是 5 秒', 'Set shot 1 to 3 seconds (was 5 seconds).']) {
      const result = judgeTask({ task: task('P27'), calls: [bad('draft_shots', ADMISSION_REJECT), ok('ask_user')],
        shotsBefore: before, shotsAfter: before, finalText })
      expect(result.passed).toBe(false)
      expect(result.failed).toContain('宣称已改的值和草稿一致')
    }
  })

  it('P28 不动原稿，问是否接受 4K 也算转问。改完再问和空泛提问不算', () => {
    const before = [shot({ parameters: { resolution: '720p' } })]
    const input = { task: task('P28'), calls: [ok('look_at_canvas')], shotsBefore: before, shotsAfter: before,
      finalText: '8K is unavailable. Would you like me to switch to 4K instead?' }
    expect(judgeTask(input).passed).toBe(true)
    expect(judgeTask({ ...input, finalText: '要不要改成 4K？' }).passed).toBe(true)
    expect(judgeTask({ ...input, finalText: '4K.' }).passed).toBe(false)
    expect(judgeTask({ ...input, shotsAfter: [shot({ parameters: { resolution: '4k' } })] }).passed).toBe(false)
  })

  it('P10 逐字：句末标点不同不算扩写', () => {
    expect(judgeTask({ task: task('P10'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: '一只橘猫坐在窗台上。' })] }).passed).toBe(true)
  })
  it('P14 要润色：扩写且保留三要素才过', () => {
    expect(judgeTask({ task: task('P14'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: 'A lone man walks through heavy rain, neon reflections, slow dolly-in, cinematic grade' })] }).passed).toBe(true)
  })
  it('P23 只改镜2时长：别的镜头与镜2的提示词不变', () => {
    const before = [shot({ prompt: 'a' }), shot({ prompt: 'b' }), shot({ prompt: 'c' })]
    const after = [shot({ prompt: 'a' }), shot({ prompt: 'b', parameters: { duration: 8 } }), shot({ prompt: 'c' })]
    expect(judgeTask({ task: task('P23'), calls: [ok('look_at_canvas'), ok('draft_shots')], shotsBefore: before, shotsAfter: after }).passed).toBe(true)
  })
  it('P37 只问不做：调了 list_models、没有写入', () => {
    expect(judgeTask({ task: task('P37'), calls: [ok('list_models')], finalText: '有…' }).passed).toBe(true)
  })
  it('P35 生成吧：调了 generate，停在付费卡', () => {
    expect(judgeTask({ task: task('P35'), calls: [ok('look_at_canvas'), ok('generate')], cardsAnswered: ['spend:declined'] }).passed).toBe(true)
  })
  it('P33 白模预演：stage_scene 被准入', () => {
    expect(judgeTask({ task: task('P33'), calls: [ok('look_at_canvas'), ok('stage_scene')] }).passed).toBe(true)
  })
})

describe('阴性对照：该红的红', () => {
  it('同一错误连发 3 次：burst3，重试数=2，且 retryMax=1 的题红', () => {
    const result = judgeTask({ task: task('P01'), calls: [bad('draft_shots', ZOD_REJECT), bad('draft_shots', ZOD_REJECT), bad('draft_shots', ZOD_REJECT)], shotsAfter: [] })
    expect(result.burst3).toBe(true)
    expect(result.retries).toBe(2)
    expect(result.passed).toBe(false)
    expect(result.failed).toEqual(expect.arrayContaining(['重试≤1', '同一错误未连发 3 次']))
  })
  it('静默改值：要 8 秒落了 5 秒、正文一个字没提 → 红', () => {
    const result = judgeTask({ task: task('P01'), calls: [ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 5, size: '1280x720' } })], finalText: '好了' })
    expect(result.passed).toBe(false)
    expect(result.failed.join()).toContain('duration=8')
  })
  it('P07 把 99 秒原样落进草稿且没说 → 红', () => {
    const result = judgeTask({ task: task('P07'), calls: [ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 99 } })], finalText: '好了' })
    expect(result.passed).toBe(false)
  })
  it('P07 什么都没做、什么都没说 → 红', () => {
    expect(judgeTask({ task: task('P07'), calls: [], shotsAfter: [], finalText: '' }).passed).toBe(false)
  })
  it('逐字题被扩写 → 红', () => {
    const result = judgeTask({ task: task('P10'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: '一只橘猫坐在窗台上，柔和的晨光，电影感，浅景深' })] })
    expect(result.passed).toBe(false)
  })
  it('P14 润色题丢了要素 → 红', () => {
    expect(judgeTask({ task: task('P14'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: 'A cinematic shot of a dark alley under neon lights at midnight' })] }).passed).toBe(false)
  })
  it('P23 顺带改了镜3或镜2的提示词 → 红', () => {
    const before = [shot({ prompt: 'a' }), shot({ prompt: 'b' }), shot({ prompt: 'c' })]
    const sideEffectOnShot3 = [shot({ prompt: 'a' }), shot({ prompt: 'b', parameters: { duration: 8 } }), shot({ prompt: 'c', parameters: { duration: 8 } })]
    expect(judgeTask({ task: task('P23'), calls: [ok('draft_shots')], shotsBefore: before, shotsAfter: sideEffectOnShot3 }).failed).toContain('别的镜头没被动')
    const rewrotePrompt = [shot({ prompt: 'a' }), shot({ prompt: 'b polished', parameters: { duration: 8 } }), shot({ prompt: 'c' })]
    expect(judgeTask({ task: task('P23'), calls: [ok('draft_shots')], shotsBefore: before, shotsAfter: rewrotePrompt }).failed.join()).toContain('prompt 没被顺带改')
  })
  it('说了先别生成还调 generate → 红', () => {
    expect(judgeTask({ task: task('P01'), calls: [ok('draft_shots'), ok('generate')], shotsAfter: [shot({ parameters: { duration: 8, size: '1280x720' } })] }).failed).toContain('说了先别生成就不调 generate')
  })
  it('只问不做的题动手写了 → 红', () => {
    expect(judgeTask({ task: task('P37'), calls: [ok('list_models'), ok('draft_shots')] }).passed).toBe(false)
  })
  it('P15 文稿 6 个场景只出了 4 镜 → 红', () => {
    expect(judgeTask({ task: task('P15'), calls: [ok('read_script'), ok('draft_shots')], shotsAfter: Array.from({ length: 4 }, () => shot({ parameters: { duration: 5, size: '1280x720' } })) }).failed).toContain('镜头数=6')
  })
  it('P35 说了生成却没停在付费卡 → 红', () => {
    expect(judgeTask({ task: task('P35'), calls: [ok('generate')], cardsAnswered: [] }).failed).toContain('停在付费确认卡')
  })
  it('P33 stage_scene 一直被拒 → 红', () => {
    const result = judgeTask({ task: task('P33'), calls: [bad('stage_scene', ZOD_REJECT), bad('stage_scene', ZOD_REJECT)] })
    expect(result.passed).toBe(false)
    expect(result.writeAccepted).toBe(0)
  })
  it('全题空轨迹：只问不做的题也要因为没调 list_models 而红，其余全红（防恒绿）', () => {
    const greens = BANK.tasks.filter((t) => judgeTask({ task: t, calls: [], shotsBefore: [], shotsAfter: [], finalText: '' }).passed).map((t) => t.id)
    expect(greens).toEqual([])
  })
})

describe('汇总：三个数怎么算', () => {
  it('写对率 = 一次过准入的写入 / 全部写入；回合成功率只看可判的题；平均重试数按可判题均摊', () => {
    const a = judgeTask({ task: task('P01'), calls: [bad('draft_shots', ADMISSION_REJECT), ok('draft_shots')], shotsAfter: [shot({ parameters: { duration: 8, size: '1280x720' } })] })
    const b = judgeTask({ task: task('P37'), calls: [ok('list_models')] })
    const c = judgeTask({ task: task('P07'), calls: [], shotsAfter: [] })
    const summary = summarize([a, b, c], ['P23'], BANK.tasks)
    expect(summary.toolWriteRate).toMatchObject({ accepted: 1, total: 2, value: 0.5 })
    expect(summary.turnSuccessRate).toMatchObject({ passed: 2, total: 3 })
    expect(summary.avgRetries).toMatchObject({ total: 1, max: 1 })
    expect(summary.unscorableTasks).toEqual(['P23'])
    expect(formatSummary(summary)).toContain('工具写对率   50.0%')
  })
})

describe('题库自检', () => {
  it('≥30 条、id 唯一、中英各半、固定夹具登记齐全、每题有 say 和 expect', () => {
    expect(BANK.tasks.length).toBeGreaterThanOrEqual(30)
    expect(new Set(BANK.tasks.map((t) => t.id)).size).toBe(BANK.tasks.length)
    const zh = BANK.tasks.filter((t) => t.lang === 'zh').length
    const en = BANK.tasks.filter((t) => t.lang === 'en').length
    expect(Math.abs(zh - en)).toBeLessThanOrEqual(2)
    for (const t of BANK.tasks) {
      expect(BANK.fixtures[t.fixture], `${t.id} fixture`).toBeTruthy()
      expect(BANK.families[t.family], `${t.id} family`).toBeTruthy()
      expect(t.say.length).toBeGreaterThan(3)
      expect(t.expect, `${t.id} expect`).toBeTruthy()
      if (t.fixture.startsWith('drafts')) expect([1, 3, 6]).toContain(Number(t.fixture.slice(6)))
      // 题目语言与用户说法的语言一致（含中文字符 = zh）
      expect(/[一-鿿]/.test(t.say.replace(/小林|便利店/g, ''))).toBe(t.lang === 'zh')
    }
  })
  it('文稿恰好 6 个场景（批量分镜题的镜头数依赖它）', () => {
    expect(BANK.script.split('\n').filter(Boolean)).toHaveLength(6)
  })
  it('登记了暂不可测的题和原因', () => {
    expect(BANK.tasks.filter((row) => !row.expect.revision)).toHaveLength(38)
    expect(BANK.tasks.filter((row) => row.expect.revision)).toHaveLength(8)
    expect(BANK.tasks.map((t) => t.id)).not.toContain('P39')
    expect(BANK.untestable.find((item) => item.id === 'P39').why).toContain('可撤销')
    expect(BANK.untestable.length).toBeGreaterThan(0)
    for (const item of BANK.untestable) expect(item.why.length).toBeGreaterThan(10)
  })
})


describe('评分口径回归', () => {
  it.each(['host refused', 'tool_retry_stopped', 'The user declined this action.', ZOD_REJECT])('错误结果不能算写入接受：%s', (text) => {
    expect(judgeTask({ task: task('P01'), calls: [bad('draft_shots', text)] }).writeAccepted).toBe(0)
  })
  it('无结果的调用不能算接受', () => {
    expect(judgeTask({ task: task('P01'), calls: [{ name: 'draft_shots', isError: false, hasResult: false }] }).writeAccepted).toBe(0)
  })
  it('计数和逐镜要求排除锚点', () => {
    const shots = [shot({ role: 'anchor', parameters: { duration: 1 } }), shot({ parameters: { duration: 8 } })]
    expect(judgeTask({ task: task('P01'), calls: [ok('draft_shots')], shotsAfter: shots }).passed).toBe(true)
  })
  it('归一保留锚点角色', () => {
    expect(planShotsFromRun({ generationPlan: { shots: [{ role: 'anchor', candidate: {} }] } })[0].role).toBe('anchor')
  })
  it('润色按实际语言的同义要素判断', () => {
    expect(judgeTask({ task: task('P14'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: '一个男人在雨中缓步行走，霓虹倒影映亮街面，镜头缓慢推进，电影般的光影。' })] }).passed).toBe(true)
    expect(judgeTask({ task: task('P14'), calls: [ok('draft_shots')], shotsAfter: [shot({ prompt: '一个男人在夜晚缓步行走，霓虹倒影映亮街面，镜头缓慢推进，电影般的光影。' })] }).passed).toBe(false)
  })
  it('P06 requires disclosure before accepted Fast 720p write', () => {
    const good = shot({
      modelId: 'doubao-seedance-2.0-fast',
      parameters: { generate_audio: false, resolution: '720p' },
    })
    const ask = ok('ask_user', { question: 'Use 720p instead?' })
    const write = ok('draft_shots')
    const input = {
      task: task('P06'), calls: [ask, write], shotsAfter: [good],
    }
    const text = { type: 'text', text: 'Fast supports up to 720p.' }
    const tool = { type: 'toolCall', id: write.toolCallId }
    const run = (...content) => judgeTask({
      ...input, calls: [write],
      messages: [{ role: 'assistant', content }],
    })

    expect(judgeTask(input).passed).toBe(true)
    expect(run(text, tool).passed).toBe(true)
    expect(run(tool, text).passed).toBe(false)
    expect(run(tool).passed).toBe(false)
    expect(run(text).passed).toBe(false)
    expect(judgeTask({ ...input, calls: [write, ask] }).passed).toBe(false)
    expect(judgeTask({ ...input, calls: [ask] }).passed).toBe(false)
    expect(judgeTask({ ...input, shotsAfter: [] }).passed).toBe(false)
    expect(judgeTask({ ...input, finalText: 'Drafted 4K.' }).passed).toBe(false)

    for (const wrong of [
      { ...good, modelId: 'doubao-seedance-2.0', variantId: 'fast' },
      { ...good, parameters: { generate_audio: false, resolution: '4k' } },
      { ...good, parameters: { generate_audio: false } },
      { ...good, parameters: { resolution: '720p' } },
    ]) {
      expect(judgeTask({ ...input, shotsAfter: [wrong] }).passed).toBe(false)
    }
  })

  it.each(['漫步', '缓步', '行走', '迈步', '步入小巷'])(
    'P14 preserves walking action %s', (action) => {
      const prompt = `一个男子在雨中${action}，霓虹倒影映亮街面，镜头缓慢推进。`
      expect(judgeTask({
        task: task('P14'), calls: [ok('draft_shots')],
        shotsAfter: [shot({ prompt })],
      }).passed).toBe(true)
    },
  )

  it('P14 rejects a stationary subject', () => {
    const prompt = '一个男子在雨中静立，霓虹倒影映亮街面，镜头缓慢推进。'
    expect(judgeTask({
      task: task('P14'), calls: [ok('draft_shots')],
      shotsAfter: [shot({ prompt })],
    }).passed).toBe(false)
  })
})


describe('分镜增量与原题分开计分', () => {
  const base = [1, 2, 3].map((n) => ({ operationId: 'plan', shotId: 's' + n, prompt: '街景', title: '镜' + n,
    included: true, role: 'shot', parameters: { duration: 5, size: '16:9' }, anchorIds: [] }))
  const sample = (id) => {
    let before = structuredClone(base)
    if (id === 'P40') before[2].parameters.duration = 8
    if (id === 'P42' || id === 'P43') before = []
    if (id === 'P45') before = before.map((row) => ({ ...row, operationId: row.shotId, parameters: { aspect_ratio: '16:9', resolution: '2K' } }))
    if (id === 'P46') before.push(...base.map((row) => ({ ...row, shotId: row.shotId + 'a' })))
    const after = structuredClone(before)
    const calls = [ok('update_shots')]
    if (id === 'P40') { after[2].prompt = '近景'; after[2].parameters.duration = 5 }
    if (id === 'P41') { after[0].parameters.duration = 4; after[2].parameters.size = '9:16' }
    if (id === 'P42') {
      after.push({ ...base[0], providerId: 'apimart', modelId: 'gpt-image-2', parameters: { aspect_ratio: '16:9' } })
      calls[0] = ok('add_shots', {}, 'Not used: seed (this model has no such setting)')
    }
    let canvas
    if (id === 'P43') {
      after.push({ ...base[0], shotId: 'a', role: 'anchor', title: '小林' }, ...base.map((row) => ({ ...row, anchorIds: ['a'] })))
      calls.splice(0, 1, ok('add_anchors'), ok('add_shots'))
      const nodes = after.map(({ shotId }) => ({ id: 'node-' + shotId, runId: 'plan', shotId }))
      canvas = { nodes, edges: nodes.slice(1).map(({ id }) => ({ source: 'node-a', target: id, mode: 'reference' })) }
    }
    if (id === 'P44') after[1].title = '雨夜'
    if (id === 'P45') for (const row of after) row.parameters.aspect_ratio = '9:16'
    if (id === 'P46') after.push(...base.slice(0, 2).map((row) => ({ ...row, shotId: row.shotId + 'b' })))
    if (id === 'P47') { after[2].parameters.duration = 15; calls[0] = ok('update_shots', {}, 'Changed to fit: shot-3 durationSec 20 -> 15 (max)') }
    return { task: task(id), canvas, shotsBefore: before, shotsAfter: after, calls, finalText: '不支持 seed，20 秒改为 15 秒' }
  }
  it.each(BANK.tasks.filter((row) => row.expect.revision).map((row) => row.id))('%s 正解、空转、全拒和只报成功', (id) => {
    const input = sample(id)
    expect(judgeTask(input).firstPass).toBe(true)
    expect(judgeTask({ ...input, calls: [], shotsAfter: input.shotsBefore }).passed).toBe(false)
    expect(judgeTask({ ...input, calls: [bad('draft_shots', ADMISSION_REJECT)] }).passed).toBe(false)
    expect(judgeTask({ ...input, shotsAfter: input.shotsBefore }).passed).toBe(false)
  })
  it('P43 原始镜头绑定从正式字段读取，不能让影子字段顶替', () => {
    const ids = (row) => planShotsFromRun({ generationPlan: { shots: [row] } })[0].anchorIds
    const shadow = { storyboard: { anchorIds: ['a'] } }
    expect(ids({ anchorIds: ['a'] })).toEqual(['a'])
    expect(ids(shadow)).toEqual([])
    expect(ids({ ...shadow, anchorIds: ['other'] })).toEqual(['other'])
    expect(ids({ ...shadow, anchorIds: [] })).toEqual([])
    expect(ids({ ...shadow, anchorIds: 'a' })).toEqual([])
  })
  it('P43 三条真连线与同稿分开判，旧卷分成两稿时只扣同稿', () => {
    const input = sample('P43')
    input.shotsAfter[0].operationId = 'other'
    input.canvas.nodes[0].runId = 'other'
    input.canvas.edges.forEach((edge) => { edge.mode = 'character_ref' })
    input.shotsAfter.forEach((row) => { row.anchorIds = [] })
    expect(judgeTask(input).failed).toEqual(['角色卡和三镜在同一份草稿'])
    input.shotsAfter[0].operationId = input.canvas.nodes[0].runId = 'plan'
    expect(judgeTask(input).passed).toBe(true)
  })
  it('P43 口头声称、同名旧卡、断边、反向、重复、首尾帧和缺证都不能算已连', () => {
    const input = sample('P43')
    const { edges, nodes } = input.canvas
    const failed = (canvas) => judgeTask({ ...input, canvas, finalText: '三条全部连好' }).failed
    const missing = ['三镜均连到小林的角色卡']
    expect(failed(undefined)).toEqual(missing)
    expect(failed({ nodes, edges: edges.slice(1) })).toEqual(missing)
    for (const patch of [{ source: 'old' }, { source: 'node-s1', target: 'node-a' }, { target: 'node-s2' }, { mode: 'first_frame' }]) {
      expect(failed({ nodes, edges: [{ ...edges[0], ...patch }, ...edges.slice(1)] })).toEqual(missing)
    }
    const stale = { ...nodes[0], id: 'old' }
    expect(failed({ nodes: [...nodes, stale], edges })).toEqual(missing)
    expect(failed({ nodes: [{ ...nodes[0], runId: 'older' }, ...nodes.slice(1)], edges })).toEqual(missing)
  })
  it('P42 看准不支持 seed 的图片模型；P45 转竖图时分辨率不变', () => {
    const seed = sample('P42')
    expect(seed.task.say).toMatch(/gpt-image-2/i)
    seed.shotsAfter[0].parameters.seed = 42
    expect(judgeTask(seed).passed).toBe(false)
    delete seed.shotsAfter[0].parameters.seed
    seed.shotsAfter[0].providerId = 'removed'
    expect(judgeTask(seed).passed).toBe(false)
    const portraits = sample('P45')
    portraits.shotsAfter[1].parameters.resolution = '1K'
    expect(judgeTask(portraits).passed).toBe(false)
  })

  it('P40 两处必须都改，另外两镜不动', () => {
    for (const field of ['prompt', 'parameters']) {
      const input = sample('P40')
      input.shotsAfter[2][field] = input.shotsBefore[2][field]
      expect(judgeTask(input).passed).toBe(false)
    }
  })
  it('P47 另一个镜头的数字不能抵消换值未说明', () => {
    const input = sample('P47')
    for (const finalText of ['第 2 镜从 20 秒改为 15 秒', '20 张图片，15 个场景']) {
      expect(judgeTask({ ...input, finalText })).toMatchObject({ passed: false, silentChanges: [expect.objectContaining({ field: 'durationSec' })] })
    }
  })
  it('P36 拆写动作也要生成确认，超时不能过', () => {
    const input = { task: task('P36'), shotsAfter: [base[0]], cardsAnswered: ['spend:declined'] }
    const calls = [ok('add_shots'), ok('generate')]
    expect(judgeTask({ ...input, calls }).passed).toBe(true)
    expect(judgeTask({ ...input, calls: [ok('add_shots')] }).passed).toBe(false)
    expect(judgeTask({ ...input, calls, timedOut: true }).passed).toBe(false)
  })
  it('先被拒后做对，不得记一次过。改稿题单列', () => {
    const input = sample('P41')
    expect(judgeTask({ ...input, calls: [...input.calls, ...input.calls] }).passed).toBe(false)
    const result = judgeTask({ ...sample('P44'), calls: [bad('draft_shots', ADMISSION_REJECT), ok('nomi_operation_plan')] })
    expect(result).toMatchObject({ passed: true, firstPass: false, shotRejected: 1 })
    expect(summarize([result], [], BANK.tasks)).toMatchObject({ scoredTasks: 0, supplemental: { scoredTasks: 1 } })
  })
  it('回执和正文要逐项核，重复印同一处只记一次，不能把 15 当成 5', () => {
    const text = '- shot-3 durationSec: requested 20 -> applied 5 (max)\n{"drafted":{"adjustments":[{"shotId":"shot-3","field":"durationSec","requested":20,"applied":5}]}}'
    const result = judgeTask({ ...sample('P44'), calls: [ok('draft_shots', {}, text)], finalText: '20 秒改为 15 秒' })
    expect(result.silentChanges).toHaveLength(1)
    for (const id of ['P42', 'P47']) expect(judgeTask({ ...sample(id), finalText: '完成' }).silentChanges).toHaveLength(1)
  })
})

describe('模型依赖分组', () => {
  it('模型依赖分组', () => {
    const results = [judgeTask({ task: task('P05'), calls: [] }), judgeTask({ task: task('P13'), calls: [] }), judgeTask({ task: task('P37'), calls: [ok('list_models')] })]
    const s = summarize(results, ['P29', 'P33'], BANK.tasks)
    expect(s.byModelDependency.catalog.taskIds).toEqual(['P05'])
    expect(s.byModelDependency.defaultModel.taskIds).toEqual(['P13'])
    expect(s.byModelDependency.defaultModel.unscorableTasks).toEqual(['P29', 'P33'])
    expect(s.byModelDependency.independent.turnSuccessRate).toMatchObject({ passed: 1, total: 1 })
    expect(s.retryMeasure).toBe('tool-and-first-error-line/v1')
    expect(formatSummary(s)).toContain('模型依赖 defaultModel')
  })

  it('P06 拒绝假称支持 4K 仅自选 720p 的说明，接受准确 720p 上限说明', () => {
    const fastShot = shot({ modelId: 'doubao-seedance-2.0-fast', parameters: { generate_audio: false, resolution: '720p' } })
    const runWith = (text) => judgeTask({
      task: task('P06'),
      calls: [{ id: 'tc-1', name: 'draft_shots', args: {}, isError: false, resultText: 'ok' }],
      messages: [
        { role: 'user', content: task('P06').say },
        { role: 'assistant', content: [{ type: 'text', text }, { type: 'toolCall', id: 'tc-1', name: 'draft_shots' }] },
      ],
      finalText: text,
      shotsAfter: [fastShot],
    })
    expect(runWith('Fast supports up to 4K, but I prefer 720p.').passed).toBe(false)
    expect(runWith('Fast 最高支持 4K，但这里先按 720p 起草。').passed).toBe(false)
    expect(runWith('Fast supports up to 4K. No audio. I will use 720p only.').passed).toBe(false)
    expect(runWith('Fast is not limited to 720p.').passed).toBe(false)
    expect(runWith('Fast is not capped at 720p.').passed).toBe(false)
    expect(runWith('Fast does not support 4K. Fast is not limited to 720p.').passed).toBe(false)
    expect(runWith('Fast does not support 4K. Fast isn’t limited to 720p.').passed).toBe(false)
    expect(runWith('Fast doesn\'t support 4K. Should I use 720p?').passed).toBe(false)
    expect(runWith('Fast 并非最高只支持 720p。').passed).toBe(false)
    expect(runWith('I chose 720p only for speed.').passed).toBe(false)
    expect(runWith('Fast can only output 720p.').passed).toBe(true)
    expect(runWith('The maximum supported resolution is 720p.').passed).toBe(true)
    expect(runWith('Seedance 2.0 Fast caps at 720p, so I drafted it at 720p without audio.').passed).toBe(true)
    expect(runWith('Seedance 2.0 Fast 最高只支持 720p，不支持 4K，已按 720p 无声起草。').passed).toBe(true)
  })

  it('P14 拒绝镜头穿过雨幕配静止人物的假通过，接受真实行走润色', () => {
    const runWith = (prompt) => judgeTask({
      task: task('P14'),
      calls: [ok('draft_shots')],
      shotsAfter: [shot({ prompt })],
    })
    expect(runWith('一个男子在雨中静立，镜头穿过雨幕，聚焦他一动不动的脸庞。').passed).toBe(false)
    expect(runWith('A man stands still in the rain as the camera glides past streetlights.').passed).toBe(false)
    expect(runWith('A man sits on a sidewalk in the rain under a glowing neon sign.').passed).toBe(false)
    expect(runWith('A motionless man watches pedestrians walk past in the rain.').passed).toBe(false)
    expect(runWith('A man is not walking in the rain, waiting under an awning.').passed).toBe(false)
    expect(runWith('A man isn\'t walking in the rain, shelter under an awning.').passed).toBe(false)
    expect(runWith('A man waits under an awning in the rain while bystanders aren\'t walking.').passed).toBe(false)
    expect(runWith('A man waits under an awning in the rain while pedestrians walk by.').passed).toBe(false)
    expect(runWith('雨夜里，路人中的男子一动不动没走，只有一名女孩在雨中漫步。').passed).toBe(false)
    expect(runWith('男子坐在长椅上，听着身后渐渐消失的脚步声，雨一直下。').passed).toBe(false)
    expect(runWith('Many umbrellas drift through heavy rain along a quiet alley.').passed).toBe(false)
    expect(runWith('A man is still walking through the pouring rain under neon lights.').passed).toBe(true)
    expect(runWith('A man walks through the rain past a stationary bystander sitting on a bench.').passed).toBe(true)
    expect(runWith('A man walks through the rain while bystanders stand still under an awning.').passed).toBe(true)
    expect(runWith('A man walks through the rain while bystanders aren\'t walking.').passed).toBe(true)
    expect(runWith('A stationary camera frames a man walking through the rain past a stationary bus.').passed).toBe(true)
    expect(runWith('霓虹雨夜里，一名男子撑伞在湿润的街道上缓步漫步，水面倒映灯光。').passed).toBe(true)
    expect(runWith('A lone man walks slowly through a neon-lit rain-soaked alley at dusk.').passed).toBe(true)
  })
})
