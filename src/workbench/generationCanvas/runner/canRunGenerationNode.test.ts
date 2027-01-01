import { afterEach, describe, it, expect } from 'vitest'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canRunGenerationNode } from './generationRunController'
import { generationNodePrecheck } from './generationNodeReadiness'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { applyPickedNodeModel } from '../nodes/buildNodeModelChangePatch'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { encodeMention } from '../../assets/promptMentions'
import i18n from '../../../i18n'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import { SLOT_ACCEPTS } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import { GENERATION_NODE_KINDS, getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

// 回归：Seedance omni 视频节点放了参考数组就该「可生成」。修复前 canRunGenerationNode 只看
// 首/尾帧 + referenceImages，看不到 referenceImageUrls → omni 节点 ↑ 按钮被锁死、误提示「需要首帧」。

function videoNode(modeId: string, meta: Record<string, unknown> = {}): GenerationCanvasNode {
  return {
    id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '',
    meta: { modelKey: 'seedance-2', archetype: { id: 'seedance-2', modeId }, ...meta },
  } as GenerationCanvasNode
}

describe('canRunGenerationNode — 视频节点参考判定', () => {
  // 2026-11-12 起方式按输入现算：存着 omni 却一张参考都没有 = 这次按文生视频发（Seedance 有文生），不再锁按钮。
  it('存着 omni、无任何参考 → 按文生视频，可生成', () => {
    expect(canRunGenerationNode(videoNode('omni'), { nodes: [], edges: [] })).toBe(true)
  })
  it('omni 放了角色图数组 → 可生成（修复点）', () => {
    const node = videoNode('omni', { referenceImageUrls: ['https://cdn/c1.png'] })
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('omni 放了参考视频（nomi-local，传输前本地化）→ 可生成', () => {
    const node = videoNode('omni', { referenceVideoUrls: ['nomi-local://asset/p/v.mp4'] })
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('omni 只连了一段视频（画布边，非 meta 上传）→ 可生成（用户反馈 2026-08-20：↑ 按钮点不了）', () => {
    // 复现用户截图：素材库拖进来一段 mp4（kind='asset' + result.type='video'）连到 omni 镜头，
    // 提示词写好了，composer 也把它显示成已填的「参考视频」槽 —— 但 ↑ 按钮灰着点不动。
    const source = {
      id: 's1', kind: 'asset', title: 'v', position: { x: 0, y: 0 }, prompt: '',
      result: { id: 'r1', type: 'video', url: 'nomi-local://asset/p/clip.mp4' },
    } as unknown as GenerationCanvasNode
    const node = videoNode('omni')
    const edges = [{ id: 'e1', source: 's1', target: 'v1', mode: 'reference' } as never]
    expect(canRunGenerationNode(node, { nodes: [node, source], edges })).toBe(true)
  })
  it('首帧模式：有 firstFrameUrl → 可生成；空 → 按文生视频，也可生成', () => {
    expect(canRunGenerationNode(videoNode('first', { firstFrameUrl: 'https://cdn/f.png' }), { nodes: [], edges: [] })).toBe(true)
    expect(canRunGenerationNode(videoNode('first'), { nodes: [], edges: [] })).toBe(true)
  })
  it('image / text 节点（无档案上下文）始终可生成（prompt 缺失由下游兜底）', () => {
    expect(canRunGenerationNode({ kind: 'image' } as GenerationCanvasNode)).toBe(true)
    expect(canRunGenerationNode({ kind: 'text' } as GenerationCanvasNode)).toBe(true)
  })
  it('文生视频（t2v，模式无参考槽）无参考也可生成（修复：原 video 一律要首帧→锁死 t2v 按钮）', () => {
    // apimart Seedance t2v 模式 slots:[] → prompt-only 即可生成
    const node = {
      id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
      meta: { modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v' } },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('RunningHub Seedance 默认 text 模式（slots:[]）无参考可生成（用户反馈：C-Dance 按钮点不了）', () => {
    const node = {
      id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
      meta: { modelKey: 'bytedance/seedance-2.0-global', archetype: { id: 'runninghub-seedance', modeId: 'text' } },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })

  // 回归（2026-08-24 用户反馈）：「Comfyui 我配置的文生视频工作流，但是提交必须输入图片才能发出」。
  // 死锁链：本判定原本「无档案 → 必须先有参考才放行」，而 ComfyUI 导入图**从不带档案**
  // （resolveTaskArchetype 对 comfy vendor 直接返回 null）→ 纯文生视频的图里没有图输入、UI 也不显示参考框，
  // 按钮却非要一张参考才亮 → 用户只能连张图去喂它 → runtime 又以「模型没有『图生视频』通道，参考图发不出去」
  // 拒发 → 两头堵死，这类工作流整个发不出去。判据改回「模型自己声明要什么」：无档案一律放行，
  // 由 runtime 的诚实闸兜底（与 image/audio 两支同口径）。
  it('ComfyUI 文生视频工作流（无档案）无参考也可生成', () => {
    const node = {
      id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '日出前，面包师打开木质百叶窗',
      meta: { modelKey: 'h3-t2v', modelVendor: 'comfyui-local', vendor: 'comfyui-local' },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('第 2+ 台 ComfyUI 实例（comfyui-local-xxx 前缀）同样放行，不能只保得住第一台', () => {
    const node = {
      id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
      meta: { modelKey: 'h3-t2v', modelVendor: 'comfyui-local-rtx4090', vendor: 'comfyui-local-rtx4090' },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('自定义接入的无档案视频模型同样放行（判据是「模型声明了什么」，不是「手上有没有参考」）', () => {
    const node = {
      id: 'v1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
      meta: { modelKey: 'some-custom-t2v', modelVendor: 'my-relay', vendor: 'my-relay' },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
})

describe('canRunGenerationNode — Runway Gemini 尾帧', () => {
  const runwayGemini: ModelOption = { value: 'gemini_omni_flash', vendor: 'runway', label: 'Gemini Omni', kind: 'video' }
  const kieGemini: ModelOption = { value: 'google/gemini-omni-flash-1-1', vendor: 'kie', label: 'Gemini Omni', kind: 'video' }
  const store = () => useGenerationCanvasStore.getState()
  const shot = () => store().nodes.find(node => node.id === 'v1')!
  const source = (id: string, kind: 'image' | 'character' = 'image'): GenerationCanvasNode => ({
    id, kind, title: id, position: { x: 0, y: 0 }, prompt: '',
    result: { id, type: 'image', url: `https://example.invalid/${id}.png`, createdAt: 0 },
  })
  function open(model: ModelOption, modeId?: string, savedTail?: 'image' | 'character') {
    const node = {
      ...videoNode('firstlast'), prompt: '向前走',
      meta: {
        modelVendor: model.vendor, modelKey: model.value,
        ...(modeId ? { archetype: { id: 'gemini-omni-1.1', modeId, modeChosenBy: 'human' } } : {}),
      },
    }
    store().restoreSnapshot({
      nodes: [node, source('start'), source('end', savedTail), source('actor', 'character')],
      edges: savedTail ? [{ id: 'tail', source: 'end', target: 'v1', mode: 'last_frame', order: 0 }] : [],
      groups: [],
    })
  }
  const request = () => buildCatalogTaskRequest(shot(), { references: resolveGenerationReferences(shot(), store()), referenceContext: store() }).request
  const refused = expect.objectContaining({ refusalCode: 'reference-unsendable' })

  it.each([undefined, 'firstlast', 'reference', 't2v'])('只连尾帧时，按钮与组包一致拒收（原方式 %s）', (modeId) => {
    open(runwayGemini, modeId, 'image')
    expect(store().edges).toContainEqual(expect.objectContaining({ source: 'end', mode: 'last_frame' }))
    expect(request).toThrow(refused)
    expect(canRunGenerationNode(shot(), store())).toBe(false)
  })

  it('人物卡明说用作尾帧，组包和预检指向同一个原因', () => {
    open(runwayGemini, undefined, 'character')
    expect(request).toThrow(refused)
    expect(generationNodePrecheck(store(), 'v1')).toMatchObject({
      ok: false, message: expect.stringContaining(i18n.t('generationCommon.parameters.lastFrame')),
    })
  })

  it('通过模型选择器换到 Runway 后，保留的尾帧拒收；换回并连首帧后可发送', () => {
    open(kieGemini, 'firstlast')
    store().connectNodes('end', 'v1', 'last_frame')
    const pick = (option: ModelOption) => applyPickedNodeModel({
      node: shot(), nodes: store().nodes, edges: store().edges,
      modelOptions: [kieGemini, runwayGemini], value: option.value, vendor: option.vendor,
    }, store().updateNode)
    pick(runwayGemini)
    expect(store().edges).toContainEqual(expect.objectContaining({ source: 'end', mode: 'last_frame' }))
    expect(request).toThrow(refused)
    expect.soft(canRunGenerationNode(shot(), store())).toBe(false)
    pick(kieGemini)
    store().connectNodes('start', 'v1', 'first_frame')
    expect(request().extras?.archetypeInput).toMatchObject({
      first_frame_url: 'https://example.invalid/start.png', last_frame_url: 'https://example.invalid/end.png',
    })
    expect(canRunGenerationNode(shot(), store())).toBe(true)
  })

  it('支持参考的渠道保留角色图、尾图和提示词中的 @', () => {
    open(kieGemini, 'reference')
    store().connectNodes('actor', 'v1', 'character_ref')
    store().connectNodes('end', 'v1', 'last_frame')
    store().updateNode('v1', { prompt: 'Animate ' + encodeMention('https://example.invalid/actor.png') })
    const built = request()
    expect(built.extras?.archetypeInput).toMatchObject({
      image_urls: ['https://example.invalid/actor.png', 'https://example.invalid/end.png'],
    })
    expect(built.prompt).toBe('Animate @image1')
    expect(canRunGenerationNode(shot(), store())).toBe(true)
  })
})

// 2026-11-12 起方式按输入现算：图生图偏好、零参考 = 这次就是文生图（显示的 = 发的，不再是「静默当纯文生发」），
// 有文生图的模型照样可生成；只有档案根本没有文字生成方式时才要先放图（见下面的不变量）。
describe('canRunGenerationNode — 图像节点图生图参考判定', () => {
  function imageNode(modeId: string, meta: Record<string, unknown> = {}): GenerationCanvasNode {
    return {
      id: 'i1', kind: 'image', title: 'i', position: { x: 0, y: 0 }, prompt: '放在一起',
      meta: { modelKey: 'gpt-image-2', archetype: { id: 'gpt-image-2', modeId }, ...meta },
    } as GenerationCanvasNode
  }
  it('存着 i2i（图生图）、无任何参考 → 按文生图，可生成', () => {
    expect(canRunGenerationNode(imageNode('i2i'), { nodes: [], edges: [] })).toBe(true)
  })
  it('i2i 有 meta 上传参考（referenceImageUrls）→ 可生成', () => {
    const node = imageNode('i2i', { referenceImageUrls: ['https://cdn/a.png'] })
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
  })
  it('i2i 有连线参考（源已生成）→ 可生成', () => {
    const source = {
      id: 's1', kind: 'image', title: 's', position: { x: 0, y: 0 }, prompt: '',
      result: { id: 'r1', url: 'nomi-local://asset/p/dog.png' },
    } as unknown as GenerationCanvasNode
    const node = imageNode('i2i')
    expect(canRunGenerationNode(node, { nodes: [node, source], edges: [{ id: 'e1', source: 's1', target: 'i1', mode: 'reference' } as never] })).toBe(true)
  })
  it('t2i（文生图）无参考照旧可生成', () => {
    expect(canRunGenerationNode(imageNode('t2i'), { nodes: [], edges: [] })).toBe(true)
  })
})

// 结构保证（不变量）：把「t2v 按钮被锁死」从「修了这一处」升级成「整类不再复发」。
// 规则（2026-11-12 起方式按输入现算）：video / model3d 节点空参考时「可生成」⟺「档案里有一种无参考槽的方式（文生）」——
//   有源任务输入框的编辑和续写保留任务意图，缺源不可退成文生；其他方式无输入时才按文生发。
// 走遍**所有** video + model3d 档案 × 所有存着的方式，任何新档案/新模式若让 gate 与槽声明不一致，这里立刻红。
// 2026-09-02 起纳入 model3d（#320 J11 实证 3D 节点派发恒被挡——kind 边界漏 3D 的第二次同族发作，第一次=#286）。
// 注：故意按 slots 判定而非 transportTaskKind——HappyHorse 把所有模式都挂 text_to_video 做 kie 分流路由，
//   transportTaskKind 已被重载、不可信；slots 才是「这个模式吃不吃参考」的单一真相。
const SLOT_DECLARED_KINDS = ['video', 'model3d'] as const

describe('不变量：视频和 3D 卡无参考时按文生，已选择的源任务方式除外', () => {
  const slotDeclaredArchetypes = MODEL_ARCHETYPES.filter((a) => (SLOT_DECLARED_KINDS as readonly string[]).includes(a.kind))
  it('覆盖到了 video 档案（防 registry 改动后空跑）', () => {
    expect(slotDeclaredArchetypes.filter((a) => a.kind === 'video').length).toBeGreaterThan(5)
  })
  it('覆盖到了 model3d 档案（hunyuan3d / hitem3d / meshy6 / meshy-7）', () => {
    expect(slotDeclaredArchetypes.filter((a) => a.kind === 'model3d').length).toBeGreaterThanOrEqual(4)
  })
  for (const archetype of slotDeclaredArchetypes) {
    const nodeKind = archetype.kind
    for (const mode of archetype.modes || []) {
      const sourceKey = mode.slots.find(slot => slot.sourceTaskIdParam)?.sourceTaskIdParam
      const textReady = !sourceKey && archetype.modes.some(candidate => candidate.slots.length === 0)
      const withInputs = (meta: Record<string, unknown>) => ({
          id: 'inv1', kind: nodeKind, title: 'v', position: { x: 0, y: 0 },
          prompt: '一只猫跳下沙发',
          meta: { modelKey: archetype.identifierPatterns?.[0] || archetype.id, archetype: { id: archetype.id, modeId: mode.id }, ...meta },
      }) as GenerationCanvasNode
      const ready = (meta: Record<string, unknown>) => {
        const node = withInputs(meta)
        return canRunGenerationNode(node, { nodes: [node], edges: [] })
      }
      it(`${archetype.id}/${mode.id}：没有素材和任务号时可生成=${textReady}`, () => {
        expect(ready({})).toBe(textReady)
      })
      if (sourceKey) it(`${archetype.id}/${mode.id}：源任务号和视频只收一种，其他参考不能顶替`, () => {
        const task = { [sourceKey]: 'task_chosen' }
        const video = { referenceVideoUrls: ['https://example.invalid/source.mp4'] }
        expect(ready(task)).toBe(true)
        expect(ready(video)).toBe(true)
        expect(ready({ ...task, ...video })).toBe(false)
        expect(ready({ [sourceKey]: '   ' })).toBe(false)
        const picture = { referenceImageUrls: ['https://example.invalid/ref.png'] }
        const node = withInputs(picture)
        const selected = resolveGenerationReferences(node, { nodes: [node], edges: [] }).archetypeMode?.mode
        // 能收参考图的编辑方式不会把图当作源视频。不收图的档案按输入切回图生视频。
        const keepsEdit = mode.slots.some(slot => SLOT_ACCEPTS[slot.kind].includes('image'))
        if (keepsEdit) expect(selected?.id).toBe(mode.id)
        else expect(selected?.slots.some(slot => slot.sourceTaskIdParam)).toBe(false)
        expect(ready(picture)).toBe(!keepsEdit)
        if (sourceKey !== 'extend_from_task_id') expect(ready({ extend_from_task_id: 'task_stale' })).toBe(false)
      })
    }
  }
})

// 声音的方式是人选的任务，存着哪种就按哪种问：能不能只写台词就发，只看它有没有必填格。
// 出处：Seed Audio 1.5 的念白「可带」参考音频，发送键却当成「必须带」，新建的声音卡写好台词也点不动。
describe('不变量：声音卡没放参考时可生成 ⟺ 当前方式没有必填格', () => {
  const cards = MODEL_ARCHETYPES.filter((a) => a.kind === 'audio').flatMap((archetype) => archetype.modes.map((mode) => ({ archetype, mode })))
  it.each(cards.map((card) => [`${card.archetype.id}/${card.mode.id}`, card] as const))('%s', (_name, { archetype, mode }) => {
    const node = {
      id: 'au1', kind: 'audio', title: 'a', position: { x: 0, y: 0 }, prompt: '海风轻拂，她回到了小城。',
      meta: { modelKey: archetype.identifierPatterns[0], archetype: { id: archetype.id, modeId: mode.id } },
    } as GenerationCanvasNode
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(mode.slots.every((slot) => slot.min === 0))
  })
  it('念白连着还没出好的声音卡：不能丢下它先发', () => {
    const source = { id: 'src', kind: 'audio', title: 's', position: { x: 0, y: 0 }, prompt: '参考' } as GenerationCanvasNode
    const node = {
      id: 'au2', kind: 'audio', title: 'a', position: { x: 0, y: 0 }, prompt: '她回到了小城。',
      meta: { modelKey: 'seed-audio-1.5', archetype: { id: 'seed-audio-1.5', modeId: 'generate' } },
    } as GenerationCanvasNode
    const edges = [{ id: 'e', source: 'src', target: 'au2', mode: 'reference' } as never]
    expect(canRunGenerationNode(node, { nodes: [node, source], edges })).toBe(false)
  })
})

// 不变量 2（2026-08-20）：把「连线放了参考、按钮还是灰的」从「修了 omni 视频这一处」升级成「整类不再复发」。
// 规则：连一条收得下的参考边，只要存在必填项已满足的方式，就必须可生成 —— 不管那条边送的是图还是视频，
// 也不管它落的是数组槽（image_ref/video_ref）还是首帧槽。
// 根因是判定与发送两套口径：发送侧按槽的 accept 去 referenceImages/referenceVideos/referenceAudios 取值，
// 判定侧只读 meta 手动上传 → 连线来的视频在发送侧看得见、判定侧看不见。现在两侧共用
// edgeListForArraySlotAccept，这里逐档案逐模式钉住，新档案/新槽种漏接当场红。
describe('不变量：连一条参考边后，生成按钮与模型声明的最低输入要求一致', () => {
  const slotDeclaredArchetypes = MODEL_ARCHETYPES.filter((a) => (SLOT_DECLARED_KINDS as readonly string[]).includes(a.kind))
  for (const archetype of slotDeclaredArchetypes) {
    const nodeKind = archetype.kind
    for (const mode of archetype.modes || []) {
      const slots = mode.slots || []
      if (slots.length === 0) continue // 无槽 = t2v / 文生3D，由不变量 1 覆盖
      // 边送得出 image / video / audio（2026-09-11 起 SLOT_ACCEPTS.audio_ref=['audio']：声音节点
      // /导入的音频素材现在也是一等参考源，见 anchorPolicy.ts + referenceEdgeCapability.ts 的修复）。
      // **每种资产各测一条**，不能「模式收图就只喂图」——原 bug 正是「omni 收图也收视频，只连视频时点不动」：
      // 喂图那条恒绿，会把它盖过去。一次只放一条边 = 逐个槽单独验，漏接哪个槽哪条红。
      const kinds = (['image', 'video', 'audio'] as const).filter((kind) =>
        slots.some((s) => SLOT_ACCEPTS[s.kind].includes(kind)),
      )
        // 「单独一条这类边就够」的前提对带 requiresAnyOf 的音频槽不成立——Seedance 2.0 omni 的
        // audio_ref 声明 requiresAnyOf:['image_ref','video_ref']（供应商文档：不支持纯音频输入），
        // 单独一条音频边**理应**判不可生成；这条前提由 referenceDependency.test.ts 的
        // 'flags audio-only as unmet' 单独钉住，这里跳过、别在同一条不变量测试里断言两个相反的结果。
        .filter((kind) => kind !== 'audio' || slots.every((s) => !SLOT_ACCEPTS[s.kind].includes('audio') || !s.requiresAnyOf?.length))
      if (kinds.length === 0) continue
      const ASSET_LABEL: Record<(typeof kinds)[number], string> = { image: '图片', video: '视频', audio: '音频' }
      const ASSET_EXT: Record<(typeof kinds)[number], string> = { image: 'png', video: 'mp4', audio: 'mp3' }
      for (const assetType of kinds) {
      it(`${archetype.id}/${mode.id}：只连一条${ASSET_LABEL[assetType]}参考边`, () => {
        const source = {
          id: 'src', kind: 'asset', title: 's', position: { x: 0, y: 0 }, prompt: '',
          result: { id: 'r', type: assetType, url: `nomi-local://asset/p/ref.${ASSET_EXT[assetType]}` },
        } as unknown as GenerationCanvasNode
        const node = {
          id: 'inv2', kind: nodeKind, title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
          meta: { modelKey: archetype.identifierPatterns?.[0] || archetype.id, archetype: { id: archetype.id, modeId: mode.id } },
        } as GenerationCanvasNode
        const edges = [{ id: 'e', source: 'src', target: 'inv2', mode: 'reference' } as never]
        // 可自动换到单图方式；只有多件必填方式时（例如多帧、首尾帧接力），一条边还不够。
        // 当前源任务方式收得下这件参考时仍要满足它自己的必填项，不能借另一个方式的文生能力。
        const choices = slots.some(slot => slot.sourceTaskIdParam) ? [mode] : archetype.modes
        const sufficient = choices.some(candidate => {
          const required = candidate.slots.filter(slot => slot.min > 0)
          return !required.length || (required.length === 1 && required[0].min === 1 && SLOT_ACCEPTS[required[0].kind].includes(assetType))
        })
        expect(canRunGenerationNode(node, { nodes: [node, source], edges })).toBe(sufficient)
      })
      }
      // 音频槽带 requiresAnyOf（如 Seedance 2.0 omni）时跳过了上面「单独一条就够」的断言——
      // 这里补它的真实形状：单独音频边不可生成，音频边 + 一条它也收得下的图/视频边一起才行。
      // 与 referenceDependency.test.ts 的差别：那份测单独判定函数，这里过完整 canRunGenerationNode
      // 穿透画布边解析，证明「用户在真实画布上连两条线」这条路径没有另一处漏判。
      const audioNeedsCompanion = slots.some((s) => SLOT_ACCEPTS[s.kind].includes('audio') && s.requiresAnyOf?.length)
      if (audioNeedsCompanion) {
        const companionKind = (['image', 'video'] as const).find((kind) => slots.some((s) => SLOT_ACCEPTS[s.kind].includes(kind)))
        it(`${archetype.id}/${mode.id}：只连一条音频参考边（无伴随图/视频）→ 不可生成（供应商不支持纯音频）`, () => {
          const source = {
            id: 'src', kind: 'asset', title: 's', position: { x: 0, y: 0 }, prompt: '',
            result: { id: 'r', type: 'audio', url: 'nomi-local://asset/p/ref.mp3' },
          } as unknown as GenerationCanvasNode
          const node = {
            id: 'inv2', kind: nodeKind, title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
            meta: { modelKey: archetype.identifierPatterns?.[0] || archetype.id, archetype: { id: archetype.id, modeId: mode.id } },
          } as GenerationCanvasNode
          const edges = [{ id: 'e', source: 'src', target: 'inv2', mode: 'reference' } as never]
          expect(canRunGenerationNode(node, { nodes: [node, source], edges })).toBe(false)
        })
        if (companionKind) {
          it(`${archetype.id}/${mode.id}：音频参考边 + 一条${ASSET_LABEL[companionKind]}参考边 → 可生成`, () => {
            const audioSource = {
              id: 'src-audio', kind: 'asset', title: 'a', position: { x: 0, y: 0 }, prompt: '',
              result: { id: 'ra', type: 'audio', url: 'nomi-local://asset/p/ref.mp3' },
            } as unknown as GenerationCanvasNode
            const companionSource = {
              id: 'src-companion', kind: 'asset', title: 'c', position: { x: 0, y: 0 }, prompt: '',
              result: { id: 'rc', type: companionKind, url: `nomi-local://asset/p/ref.${ASSET_EXT[companionKind]}` },
            } as unknown as GenerationCanvasNode
            const node = {
              id: 'inv2', kind: nodeKind, title: 'v', position: { x: 0, y: 0 }, prompt: '一只猫跳下沙发',
              meta: { modelKey: archetype.identifierPatterns?.[0] || archetype.id, archetype: { id: archetype.id, modeId: mode.id } },
            } as GenerationCanvasNode
            const edges = [
              { id: 'e1', source: 'src-audio', target: 'inv2', mode: 'reference' } as never,
              { id: 'e2', source: 'src-companion', target: 'inv2', mode: 'reference' } as never,
            ]
            expect(canRunGenerationNode(node, { nodes: [node, audioSource, companionSource], edges })).toBe(true)
          })
        }
      }
    }
  }
})

// 不变量 3（2026-09-02，#320 缺口②）：**kind × 派发闸的穷举矩阵**。canRunGenerationNode 的兜底是
// `return false`——registry 每声明一个 executionKind，这里就必须有对应分支，否则该 kind 的生成钮
// 恒灰 + runner 抛「暂不支持」，而且当场看不出（编译绿、别的 kind 全好）。已两次同族发作：
// #286 漏 model3d → 参数底栏不渲染；#320 漏 model3d → 派发恒被挡。规则（与四条既有分支同口径）：
//   有 executionKind 的 kind：**无档案（archetype 缺失）时必须放行**——「要不要参考」是模型声明的属性，
//   由 runtime 诚实闸兜底拒发；无 executionKind 的 kind（asset 等素材/编辑器节点）：必须恒 false。
// 新 kind 一进 registry 自动进此矩阵，漏接分支当场红，不必等用户撞到死按钮。
describe('不变量：registry 穷举——每个 executionKind 都必须被派发闸认领（防「新 kind 漏分支」整族复发）', () => {
  it('registry 覆盖了全部五个能力面（image/text/audio/video/model3d）', () => {
    const execKinds = new Set(GENERATION_NODE_KINDS.map((k) => getGenerationNodeExecutionKind(k)).filter(Boolean))
    expect([...execKinds].sort()).toEqual(['audio', 'image', 'model3d', 'text', 'video'])
  })
  for (const kind of GENERATION_NODE_KINDS) {
    const exec = getGenerationNodeExecutionKind(kind)
    if (exec) {
      it(`${kind}（executionKind=${exec}）：无档案裸节点必须可派发`, () => {
        const node = {
          id: 'mx1', kind, title: 'n', position: { x: 0, y: 0 }, prompt: '一只猫',
          meta: { modelKey: 'some-custom-model', modelVendor: 'my-relay', vendor: 'my-relay' },
        } as GenerationCanvasNode
        expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
      })
    } else {
      it(`${kind}（无 executionKind）：必须恒不可派发`, () => {
        const node = { id: 'mx2', kind, title: 'n', position: { x: 0, y: 0 }, prompt: '' } as GenerationCanvasNode
        expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(false)
      })
    }
  }
})

describe('3D-BOX 花钱闸：挂着没好的参考预演的镜头不可生成（所有付费入口共用这一个准入）', () => {
  const director = (status: string) => ({
    id: 'd1', kind: 'director', title: 'box', position: { x: 0, y: 0 }, prompt: '',
    meta: { directorPreview: { status, revision: 'dplan-1', targetNodeId: 'v1', updatedAt: 1 } },
  }) as unknown as GenerationCanvasNode

  it('渲染中 / 失败 → 不可生成；挂好 → 回到原有判定', () => {
    const node = videoNode('omni', { referenceVideoUrls: ['nomi-local://asset/p/v.mp4'] })
    expect(canRunGenerationNode(node, { nodes: [node], edges: [] })).toBe(true)
    expect(canRunGenerationNode(node, { nodes: [node, director('rendering')], edges: [] })).toBe(false)
    expect(canRunGenerationNode(node, { nodes: [node, director('failed')], edges: [] })).toBe(false)
    expect(canRunGenerationNode(node, { nodes: [node, director('ready')], edges: [] })).toBe(true)
  })
})

describe('模型可用性守卫：没连模型或已保存模型断连时不可运行 (Items 41 & u3-55)', () => {
  const health = { ok: true, counts: { vendors: 1, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] } as Parameters<typeof seedModelCatalogForTests>[0]
  const option = (modelKey: string, vendor = 'apimart'): ModelOption => ({ value: modelKey, label: modelKey, vendor, modelKey, kind: 'image' } as ModelOption)
  const imageShot = {
    id: 'img-1', kind: 'image', title: 'shot', position: { x: 0, y: 0 }, prompt: 'rainy street',
    meta: { modelVendor: 'apimart', modelKey: 'gpt-image-2' },
  } as GenerationCanvasNode

  afterEach(resetCatalogStoreForTests)

  it('无可用模型或保存的模型不在清单中 → false；模型在清单中 → true', () => {
    seedModelCatalogForTests(health, [{ kind: 'image', requiredMode: 'text_to_image', options: [] }])
    expect(canRunGenerationNode(imageShot, { nodes: [imageShot], edges: [] })).toBe(false)

    seedModelCatalogForTests(health, [{ kind: 'image', requiredMode: 'text_to_image', options: [option('other-model')] }])
    expect(canRunGenerationNode(imageShot, { nodes: [imageShot], edges: [] })).toBe(false)

    seedModelCatalogForTests(health, [{ kind: 'image', requiredMode: 'text_to_image', options: [option('gpt-image-2', 'apimart')] }])
    expect(canRunGenerationNode(imageShot, { nodes: [imageShot], edges: [] })).toBe(true)
  })
})
