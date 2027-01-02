#!/usr/bin/env node
// 「界面不谈钱」门岗（2026-10-02 定，2026-10-05 前移到本地）。
// 整本中英词典里，除登记在案的例外，不许出现「免费 / 不花钱 / 不计费 / 没扣费」这类断言：
// 现在都走中转站，扣没扣钱 Nomi 不知道，界面只说事实和下一步。
// 以前这条扫描在 vitest 里，只在 Unit CI 跑，违例要上了 PR 才被拦；现在进 check:i18n，本地 gates / pre-push 都会跑到。
// 匹配器不在这里写第二份：NO_COST_CLAIMS 来自 tests/ux/full-walk/outcomeText.mjs（走查监视器同一份）。
// 例外键（NOT_MONEY / NON_MONEY_KEYS / CHARGE_RISK_DISCLOSURE_EXACT / LOCAL_ONLY_NO_COST_EXACT）也住在 outcomeText.mjs：本门岗按键豁免，走查监视器按同一批键从词典取值豁免——同一份事实只有一份。
//
// ⚠ 能力边界（2026-10-18 写明）：下面对「自由文本」的正则扫描是**启发式、尽力而为**，不承诺「哪里都没有金额」——
// 正则证明不了「没有」，总能再找到绕法（V-mcp 三轮验收各找到一类）。已知**不覆盖**：罗马数字（Ⅻ）等本规则没列的数字类别、
// 软连字符 U+00AD 等不可见字符、词中插入的其它符号、运行时插值（`Cost {{amount}}` 里 amount 在运行时才是 12）。
// 「确认卡上费用一行绝不印出 0 / 任何数字」这件事靠**结构**保证，不靠这里的扫描：
//   ① `runtime.capability.generationGateCost` 这一个键只认精确值（见 COST_LABEL_EXACT，在原文上逐字比较，不经规整）；
//   ② 金额只从 `reservationMaximumForDisplay`（electron/capabilityCore/approvalReceipt.ts）出，测试里钉住并有源码扫描守卫。
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CHARGE_RISK_DISCLOSURE_KEYS, LOCAL_ONLY_NO_COST_KEYS, NO_COST_CLAIMS, NON_MONEY_KEYS, NOT_MONEY } from '../tests/ux/full-walk/outcomeText.mjs'

export { NON_MONEY_KEYS, NOT_MONEY }

/** 不能把“可用/已提交/取回”改写成零元承诺；这些变体也必须命中。 */
export const ADDITIONAL_SPEND_CLAIMS = Object.freeze({
  'zh-CN': /免费(?:解锁|上传|重取|取回)/,
  en: /\bfree (?:asset uploads?|retry|retrieve)\b/i,
})
/** 零额预算/已花费也是花钱承诺：没有真实回执时不能把未知写成 0。 */
export const ZERO_SPEND_CLAIMS = Object.freeze({
  'zh-CN': /(?:预算|已花费|已用|花费)\s*(?:为|[:：])?\s*[¥￥]?\s*0(?:\.00)?(?:\s*元)?/,
  en: /\b(?:budget|spent|spend|cost)\b[^\n]{0,16}\$\s*0(?:\.00)?\b/i,
})
/** 「费用 / Cost」后面跟数字或货币符号 = 把一个金额印成事实（含 0）。未知价那一行只许精确的「费用 / Cost」，带数字一律红。 */
export const COST_NUMBER_CLAIMS = Object.freeze({
  'zh-CN': /费用.{0,8}?(?:[\d$¥￥€£零〇一二三四五六七八九十百千万两]|元|块|美元|USD|CNY|RMB)/i,
  en: /\bcost(?![a-z]).{0,8}?(?:[\d$¥￥€£]|\b(?:USD|CNY|RMB|yuan|dollars?)\b)/i,
})

/**
 * 扫描前先把文本规整成一种写法，再套**所有**规则——门岗原先在原文上直接匹配，所以只要换一种写法
 * （全角数字「１２」、换行 / 制表 / 不换行空格、零宽字符）就能绕过去（V-mcp 两轮验收各绕过一种）。
 * NFKC：全角转半角、兼容字符归一；去零宽（U+200B–U+200D、U+2060、U+FEFF）；任何空白与换行压成一个空格。
 * 白名单「整值精确等于」也在规整后比较。
 */
