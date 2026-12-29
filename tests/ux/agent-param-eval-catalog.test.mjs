import { describe, expect, it } from 'vitest'
import { classifyPaidRequest } from '../../evals/agent-editing/chat.mjs'
import { evaluationModels, requireEvaluationCatalog, requireEmptyPlan } from './agent-param-eval-catalog.mjs'

describe('参数评测开跑条件', () => {
  const brain = { vendorKey: 'apimart', modelKey: 'deepseek-v4-pro' }
  const usable = { image: 1, video: 1, audioSwitch: true, fastVariant: true }

  it('新建项目附带两镜示例时，不能把它们算进要求一镜的答案', () => {
    expect(() => requireEmptyPlan([])).not.toThrow()
    expect(() => requireEmptyPlan([{ shotId: 'shot-1' }, { shotId: 'shot-2' }])).toThrow(/2 镜/)
  })

  it.each(['image', 'video', 'audioSwitch', 'fastVariant'])('缺 %s 时在第一题前停止', (field) => {
    expect(() => requireEvaluationCatalog({ ...usable, [field]: 0 })).toThrow(field)
  })

  it('同一家列出图和视频，文字转发器拒绝媒体创建', () => {
    expect(requireEvaluationCatalog(usable)).toEqual(usable)
    expect(evaluationModels(brain).map((model) => model.modelKey)).toEqual(['deepseek-v4-pro', 'gpt-image-2', 'doubao-seedance-2.0'])
    expect(() => evaluationModels({ ...brain, vendorKey: 'another' })).toThrow('同一供应商')
    expect(classifyPaidRequest('/v1/chat/completions', 'POST', brain)).toMatchObject({ protocol: 'openai' })
    for (const endpoint of ['/v1/images/generations', '/v1/images/edits', '/v1/videos/generations', '/v1/videos']) {
      expect(classifyPaidRequest(endpoint, 'POST', brain)).toBeNull()
    }
  })
})
