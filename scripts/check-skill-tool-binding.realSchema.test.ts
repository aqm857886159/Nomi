// 字段名对账对着**真** schema 跑（node-test 里是假 schema，证不了剥壳读得进 `z.lazy`、证不了真 draft_shots 收不收）。
// 2026-12-13 轨迹 a0065655：技能教 `storyboard.keyframe.modelKey` / 每镜 `modelId`，真模型面只收 `model`，13 镜里 8 镜被拒。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { VERB_DECLARATIONS } from '../electron/shared/agentCapabilities/verbDeclarations'
import { declaredToolsOf, findUnknownFieldNames } from './skill-tool-binding-lib.mjs'
import { findInvalidSkillReferences } from './skill-tool-references'
import { facesOf, retiredFor } from './skill-tool-binding-faces'
import { toRuntimeJsonSchema } from '../electron/shared/agentCapabilities/modelVisibleJsonSchema'
import { issuesFromZod, renderToolInputIssue } from '../electron/shared/agentLane/toolInputIssues'

const skillPath = (name: string) => path.join(__dirname, '..', 'skills', name, 'SKILL.md')
const readSkill = (name: string) => fs.readFileSync(skillPath(name), 'utf8')
const unknownNamesIn = (source: string) => {
  const faces = facesOf(declaredToolsOf(source))
  return findUnknownFieldNames(source, faces, retiredFor(faces)).map((hit) => `${hit.why}:${hit.name}@${hit.line}`)
}

describe('技能字段名 ↔ 真模型面 schema', () => {
  const planner = readSkill('workbench-storyboard-planner')

  it('正例：现在的分镜技能一个字段名都对得上（含 storyboard.keyframe.* 那一段 z.lazy）', () => {
    expect(unknownNamesIn(planner)).toEqual([])
  })

  it('反例 1：把技能改回 `storyboard.keyframe.modelKey` → 红；还原 → 绿', () => {
    const broken = planner.replace('`storyboard.keyframe.model`', '`storyboard.keyframe.modelKey`')
    expect(broken).not.toBe(planner)
    expect(unknownNamesIn(broken).some((hit) => hit.startsWith('path:storyboard.keyframe.modelKey'))).toBe(true)
    expect(unknownNamesIn(planner)).toEqual([])
  })

  it('反例 1b：每镜写回 `modelId` / 花括号形状写回 modelKey / modelVendor / params → 都红', () => {
    expect(unknownNamesIn(planner.replace('- `model` / `modeId` / `parameters`', '- `modelId` / `modeId` / `parameters`')).length).toBeGreaterThan(0)
    const shape = planner.replace('{ enabled: true, prompt, model?, modeId? }', '{ enabled: true, prompt, modelKey?, modelVendor?, modeId?, params? }')
    expect(new Set(unknownNamesIn(shape).map((hit) => hit.split('@')[0]))).toEqual(
      new Set(['retired:modelKey', 'retired:modelVendor', 'retired:params']))
  })

  it('不误伤：另外两份挂了工具的技能（含点路径、花括号形状）整份都绿', () => {
    for (const name of ['workbench-generation', 'workbench-fixation-planner', 'brand-promo', 'drama-short']) {
      expect(unknownNamesIn(readSkill(name)), name).toEqual([])
    }
  })

  it('点名的这几份技能：声明了工具，且至少有一个工具在注册表里有模型面（对账的前提不是空的；全部技能由门岗本体扫）', () => {
    for (const name of ['workbench-storyboard-planner', 'workbench-generation']) {
      const declared = declaredToolsOf(readSkill(name))
      expect(declared.length, name).toBeGreaterThan(0)
      expect(facesOf(declared).size, name).toBeGreaterThan(0)
    }
  })
})

