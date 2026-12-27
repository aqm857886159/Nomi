// `check:skill-tool-binding` 的阳性对照（R17：加规则必须先验它会红）。
//
// 每条判据都喂一份**假技能**，断言它会红；再喂反例，断言它不红。
// 三条阳性对照逐字用的是真实事故文本（2026-09-18 那次 Agent 4/5 轮不调工具的现场），
// 不是我编的样例——判据只有对着真事故红过，才算接住了它。
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { findFalseFieldValues, findFalsePairs, findEffectRestatements, findUnknownFieldNames, declaredToolsOf, objectShapeOf, faceTreeOf, retiredNamesOf, stringLiteralLines } from './skill-tool-binding-lib.mjs'

// 真相视图由调用方注入，正如生产里由 `resolveCapabilityAlias()` 派生。
const effects = new Map([['add_shots', 'reversible_write'], ['look_at_canvas', 'read'], ['generate', 'reversible_write']])
const withTools = (body) => `---\nname: x\nmetadata:\n  nomi:\n    tools:\n      - add_shots\n---\n${body}`
const findIn = (body, tools = ['add_shots']) => findEffectRestatements(withTools(body), tools, effects)

test('阳性 1 · 事故原句：泛指「写画布/生成类工具」，没点名任何工具也要红', () => {
  const hits = findIn('- **绝不调用写画布/生成类工具**——你只产出方案对象，落画布与生成由用户确认后系统处理。')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].kind, 'read_write')
  assert.deepEqual(hits[0].tools, [], '这一句正是「没点名工具」的形状——只认点名的话会漏掉事故本体')
})

test('阳性 2 · 点名工具 + 断言只读', () => {
  const hits = findIn('- `look_at_canvas`：只读，开工前可查画布上已有的角色卡。')
  assert.equal(hits.length, 1)
  assert.deepEqual(hits[0].tools, ['look_at_canvas'])
})

test('阳性 3 · 断言花不花钱（注册表事实，且当时已经写错了）', () => {
  const hits = findIn('用 `add_shots` 一次产出整份分镜方案。**不碰画布、不花额度。**')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].kind, 'money')
})

test('阴性 1 · 工作流意图不该红：技能自己的阶段门是它该写的内容', () => {
  assert.deepEqual(findIn('2. 用户确认后，用 `add_shots` 落节点；角色锚用 `arrange_canvas` 共用。'), [])
  assert.deepEqual(findIn('规划阶段不要调用 `generate`——用户说「生成」时才轮到它。'), [])
})

test('阴性 2 · 零工具技能整份跳过：writer-* 的剧作词汇不是在说工具', () => {
  const craft = '| 不可逆决定 | 角色做了不能撤回的事 | 签字、关门、开枪 |\n### 第二层：定向精读（只读标记段落）'
  assert.deepEqual(findEffectRestatements(withTools(craft), [], effects), [],
    '这条靠「声明零工具 ⇒ 不扫」在结构上排除，不靠豁免名单——名单的理由会过期')
})

test('declaredToolsOf 读的是 metadata.nomi.tools', () => {
  assert.deepEqual(declaredToolsOf(withTools('body')), ['add_shots'])
  assert.deepEqual(declaredToolsOf('---\nname: x\n---\nbody'), [])
})

// ── 第五类：字段该填什么值（2026-09-18 真机 5 次失败全是这一条）──────────────
//
// 阳性对照逐字用真实事故文本：技能写「`durationSec` 一律填 `0`」，而动词是 `z.number().positive()`。
// 模型照技能填、被 ajv 当场拒。判据只问「值过不过得了那个字段的 schema」，不问「有没有复述」。
const fieldSchemas = new Map([['add_shots', new Map([
  ['durationSec', { safeParse: (value) => ({ success: typeof value === 'number' && value > 0 }) }],
  ['parameters', { safeParse: (value) => ({ success: value !== null && typeof value === 'object' }) }],
  ['taskKind', { safeParse: (value) => ({ success: ['text_to_image', 'text_to_video'].includes(value) }) }],
])],
  // 注册表里的另一个工具。它必须在这份视图里，`list_models` 才会被当成引用而不是值——
  // 这一条是**注册表驱动**的证据：判据不认死名字，只认调用方给的那份真相视图。
  ['list_models', new Map()],
])
const falseValuesIn = (body) => findFalseFieldValues(withTools(body), ['add_shots'], fieldSchemas)

test('阳性对照：事故原句——技能规定的值过不了那个字段的 schema', () => {
  const found = falseValuesIn('  - `durationSec` 一律填 `0`；')
  assert.equal(found.length, 1)
  assert.equal(found[0].field, 'durationSec')
  assert.equal(found[0].value, 0)
})

test('值过得了就一声不吭——举合法例子不该被误伤', () => {
  assert.deepEqual(falseValuesIn('视频镜给 `durationSec`，比如 `5`。'), [])
  assert.deepEqual(falseValuesIn('`taskKind` 填 `text_to_image`。'), [])
})

