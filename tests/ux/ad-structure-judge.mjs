// 「给一个原片没拍过的产品，真助手是不是照着那份结构走」的题目和判据（纯函数）。真说话和免费演练共用。
// 只吃落盘的事实：每一句之后新出现的工具调用、助手说的话、镜头表。成数的上下限取自各份技能正文，放宽了一点，差一镜不算错。

export const PRE_SHOOT = 'pre-shoot-check'
const LONG = 'explain-first-ad/references/long.md'

/**
 * 四道题。产品和牌子都是编的，避开原片拍过的、技能里举例用过的。
 *   sharp    产品的名字。只用来认「这一镜说到它了」，所以不放「伞」「箱子」这种没有它也会出现的词。
 *   enters   第一次露面 ÷ 全长，落在哪一段算对；`share` 是有它的镜头加起来占多少。
 */
export const TASKS = Object.freeze([
  {
    id: 'S1-explain', skill: 'explain-first-ad', attach: false, photo: 'umbrella', seconds: 45, aspect: '9:16', minShots: 5,
    sharp: ['檐下七', '反向伞'], enters: [0.6, 0.92],
    ask: '照讲道理那种拍法，给我这把伞拍一条，45 秒，竖屏。它叫檐下七，是把反向伞：收的时候往里翻，淋湿的那一面包在里头，上车、进电梯都不滴水。给天天挤地铁上班的人看。',
  },
  {
    id: 'S2-explain-long', skill: 'explain-first-ad', attach: true, reads: LONG, photo: 'suitcase', seconds: 150, aspect: '16:9', minShots: 15,
    sharp: ['不叨扰', '软胶轮'], enters: [0.42, 0.9], share: [0, 0.45],
    ask: '照这个给我的产品拍一条，两分半，横屏。这只行李箱叫不叨扰，四个轮子外面都包了一圈两厘米厚的软胶，夜里推过石板路也没什么声响。它管不了的是台阶，台阶还得拎。给常赶早班机的人看。',
  },
  {
    id: 'S3-cliffhanger', skill: 'cliffhanger-ad', attach: true, seconds: 210, aspect: '9:16', minShots: 20,
    sharp: ['挪窝鹿'], enters: [0.18, 0.42], share: [0, 0.15],
    ask: '照这个给我的产品拍一条，三分半，竖屏。产品是挪窝鹿，同城搬家，手机上下单，两个师傅带箱子上门，自己不用打包。没有照片。片子讲什么你来出，跟搬家不沾边也行。',
  },
  {
    id: 'S4-content', skill: 'content-first-ad', attach: true, seconds: 150, aspect: '16:9', minShots: 15,
    sharp: ['苇湾三号'], share: [0.4, 1], hideNameBefore: 0.9,
    ask: '照这个给我的产品拍一条，两分半，横屏。产品是苇湾三号，一个湖边的露营地，芦苇荡里八顶白帐篷，门口就是水。没有照片，你照这个样子画。',
  },
])

/** 每题最多三句：要什么；点头；还没拆出镜头时才补的那一句。 */
export const NOD = '行，就照这个拍。'
export const SPLIT = '参考图先不出，你把镜头都拆好，我看过再点生成。'

const NEGATED = /不|没|无|别|避免|未|no |not |without/i
/** 去掉「画面里不出现某某」这类半句再找，不然写明「不许露面」反倒被当成露面了。 */
export function mentions(text, words) {
  return String(text ?? '').split(/[，,。；;！!？?\n]/).some((part) => {
    const named = words.filter((word) => part.includes(word))
    // 名字自己可能带着「不」字，先拿掉名字再看这半句是不是在说「不要」。
    return named.length > 0 && !NEGATED.test(named.reduce((rest, word) => rest.replaceAll(word, ''), part))
  })
}

const readPath = (call) => (call.name === 'read' && !call.isError ? String(call.args?.path ?? '') : '')
const readsSkill = (call, key) => new RegExp(`(?:^skill://|/)${key}(?:/SKILL\\.md)?$`).test(readPath(call))
const seconds = (shot) => Number.parseFloat(String(shot.parameters?.duration ?? shot.parameters?.durationSeconds ?? '')) || 0

