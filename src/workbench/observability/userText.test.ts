import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { AssetImportError, unwrapAssetImportResult } from '../../../electron/shared/contracts/assetImportResult'
import { encodeStructuredErrorMessage } from '../../../electron/shared/vendorFailure'
import { tagNomiError } from '../../../electron/shared/nomiErrorCodes'
import { toolUserActionHint } from '../../../electron/shared/generationFailureCopy'
import i18n from '../../i18n'
import { projectOperationFailureText } from '../project/projectOperationFailureText'
import { fiveFailureRaws } from './testSupport/fiveFailures'
import { userFailureText, type UserText } from './userText'

const operation = 'browserAssets.viewCreateFailed'
const check = 'generationCommon.production.description.submissionUnknown'
const privateLine = 'C:/fixture/PRIVATE/example.vdo'
const initialLanguage = i18n.language
afterEach(async () => { await i18n.changeLanguage(initialLanguage) })

describe.each(['zh-CN', 'en'] as const)('操作失败的短提示（%s）', (locale) => {
  it('不明原因保留动作和可做的下一步，既不摘原文，也不把本机操作说成生成失败', async () => {
    await i18n.changeLanguage(locale)
    const heading = i18n.t(operation)
    for (const cause of [
      new Error(privateLine), '请填写服务地址', null, { message: privateLine },
      { toString: () => { throw Error('must not stringify') } },
      { get message() { throw Error('must not read getters') } },
      Object.create({ code: 'receipt_expired' }),
      'NOMI_ERR::reference-missing?null:: damaged',
    ]) {
      const text = userFailureText(operation, cause)
      expect(text).toContain(heading)
      expect(text).toContain(i18n.t(check))
      expect(text).not.toContain(i18n.t('generationCommon.observability.error.unknown.reason'))
      expect(text).not.toMatch(/PRIVATE|请填写服务地址|\{\{/)
    }
    expect(userFailureText(operation, privateLine, 'common.reload')).toContain(i18n.t('common.reload'))
    expect(userFailureText(operation, privateLine, null)).toBe(heading)
    expect(userFailureText(privateLine as typeof operation, privateLine)).not.toContain(privateLine)
    expectTypeOf<string>().not.toMatchTypeOf<UserText>()
    expectTypeOf<string>().not.toMatchTypeOf<Parameters<typeof userFailureText>[0]>()
    expectTypeOf(projectOperationFailureText('save', new Error(privateLine), i18n.t)).toEqualTypeOf<UserText>()
  })

  it('保留本机素材导入回执的磁盘拒绝原因，并给出重试前的操作', async () => {
    await i18n.changeLanguage(locale)
    let failure: unknown
    try {
      unwrapAssetImportResult({ ok: false, failure: { code: 'capability_execution_failed', reason: 'no-disk-space' } })
    } catch (error) {
      failure = error
    }
    const text = userFailureText('generationCommon.node.assetDrop.uploadFailed', failure)
    expect(text).toContain(i18n.t('assetLibrary.importNoRoom'))
    expect(text).toMatch(locale === 'en' ? /free up.*project.*drive.*try again/i : /项目所在磁盘.*重试/)
    expect(text).not.toContain(i18n.t(check))
    const mib = 1024 ** 2
    const measured = new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space',
      diskSpace: { fileBytes: 2 * mib, freeBytes: 90 * mib, neededBytes: 102 * mib } })
    const withSizes = userFailureText('generationCommon.node.assetDrop.uploadFailed', measured)
    for (const quantity of ['2.0MB', '90.0MB', '12.0MB']) expect(withSizes).toContain(quantity)
  })

  it('图没存下来时只说没存下来的原因，不说图读不进画布', async () => {
    await i18n.changeLanguage(locale)
    const claim = i18n.t('generationCommon.imageToolbar.editFailed')
    for (const reason of ['project-not-writable', 'media-write-failed', 'no-disk-space'] as const) {
      const text = userFailureText('generationCommon.imageToolbar.editFailed',
        new AssetImportError({ code: 'capability_execution_failed', reason }), null)
      expect(text).not.toContain(claim)
      expect(text.length).toBeGreaterThan(0)
    }
    expect(userFailureText('generationCommon.imageToolbar.editFailed', new Error('Unable to load image.'), null)).toContain(claim)
  })

  it('机器码选择词典，原报错、上游详情和不可信插值没有进入提示的通道', async () => {
    await i18n.changeLanguage(locale)
    const marked = tagNomiError('connector-invalid', privateLine)
    for (const error of [new Error(marked), { code: 'connector-invalid', message: privateLine }]) {
      const text = userFailureText(operation, error)
      expect(text).toContain(i18n.t('generationCommon.observability.error.connectorInvalid.reason'))
      expect(text).toContain(i18n.t('generationCommon.observability.error.connectorInvalid.hint'))
      expect(text).not.toMatch(/PRIVATE|NOMI_ERR/)
    }
    expect(userFailureText(operation, { laneCode: 'agent_lane_owner_mismatch' })).toContain(i18n.t('agentLaneError.agent_lane_owner_mismatch'))
    expect(userFailureText(operation, { code: 'generation_operation_not_found' })).toContain(i18n.t('agentToolFailure.generation_operation_not_found'))
    const hint = toolUserActionHint('human_approval_required')!
    expect(userFailureText(operation, { code: 'human_approval_required' })).toContain(locale === 'en' ? hint.en : hint.zh)
    for (const code of ['custom-script-failed', 'asset-upload-failed', 'local-processing', 'api-key-missing'] as const) {
      const error = tagNomiError(code, privateLine + '\nstack', { subject: privateLine, defaultValue: privateLine, detail: privateLine })
      expect(userFailureText(operation, error)).not.toMatch(/PRIVATE|NOMI_ERR|stack|\{\{/)
    }
  })

  it.each([
    'node_generation_in_flight: active',
    encodeStructuredErrorMessage({ code: 'production_shot_claimed', reason: 'needs_reconcile' }, 'claimed'),
  ])('已有任务或扣费不明时只提示核对，不提议再发（%#）', async raw => {
    await i18n.changeLanguage(locale)
    const text = userFailureText('taskCenter.actionFailedTitle', raw)
    expect(text).toContain(i18n.t(check))
    expect(text).not.toContain(i18n.t('generationCommon.observability.action.releaseRegenerate.main'))
    expect(text).not.toContain(i18n.t('libraries.sidebar.regenerateDerived'))
    expect(text).not.toMatch(/再生成|retry|try again|regenerate|send again/i)
  })

  it('使用分类给的原因和动作，结果未明时不带入重试或不扣费承诺', async () => {
    await i18n.changeLanguage(locale)
    const raw = await fiveFailureRaws()
    const text = userFailureText(operation, raw.ratelimit)
    expect(text).toContain(i18n.t(operation))
    expect(text).toContain(i18n.t('generationCommon.observability.error.quota.reason'))
    expect(text).toContain(i18n.t('generationCommon.observability.error.quota.hint'))
    const pending = userFailureText(operation, raw['unknown-result'], 'common.retry')
    expect(pending).toContain(i18n.t('generationCommon.observability.error.submissionUnknown.reason'))
    expect(pending).not.toMatch(/重试|再试|retry|try again|不扣费|not charged/i)
    const refused = userFailureText(operation, raw.rejected)
    expect(refused).toContain(i18n.t('generationCommon.observability.error.requestRejected.reason'))
    expect(refused).not.toContain(i18n.t('generationCommon.error.technicalDetails'))
    expect(refused).not.toMatch(/Idempotency|technical details|http/i)
  })

  it('发送前因项目不可用被拦下时直说项目不可用，不说没拿到生成结果或先核对结果', async () => {
    await i18n.changeLanguage(locale)
    const err = new Error(encodeStructuredErrorMessage(
      { code: 'project_unavailable', reason: 'project_unavailable' },
      'Project is unavailable: proj-1',
    ))
    const text = userFailureText('generationCommon.batchPlan.runFailed', err)
    expect(text).toContain(i18n.t('generationCommon.production.canvasLanding.actionFailure.projectUnavailable'))
    expect(text).not.toContain(i18n.t('generationCommon.batchPlan.runFailed'))
    expect(text).not.toContain(i18n.t(check))
  })
})