describe('13 镜最小输入：按技能写法走真 prepareArguments → schema.safeParse', () => {
  const planner = readSkill('workbench-storyboard-planner')
  const draft = VERB_DECLARATIONS.find((verb) => verb.name === 'draft_shots')!

  /** 13 镜，后 8 镜（序号 5–12）填关键帧模型；键名取自技能正文里写的 `storyboard.keyframe.<键>`。 */
  const thirteenShots = (keyframeKey: string, shotKey: string) => ({
    shots: Array.from({ length: 13 }, (_, i) => ({
      title: `镜头 ${i + 1}`, prompt: '海平面升起太阳，固定机位', taskKind: 'text_to_video', durationSec: 4,
      [shotKey]: 'wan-2-5@apimart',
      storyboard: { keyframe: { enabled: true, prompt: '日出前的海平线', ...(i >= 5 ? { [keyframeKey]: 'z-image@kie' } : {}) } },
    })),
  })
  const issuesOf = (args: unknown) => {
    const prepared = draft.prepareArguments ? draft.prepareArguments(args) : args
    const result = draft.schema.safeParse(prepared)
    return result.success ? [] : result.error.issues
  }

  it('技能正文教的键 = 模型面的键：照它写，0 条 issue', () => {
    const keyframeKey = /`storyboard\.keyframe\.(\w+)`/.exec(planner)![1]!
    const shotKey = /\*\*`(\w+)` \/ `modeId` \/ `parameters`\*\*/.exec(planner)![1]!
    expect(issuesOf(thirteenShots(keyframeKey, shotKey))).toEqual([])
  })

  it('旧技能写法：关键帧写 modelKey、每镜写 modelId → 与轨迹一致：关键帧 8 条、每镜 13 条，全是 unrecognized_keys', () => {
    const issues = issuesOf(thirteenShots('modelKey', 'modelId'))
    const paths = issues.map((issue) => issue.path.join('.'))
    for (let i = 5; i <= 12; i += 1) expect(paths).toContain(`shots.${i}.storyboard.keyframe`)
    expect(issues.every((issue) => issue.code === 'unrecognized_keys')).toBe(true)
  })

  it('拒收正文：旧名写进关键帧 / 每镜，第一条就带最近的合法键（modelKey → model），走真 JSON schema', () => {
    const jsonSchema = toRuntimeJsonSchema(draft.schema)
    const args = thirteenShots('modelKey', 'modelId')
    const issues = issuesOf(args)
    const rendered = issuesFromZod(issues as never, draft.prepareArguments ? draft.prepareArguments(args) : args, jsonSchema)
    const keyframe = rendered.find((issue) => issue.path === 'shots.5.storyboard.keyframe.modelKey')
    expect(keyframe, JSON.stringify(rendered.slice(0, 3))).toMatchObject({ kind: 'unknown_field', nearest: 'model' })
    expect(renderToolInputIssue(keyframe!)).toContain('model')
    const shot = rendered.find((issue) => issue.path === 'shots.0.modelId')
    expect(shot, 'modelId 写在每镜上').toMatchObject({ kind: 'unknown_field', nearest: 'model' })
  })
})