test('裸标识符若是工具名/字段名就当引用，不当规定的值（第一版在这里假红过）', () => {
  // 注意 `list_models` 是从上面那份注册表视图里认出来的，不是写死在判据里的名字。
  // 真实文本：`list_models` 是工具名，被归给了前面最近的 `parameters`，object schema 收不下字符串。
  assert.deepEqual(
    falseValuesIn('- **`modelKey` / `modeId` / `parameters`**：用户已指定时才填（从 `list_models` 取准确值）。'),
    [],
    '「从 X 取值」不是「填 X」',
  )
})

test('字面值归它前面最近的那个字段——不是同一行就算同一个字段', () => {
  // 少了归属规则，`text_to_image` 会被拿去喂 durationSec 的 schema（不是数字 → 假红）。
  assert.deepEqual(falseValuesIn('`taskKind` 填 `text_to_image`，`durationSec` 省掉。'), [])
})

test('没声明工具的技能整份跳过——与上面同一条结构判据，不靠豁免名单', () => {
  assert.deepEqual(findFalseFieldValues('`durationSec` 一律填 `0`', [], fieldSchemas), [])
})

test('取字段要剥壳：superRefine 包一层之后 `.shape` 就没了（第一版在这里对 6 个动词空转）', () => {
  const bare = { shape: { durationSec: {} } }
  // ZodEffects（superRefine 的产物）把 object 藏在 `_def.schema` 里，自己没有 `.shape`。
  const refined = { _def: { schema: bare } }
  // ZodOptional / ZodDefault 藏在 `_def.innerType`；两层叠起来也要剥得开。
  const optionalRefined = { _def: { innerType: refined } }

  assert.equal(refined.shape, undefined, '前提：包过的节点确实读不到 `.shape`——这就是那个洞')
  assert.deepEqual(objectShapeOf(bare), bare.shape)
  assert.deepEqual(objectShapeOf(refined), bare.shape, 'superRefine 包过也要拿得到字段')
  assert.deepEqual(objectShapeOf(optionalRefined), bare.shape, '叠两层也要拿得到')
  assert.equal(objectShapeOf({ _def: {} }), undefined, '真没有字段表就老实返回 undefined')
})

// ── 第六类：字段名（2026-12-13，轨迹 a0065655：技能教 `keyframe.modelKey`，模型面只收 `model`，8 条 issue）──────────
//
// 假 schema 的形状逐字取自真的那一份：宿主面关键帧有 modelKey/modelVendor/params，
// 模型面把它们去掉、只留 `model`，而且整段包在 `z.lazy` 里（旧的剥壳链读不进 lazy，判据会对事故那一段空转）。
const hostKeyframe = z.object({ enabled: z.boolean().optional(), prompt: z.string().optional(), modelKey: z.string().optional(),
  modelVendor: z.string().optional(), modeId: z.string().optional(), params: z.record(z.unknown()).optional() })
const hostFace = z.object({ shots: z.array(z.object({ modelId: z.string().optional(), storyboard: z.object({ keyframe: hostKeyframe }) })) })
const modelFace = z.object({ shots: z.array(z.object({
  model: z.string().optional(), modeId: z.string().optional(), parameters: z.record(z.unknown()).optional(),
  storyboard: z.lazy(() => z.object({ keyframe: z.object({ enabled: z.boolean().optional(), prompt: z.string().optional(),
    modeId: z.string().optional(), model: z.string().optional() }).strict().optional() }).strict()).optional(),
}).strict()) }).strict()
const faces = new Map([['add_shots', faceTreeOf(modelFace)]])
const retired = retiredNamesOf([faceTreeOf(hostFace)], [...faces.values()])
const names = (text) => findUnknownFieldNames(text, faces, retired).map((hit) => `${hit.why}:${hit.name}`)

test('字段名 · 剥壳要读进 z.lazy：事故那一段 storyboard.keyframe 必须在树里', () => {
  const tree = faceTreeOf(modelFace)
  const keyframe = tree.keys.get('shots').keys.get('storyboard').keys.get('keyframe')
  assert.deepEqual([...keyframe.keys.keys()].sort(), ['enabled', 'modeId', 'model', 'prompt'])
})

test('字段名 · 退役词 = 宿主面有、模型面没有（从 schema 取，不抄名单）', () => {
  assert.deepEqual([...retired].sort(), ['modelId', 'modelKey', 'modelVendor', 'params'])
})

test('字段名 · 阳性（旧案点路径）：`storyboard.keyframe.modelKey` 与不带前缀的 `keyframe.modelKey` 都红', () => {
  assert.deepEqual(names('- `storyboard.keyframe.modelKey` 选图片模型。').filter((n) => n.startsWith('path:')), ['path:storyboard.keyframe.modelKey'])
  assert.deepEqual(names('- `keyframe.modelKey` 选图片模型。').filter((n) => n.startsWith('path:')), ['path:keyframe.modelKey'])
})