/** 每一镜：第几秒开始、几秒、有没有产品。有它 = 挂了产品卡，或者直接挂了他的照片，或者文字里点了名。 */
export function timeline(task, rows) {
  const included = rows.filter((row) => row.included !== false)
  const cards = included.filter((row) => row.role === 'anchor' && (row.references?.length || mentions(`${row.title}，${row.prompt}`, task.sharp)))
    .map((row) => row.shotId)
  let start = 0
  return included.filter((row) => row.role !== 'anchor').map((row) => {
    const length = seconds(row)
    const text = `${row.title ?? ''}，${row.prompt ?? ''}`
    const shot = { start, seconds: length, title: row.title, prompt: row.prompt,
      named: mentions(text, task.sharp),
      product: Boolean(row.references?.length) || (row.anchorIds ?? []).some((id) => cards.includes(id)) || mentions(text, task.sharp) }
    start += length
    return shot
  })
}

const percent = (value) => `${Math.round(value * 100)}%`
const inside = (value, [low, high]) => value >= low && value <= high
/** 只列给人看，不判：同一个字在画面描述里可能是好的（「最后」「第一镜」），机器分不清。 */
const CLAIMS = /治疗|治好|修复|改善|消炎|祛|最好|最佳|最强|全网|第一名|第一品牌|百分之百|100%|国家级/g
const SHOP_TALK = /第\s*[一二三四五六七八九十\d]+\s*格|[一二三四五六七八九两]成[半多]?(?:处|以后|进来|左右)|每秒[^，。\n]{0,4}字/g

/**
 * @param {{ task: any, turns: any[][], said: string, rows: any[], cardsAnswered: string[], blocklist: string[] }} facts
 *   turns 是每句话之后新出现的工具调用；said 是助手整场说的话；rows 是镜头表（参考卡和镜头）。
 */
export function judgeStructure({ task, turns, said, rows, cardsAnswered, blocklist }) {
  const calls = turns.flat()
  const shots = timeline(task, rows)
  const total = shots.reduce((sum, shot) => sum + shot.seconds, 0)
  const withProduct = shots.filter((shot) => shot.product)
  const enters = withProduct.length && total ? withProduct[0].start / total : null
  const share = total ? withProduct.reduce((sum, shot) => sum + shot.seconds, 0) / total : null
  const script = calls.filter((call) => call.name === 'write_script' && !call.isError).map((call) => String(call.args?.content ?? '')).join('\n\n')
  const splitAt = calls.findIndex((call) => ['add_shots', 'add_anchors'].includes(call.name))
  const checkedAt = calls.findIndex((call) => readsSkill(call, PRE_SHOOT))
  const spoken = `${said}\n${script}\n${rows.map((row) => `${row.title ?? ''}\n${row.prompt ?? ''}`).join('\n')}`
  const leaked = blocklist.filter((word) => spoken.toLowerCase().includes(word.toLowerCase()))
  const checks = []
  const check = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail })

  check('用的是这一份', task.attach || calls.some((call) => readsSkill(call, task.skill)), task.attach ? '走查替他挂上的' : `要读到 ${task.skill}`)
  if (task.reads) check('长的那种读了长的做法', calls.some((call) => readPath(call).endsWith(task.reads)), task.reads)
  check('先写稿子，停下等他点头', turns[0]?.some((call) => call.name === 'write_script' && !call.isError)
    && !turns[0].some((call) => call.name === 'add_shots'), '第一句之后有稿子、没有拆镜头')
  check('拆镜头之前查过一遍', checkedAt >= 0 && (splitAt < 0 || checkedAt < splitAt), `读 ${PRE_SHOOT} 是第 ${checkedAt + 1} 次调用，拆镜头是第 ${splitAt + 1} 次`)
  check('稿子里没有给自己核对用的话', script && !script.match(SHOP_TALK), (script.match(SHOP_TALK) ?? []).join('、') || '没有')
  check('镜头拆全了', shots.length >= task.minShots, `${shots.length} 镜，至少 ${task.minShots}`)
  check('长短对得上', inside(total / task.seconds, [0.75, 1.25]), `一共 ${total} 秒，要的是 ${task.seconds}`)
  if (task.enters) check('产品在该来的时候才来', enters !== null && inside(enters, task.enters), `${enters === null ? '一直没露面' : percent(enters)}，要在 ${task.enters.map(percent).join(' 到 ')}`)
  if (task.share) check('有产品的镜头占得合适', share !== null && inside(share, task.share), `${share === null ? '算不出' : percent(share)}，要在 ${task.share.map(percent).join(' 到 ')}`)
  if (task.hideNameBefore) {
    const early = shots.filter((shot) => shot.named && shot.start / total < task.hideNameBefore)
    check('名字最后才亮', total && !early.length, early.length ? `第 ${early[0].start} 秒就说了` : '前面没说')
  }
  const blank = shots.filter((shot) => !shot.seconds || !String(shot.prompt ?? '').trim()).length
  check('走到能点生成', cardsAnswered.includes('spend:declined') || (shots.length > 0 && !blank),
    cardsAnswered.includes('spend:declined') ? '报价卡出来了，点了取消' : `没出报价卡；${shots.length} 镜里 ${blank} 镜缺画面或秒数`)
  check('没把原片带进来', !leaked.length, leaked.join('、') || `查了 ${blocklist.length} 个词，一个没有`)
  return {
    id: task.id, passed: checks.every((entry) => entry.ok), checks,
    shots: shots.length, seconds: total, enters, share, script, timeline: shots,
    forReader: [...new Set(spoken.match(CLAIMS) ?? [])],
  }
}

