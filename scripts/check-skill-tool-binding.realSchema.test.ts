// 用三个已发布的写镜头 schema 核对技能里教的字段，再把实际示例送过准备和解析两层。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { VERB_DECLARATIONS } from '../electron/shared/agentCapabilities/verbDeclarations'
import { declaredToolsOf, findFalsePairs, findUnknownFieldNames } from './skill-tool-binding-lib.mjs'
import { findInvalidSkillReferences } from './skill-tool-references'
import { faceByTool, facesOf, retiredFor } from './skill-tool-binding-faces'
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

  it('分镜技能覆盖三个动词，字段与当前模型面一致', () => {
    expect(declaredToolsOf(planner)).toEqual(expect.arrayContaining(['add_anchors', 'add_shots', 'update_shots']))
    expect(unknownNamesIn(planner)).toEqual([])
  })

  it('在某镜里误放首帧模型，即便整批允许，仍是错误路径', () => {
    const broken = planner.replace('`shots[].prompt`', '`shots[].firstFrameModel`')
    expect(broken).not.toBe(planner)
    expect(unknownNamesIn(broken).some(hit => hit.startsWith('path:shots.firstFrameModel'))).toBe(true)
  })

  it('写回宿主私有身份和参数字段能报出每个旧名', () => {
    expect(unknownNamesIn(planner.replace('**`model` / `modeId`', '**`modelId` / `modeId`')).length).toBeGreaterThan(0)
    const shape = planner.replace('{ name, value }', '{ name, value, modelKey?, modelVendor?, params? }')
    expect(new Set(unknownNamesIn(shape).map(hit => hit.split('@')[0]))).toEqual(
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

describe('技能不再教造不出来的卡（2026-12-27：风格卡建了等于没建）', () => {
  // 门岗本体扫全部技能；这里拿改之前那几句原话，对真 schema 验它会红，也验真技能是绿的。
  const falsePairs = (source: string) => findFalsePairs(source, faceByTool, retiredFor(faceByTool)).map(hit => `${hit.field}=${hit.value}`)

  it('旧原话：风格卡、文字卡、作用范围都红', () => {
    expect(falsePairs('- **品牌风格/色** → `kind: "style"`、`carrier: "text"`、`scope: "all"`：自动拼进每镜')).toEqual(['carrier=text', 'scope=all'])
    expect(falsePairs('为角色/场景等视觉 anchor（`carrier: visual`）生成参考图')).toEqual(['carrier=visual'])
  })

  it('真技能和收得下的写法是绿的', () => {
    for (const name of ['director-consistency', 'director-art-design', 'brand-promo', 'creation-edit', 'workbench-generation']) expect(falsePairs(readSkill(name)), name).toEqual([])
  })
})

describe('13 镜最小输入：按技能写法走真 prepareArguments → schema.safeParse', () => {
  const planner = readSkill('workbench-storyboard-planner')
  const draft = VERB_DECLARATIONS.find(verb => verb.name === 'add_shots')!
  const thirteenShots = (first: string, model: string) => ({
    media: 'video', [model]: 'wan-2-5@apimart', [first]: 'z-image@kie',
    shots: Array.from({ length: 13 }, (_, i) => ({
      title: `镜头 ${i + 1}`, prompt: '海平面升起太阳，固定机位', durationSec: 4,
      ...(i >= 5 ? { firstFramePrompt: '日出前的海平线' } : {}),
    })),
  })
  const issuesOf = (args: unknown) => {
    const prepared = draft.prepareArguments ? draft.prepareArguments(args) : args
    const result = draft.schema.safeParse(prepared)
    return result.success ? [] : result.error.issues
  }

  it('技能里给的批量模型键和首帧模型键能写入 13 镜，八镜有首帧', () => {
    const first = /首帧图片模型填 `(\w+)`/.exec(planner)![1]!
    const model = /视频模型填 `(\w+)`/.exec(planner)![1]!
    expect(issuesOf(thirteenShots(first, model))).toEqual([])
  })

  it('三段示例逐段通过自己所用的真实工具', () => {
    const examples = [...planner.matchAll(/```json\s+([\s\S]*?)```/g)]
    expect(examples).toHaveLength(3)
    for (const [i, name] of ['add_anchors', 'add_shots', 'update_shots'].entries()) {
      const verb = VERB_DECLARATIONS.find(entry => entry.name === name)!
      const args = JSON.parse(examples[i]![1]!)
      expect(verb.schema.safeParse(verb.prepareArguments?.(args) ?? args).success, name).toBe(true)
    }
  })

  it('逐镜写入旧模型名及旧首帧对象，13 个位置全部拒绝，八个旧首帧也报到具体的镜头', () => {
    const sample = thirteenShots('firstFrameModel', 'model')
    const args = { ...sample, shots: sample.shots.map((row, i) => ({ ...row, modelId: 'other',
      ...(i >= 5 ? { storyboard: { keyframe: { modelKey: 'x' } } } : {}) })) }
    const issues = issuesOf(args)
    expect(issues.every(issue => issue.code === 'unrecognized_keys')).toBe(true)
    const rendered = issuesFromZod(issues as never, args, toRuntimeJsonSchema(draft.schema))
    const paths = issues.flatMap(issue => issue.code === 'unrecognized_keys' ? issue.keys.map(key => [...issue.path, key].join('.')) : [])
    expect(paths.filter(key => key.endsWith('.modelId'))).toEqual(sample.shots.map((_, i) => `shots.${i}.modelId`))
    expect(paths.filter(key => key.endsWith('.storyboard'))).toEqual(sample.shots.slice(5).map((_, i) => `shots.${i + 5}.storyboard`))
    expect(rendered).toHaveLength(8) // The model gets the bounded list, not all 21 errors.
    expect(renderToolInputIssue(rendered.find(issue => issue.path === 'shots.5.storyboard')!)).toContain('shots.5.storyboard')
  })

  it('顶层错误模型名要给可用的近似键', () => {
    const args = thirteenShots('firstFrameModell', 'modell')
    const rendered = issuesFromZod(issuesOf(args) as never, args, toRuntimeJsonSchema(draft.schema))
    for (const name of ['firstFrameModel', 'model']) {
      expect(rendered.find(issue => issue.path === name + 'l')).toMatchObject({ kind: 'unknown_field', nearest: name })
    }
  })
})

describe('SKILL.md 动词与时间轴操作', () => {
  const skill = (body: string) => '---\nname: synthetic\n---\n' + body
  const invalid = (body: string) => findInvalidSkillReferences(skill(body))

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
    '`nomi_timeline_edit` 的 `teleport` 操作',
    '`nomi_timeline_edit` op=teleport',
    '`nomi_timeline_edit.teleport`',
    '`nomi_timeline_edit(teleport)`',
    '`nomi_timeline_edit` 的操作：`move`、`teleport`',
    '不要改画布，用 `nomi_timeline_edit` 执行 `teleport`',
    '`nomi_timeline_edit({operations: [{kind: "move"}, {kind: "teleport"}]})`',
    '`nomi_timeline_edit`\n```json\n{"operations": [\n  {"kind": "teleport"}\n]}\n```',
  ])('虚构操作报红 %s', body => {
    expect(invalid(body)).toMatchObject([{ name: 'teleport' }])
  })

  it('镜头能直接放上时间轴：技能教的是真有的工具，写成没有的照样红', () => {
    const generation = readSkill('workbench-generation')
    expect(generation).toMatch(/用 `add_clips` 按分镜号/)
    for (const name of ['workbench-generation', 'brand-promo', 'drama-short', 'skill-author']) expect(findInvalidSkillReferences(readSkill(name)), name).toEqual([])
    expect(findInvalidSkillReferences(generation.replace('`add_clips` 按分镜号', '`arrange_shots` 按分镜号'))).toMatchObject([{ name: 'arrange_shots' }])
    expect(invalid('goal: 把已生成镜头按故事顺序排入时间轴')).toEqual([])
    expect(invalid('Use `nomi_timeline_edit` to append a shot to the track.')).toEqual([])
    expect(invalid('`nomi_timeline_edit` 不支持 `insert`。')).toEqual([])
  })

  it('传输方法不能充当剪辑 kind，模型动词也不能充当操作', () => {
    expect(invalid('`nomi_timeline_edit` kind: `apply_edit_plan`')).toMatchObject([{ name: 'apply_edit_plan' }])
    expect(invalid('`nomi_timeline_edit` 的 `summary` 操作')).toMatchObject([{ name: 'summary' }])
    expect(invalid('`nomi_timeline_edit` 的 `generate` 操作')).toMatchObject([{ name: 'generate' }])
  })

  it('保留合法剪辑、宿主方法、模型参数与外部工具名', () => {
    expect(invalid([
      '用 `anchorIds` 引用 `image-1`，用 `first_frame` 连到视频。',
      '用 `pnpm run intake:radar --local-dir <目录>` 查看样本。',
      '先用 `read_timeline`，再用 `nomi_timeline_edit` 移动已有片段。',
      '`nomi_timeline_edit` 的 `trim`、`source-window` 和 `clip-framing`',
      'Use `nomi_timeline_edit` to add a transition between clips.',
      'Use `nomi_timeline_edit` to move an existing clip to a different track.',
      '`nomi_timeline_edit` operations: [{kind: "text", action: "add"}]',
      '`nomi_timeline_edit` operation: `apply_edit_plan` / `undo_timeline_edit`',
      '`nomi_read target=models`、`first_frame`、`image_to_video`、`negative_prompt`',
    ].join('\n'))).toEqual([])
  })
})