test('字段名 · 阳性（旧案裸词）：每镜 `modelId`，正文里的驼峰长词也算', () => {
  assert.deepEqual(names('- `modelId` 从可用模型清单选图片模型。'), ['retired:modelId'])
  assert.deepEqual(names('从可用目录取准确 modelId，并填 parameters。'), ['retired:modelId'])
})

test('字段名 · 阳性（旧案花括号形状）：`{ enabled: true, prompt, modelKey?, modelVendor?, params? }`', () => {
  assert.deepEqual(names('- `{ enabled: true, prompt, modelKey?, modelVendor?, modeId?, params? }`').sort(),
    ['retired:modelKey', 'retired:modelVendor', 'retired:params'])
})

test('字段名 · 阳性（围栏里的 JSON 示例键）', () => {
  assert.deepEqual(names('```json\n{"shots":[{"modelId":"x"}]}\n```'), ['retired:modelId'])
})

test('字段名 · 阳性：「`工具` 的 `字段` 字段」点名的字段必须是该工具模型面里的键', () => {
  assert.deepEqual(names('在同一次 `add_shots` 的 `edges` 字段里连线'), ['named:edges'])
  assert.deepEqual(names('在同一次 `add_shots` 的 `shots` 字段里写'), [])
})

test('字段名 · 阴性（正例）：模型面的名字、说明性的词、点路径里的开放对象都不红', () => {
  assert.deepEqual(names('- `storyboard.keyframe.model` 选图片模型；每镜的 `model` 选视频模型。'), [])
  assert.deepEqual(names('`{ enabled: true, prompt, model?, modeId? }`'), [])
  assert.deepEqual(names('`parameters.duration` 与 `shots.length`、`shots[].model` 都是合法写法'), [])
  assert.deepEqual(names('不传顶层 `index`；不要引用 `image-1`；`negative_prompt` 是模型参数名。'), [])
})

test('字段名 · 阴性：别的 schema 的花括号形状不误伤（`{kind, family?}` 没有驼峰退役词佐证）', () => {
  const withKind = retiredNamesOf([faceTreeOf(z.object({ kind: z.string(), mode: z.string() }))], [faceTreeOf(z.object({ other: z.string() }))])
  assert.deepEqual(findUnknownFieldNames('`model-prefs` 只写 `{kind, family?}`，`mode` 另说', faces, withKind), [])
})

test('字段名 · 手写模型面文字：字符串字面量里的退役词红，注释里的不红', async () => {
  const { default: ts } = await import('typescript')
  const source = 'const a = "Name a modelId exactly as list_models gives it"\n// modelKey in a comment is not model-facing\nconst b = `x ${1} modelVendor`\n'
  const hits = stringLiteralLines(ts, 'x.ts', source).flatMap((piece) => findUnknownFieldNames(piece.text, faces, retired).map((hit) => `${piece.line}:${hit.name}`))
  assert.deepEqual(hits, ['1:modelId', '3:modelVendor'])
})

// ── 第七类：反引号里直接写的「名字: 值」（2026-12-27：四份技能还在教早就不起作用的风格卡）──────────
const pairFaces = new Map([
  ['add_anchors', faceTreeOf(z.object({ anchors: z.array(z.object({ kind: z.enum(['character', 'scene', 'prop']), scale: z.number() })) }))],
  ['write_script', faceTreeOf(z.union([z.object({ where: z.enum(['end']) }), z.object({ where: z.enum(['cursor']) })]))],
])
const pairs = (text) => findFalsePairs(text, pairFaces, new Set(['carrier'])).map((hit) => `${hit.why}:${hit.field}=${hit.value}`)

test('名字值 · 阳性（旧案原句）：工具收不下的值、只有存盘才认的名字都红，不看有没有声明工具', () => {
  assert.deepEqual(pairs('- **品牌风格/色** → `kind: "style"`、`carrier: "text"`：把品牌色写进去，自动拼进每镜。'), ['value:kind=style', 'retired:carrier=text'])
  assert.deepEqual(pairs('都建成锚：视觉类 `carrier: visual`，风格类 `carrier=text`。'), ['retired:carrier=visual', 'retired:carrier=text'])
  assert.deepEqual(pairs('写成 `{ kind: "style", title }` 也一样'), ['value:kind=style'])
})

test('名字值 · 阴性：收得下的值、与工具无关的名字、点名对外工具的行、围栏里的别家格式都不红', () => {
  assert.deepEqual(pairs('参考卡 `kind: "prop"`，字写在末尾 `where: "end"` 或光标处 `where: "cursor"`，`scale: 0.5`。'), [], '同名字段有一个工具收得下就算数')
  assert.deepEqual(pairs('`ref_image_size=max`，`pnpm run intake:radar`，`runway://`，`carrier` 这个词单独出现'), [])
  assert.deepEqual(pairs('`nomi_read` with `{"kind": "onboarding_kit"}`'), [], '对外接口的参数归 check:mcp-tool-references')
  assert.deepEqual(pairs('```yaml\nkind: text\n```'), [])
})
