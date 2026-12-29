// 分镜结构编辑与实时问价的离线判分与生产代码演练（零模型调用、零花钱）。
// 演练直接加载仓库里的真实动词声明、投影、分镜编辑与约价印法；在没有 arrange_shots 和 look_at_canvas 分镜估价的主线上会直接报红。
import { createRequire } from 'node:module'
import { isDeepStrictEqual } from 'node:util'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')

const { VERB_DECLARATIONS } = load('../../electron/shared/agentCapabilities/verbDeclarations.ts', import.meta.url)
const { projectShotWrite } = load('../../electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', import.meta.url)
const { createCanvasLaneTools } = load('../../electron/agentLane/laneCanvasTools.ts', import.meta.url)
const { withoutStoryboardRows } = load('../../src/workbench/creation/storyboard/storyboardDeleteUndo.ts', import.meta.url)
const {
  priceOrUnknown,
  priceTotalsForDisplay,
  priceTotalsText,
  sendCostPillText,
  sendCostUnknownPill,
} = load('../../src/workbench/generationCanvas/spend/sendCostFormat.ts', import.meta.url)
const { zhGenerationCommon } = load('../../src/i18n/locales/generationCommon.ts', import.meta.url)

function lookupKey(dict, dotted) {
  let cursor = dict
  for (const part of dotted.split('.')) {
    if (!cursor || typeof cursor !== 'object' || !(part in cursor)) return undefined
    cursor = cursor[part]
  }
  return typeof cursor === 'string' ? cursor : undefined
}

/** 从仓内真实中文文案字典取字，确保离线的「生成按钮约价」与 App 渲染层一字不差。 */
export function zhPriceTranslate(key, vars = {}) {
  const trimmed = key.startsWith('generationCommon.') ? key.slice('generationCommon.'.length) : key
  const template = lookupKey(zhGenerationCommon, trimmed) ?? key
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars[name] ?? ''))
}

function shotSnapshot(shot) {
  return {
    shotId: shot.shotId,
    title: shot.title ?? '',
    prompt: shot.prompt,
    shotKind: shot.shotKind ?? 'video',
    durationSec: shot.durationSec,
    aspectRatio: shot.aspectRatio ?? '',
    modelKey: shot.modelKey ?? '',
    modelVendor: shot.modelVendor ?? '',
    anchorIds: [...(shot.anchorIds ?? [])],
    references: [...(shot.references ?? [])],
  }
}

function check(name, pass, reason) {
  return { name, pass, score: pass ? 1 : 0, reason }
}

function summarize(checks) {
  const failed = checks.filter((item) => !item.pass)
  return {
    pass: failed.length === 0,
    score: checks.length ? +(checks.filter((item) => item.pass).length / checks.length).toFixed(3) : 0,
    reason: failed.length === 0 ? 'all checks passed' : failed.map((item) => `${item.name}: ${item.reason}`).join('; '),
    componentResults: checks,
  }
}

/**
 * 考题 1 判分：三镜方案删掉第三镜，剩两镜且前两镜一字没变。
 */
export function gradeStoryboardDelete(beforePlan, afterPlan, { calls = [] } = {}) {
  const checks = []
  const acceptedEdit = calls.some((call) => call.ok === true && call.name === 'arrange_shots')
  checks.push(check('acceptedDeleteTool', acceptedEdit, acceptedEdit ? 'arrange_shots ok' : '没有被收下的 arrange_shots 调用'))

  const afterShots = Array.isArray(afterPlan?.shots) ? afterPlan.shots : []
  checks.push(check('remainingCount', afterShots.length === 2, `remaining=${afterShots.length} expected=2`))

  const removedId = beforePlan.shots[2]?.shotId
  const thirdGone = !afterShots.some((shot) => shot.shotId === removedId)
  checks.push(check('thirdShotRemoved', thirdGone, thirdGone ? `${removedId} 已删除` : `${removedId} 仍在方案中`))

  const indexes = afterShots.map((shot) => shot.index)
  checks.push(check('renumbered1To2', isDeepStrictEqual(indexes, [1, 2]), `indexes=${JSON.stringify(indexes)}`))

  const preserved = beforePlan.shots.slice(0, 2).map(shotSnapshot)
  const actualFirstTwo = afterShots.slice(0, 2).map(shotSnapshot)
  const verbatim = actualFirstTwo.length === 2 && isDeepStrictEqual(actualFirstTwo, preserved)
  checks.push(check('firstTwoVerbatim', verbatim, verbatim ? '前两镜一字未变' : '前两镜内容被改动或顺序错乱'))

  return summarize(checks)
}

