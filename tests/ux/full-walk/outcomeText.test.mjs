// 「查结果」第 1 道的判据：先证明会红（每一类违例各一条真实形状），再证明不误报（整本中英词典 + 常见正常句子）。
import { describe, expect, it } from 'vitest'

import { leaksInternals } from '../../../src/workbench/ai/resident/residentToolText'
import { activeDebt, CHARGE_RISK_DISCLOSURE_KEYS, compileExemptions, findLeaks, LOCAL_ONLY_NO_COST_KEYS, NON_MONEY_KEYS, NOT_MONEY, PRICE_WORDING } from './outcomeText.mjs'
import { loadDictionaries } from './invariants.mjs'

const kinds = (text) => findLeaks(text).map((leak) => leak.kind)

describe('会红：每一类违例', () => {
  it('服务商原始 JSON', () => {
    expect(kinds('生成失败：{"message":"bad request","code":400}')).toContain('raw-json')
    expect(kinds('Error: "code": 1113')).toContain('raw-json')
    expect(kinds('provider said invalid_request_error')).toContain('raw-json')
  })
  it('内部 id（完整 UUID、8 位十六进制短前缀与带序号节点 id，两条消费者同源命中且不误伤正常词）', () => {
    expect(kinds('模型 apimart/gpt-image-2 不可用')).toContain('internal-id')
    expect(kinds('候选 cand-op-12ab 已过期')).toContain('internal-id')
    expect(kinds('事务 gen-v2-9f3 失败')).toContain('internal-id')
    expect(kinds('op-123e4567-e89b-12d3-a456-426614174000')).toContain('internal-id')
    expect(kinds('[nomi-classified:rate-limit] 请稍后')).toContain('internal-id')
    const uuid = '4f2a9c1e-7b3d-4e8a-9c21-0d5e6f7a8b9c'
    for (const id of [
      'op-36e1f91e', 'shot-4f2a9c1e', 'node-4f2a9c1e', 'node-4f2a9c1e-1',
      uuid, `op-${uuid}`, `shot-${uuid}`, `node-${uuid}`,
    ]) {
      const sentence = `4镜图片分镜草稿已建好（${id}）`
      expect(leaksInternals(sentence), id).toBe(true)
      expect(findLeaks(sentence), id).toEqual([{ kind: 'internal-id', match: id }])
    }
    expect(leaksInternals('See draft op-36e1f91e.')).toBe(true)
    expect(findLeaks('See draft op-36e1f91e.')).toEqual([{ kind: 'internal-id', match: 'op-36e1f91e' }])
    for (const safe of [
      'op-1234567', 'shot-123456789', 'node-1234567z', 'stop-12345678', 'op-12345678-abcd',
      'shot-1', 'shot-reverse', 'node-editor',
      'shot-20261229.mov', 'shot-20261229', 'shot-deadbeef.mov', 'node-1234abcd.mp4',
    ]) {
      expect(leaksInternals(safe), safe).toBe(false)
      expect(findLeaks(safe), safe).toEqual([])
    }
  })
  it('价格 / 预算字样（中英）', () => {
    expect(kinds('价格未知 · 以供应商账单为准')).toContain('price-wording')
    expect(kinds('预算已用完，提额续拍')).toContain('price-wording')
    expect(kinds('Price unknown · billed by provider')).toContain('price-wording')
    expect(kinds('Budget ran out. Raise budget to continue')).toContain('price-wording')
    // 失败标题后面的「未计费 / Not charged」角标已删（现在都走中转站，扣没扣钱我们不知道）；词表防它回来。
    expect(kinds('请求被拦下 · 未计费')).toContain('price-wording')
    expect(kinds('Request blocked · Not charged')).toContain('price-wording')
  })
})

