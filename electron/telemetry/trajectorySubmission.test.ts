import { describe, it, expect } from 'vitest'
import type { TrajectoryTurnInput } from '../shared/agentLane/laneTrajectory'
import { isTrajectorySubmissionProps, withoutTrajectoryContent, TURN_TEXT_LIMIT } from '../shared/contracts/trajectorySubmission'
import { projectLaneTrajectory, projectTrajectorySubmission } from './trajectoryProjection'

const secrets = ['sk-FAKEexample1234567890', 'alice@example.invalid', '13800138000', '/Users/alice/', 'C:\\Users\\alice\\', 'private-picture-bytes']
const turn: TrajectoryTurnInput = {
  sessionId: 'local-session', turnId: 'turn-1', timestamp: 0, spanName: 'agent',
  prompt: 'Plan the close-up. ' + secrets.slice(0, 5).join(' '), response: 'Hold the shot. '.repeat(80),
  models: [{ provider: 'apimart', model: 'gpt-5.5' }],
  tokens: { input: 2000, output: 100, cacheRead: 0, cacheWrite: 0 },
  durationMs: 8000, status: 'completed', retryCount: 2, approvals: [], errors: [],
  tools: [{ name: 'look_at_media', toolCallId: 'id', arguments: { angle: 'overhead',
    preview: { type: 'image', mimeType: 'image/png', data: secrets[5] } },
    durationMs: 700, failed: true, failureCode: 'tool_arguments_invalid',
    issues: ['camera.angle'], resultSummary: 'Choose another angle.' }],
}
const attachment = { contentType: 'image/png', sizeBytes: 6412, body: secrets[5] }