describe('SKILL.md 动词与时间轴操作', () => {
  const skill = (body: string) => '---\nname: synthetic\n---\n' + body
  const invalid = (body: string) => findInvalidSkillReferences(skill(body))
  const release = fs.readFileSync(path.join(__dirname, '..', 'agent-skills/release-media-pack/SKILL.md'), 'utf8')
  const warning = release.split('\n').find(line => line.includes('无对应动词') && line.includes('edit_timeline'))!

  it('未声明工具的技能也拒绝虚构动词，指出行号和名字', () => {
    expect(invalid('先用 `read_timeline`，再调用 `invent_a_shot`。')).toMatchObject([{ line: 4, name: 'invent_a_shot' }])
    expect(invalid('`nomi_mock_tool(target="x")`')).toMatchObject([{ name: 'nomi_mock_tool' }])
    expect(invalid('`read_timeline / invent_a_shot`')).toMatchObject([{ name: 'invent_a_shot' }])
    expect(invalid('用 `teleport`。')).toMatchObject([{ name: 'teleport' }])
    expect(invalid('Call `teleport`.')).toMatchObject([{ name: 'teleport' }])
  })

  it('顶层和阶段工具从 YAML 读取，不漏掉行内列表', () => {
    const source = '---\nmetadata:\n  nomi:\n    tools: [read_timeline]\n    stages:\n      - tools: [invent_a_shot]\n---\n'
    expect(findInvalidSkillReferences(source)).toMatchObject([{ name: 'invent_a_shot' }])
  })

  it.each([
    '`edit_timeline` 的 `teleport` 操作',
    '`edit_timeline` op=teleport',
    '`edit_timeline.teleport`',
    '`edit_timeline(teleport)`',
    '`edit_timeline` 的操作：`move`、`teleport`',
    '不要改画布，用 `edit_timeline` 执行 `teleport`',
    '`edit_timeline({operations: [{kind: "move"}, {kind: "teleport"}]})`',
    '`edit_timeline`\n```json\n{"operations": [\n  {"kind": "teleport"}\n]}\n```',
  ])('虚构操作报红 %s', body => {
    expect(invalid(body)).toMatchObject([{ name: 'teleport' }])
  })

  it.each([
    '再用 `edit_timeline` 把已生成的镜头按镜序排入时间轴',
    '用 `edit_timeline` 按镜序排片',
    '用 `edit_timeline` 按镜序排布或调整时间轴',
    'goal: 把已生成镜头按故事顺序排入时间轴',
    'Use `edit_timeline` to append a shot to the track.',
    'Place generated shots onto the timeline with `edit_timeline`.',
    '`edit_timeline` insert shot onto track',
    '用 `edit_timeline` 将镜头放到主轨上',
    '用 `edit_timeline` 将生成的镜头排到轨道上',
    '用 `edit_timeline` 在时间轴插入新镜头',
    '用 `edit_timeline` 把视频追加到轨道，不能用画布模拟。',
    '用 `edit_timeline` 按镜序排片，不要改变镜头内容。',
  ])('拒绝上轨承诺 %s', body => expect(invalid(body)).not.toEqual([]))

  it('真实警告通过，同一行后面的错误仍报红', () => {
    expect(warning).toContain('无对应动词')
    expect(invalid(warning)).toEqual([])
    expect(invalid('不要用 `edit_timeline` 把镜头排入时间轴。')).toEqual([])
    expect(invalid('Do not use `edit_timeline` to append shots to a track.')).toEqual([])
    expect(invalid('`edit_timeline` 不支持 `insert`。')).toEqual([])
    expect(invalid(warning + ' 再用 `edit_timeline` 按镜序排片。')).not.toEqual([])
  })

  it('传输方法不能充当剪辑 kind，模型动词也不能充当操作', () => {
    expect(invalid('`edit_timeline` kind: `apply_edit_plan`')).toMatchObject([{ name: 'apply_edit_plan' }])
    expect(invalid('`edit_timeline` 的 `summary` 操作')).toMatchObject([{ name: 'summary' }])
    expect(invalid('`edit_timeline` 的 `generate` 操作')).toMatchObject([{ name: 'generate' }])
  })

  it('保留合法剪辑、宿主方法、模型参数与外部工具名', () => {
    expect(invalid([
      '用 `anchorIds` 引用 `image-1`，用 `first_frame` 连到视频。',
      '用 `pnpm run intake:radar --local-dir <目录>` 查看样本。',
      '先用 `read_timeline`，再用 `edit_timeline` 移动已有片段。',
      '`edit_timeline` 的 `trim`、`source-window` 和 `clip-framing`',
      'Use `edit_timeline` to add a transition between clips.',
      'Use `edit_timeline` to move an existing clip to a different track.',
      '`edit_timeline` operations: [{kind: "text", action: "add"}]',
      '`nomi_timeline_edit` operation: `apply_edit_plan` / `undo_timeline_edit`',
      '`nomi_read target=models`、`first_frame`、`image_to_video`、`negative_prompt`',
    ].join('\n'))).toEqual([])
  })
})