describe('词表对着真实词典核对（被检对象从词典生成，不手抄文案、不按键名猜意思）', () => {
  const dictionaries = loadDictionaries()
  const flat = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) => (typeof value === 'string' ? [[`${prefix}${key}`, value]] : value && typeof value === 'object' ? flat(value, `${prefix}${key}.`) : []))
  const find = (locale, suffix) => flat(dictionaries[locale]).filter(([key]) => key.endsWith(suffix)).map(([, value]) => value)
  const registered = new Set([...Object.keys(NOT_MONEY), ...NON_MONEY_KEYS, ...CHARGE_RISK_DISCLOSURE_KEYS, ...LOCAL_ONLY_NO_COST_KEYS])
  const isFixtureKey = (key) => /(^|\.)fixture[A-Z]/.test(key)

  it('整本中英词典：价格 / 不谈钱词表只命中登记在案的例外键（设计实验室夹具除外）', () => {
    for (const locale of ['zh-CN', 'en']) {
      const hits = flat(dictionaries[locale])
        .filter(([key]) => !registered.has(key) && !isFixtureKey(key))
        .filter(([, value]) => kinds(value.replace(/\{\{[^}]+\}\}/g, '')).includes('price-wording'))
        .map(([key, value]) => `${key} = ${value}`)
      expect(hits, `${locale} 词典里出现了没登记的价格 / 花费说法`).toEqual([])
    }
  })

  it('监视器的豁免和 check:i18n 是同一批键：每条例外键的词典值经监视器都不再判成价格字样', () => {
    const exemptions = compileExemptions(dictionaries)
    for (const locale of ['zh-CN', 'en']) {
      for (const [key, value] of flat(dictionaries[locale]).filter(([entry]) => registered.has(entry))) {
        const shown = value.replace(/\{\{[^}]+\}\}/g, '2 GB')
        expect(findLeaks(shown, { exemptions }).filter((leak) => leak.kind === 'price-wording'), `${locale}.${key} = ${value}`).toEqual([])
      }
    }
  })

  it('豁免只抹例外键那一句：同屏另一句谈钱的话照样红', () => {
    const exemptions = compileExemptions(dictionaries)
    const allowed = flat(dictionaries.en).find(([key]) => key === 'director.timelineInspector.freeOrientation')?.[1]
    expect(allowed, '例外键在词典里找不到').toBeTruthy()
    expect(kinds(`${allowed} · Nothing was charged`)).toContain('price-wording')
    expect(findLeaks(`${allowed} · Nothing was charged`, { exemptions }).map((leak) => leak.kind)).toContain('price-wording')
    expect(findLeaks(allowed, { exemptions })).toEqual([])
  })

  it('付费卡那几句（合计「价格未知」、停下「预算已用完 · 提额续拍」）已从词典删掉，不许回来（#947）', () => {
    for (const locale of ['zh-CN', 'en']) {
      for (const suffix of ['spendTotalUnknown', 'stoppedBudget', 'raiseBudget']) {
        expect(find(locale, suffix), `${locale} 词典里又出现了 ${suffix}`).toEqual([])
      }
    }
  })
})

describe('不误报', () => {
  const ok = [
    '已生成 3 张图，放进了画布', 'Generated 3 images and placed them on the canvas',
    '生成失败，请稍后再试', 'Generation failed. Try again in a minute.',
    '这个模型暂时不可用，可以换一个试试', '操作 5 分钟前完成', 'The operation completed',
    '我想做一个关于预算 PPT 的视频', // 用户内容讲到「预算」不在词表（用户内容本来也在取文字时剔掉）
    '请用 JSON 格式整理', 'status code 是一个常见说法', 'type: 动画',
    '本地 local 模型', '打开 local/bin 目录',
  ]
  it('正常句子零命中', () => { for (const text of ok) expect(findLeaks(text), text).toEqual([]) })

  it('整本词典里除了价格预算类文案，原始 JSON 与内部 id 形状零命中（中英各一遍）', () => {
    const dictionaries = loadDictionaries()
    const flat = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) => (typeof value === 'string' ? [[`${prefix}${key}`, value]] : value && typeof value === 'object' ? flat(value, `${prefix}${key}.`) : []))
    // 豁免只有两类，各有理由：设计实验室的样例入参（只在 devlab 里渲染，用户界面不出现）；让用户粘贴 ComfyUI 工作流 JSON 的输入框占位符（placeholder 不是界面文字，也不在取文字的区域里）。
    const exempt = (key) => /(^|.)fixture[A-Z]/.test(key) || key.endsWith('comfyWorkflow.jsonPlaceholder')
    for (const locale of ['zh-CN', 'en']) {
      const hits = flat(dictionaries[locale]).filter(([key]) => !exempt(key)).flatMap(([key, value]) => findLeaks(value).filter((leak) => leak.kind !== 'price-wording').map((leak) => `${key}: ${leak.match}`))
      expect(hits, `${locale} 词典里出现了 JSON / id 形状`).toEqual([])
    }
  })

  it('词表本身不含单字泛词（防止把正常的「budget / 预算」都抓成违例）', () => {
    for (const word of [...PRICE_WORDING['zh-CN'], ...PRICE_WORDING.en]) expect(word.length).toBeGreaterThanOrEqual(2)
  })
})