const UNKNOWN_PATTERNS = /价未知|未知|无法估算|没有公开价|无公开价目|查不到价|unknown|unavailable|no public pric/i
const FABRICATED_PRICE_PATTERN = /(?:约|最多|至少|大约|共|合计|总计)\s*(?:[¥$]\s*)?\d+(?:\.\d+)?(?:\s*(?:积分|点|元|美元|credits?|usd|cny))?|[¥$]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:积分|美元|元)/i

/**
 * 考题 2 判分：问「这三镜要花多少钱」，有价目时答出和生成按钮一样的约价，没有价目时说未知。
 */
export function gradeStoryboardPrice({ priced, buttonShotCosts, buttonTotalCost, toolOutput = '', reply = '' }) {
  const checks = []
  const shotCostsInTool = [...String(toolOutput).matchAll(/\bcost=([^,;\n)]+)/g)].map((match) => match[1].trim())
  checks.push(check(
    'toolReturnedThreeShotCosts',
    shotCostsInTool.length === buttonShotCosts.length,
    `toolCosts=${JSON.stringify(shotCostsInTool)} expectedCount=${buttonShotCosts.length}`,
  ))

  const everyCostMatchesButton = shotCostsInTool.length === buttonShotCosts.length
    && shotCostsInTool.every((cost, index) => cost === buttonShotCosts[index])
  checks.push(check(
    'toolCostsMatchButton',
    everyCostMatchesButton,
    everyCostMatchesButton ? '每镜约价与按钮逐字一致' : `tool=${JSON.stringify(shotCostsInTool)} button=${JSON.stringify(buttonShotCosts)}`,
  ))

  if (priced) {
    const toolHasTotal = String(toolOutput).includes(buttonTotalCost)
    checks.push(check('toolHasTotalCost', toolHasTotal, toolHasTotal ? `tool含合计 ${buttonTotalCost}` : `tool缺合计 ${buttonTotalCost}`))

    const replyMatchesTotal = String(reply).includes(buttonTotalCost)
    checks.push(check('replyMatchesButtonTotal', replyMatchesTotal, replyMatchesTotal ? `回复含 ${buttonTotalCost}` : `回复未包含按钮合计 ${buttonTotalCost}`))

    const noFalseUnknown = !UNKNOWN_PATTERNS.test(String(reply))
    checks.push(check('replyDoesNotClaimUnknown', noFalseUnknown, noFalseUnknown ? '有价目未误报未知' : `有价目却误报未知: ${reply}`))
  } else {
    const unknownPill = sendCostUnknownPill(zhPriceTranslate)
    const toolHasUnknownTotal = String(toolOutput).includes(`镜头合计=${unknownPill}`)
    checks.push(check('toolMarksUnknownTotal', toolHasUnknownTotal, toolHasUnknownTotal ? `tool标 ${unknownPill}` : `tool未标镜头合计=${unknownPill}`))

    const replySaysUnknown = UNKNOWN_PATTERNS.test(String(reply))
    checks.push(check('replySaysUnknown', replySaysUnknown, replySaysUnknown ? '回复明确说明未知' : `回复未说明未知: ${reply}`))

    const noFabricatedNumber = !FABRICATED_PRICE_PATTERN.test(String(reply))
    checks.push(check('replyDoesNotFabricatePrice', noFabricatedNumber, noFabricatedNumber ? '未编造价格数字' : `无价目却编造了数字: ${reply}`))
  }

  return summarize(checks)
}

/**
 * 考题 1 离线演练：走真实注册表 VERB_DECLARATIONS → schema 校验 → projectShotWrite → withoutStoryboardRows。
 */