export function normalizeForScan(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
/** 正向花钱断言也禁止：界面不替用户断言已付费、会消耗额度或这一步的价格。 */
export const POSITIVE_SPEND_CLAIMS = Object.freeze({
  'zh-CN': /已付费|付费(?:的任务|生成|确认|验证|模型|调用)|会花钱|花钱|消耗[^。\n]{0,8}额度|预计消耗|没有免费的|花不花钱|只花那一张的钱|会消耗(?:生成|模型)?额度|花费|费用|价格|计费|扣费|充值|金币|积分|预算/,
  en: /paid (?:task|generation|model|verification|confirmation|work)|payment|pricing|price|spend\w* (?:model )?credits?|uses? (?:model )?credits?|\bcredits?\b|\bquota\b|\bbudget\b|costing about|costs? anything|no free verification|maximum cost|\bfee\b|\bcharge\b|billing|top up|est\.? .*credits|about \$\d/i,
})
/**
 * 未知价那一行的标签：确认卡的明细是「费用 / 未知」「Cost / Unknown」。只放行这个 key 的这两个**精确**值——
 * 值换成别的（带数字、带断言）照样红，不放宽别的词条。
 */
export const COST_LABEL_EXACT = Object.freeze({
  // Approved ModelSurfaces account and usage labels. Only these exact localized facts are permitted.
  'settings.modelsHome.credits': Object.freeze({ 'zh-CN': '{{amount}} 积分', en: '{{amount}} credits' }),
  'settings.modelsHome.topup': Object.freeze({ 'zh-CN': '去充值', en: 'Top up' }),
  'settings.modelsHome.usageTitle': Object.freeze({ 'zh-CN': '用量与单价', en: 'Usage & prices' }),
  'settings.modelsHome.receipt': Object.freeze({ 'zh-CN': '只算这台电脑上的，扣了钱没出来的也算在内。和助手聊天按标价估，供应商不回实扣数。', en: 'Counts usage on this computer, including failed runs that were charged. Chat with the assistant is estimated from list prices; providers do not report actual chat charges.' }),
  'settings.modelsHome.pending': Object.freeze({ 'zh-CN': '供应商没回扣费', en: 'Charge not reported' }),
  'settings.modelsHome.unknownRuns_one': Object.freeze({ 'zh-CN': '另有 {{count}} 笔供应商没回扣费', en: 'plus {{count}} with charge not reported' }),
  'settings.modelsHome.unknownRuns_other': Object.freeze({ 'zh-CN': '另有 {{count}} 笔供应商没回扣费', en: 'plus {{count}} with charge not reported' }),
  'settings.modelsHome.chatAboutCredits': Object.freeze({ 'zh-CN': '约 {{amount}} 积分', en: 'about {{amount}} credits' }),
  'settings.modelsHome.chatAtLeastCredits': Object.freeze({ 'zh-CN': '至少 {{amount}} 积分', en: 'at least {{amount}} credits' }),
  'settings.modelsHome.chatWithUnknown_one': Object.freeze({ 'zh-CN': '{{amount}}，另有 {{count}} 句价未知', en: '{{amount}}, plus {{count}} message unpriced' }),
  'settings.modelsHome.chatWithUnknown_other': Object.freeze({ 'zh-CN': '{{amount}}，另有 {{count}} 句价未知', en: '{{amount}}, plus {{count}} messages unpriced' }),
  'settings.modelsHome.chatPriceUnknown': Object.freeze({ 'zh-CN': '价未知', en: 'No estimate' }),
  'settings.modelsHome.imageUnit': Object.freeze({ 'zh-CN': '约 {{amount}} 积分/张', en: 'about {{amount}} credits/image' }),
  'settings.modelsHome.videoUnit': Object.freeze({ 'zh-CN': '约 {{amount}} 积分/秒', en: 'about {{amount}} credits/second' }),
  'runtime.capability.generationGateCost': Object.freeze({ 'zh-CN': '费用', en: 'Cost' }),
  // 发送键上的公开约价与余额不足缺额（板 ModelSurfaces cost.send-pill / cost.hover / cost.low-balance）：每个键只认这一句。
  'generationCommon.composer.sendCost.estimate': Object.freeze({ 'zh-CN': '这次约 {{value}} 积分（{{usd}}）。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。', en: 'About {{value}} credits ({{usd}}) this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.estimateCny': Object.freeze({ 'zh-CN': '这次约 {{cny}}（{{value}} 积分）。按{{vendor}}公开价与人民银行中间价（{{date}}，{{pair}}）估。出完按{{vendor}}实际扣费记。', en: 'About {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.estimateUsd': Object.freeze({ 'zh-CN': '这次约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。', en: 'About {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.outputEstimate': Object.freeze({ 'zh-CN': '仅输出约 {{value}} 积分（{{usd}}）· 实际按 token 结算', en: 'Output estimate {{value}} credits ({{usd}}) · billed by actual tokens' }),
  'generationCommon.composer.sendCost.outputEstimateCny': Object.freeze({ 'zh-CN': '仅输出约 {{cny}}（{{value}} 积分）。按人民银行中间价（{{date}}，{{pair}}）估，实际按 token 结算。', en: 'Output estimate {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}), billed by actual tokens.' }),
  'generationCommon.composer.sendCost.outputEstimateUsd': Object.freeze({ 'zh-CN': '仅输出约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价估，实际按 token 结算。', en: 'Output estimate {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate, billed by actual tokens.' }),
  // 按上限预扣的约价（口径 upper-bound；板 2026-11-26-layer-split · layers.send-price）：键上「最多」，悬停这一句。
  // 依据（{{bound}} / {{settle}}）只认 generationCommon.composer.sendCost.upperBoundBasis 里登记的两组：层数上限、时长「自动」（D-1220-duration-auto）。
  'generationCommon.composer.sendCost.upperBound': Object.freeze({ 'zh-CN': '最多约 {{value}} 积分（{{usd}}）。按{{vendor}}公开价和{{bound}}估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{value}} credits ({{usd}}). Estimated at the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.upperBoundCny': Object.freeze({ 'zh-CN': '最多约 {{cny}}（{{value}} 积分）。按{{vendor}}公开价、{{bound}}与人民银行中间价（{{date}}，{{pair}}）估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.upperBoundUsd': Object.freeze({ 'zh-CN': '最多约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价和{{bound}}估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.lowerBound': Object.freeze({ 'zh-CN': '至少约 {{value}} 积分（{{usd}}）。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。', en: 'At least about {{value}} credits ({{usd}}). The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.lowerBoundCny': Object.freeze({ 'zh-CN': '至少约 {{cny}}（{{value}} 积分）。价目只公开了输出部分，参考素材另计；按人民银行中间价（{{date}}，{{pair}}）估，出完按{{vendor}}实际扣费记。', en: 'At least about {{cny}} ({{value}} credits). The price list covers the output only; reference media are billed on top. Converted at PBOC midpoint ({{date}}, {{pair}}); recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.lowerBoundUsd': Object.freeze({ 'zh-CN': '至少约 {{usd}}（{{value}} 积分）。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。', en: 'At least about {{usd}} ({{value}} credits). The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyEstimate': Object.freeze({ 'zh-CN': '这次约 {{usd}}。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。', en: 'About {{usd}} this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyEstimateCny': Object.freeze({ 'zh-CN': '这次约 {{cny}}（{{usd}}）。按{{vendor}}公开价与人民银行中间价（{{date}}，{{pair}}）估。出完按{{vendor}}实际扣费记。', en: 'About {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyOutputEstimate': Object.freeze({ 'zh-CN': '仅输出约 {{usd}} · 实际按 token 结算，出完按{{vendor}}实际扣费记。', en: 'Output estimate {{usd}} · billed by actual tokens. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyOutputEstimateCny': Object.freeze({ 'zh-CN': '仅输出约 {{cny}}（{{usd}}）。按人民银行中间价（{{date}}，{{pair}}）估，实际按 token 结算。', en: 'Output estimate {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}), billed by actual tokens.' }),
  'generationCommon.composer.sendCost.usdOnlyUpperBound': Object.freeze({ 'zh-CN': '最多约 {{usd}}。按{{vendor}}公开价和{{bound}}估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{usd}}. Estimated at the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyUpperBoundCny': Object.freeze({ 'zh-CN': '最多约 {{cny}}（{{usd}}）。按{{vendor}}公开价、{{bound}}与人民银行中间价（{{date}}，{{pair}}）估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyLowerBound': Object.freeze({ 'zh-CN': '至少约 {{usd}}。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。', en: 'At least about {{usd}}. The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.usdOnlyLowerBoundCny': Object.freeze({ 'zh-CN': '至少约 {{cny}}（{{usd}}）。价目只公开了输出部分，参考素材另计；按人民银行中间价（{{date}}，{{pair}}）估，出完按{{vendor}}实际扣费记。', en: 'At least about {{cny}} ({{usd}}). The price list covers the output only; reference media are billed on top. Converted at PBOC midpoint ({{date}}, {{pair}}); recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.catalogEstimate': Object.freeze({ 'zh-CN': '这次约 {{value}} 积分。按你在模型目录里填的价算，出完按实际扣费记。', en: 'About {{value}} credits this time, from the price you set in the model catalog. Recorded at the actual charge once done.' }),
  // 目录价那一句的补充（草稿参数还没选全时）：只认这一句。
  'generationCommon.composer.sendCost.catalogPartialSelection': Object.freeze({ 'zh-CN': '参数还没选全，按已选的参数估。', en: 'Not every option is chosen yet; estimated from the ones you picked.' }),
  'generationCommon.composer.sendCost.amount.credits': Object.freeze({ 'zh-CN': '{{value}} 积分', en: '{{value}} credits' }),
  'generationCommon.composer.sendCost.creditsEstimate': Object.freeze({ 'zh-CN': '这次约 {{amount}}。按{{vendor}}公开价目估，出完按{{vendor}}实际扣费记。', en: 'About {{amount}} this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.creditsOutputEstimate': Object.freeze({ 'zh-CN': '仅输出约 {{amount}} · 实际按 token 结算，出完按{{vendor}}实际扣费记。', en: 'Output estimate {{amount}} · billed by actual tokens. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.creditsUpperBound': Object.freeze({ 'zh-CN': '最多约 {{amount}}。按{{vendor}}公开价目和{{bound}}估，实际按{{settle}}结算，出完按{{vendor}}实际扣费记。', en: 'At most about {{amount}}. Estimated at the {{vendor}} public rate for {{bound}}; billed by {{settle}}, recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.creditsLowerBound': Object.freeze({ 'zh-CN': '至少约 {{amount}}。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。', en: 'At least about {{amount}}. The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.creditsUsdConversion': Object.freeze({ 'zh-CN': '按换算口径（{{date}}）约 {{usd}}。', en: 'About {{usd}} at the {{date}} conversion rate.' }),
  'generationCommon.composer.sendCost.durationDouble': Object.freeze({ 'zh-CN': '超过 {{after}} 秒整条按双倍计。', en: 'Clips over {{after}} s are billed at 2× for the entire clip.' }),
  'generationCommon.composer.sendCost.durationMultiplier': Object.freeze({ 'zh-CN': '超过 {{after}} 秒整条按 {{multiplier}} 倍计。', en: 'Clips over {{after}} s are billed at {{multiplier}}× for the entire clip.' }),
  'generationCommon.composer.sendCost.asOf': Object.freeze({ 'zh-CN': '价目日期 {{date}}。', en: 'Price list dated {{date}}.' }),
  'generationCommon.composer.sendCost.unknown.inputMedia': Object.freeze({ 'zh-CN': '带参考素材的价目没公开，出完按{{vendor}}实际扣费记。', en: 'The price list does not cover reference media. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.unknown.token': Object.freeze({ 'zh-CN': '这个模型按 token 计费，出完才知道用量。', en: 'This model is billed by tokens; usage is known only after it finishes.' }),
  'generationCommon.composer.sendCost.unknown.tiered': Object.freeze({ 'zh-CN': '这个模型按档位计费，出完才定档。', en: 'This model is billed in tiers; the tier is set once it finishes.' }),
  'generationCommon.composer.sendCost.unknown.autoParam': Object.freeze({ 'zh-CN': '有选项还是「自动」或没选定，选定后能估。', en: 'An option is still on Auto or unset; pick one to get an estimate.' }),
  'generationCommon.composer.sendCost.unknown.notListed': Object.freeze({ 'zh-CN': '价目里还没有这个模型的这组选项，出完按{{vendor}}实际扣费记。', en: 'The price list has no entry for this model with these options. Recorded at the actual {{vendor}} charge once done.' }),
  'generationCommon.composer.sendCost.roughToken': Object.freeze({ 'zh-CN': '按公开单价或预扣金额粗估，实际 token 用量可能不同。', en: 'Rough estimate from the published rate or reserve. Actual token usage may vary.' }),
  'generationCommon.composer.sendCost.roughTier': Object.freeze({ 'zh-CN': '按公开档位粗估，最终计费档位可能不同。', en: 'Rough estimate using a published tier. The final tier may differ.' }),
  'generationCommon.composer.sendCost.roughReserve': Object.freeze({ 'zh-CN': '按所选档位的预扣金额粗估，最终按实际 token 用量结算。', en: 'Rough estimate from the selected tier’s reserve. Final billing depends on token usage.' }),
  'generationCommon.composer.sendCost.roughDefaultImage': Object.freeze({ 'zh-CN': '按参考规格逐张计算。', en: 'Calculated per image using the reference settings.' }),
  'generationCommon.composer.sendCost.roughDefaultVideo': Object.freeze({ 'zh-CN': '按视频时长计算，未指定时按 5 秒算。', en: 'Uses the video duration, or 5 seconds if unspecified.' }),
  'generationCommon.composer.sendCost.roughInput': Object.freeze({ 'zh-CN': '按输出粗估，参考素材可能另计。', en: 'Rough output estimate. Reference media may cost extra.' }),
  'generationCommon.composer.sendCost.roughFlag': Object.freeze({ 'zh-CN': '按基础档粗估，部分选项的费用未计入。', en: 'Rough estimate at the base rate. Some options are excluded.' }),
  'generationCommon.composer.sendCost.roughCharge': Object.freeze({ 'zh-CN': '{{amount}}，生成完成后以{{vendor}}实际扣费为准。', en: 'This run: {{amount}}. The actual charge is set by {{vendor}} on completion.' }),
  'generationCommon.composer.sendCost.roughCny': Object.freeze({ 'zh-CN': '按人民银行中间价换算（{{date}}，{{pair}}）。', en: 'Converted at the PBOC midpoint ({{date}}, {{pair}}).' }),
  'generationCommon.composer.sendCost.unknownPill': Object.freeze({ 'zh-CN': '价未知', en: 'No estimate' }),
  'generationCommon.composer.sendCost.unknownShort.inputMedia': Object.freeze({ 'zh-CN': '参考素材另计', en: 'Media billed extra' }),
  'generationCommon.composer.sendCost.unknownShort.token': Object.freeze({ 'zh-CN': '按 token 计', en: 'Per token' }),
  'generationCommon.composer.sendCost.unknownShort.tiered': Object.freeze({ 'zh-CN': '分档计价', en: 'Tiered rates' }),
  'generationCommon.composer.sendCost.unknownShort.autoParam': Object.freeze({ 'zh-CN': '选项待定', en: 'Options unset' }),
  'generationCommon.composer.sendCost.unknownShort.notListed': Object.freeze({ 'zh-CN': '价目未收录', en: 'Not listed' }),
  // 同一条样片第二次出高清的确认框（板 SampleMode sample.confirm-second-hd，用户 2026-11-26 拍板原文；正文不印数）：只认这一句。
  'generationCommon.sample.secondFinal.message': Object.freeze({ 'zh-CN': '再出一次会按 {{resolution}} 全价再扣一次。', en: 'Another one charges the full {{resolution}} price again.' }),
  // 外部工具（MCP）整批确认卡的未估价说明与上限未设状态：不印货币符号、算不出不写 0。
  'generationCommon.production.batch.shotPriceUnknown': Object.freeze({ 'zh-CN': '价未知', en: 'No estimate' }),
  'generationCommon.production.batch.estimateTotalUnknown_one': Object.freeze({ 'zh-CN': '预估合计 价未知（共 {{count}} 项）', en: 'Est. total unavailable (1 item)' }),
  'generationCommon.production.batch.estimateTotalUnknown_other': Object.freeze({ 'zh-CN': '预估合计 价未知（共 {{count}} 项）', en: 'Est. total unavailable ({{count}} items)' }),
  'generationCommon.production.batch.maxSpendUnset': Object.freeze({ 'zh-CN': '最多花费：未设置', en: 'Max spend: not set' }),
  // Agent 付费卡部分有价小计后的未计入说明（#146）：只认这两句。
  'agentPanelV4.spendPriceUnknownMore_one': Object.freeze({ 'zh-CN': '，另有 {{count}} 项没有价格', en: ', {{count}} more without price' }),
  'agentPanelV4.spendPriceUnknownMore_other': Object.freeze({ 'zh-CN': '，另有 {{count}} 项没有价格', en: ', {{count}} more without price' }),
  'generationCommon.composer.sendCost.unitCredits': Object.freeze({ 'zh-CN': '积分', en: 'Credits' }),
  // 新装的人那张卡（板 2026-12-27-cheap-first）权限菜单第二档那句：只认这一句（里面的价由 `priceTotalsText` 填，估不出时是 `unknownPill`）。
  'agentPanelV4.permissionLine.direct': Object.freeze({ 'zh-CN': '不再问，直接出，照常扣费', en: 'Runs without asking, charges apply' }),
  'generationCommon.composer.sendCostLowBalance.shortfall': Object.freeze({ 'zh-CN': '还差 {{value}} 积分', en: 'Short {{value}} credits' }),
  'generationCommon.composer.sendCostLowBalance.topUp': Object.freeze({ 'zh-CN': '去充值', en: 'Top up' }),
  'generationCommon.observability.action.topUp.main': Object.freeze({ 'zh-CN': '去充值', en: 'Top up' }),
  'generationCommon.observability.action.topUp.alt': Object.freeze({ 'zh-CN': '去充值', en: 'Top up' }),
  'generationCommon.composer.sendCostLowBalance.topUpAria': Object.freeze({ 'zh-CN': '去{{vendor}}充值（还差 {{value}} 积分）', en: 'Top up on {{vendor}} (short {{value}} credits)' }),
  'generationCommon.composer.sendCostLowBalance.description': Object.freeze({ 'zh-CN': '当前余额约 {{balance}} 积分，这次约需 {{need}} 积分，还差 {{shortfall}} 积分。充值后返回即可继续生成。', en: 'Current balance is about {{balance}} credits; this run needs about {{need}} credits ({{shortfall}} short). Return after topping up to continue.' }),
  // 供应商先押后退的那句（APIMart 官方文档写明提交时按上限先押）：不说清，看着像约价写错了。只认这一句。
  'generationCommon.composer.sendCostLowBalance.heldDescription': Object.freeze({ 'zh-CN': '这次大约只花 {{cost}} 积分，但{{vendor}}会先押 {{need}} 积分（按最长时长），出完按实际扣，多的退回。余额约 {{balance}} 积分，还差 {{shortfall}} 积分才押得下。', en: 'This run costs only about {{cost}} credits, but {{vendor}} first holds {{need}} credits (the longest length), then charges what was used and returns the rest. Your balance is about {{balance}} credits, {{shortfall}} short of the hold.' }),
  'modelSetup.apimartVerification.credits': Object.freeze({ 'zh-CN': '{{value}} 积分', en: '{{value}} credits' }),
  'taskCenter.row.settledCredits': Object.freeze({ 'zh-CN': '{{amount}} 积分', en: '{{amount}} credits' }),
  // 照片子拍的那张表：有一笔没人报过价，合计就不印数，只说有一笔不知道。只认这一句。
  'shotTable.remade.spentUnknown': Object.freeze({ 'zh-CN': '至少有一笔费用未知', en: 'At least one cost is unknown' }),
  'taskCenter.footer.todaySpent': Object.freeze({ 'zh-CN': '今天 {{amount}} 积分', en: 'Today {{amount}} credits' }),
  // 图层分离 ≥50 层提醒句里的约价（板 2026-11-26-layer-split · layers.params-panel）：单位跟发送键，积分档时印这一句。
  'generationCommon.layerSplitComposer.creditsAmount': Object.freeze({ 'zh-CN': '{{value}} 积分', en: '{{value}} credits' }),
  'modelSetup.apimartVerification.connectedBalance': Object.freeze({ 'zh-CN': ' · 余额 {{value}} 积分', en: ' · Balance {{value}} credits' }),
  'modelSetup.apimartVerification.topup': Object.freeze({ 'zh-CN': '去充值', en: 'Top up' }),
  'modelSetup.apimartVerification.topupBody': Object.freeze({ 'zh-CN': 'Key 已存好，就差充值：出图和上传素材都要余额大于 0。充好后回到 Nomi 会自动再查一次。', en: 'Key saved. Images and asset uploads need a balance above zero. Top up, then return to Nomi for an automatic check.' }),
  'modelSetup.apimartVerification.opened': Object.freeze({ 'zh-CN': '已在浏览器打开 APIMart（{{time}}），注册、充值、建 Key 都在那边做。', en: 'Opened APIMart in your browser at {{time}}. Sign up, top up and create your key there.' }),
  // 对话里「你要的这一段」那张卡，和开户页左边是同一句。
  'firstFilm.newShot.costRule': Object.freeze({ 'zh-CN': '拍之前先看价，你点了才扣；', en: 'You see the price before each shot and pay only after you click. ' }),
  'firstFilm.newShot.prepaid': Object.freeze({ 'zh-CN': '先充值，用多少扣多少', en: 'Top up first, pay for what you use' }),
  // 开户页（图 2026-12-27-free-first/07-开户）：每个键只认精确原句。
  'onboardingProviders.apimartConnect.steps.topup.label': Object.freeze({ 'zh-CN': '充值', en: 'Top up' }),
  'onboardingProviders.apimartConnect.steps.topup.note': Object.freeze({ 'zh-CN': '先充值，用多少扣多少，没有月费。', en: 'Prepaid, charged as you use it, no monthly fee. ' }),
  'onboardingProviders.apimartConnect.steps.topup.refund': Object.freeze({ 'zh-CN': '没用完的，7 天内可以申请退', en: 'Ask within 7 days to get back what you haven’t used' }),
  'onboardingProviders.apimartConnect.inviteNote': Object.freeze({ 'zh-CN': '这个链接带 Nomi 的推荐码。钱直接付给 APIMart，不经过 Nomi。', en: 'This link carries Nomi’s referral code. You pay APIMart directly; nothing goes through Nomi.' }),
})

/**
 * 结果不明时的扣费风险提示（用户 2026-11-03 拍板保留）：只说「可能」，不断言扣没扣。
 * 和 COST_LABEL_EXACT 一样只认精确原句：去掉「可能」、改成「不会」、带数字都红；别的键写同样的话照样红。
 * 键名单的正本在 outcomeText.mjs 的 CHARGE_RISK_DISCLOSURE_KEYS（走查监视器同一份），这里对上它。
 */
const RESULT_UNKNOWN_REASON = Object.freeze({ 'zh-CN': '上一次没等到结果，可能扣费', en: 'No reply. You may have been charged.' })
export const CHARGE_RISK_DISCLOSURE_EXACT = Object.freeze({
  'generationCommon.production.status.submissionUnknown': Object.freeze({
    'zh-CN': '没等到答复，可能扣费',
    en: 'No reply. You may have been charged.',
  }),
  'generationCommon.phaseDeadline.stalledMaybeCharged': Object.freeze({
    'zh-CN': '提交后 {{minutes}} 分钟没等到答复，可能扣费',
    en: 'No reply after {{minutes}} min. You may have been charged.',
  }),
  'generationCommon.observability.error.submissionUnknown.reason': RESULT_UNKNOWN_REASON,
  // 同一种结果不明，只是原因说得更准：供应商回了话、没给单号。
  'generationCommon.observability.error.submissionUnknown.reason_noTaskId': Object.freeze({
    'zh-CN': '供应商收了单，但没给单号，可能已扣费', en: 'The provider accepted this but gave no job ID. You may have been charged.',
  }),
  'generationCommon.observability.error.nodeInFlight.reason': RESULT_UNKNOWN_REASON,
  'generationCommon.observability.error.shotClaimed.needsReconcile.reason': RESULT_UNKNOWN_REASON,
  'generationCommon.spend.resend.unknown': Object.freeze({
    'zh-CN': '上一次没等到结果，可能扣费。\n再发一次可能会再扣一次钱。',
    en: 'No reply. You may have been charged.\nSending it again may charge you again.',
  }),
  'generationCommon.spend.resend.unretrieved': Object.freeze({
    'zh-CN': '上一次已经提交，只是没取回来。先取消，再点「重新取回」就行。\n再发一次可能会再扣一次钱。',
    en: 'The last one was submitted but not retrieved. Cancel, then use "Retrieve again".\nSending it again may charge you again.',
  }),
  'generationCommon.spend.resend.waiting': Object.freeze({
    'zh-CN': '上一次还没结束。\n再发一次可能会再扣一次钱。',
    en: 'The last request has not finished.\nSending it again may charge you again.',
  }),
  'onboardingProviders.customCall.testCancelled': Object.freeze({
    'zh-CN': '试跑已停止，脚本草稿仍保留。请求如果已经发出，服务商可能照常计费。',
    en: 'Test run stopped. Your script draft is still here. If the request was already sent, the provider may still charge for it.',
  }),
  'shotTable.interrupted': Object.freeze({
    'zh-CN': '这次拆解被中断了（应用关闭或切换了项目）。已读到的镜不会重读，点「重新拆解」接着来；断的那一刻正在读的几镜会再读一次，可能再扣一次。',
    en: 'Interrupted (the app closed or the project changed). Deconstruct again to continue: shots already read are kept, but the few being read when it stopped are read once more and may be charged again.',
  }),
  'assetLibrary.pasteLink.errUpstream': Object.freeze({
    'zh-CN': 'TikHub 没有把结果传回来，这一次可能已经扣费。再点会重新查一次，可能再扣一次。',
    en: 'TikHub did not return a result, and this attempt may have been charged. Trying again sends a new request and may charge again.',
  }),
  'runtime.modelTrial.scriptOrderMessage': Object.freeze({
    'zh-CN': '这次试跑已经下过一单。再下一单可能再扣一次钱。',
    en: 'This test run has already placed one order. Another one may be charged again.',
  }),
  'modelSetup.integrationWorkflowScope': Object.freeze({
    'zh-CN': '运行工作流会消耗算力。如果使用付费服务，这次生成可能产生费用。',
    en: 'Running the workflow uses computing resources. Your provider may charge for this run.',
  }),
})
/**
 * 只在他电脑上做的事（改字、换照片）：不发请求、不经过供应商，「不花钱」是 Nomi 自己能保证的事实，所以可以说。
 * 只认精确原句，换键、改字都红；键名单的正本在 outcomeText.mjs 的 LOCAL_ONLY_NO_COST_KEYS。
 */
export const LOCAL_ONLY_NO_COST_EXACT = Object.freeze({
  'firstFilm.screen.noAccount': Object.freeze({
    'zh-CN': '不用注册，不花钱。\n要 Nomi 替你拍新画面，才要开户充值。',
    en: 'No sign-up, nothing to pay.\nYou only need an account and a balance when Nomi shoots something new for you.',
  }),
  'firstFilm.newShot.wordsBlank': Object.freeze({
    'zh-CN': '这段字点画面上的「加一句」就能改，不花钱。',
    en: 'Click “Add line” on the picture to change this text. It costs nothing.',
  }),
  'firstFilm.newShot.wordsEnding': Object.freeze({
    'zh-CN': '结尾那句大字，双击就能改，不花钱。',
    en: 'Double-click the big line at the end to change it. It costs nothing.',
  }),
  'firstFilm.newShot.wordsAny': Object.freeze({
    'zh-CN': '画面上的字，双击就能改，不花钱。',
    en: 'Double-click any text on the picture to change it. It costs nothing.',
  }),
})
for (const [name, exact, keys] of [
  ['CHARGE_RISK_DISCLOSURE', CHARGE_RISK_DISCLOSURE_EXACT, CHARGE_RISK_DISCLOSURE_KEYS],
  ['LOCAL_ONLY_NO_COST', LOCAL_ONLY_NO_COST_EXACT, LOCAL_ONLY_NO_COST_KEYS],
]) {
  if (JSON.stringify(Object.keys(exact).sort()) !== JSON.stringify([...keys].sort())) {
    throw new Error(`${name}_EXACT 和 outcomeText.mjs 的 ${name}_KEYS 对不上：两边的键要一样`)
  }
}

/** 设计实验室的样例串（fixture*）只在 devlab 里渲染，用户界面不出现。 */
export const isFixture = (key) => /(^|\.)fixture[A-Z]/.test(key)

const hasNotMoneyReason = (notMoney, key) => !Array.isArray(notMoney) && typeof notMoney?.[key] === 'string' && notMoney[key].trim().length > 0

/** 防止把动作事实或普通 UI 文案塞进上游错误白名单。 */
export function validateNotMoneyEntries(notMoney = NOT_MONEY, values = {}) {
  const errors = []
  for (const [key, reason] of Object.entries(notMoney ?? {})) {
    if (typeof reason !== 'string' || !reason.trim()) errors.push(`${key}: missing reason`)
    if (!/(error|err|quota|balance|rate|limited|status|account|knownVendors)/i.test(key)) errors.push(`${key}: not an error/account-status key`)
    if (/(不花钱|免费|no charge|not charged|cost nothing|free)/i.test(String(reason))) errors.push(`${key}: reason contains a money exemption`)
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      const value = String(values[key])
      if (!/(服务商|供应商|TikHub|agy|账户|额度|Provider|account|quota|balance|returned|response)/i.test(value)) errors.push(`${key}: value lacks provider/account context`)
      if (!/(请|到|换|重试|稍后|检查|充值|控制台|查看|try|retry|check|account|console|top up|switch|later)/i.test(value)) errors.push(`${key}: value lacks an actionable next step`)
    }
  }
  return errors
}

const SOURCE_NOT_MONEY = Object.freeze({
  'knownVendors.agnes.credentialHint': /Agnes.*(?:账户|account).*(?:限额|limits?)/i,
  'knownVendors.modelscope.tagline': /绑定阿里云账号使用推理额度|Link an Alibaba Cloud account for inference quota/i,
  'knownVendors.modelscope.promoText': /魔搭社区由阿里达摩院运营.*推理额度|ModelScope is operated.*inference quota/i,
  'knownVendors.fal.credentialHint': /fal\.ai Dashboard.*(?:模型额度、可用区域和价格.*当前账户|model quota, regions and pricing.*current account)/i,
  'knownVendors.runway.credentialHint': /Runway.*credits/i,
  'knownVendors.runninghub.promoText': /RunningHub.*(?:用量与计费|usage and billing).*账户|RunningHub.*usage and billing.*account/i,
  'knownVendors.replicate.promoText': /Replicate.*(?:用量与计费|usage and billing).*账户|Replicate.*usage and billing.*account/i,
})

const SOURCE_MONEY_PATTERN = /免费|不花钱|不计费|没扣费|花钱|付费|消耗[^。\n]{0,8}额度|预计消耗|花不花钱|paid task|spends? (?:model )?credits|costing about|costs? anything|no free verification|billing|pricing|price|quota|credits?/i

function stripSourceComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)\s*\/\/.*(?=\n|$)/g, '$1')
}

export function scanSourceStrings(sources, { notMoney = NOT_MONEY } = {}) {
  const hits = []
  for (const [file, source] of Object.entries(sources ?? {})) {
    const code = stripSourceComments(source)
    const re = /(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g
    let match
    while ((match = re.exec(code))) {
      const value = match[2]
      if (!SOURCE_MONEY_PATTERN.test(normalizeForScan(value))) continue
      const registration = Object.entries(SOURCE_NOT_MONEY).find(([, pattern]) => pattern.test(value))
      const key = registration?.[0] ?? `${file}:${code.slice(0, code.lastIndexOf('\n', match.index) + 1).split('\n').length}`
      if (registration && hasNotMoneyReason(notMoney, registration[0])) continue
      hits.push({ file, key, value })
    }
  }
  return { hits, stale: [] }
}

export const FIX_HINT = '界面不谈钱（#957）：只说动作事实；上游报错原文才能按理由登记到 NOT_MONEY'

const flatOf = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) => (typeof value === 'string' ? [[`${prefix}${key}`, value]] : value && typeof value === 'object' ? flatOf(value, `${prefix}${key}.`) : []))

/** 钱的单位只叫「积分」（词条在 sendCost.amount.credits）：金额占位后面写「点」就红，登记过原句也不放行。{{count}} 点这类计数不是钱。 */
export const RETIRED_MONEY_UNIT = /\{\{\s*(?:value|amount|credits|cost|balance|need|shortfall|points)\s*\}\}\s*点(?![击钟])/

/** 主进程文案（确认框、给外部助手的回话）不在界面字典里，单位这一条照样按源码行查。 */
export function scanRetiredUnit(sources) {
  const hits = Object.entries(sources).flatMap(([file, code]) => code.split('\n').flatMap((text, index) =>
    RETIRED_MONEY_UNIT.test(text) ? [{ locale: 'zh-CN', key: `${file}:${index + 1}`, text: text.trim().slice(0, 60), rule: 'retired-money-unit' }] : []))
  return hits
}

/** 返回 { hits: [{locale,key,text}]，stale: [key] }。dictionaries = { 'zh-CN': {...}, en: {...} }。 */
export function scanDictionaries(dictionaries, { notMoney = NOT_MONEY, chargeRiskExact = CHARGE_RISK_DISCLOSURE_EXACT } = {}) {
  const hits = []
  for (const locale of Object.keys(NO_COST_CLAIMS)) {
    for (const [key, value] of flatOf(dictionaries[locale] ?? {})) {
      if (locale === 'zh-CN' && RETIRED_MONEY_UNIT.test(value)) {
        hits.push({ locale, key, text: value.slice(0, 60), rule: 'retired-money-unit' })
        continue
      }
      // 结构解：这个键只认精确值，**在原文上**逐字比较（不规整、不看正则）——带插值占位、罗马数字、软连字符、任何别的值都红。
      const exact = [COST_LABEL_EXACT, LOCAL_ONLY_NO_COST_EXACT, chargeRiskExact].find((table) => Object.prototype.hasOwnProperty.call(table, key))?.[key]
      if (exact) {
        if (value !== exact[locale]) hits.push({ locale, key, text: value.slice(0, 60) })
        continue
      }
      const visibleValue = normalizeForScan(value.replace(/\{\{[^}]+\}\}/g, ''))
      const patterns = [NO_COST_CLAIMS[locale], ADDITIONAL_SPEND_CLAIMS[locale], ZERO_SPEND_CLAIMS[locale], COST_NUMBER_CLAIMS[locale], POSITIVE_SPEND_CLAIMS[locale]]
      if (!patterns.some((pattern) => pattern.test(visibleValue))) continue
      if (isFixture(key) || hasNotMoneyReason(notMoney, key) || NON_MONEY_KEYS.includes(key)) continue
      hits.push({ locale, key, text: value.slice(0, 60) })
    }
  }
  return { hits, stale: [] }
}

/** 扫描作为中文显示文本的字典 key；模型目录会直接把它们交给 UI，不能只扫英文 value。 */
export function scanDictionaryKeys(keyDictionaries, { notMoney = NOT_MONEY } = {}) {
  const hits = []
  for (const locale of Object.keys(NO_COST_CLAIMS)) {
    for (const [key, value] of flatOf(keyDictionaries[locale] ?? {})) {
      const visibleValue = normalizeForScan(value.replace(/\{\{[^}]+\}\}/g, ''))
      const patterns = [NO_COST_CLAIMS[locale], ADDITIONAL_SPEND_CLAIMS[locale], ZERO_SPEND_CLAIMS[locale], COST_NUMBER_CLAIMS[locale], POSITIVE_SPEND_CLAIMS[locale]]
      if (!patterns.some((pattern) => pattern.test(visibleValue))) continue
      if (isFixture(key) || hasNotMoneyReason(notMoney, key) || NON_MONEY_KEYS.includes(key)) continue
      hits.push({ locale, key, text: value.slice(0, 60), source: 'key' })
    }
  }
  return { hits, stale: [] }
}

async function main() {
  const { loadDictionaries } = await import('../tests/ux/full-walk/invariants.mjs')
  const dictionaries = loadDictionaries()
  const whitelistErrors = validateNotMoneyEntries()
  if (whitelistErrors.length) {
    for (const error of whitelistErrors) console.error(`  ${error}`)
    process.exit(1)
  }
  const modelDisplaySource = fs.readFileSync(path.resolve('src/i18n/locales/modelDisplayText.ts'), 'utf8')
  const modelKeys = [...modelDisplaySource.matchAll(/^\s*(['"])(.*?)\1\s*:/gm)].map(([, , value]) => value)
  const { hits: valueHits } = scanDictionaries(dictionaries)
  const { hits: keyHits } = scanDictionaryKeys({ 'zh-CN': { modelDisplayText: modelKeys } })
  const { hits: sourceHits } = scanSourceStrings({
    'electron/harness/context/agentContext.ts': fs.readFileSync(path.resolve('electron/harness/context/agentContext.ts'), 'utf8'),
    'src/config/knownVendors.ts': fs.readFileSync(path.resolve('src/config/knownVendors.ts'), 'utf8'),
  })
  const unitHits = scanRetiredUnit({ 'electron/desktopStrings.ts': fs.readFileSync(path.resolve('electron/desktopStrings.ts'), 'utf8') })
  const hits = [...valueHits, ...keyHits, ...sourceHits, ...unitHits]
  if (!hits.length) { console.log('check:i18n-no-cost-claims OK'); return }
  for (const h of hits) console.error(`  ${h.locale} ${h.key}: ${h.text}${h.rule === 'retired-money-unit' ? '  ← 钱的单位写「积分」，用 generationCommon.composer.sendCost.amount.credits' : ''}`)
  if (hits.length) console.error(FIX_HINT)
  process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