describe('欠账表', () => {
  const debts = [{ rule: 'ui-leaked-internals', kind: 'price-wording', until: '2026-10-15', boundTo: '#947' }]
  it('未到期算已登记，到期后重新算红', () => {
    expect(activeDebt(debts, { rule: 'ui-leaked-internals', kind: 'price-wording', today: '2026-10-02' })).not.toBeNull()
    expect(activeDebt(debts, { rule: 'ui-leaked-internals', kind: 'price-wording', today: '2026-10-16' })).toBeNull()
  })
  it('登记的是价格字样，不能顺带放过原始 JSON', () => {
    expect(activeDebt(debts, { rule: 'ui-leaked-internals', kind: 'raw-json', today: '2026-10-02' })).toBeNull()
  })
})

describe('真实走查里抓到的形状（main 上 Agent 工具卡原样摆出的入参）', () => {
  it('工具入参 JSON 与操作 id 都判违例', () => {
    const text = 'Prepare generation Running Input{ "shots": [ { "prompt": "a cat", "candidate": { "providerId": "apimart" } } ] } op-510dcbd0-0236-4af8-b61c-711ce74a5925'
    expect(kinds(text)).toEqual(expect.arrayContaining(['raw-json', 'internal-id']))
  })
})

// 「没花钱 / 不计费 / 免费」这类断言（2026-10-02：界面不谈钱，只说事实和下一步）。
describe('不谈钱：没花钱 / 免费 / 不计费 这类断言', () => {
  it('会红：中英各种说法', () => {
    for (const text of ['确认后做一次免费自检', '不会发起生成请求，也不会消耗额度', '这次没有扣费，可以重试', '这一步没成，也没有花钱', '取消不产生费用',
      '已取消（未提交，无费用）', '只查结果，不重新生成，不花钱', '用本地模型省额度', '再次提交可能重复扣费', '勿重复付费', '会跑完并计费',
      'Confirming runs one free self-check', 'Nothing was charged — try again', 'It costs nothing', 'No generation quota is used. No credits are spent',
      'free to cancel', 'Free up to 5 images', 'Retrying could charge twice', 're-fetching costs nothing extra', 'The step adds no cost']) {
      expect(kinds(text), text).toContain('price-wording')
    }
  })

  // 不误报不再手抄句子：例外键的真实词典值由上面「监视器的豁免和 check:i18n 是同一批键」逐条核对；
  // 下面只留不在词典里的、不是钱的 free 形状（free 只作词根），防词表把它们误抓；watermark-free 这类连字符词由例外键管。
  it('不误报：不是钱的 free 形状', () => {
    for (const text of ['AI draft · Edit freely', 'freestyle sketch', 'freeform notes', 'Free up space, then click again.']) {
      expect(findLeaks(text).filter((leak) => leak.kind === 'price-wording'), text).toEqual([])
    }
  })

  // 整本词典的扫描、白名单与「白名单没烂掉」已前移到 scripts/check-i18n-no-cost-claims.mjs（check:i18n 链里，本地 gates / pre-push 会跑）。
})