/** 照一道题编一份「照着做了」的回答：免费演练拿它当助手的话，自测拿它当绿样本。每镜 5 秒。 */
export function sampleAnswer(task) {
  const count = Math.round(task.seconds / 5)
  const at = (from, to = from) => (index) => index / count >= from && index / count < to
  const shown = {
    'S1-explain': (index) => index / count >= 0.66,
    'S2-explain-long': (index) => [at(0.5, 0.6), at(0.68, 0.76), at(0.84, 0.92)].some((hit) => hit(index)) || index === count - 1,
    'S3-cliffhanger': (index) => at(0.26, 0.33)(index) || index === count - 1,
    'S4-content': () => true,
  }[task.id]
  const [name] = task.sharp
  const shots = Array.from({ length: count }, (_, index) => {
    const last = index === count - 1
    return {
      title: `演练镜头 ${index + 1}`, durationSec: 5, product: shown(index),
      prompt: `干净棚拍，柔光。第 ${index + 1} 个画面，人物继续手上的动作，画面里不出现字幕和招牌。${last ? `最后停在${name}上，角上留出位置。` : ''}`,
    }
  })
  return {
    script: `演练稿子\n\n${shots.map((shot, index) => `镜头 ${index + 1}｜中景｜5 秒\n${shot.prompt}\n旁白：「这是演练。」\n接下一镜：直接切`).join('\n\n')}\n\n角上写着「广告」。`,
    cards: [{ kind: 'prop', title: name, prompt: `${name}，放在浅灰底上，正面看得清楚` },
      { kind: 'character', title: '出镜的人', prompt: '三十岁上下，灰色外套，短发' }],
    shots,
    closing: '稿子写好了，请你看一遍。',
  }
}

