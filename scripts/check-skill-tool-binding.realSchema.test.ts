// 字段名对账对着**真** schema 跑（node-test 里是假 schema，证不了剥壳读得进 `z.lazy`、证不了真 draft_shots 收不收）。
// 2026-12-13 轨迹 a0065655：技能教 `storyboard.keyframe.modelKey` / 每镜 `modelId`，真模型面只收 `model`，13 镜里 8 镜被拒。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { VERB_DECLARATIONS } from '../electron/shared/agentCapabilities/verbDeclarations'
import { declaredToolsOf, findUnknownFieldNames } from './skill-tool-binding-lib.mjs'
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

  it('每份声明了工具的技能：至少有一个声明的工具在注册表里有模型面（对账的前提不是空的）', () => {
    for (const entry of fs.readdirSync(path.join(__dirname, '..', 'skills'))) {
      const file = skillPath(entry)
      if (!fs.existsSync(file)) continue
      const declared = declaredToolsOf(fs.readFileSync(file, 'utf8'))
      if (declared.length > 0) expect(facesOf(declared).size, entry).toBeGreaterThan(0)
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