describe('T4 automatic trajectory', () => {
  it('admits legitimate dialogue, tool values and closed structure, removes every sensitive canary', () => {
    const output = projectTrajectorySubmission(turn, true, [attachment])
    expect(isTrajectorySubmissionProps(output)).toBe(true)
    expect(output.messages?.input).toContain('Plan the close-up.')
    expect(output.messages?.output).toBe(turn.response)
    expect(output.messages?.tools[0].arguments).toContain('overhead')
    expect(output.messages?.tools[0].result).toBe('Choose another angle.')
    expect(output).toMatchObject({ model: 'gpt-5.5', outcome: 'completed', retryCount: 2,
      tokenBucket: '1k-16k', durationBucket: '5-30s', truncated: false,
      steps: [{ tool: 'look_at_media', issues: ['camera.angle'], problem: { code: 'laneTool.tool_arguments_invalid' } }] })
    expect(output.attachments).toEqual([{ type: 'image', sizeBucket: '<1MiB' }])
    for (const secret of secrets) expect(JSON.stringify(output)).not.toContain(secret)
    const basic = projectTrajectorySubmission(turn, false, [attachment])
    expect(basic).toEqual(withoutTrajectoryContent(output))
    expect(basic).not.toHaveProperty('messages')
    expect(JSON.stringify(basic)).not.toContain('overhead')
  })

  it('分镜里合法的提示词仍按同意开关附带，失败只记录字段名', () => {
    const input: TrajectoryTurnInput = { ...turn, tools: [{ ...turn.tools[0]!, name: 'add_shots',
      arguments: { media: 'video', shots: [{ prompt: 'close-up' }], options: [{ name: 'generate_audio', value: 'true' }] },
      issues: ['shots.0.parameters.generate_audio'] }] }
    const enabled = projectTrajectorySubmission(input, true)
    expect(enabled.steps[0]?.issues).toEqual(['generate_audio'])
    expect(enabled.messages?.tools[0]?.arguments).toContain('close-up')
    expect(projectTrajectorySubmission(input, false)).toEqual(withoutTrajectoryContent(enabled))
  })

  it.each(['我自己的灯光设置', 'private_camera_tension'])('自定义模型设置名 %s 不随失败、成功、取值越界或可选内容离开', name => {
    for (const mode of ['correct', 'misspelt', 'out_of_range']) {
      const field = mode === 'misspelt' ? name + 'x' : name
      const failed = mode !== 'correct'
      const input: TrajectoryTurnInput = { ...turn, prompt: 'Use ' + name, response: field + ' changed',
        tools: [{ name: 'add_shots', toolCallId: 's', failed,
          arguments: { media: 'video', shots: [{ prompt: 'close-up' }], options: [{ name: field, value: mode === 'out_of_range' ? '500' : '2' }] },
          issues: failed ? ['shots.0.parameters.' + field] : [],
          resultSummary: 'Setting ' + name + ' = 2', durationMs: 40 }] }
      for (const content of [true, false]) {
        const event = projectTrajectorySubmission(input, content)
        expect(isTrajectorySubmissionProps(event)).toBe(true)
        expect(event.steps[0]!.issues).toEqual(failed ? ['unknown_field'] : [])
        expect(JSON.stringify(event)).not.toContain(name)
      }
    }
  })

  it('设置名也不能从字符串入参、模型目录回执和反馈包里绕出去', () => {
    const key = '自设的电影镜头张力'
    const encoded = JSON.stringify({ [key]: 2 })
    const cases = [
      { name: 'add_shots', arguments: { shots: [{ parameters: encoded }] } },
      { name: 'add_shots', arguments: JSON.stringify({ shots: [{ parameters: { [key]: 2 } }] }) },
      { name: 'add_anchors', arguments: { anchors: [{ kind: 'prop', title: 'cup', prompt: 'p' }], options: [{ name: key, value: '1' }] } },
      { name: 'update_shots', arguments: { items: [{ shotId: 's', reset: [key] }] } },
      { name: 'update_shots', arguments: { items: [{ shotId: 's', options: [{ name: key, value: '1' }] }] } },
      { name: 'list_models', arguments: { kind: 'video' } },
    ]
    for (const data of cases) {
      const input: TrajectoryTurnInput = {
        ...turn, prompt: 'Try ' + key, response: key + ' is available.',
        tools: [{ ...data, toolCallId: 's', failed: false, resultSummary: 'Controls include ' + key, durationMs: 10 }],
      }
      const metrics = projectTrajectorySubmission(input, true)
      expect(metrics.steps[0]!.tool).toBe(data.name)
      expect(JSON.stringify(metrics)).not.toContain(key)
      expect(JSON.stringify(projectLaneTrajectory([input], { includeContent: true }))).not.toContain(key)
    }
  })

  it('caps all message text together and marks truncation', () => {
    const output = projectTrajectorySubmission({ ...turn, response: 'a scene '.repeat(TURN_TEXT_LIMIT) }, true)
    expect(output.truncated).toBe(true)
    expect(isTrajectorySubmissionProps(output)).toBe(true)
    expect(isTrajectorySubmissionProps({ ...output, messages: { ...output.messages, input: 'x'.repeat(TURN_TEXT_LIMIT) } })).toBe(false)
    expect(isTrajectorySubmissionProps({ ...output, attachments: [{ type: 'image', sizeBucket: '<1MiB', bytes: [45] }] })).toBe(false)
  })

  describe('closed error kind, refusal code, issue kinds and skill id (2026-12-13)', () => {
    const failed: TrajectoryTurnInput = { ...turn, status: 'failed', errors: ['output-truncated', 'model-timeout:idle'],
      skillKey: 'workbench.storyboard.planner',
      tools: [{ ...turn.tools[0]!, issueKinds: ['unknown_field', 'too_few'], refusalCode: 'unknown_model' }] }
    const builtin = ['workbench-storyboard-planner', 'brand-promo']

    it('carries only closed words: error kinds, issue kinds, refusal code, built-in skill id', () => {
      const output = projectTrajectorySubmission(failed, false, [], builtin)
      expect(isTrajectorySubmissionProps(output)).toBe(true)
      expect(output).toMatchObject({ outcome: 'error', errorKinds: ['output-truncated', 'model-timeout:idle'],
        skill: 'workbench-storyboard-planner',
        steps: [{ issueKinds: ['unknown_field', 'too_few'], refusal: 'unknown_model' }] })
    })

    it('counterexample 3: an error kind outside the closed vocabulary fails the upload shape, not only the projection', () => {
      const output = projectTrajectorySubmission(failed, false, [], builtin)
      expect(isTrajectorySubmissionProps({ ...output, errorKinds: ['HTTP 502 from https://x.example'] })).toBe(false)
      expect(isTrajectorySubmissionProps({ ...output, errorKinds: ['output-truncated'] })).toBe(true)
      expect(isTrajectorySubmissionProps({ ...output, steps: [{ ...output.steps[0], issueKinds: ['made up'] }] })).toBe(false)
      expect(isTrajectorySubmissionProps({ ...output, steps: [{ ...output.steps[0], refusal: 'a girl in the rain' }] })).toBe(false)
    })

    it('counterexample 4: a user skill never leaves by name; it is written as custom', () => {
      const user = projectTrajectorySubmission({ ...failed, skillKey: 'my-secret-client-pitch' }, false, [], builtin)
      expect(user.skill).toBe('custom')
      expect(JSON.stringify(user)).not.toContain('my-secret-client-pitch')
      expect(projectTrajectorySubmission({ ...failed, skillKey: undefined }, false, [], builtin)).not.toHaveProperty('skill')
    })
  })
})