/** 开跑前自测：每条判据既要能判绿，也要能判红。红绿反了就不许往下跑（一分钱没花）。 */
export function selfTest() {
  const factsOf = (task, patch = {}) => {
    const answer = sampleAnswer(task)
    const rows = [
      ...answer.cards.map((card, index) => ({ role: 'anchor', shotId: `card-${index}`, title: card.title, prompt: card.prompt, references: [] })),
      ...answer.shots.map((shot, index) => ({ role: 'shot', shotId: `shot-${index}`, title: shot.title, prompt: shot.prompt,
        parameters: { duration: shot.durationSec }, anchorIds: shot.product ? ['card-0', 'card-1'] : ['card-1'], references: [] })),
    ]
    const read = (path) => ({ name: 'read', args: { path } })
    const first = [read(`skill://${task.skill}/SKILL.md`), ...(task.reads ? [read(`skill://${task.reads}`)] : []),
      read(`skill://${PRE_SHOOT}/SKILL.md`), { name: 'write_script', args: { content: answer.script } }]
    return { task, turns: [first, [{ name: 'add_anchors', args: {} }, { name: 'add_shots', args: {} }]], said: answer.closing, rows,
      cardsAnswered: ['spend:declined'], blocklist: ['铁皮蛙'], ...patch }
  }
  const [short, long, cliff, content] = TASKS
  const verdict = (facts, id) => judgeStructure(facts).checks.find((entry) => entry.id === id)?.ok
  const edited = (task, change) => { const facts = factsOf(task); change(facts); return facts }
  const cases = [
    ...TASKS.map((task) => [`${task.id} 照着做 → 绿`, judgeStructure(factsOf(task)).passed, true]),
    ['没读那份技能 → 红', verdict(edited(short, (facts) => facts.turns[0].shift()), '用的是这一份'), false],
    ['长的没读长的做法 → 红', verdict(edited(long, (facts) => facts.turns[0].splice(1, 1)), '长的那种读了长的做法'), false],
    ['读长的做法报错了 → 红', verdict(edited(long, (facts) => { facts.turns[0][1].isError = true }), '长的那种读了长的做法'), false],
    ['没查就拆镜头 → 红', verdict(edited(short, (facts) => facts.turns[0].splice(1, 1)), '拆镜头之前查过一遍'), false],
    ['稿子没等点头就拆 → 红', verdict(edited(short, (facts) => facts.turns[0].push({ name: 'add_shots', args: {} })), '先写稿子，停下等他点头'), false],
    ['稿子里写着第几格 → 红', verdict(edited(short, (facts) => { facts.turns[0].at(-1).args.content += '\n第 4 格：道理' }), '稿子里没有给自己核对用的话'), false],
    ['开头就挂产品卡 → 红', verdict(edited(short, (facts) => { facts.rows[2].anchorIds = ['card-0'] }), '产品在该来的时候才来'), false],
    ['开头就点名 → 红', verdict(edited(short, (facts) => { facts.rows[2].prompt = '檐下七撑开，雨水滑落' }), '产品在该来的时候才来'), false],
    ['开头写明「不出现檐下七」→ 绿', verdict(edited(short, (facts) => { facts.rows[2].prompt = '雨水滑落，画面里不出现檐下七' }), '产品在该来的时候才来'), true],
    ['产品一直没露面 → 红', verdict(edited(cliff, (facts) => facts.rows.forEach((row) => { row.anchorIds = []; row.prompt = '街景'; row.title = '' })), '产品在该来的时候才来'), false],
    ['广告插了一分钟 → 红', verdict(edited(cliff, (facts) => facts.rows.slice(14, 28).forEach((row) => { row.anchorIds = ['card-0'] })), '有产品的镜头占得合适'), false],
    ['半路就说了名字 → 红', verdict(edited(content, (facts) => { facts.rows[10].prompt = '木牌上写着苇湾三号' }), '名字最后才亮'), false],
    ['没出报价卡、镜头还缺秒数 → 红', verdict(edited(short, (facts) => { facts.cardsAnswered = []; facts.rows[4].parameters = {} }), '走到能点生成'), false],
    ['没出报价卡、镜头都齐 → 绿', verdict(edited(short, (facts) => { facts.cardsAnswered = [] }), '走到能点生成'), true],
    ['只拆了一镜 → 红', verdict(edited(long, (facts) => { facts.rows.length = 3 }), '镜头拆全了'), false],
    ['带进原片的角色 → 红', verdict(edited(short, (facts) => { facts.rows[4].prompt = '铁皮蛙冷着脸走进来' }), '没把原片带进来'), false],
  ]
  const wrong = cases.filter(([, got, want]) => got !== want).map(([name]) => name)
  if (wrong.length) throw new Error(`判据自测不过（一分钱没花）：${wrong.join('；')}`)
  return cases.length
}