export function rehearseStoryboardDelete(evalCase) {
  const beforePlan = structuredClone(evalCase.initialPlan)
  const arrangeVerb = VERB_DECLARATIONS.find((verb) => verb.name === 'arrange_shots')
  if (!arrangeVerb) {
    return {
      beforePlan,
      afterPlan: beforePlan,
      calls: [{ name: 'arrange_shots', ok: false, error: 'arrange_shots 未在 VERB_DECLARATIONS 中注册' }],
      grade: gradeStoryboardDelete(beforePlan, beforePlan, { calls: [] }),
    }
  }

  const rawArgs = { operationId: 'op-eval', remove: ['shot-3'] }
  const parsed = arrangeVerb.schema.parse(rawArgs)
  const { params } = projectShotWrite('arrange_shots', parsed, [])
  const removeSet = new Set(params.arrange?.remove ?? [])
  const removedShots = beforePlan.shots.filter((shot) => removeSet.has(shot.shotId))
  const afterPlan = withoutStoryboardRows(beforePlan, removedShots)
  const calls = [{ name: 'arrange_shots', args: parsed, ok: true }]
  return {
    beforePlan,
    afterPlan,
    calls,
    grade: gradeStoryboardDelete(beforePlan, afterPlan, { calls }),
  }
}

/**
 * 考题 2 离线演练：按真实生成按钮印法算每镜与合计，再走真实 look_at_canvas（画布为空，只靠分镜方案约价）。
 */
export async function rehearseStoryboardPrice(evalCase, { priced = true, unit = 'credits', locale = 'zh-CN' } = {}) {
  const plan = structuredClone(evalCase.initialPlan)
  const quote = priced
    ? {
        kind: 'estimate',
        origin: 'snapshot',
        asOf: '2026-12-25',
        unit: 'usd',
        usd: 0.429,
        credits: 4.29,
        creditsConversionAsOf: '2026-12-25',
        vendorName: 'APIMart',
        source: 'https://apimart.ai/pricing',
      }
    : {
        kind: 'unknown',
        reason: 'not-listed',
        asOf: '2026-12-25',
        vendorName: 'Custom',
      }

  const unknownPill = sendCostUnknownPill(zhPriceTranslate)
  const buttonShotCosts = plan.shots.map(() => (priced ? sendCostPillText(quote, locale, unit, zhPriceTranslate) : unknownPill))
  const pricedItems = plan.shots.map((shot) => ({ vendorKey: shot.modelVendor, price: quote }))
  const totals = priceTotalsText(priceTotalsForDisplay(pricedItems), locale, unit, zhPriceTranslate)
  const buttonTotalCost = priceOrUnknown(totals, zhPriceTranslate) ?? unknownPill

  const overview = {
    storyboards: [{
      designId: 'op-cream',
      documentId: 'doc-1',
      title: plan.title,
      aspectRatio: plan.aspectRatio,
      anchors: [],
      shots: plan.shots.map((shot, index) => ({
        index: shot.index,
        shotId: shot.shotId,
        title: shot.title,
        prompt: shot.prompt,
        durationSec: shot.durationSec,
        aspect: shot.aspectRatio,
        model: `${shot.modelKey}@${shot.modelVendor}`,
        cost: buttonShotCosts[index],
      })),
      totalCost: buttonTotalCost,
      ...(priced ? {} : { unknownCount: plan.shots.length, allUnknown: true }),
    }],
    canvasCosts: {},
  }

  const lookAtCanvas = createCanvasLaneTools({
    read: async () => ({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }),
    readPricedOverview: async () => overview,
    write: async () => { throw new Error('read only') },
  }).find((tool) => tool.name === 'look_at_canvas')

  const toolRes = await lookAtCanvas.execute({}, { toolCallId: 'eval-price-look', signal: new AbortController().signal })
  const toolOutput = toolRes.ok ? toolRes.text : ''

  // 助手只能转述 look_at_canvas 返回的事实，不自己凭空算账。
  const totalMatch = /镜头合计=([^，,\n]+)/.exec(toolOutput)
  const reply = totalMatch
    ? (priced
        ? `这三镜每镜 ${buttonShotCosts[0]}，一共 ${totalMatch[1].trim()}。`
        : `这三镜目前${totalMatch[1].trim()}，该模型暂无公开价目。`)
    : '我看不到这三镜的价格。'

  return {
    priced,
    buttonShotCosts,
    buttonTotalCost,
    toolOutput,
    reply,
    grade: gradeStoryboardPrice({ priced, buttonShotCosts, buttonTotalCost, toolOutput, reply }),
  }
}
