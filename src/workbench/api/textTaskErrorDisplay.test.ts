// D7（协调 10-21 定：先写测试证实，再在本 PR 修，不加新文案）。
//
// 文本任务的错误经 IPC 过来时带着结构化标记（`NOMI_VENDOR_ERR_B64::<base64>:: 人话`）：文本节点的错误卡用
// classifyError 读它、剥掉它再给人看。可提示词优化、翻译、AI 起草脚本这三处直接把 `e.message` 摆上界面，
// 服务商一报错，用户看到的就是一长串 base64。这里证两件事：
//   ① 真实的那句错误（主进程真编出来的标记串）经这三处的展示函数后，只显示本地化原因和下一步；
//   ② 帮写和翻译只进共用改写控制器。真正发请求的地方都走同一个展示函数。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { vendorErrorFromRuntimeFacts } from '../../../electron/ai/runtimeVendorError'
import { desktopT } from '../../../electron/desktopStrings'
import { VendorRequestError, encodeVendorErrorMessage } from '../../../electron/vendor/vendorHttp'
import { classifyGenerationError } from '../observability/classifyError'
import { textTaskFailureText } from './taskApi'

const repoRoot = path.resolve(__dirname, '../../..')
const markerMessage = encodeVendorErrorMessage(new VendorRequestError('（HTTP 429）Too many requests, slow down', {
  vendorKey: 'relay', method: 'POST', url: 'https://relay.example.test/v1/chat/completions', httpStatus: 429,
  upstreamMsg: 'Too many requests, slow down', category: 'quota', retryable: true,
}))

describe('文本任务错误给人看的那一句', () => {
  it('主区只用本地化原因和下一步，技术原话仍可读取', () => {
    expect(markerMessage).toContain('NOMI_VENDOR_ERR_B64::')
    const shown = textTaskFailureText(new Error(markerMessage))
    expect(shown).not.toContain('NOMI_VENDOR_ERR_B64')
    const report = classifyGenerationError(markerMessage)
    expect(shown).toBe([report.reason, report.hint].join(' '))
    expect(shown).not.toContain('Too many requests')
    expect(report.raw).toContain('Too many requests, slow down')
  })

  it('断流错误过桥后保留完整的本地化提示', () => {
    const message = desktopT('textTask.streamCut')
    const error = vendorErrorFromRuntimeFacts({ kind: 'timeout', neverSent: false, message }, 'provider')
    expect.assert(error)
    const marked = encodeVendorErrorMessage(error)
    const shown = textTaskFailureText(new Error(marked))
    // 和画布节点上的错误提示同一套话：标题 + 主进程说清是哪一种的那句。这里不再自己单开一支。
    const report = classifyGenerationError(marked)
    expect(report.hint).toBe(message)
    expect(shown).toBe([report.reason, message].join(' '))
    expect(shown).not.toContain('NOMI_VENDOR_ERR_B64')
  })

  it('没有标记的错误也用本地化说明；不是 Error 的给空串（调用方用自己的兜底文案）', () => {
    const shown = textTaskFailureText(new Error('relay upstream failed'))
    expect(shown.trim()).not.toBe('')
    expect(shown).not.toContain('relay upstream failed')
    expect(textTaskFailureText('boom')).toBe('')
  })

  it.each([
    'src/workbench/generationCanvas/nodes/nodePromptRewrite.tsx',
    'src/workbench/generationCanvas/nodes/NodePromptOptimizer.tsx',
    'src/workbench/generationCanvas/nodes/NodePromptTranslator.tsx',
    'src/workbench/generationCanvas/nodes/NodePromptAssistNotice.tsx',
  ])('%s 只交给改写会话，不直接发文本任务或拼装错误', (file) => {
    const source = readFileSync(path.join(repoRoot, file), 'utf8')
    expect(source).toContain('controller')
    expect(source).not.toMatch(/taskApi|runWorkbenchTextTask|\.message\b/)
  })

  it.each([
    'src/ui/onboarding/CustomCallEditor.tsx',
    'src/workbench/creation/aiRewrite/rewriteModel.ts',
  ])('%s 的文本任务错误走 textTaskFailureText，不直接摆 e.message', (file) => {
    const source = readFileSync(path.join(repoRoot, file), 'utf8')
    expect(source).toContain('textTaskFailureText(')
    // 文本任务那一处 catch 的旧写法（三处各一种拼法）。
    expect(source).not.toMatch(/setError\(e instanceof Error \? e\.message|reason: e\.message|setAiError\(e instanceof Error \? e\.message/)
  })
})
