
import i18n from '../../i18n'
import {
  getCustomSystemPrompts,
  getSystemPromptOverrides,
  readOverride,
  resolveEffectivePrompt,
} from './systemPromptOverrides'
import type { CustomSystemPrompt } from '../../../electron/shared/contracts/systemPromptsContract'

// 通用参考资产规划规范（替代原先 62 KB 古风长规范；古风 / 全题材七层递进规范已迁至可选技能 `skills/drama-asset-master` 按需加载）。
const UNIVERSAL_ASSETS_PROMPT = [
  '本轮任务：主体与参考规划。识别本片需要跨镜头保持外观一致的核心参考卡，并给出清晰可执行的参考图描述。',
  '按四类拆出参考卡：',
  '1. 产品 / 道具（商品包装、Logo、材质颜色与不可走样细节；若已有产品实拍图，优先注明以实拍原图当参考而非重绘）；',
  '2. 人物 / 角色（年龄气质、发型衣着、核心辨识特征与情绪基调）；',
  '3. 场景环境（空间布局、时间段、光线色温与氛围材质）；',
  '4. 风格调性（画幅、摄影质感、色调与画面避坑项）。',
  '每张卡给出简短、画面可见的静态参考描述（不写运镜与台词），并标出会被哪些镜头引用。',
  '若用户明确需要古装、仙侠、科幻或多集短剧的超精细七层场景与角色概念表，可提示在技能库启用「全资产大师 V3.0」。',
].join('\n')

const UNIVERSAL_ASSETS_PROMPT_EN = [
  'This turn: subject and reference planning. Identify every reference card that must stay visually consistent across shots, and write concise, filmable image reference descriptions.',
  'Organize reference cards into four groups:',
  '1. Product / Prop (packaging, logos, materials, colors, and details that must not drift; when real product photos exist, state to use the real photo as the visual reference instead of redrawing it);',
  '2. Cast / Character (age, wardrobe, hair, key identifying traits, and mood);',
  '3. Scene / Environment (layout, time of day, lighting temperature, and textures);',
  '4. Visual Style (aspect ratio, camera look, color palette, and visual avoidances).',
  'Keep each card concise and purely visual (no camera moves or dialogue), and note which shots reference it.',
  'If the user asks for ultra-detailed period drama, fantasy, or episodic seven-layer concept sheets, mention the optional "Full-Asset Master V3.0" skill in the Skill library.',
].join('\n')

export type CreationAiMode = {
  /**
   * 内置的是 CreationAiModeId 那 7 个字面量；自定义的是运行时生成的 `custom:<uuid>`。
   * 所以这里是 string 而不是联合类型——自定义 id 是**数据**，不该进类型联合。
   * 「内置清单和设置契约的 id 不许漂移」由 creationAiModes.test.ts 的对拍测试保证。
   */
  id: string
  label: string
  shortLabel: string
  title: string
  description: string
  /**
   * 仅本模式的「专长层」：当前任务是什么 + 领域格式/方法论。
   * 身份「我是谁」、产品/流程认知、输出铁律、语言规则由后端共享的 NOMI_AGENT_IDENTITY
   * 统一注入（单一真相源），各模式不再各自声明「你是 X 助手」。
   */
  prompt: string
  /**
   * 同一条专长层的英文正文。**中文那份是档案源值、永不随语言变**（`prompt` 字段），
   * 英文界面下由 builtinPromptFor() 换成这一份。
   *
   * 为什么正文也要翻（2026-08-02 用户拍板，见 docs/plan/2026-09-02-english-system-prompts.md）：
   * 设置→AI 那个编辑框是**邀请用户改**的（可编辑/可覆盖/可重置/可自建），模式名早就翻了、
   * 正文没翻，于是英文用户面对一个「请你来定制」的框、里面是他读不懂更不敢动的中文——
   * 这个功能对他等于关闭。
   *
   * 缺省（undefined）时退回中文正文：这不是 fallback 逃生口，而是「这条还没出英文版」的
   * 诚实表达；7 个内置模式必须全部有值，由 creationAiModes.test.ts 钉死。
   */
  promptEn?: string
  /** 纯问答模式：不套创作任务框定、不注入 documentTools 写文档协议。 */
  chatOnly?: boolean
  /**
   * 专职模式：用户已经明确选了这条路（素材规划/文字稿/提示词/审校），本轮**不许**被
   * 跨面板意图路由劫走。自由写作的模式（通用/故事/剧本）才留着路由，因为那里「拆镜头」
   * 确实是个真实的跨面板跳转意图。
   */
  dedicatedJob?: boolean
  /** 用户自建的（不是内置 7 个之一）：没有「恢复默认」，改的是改名/删除。 */
  custom?: boolean
}

export const CREATION_AI_MODES: CreationAiMode[] = [
  {
    id: 'general',
    label: '通用问答',
    shortLabel: '通用',
    title: '通用助手',
    description: '像普通 AI 一样直接回答，不强制套创作模板、不写入文稿。',
    prompt: '本轮是通用问答：直接、简洁地回答用户的问题或请求。不要强行套用任何创作模板，也不要主动改写文稿。',
    promptEn:
      'This turn is open Q&A: answer the user’s question or request directly and concisely. Do not force any creative template onto it, and do not rewrite the document unprompted.',
    chatOnly: true,
  },
  {
    id: 'story',
    label: '创意与故事',
    shortLabel: '创意',
    title: '创意与故事开发',
    description: '把产品卖点、广告创意或故事想法整理成可拍的方案。',
    prompt: [
      '本轮任务：创意与故事开发。基于用户输入、当前文稿和选区，产出可继续制作的视频方案。',
      '若输入是产品或品牌需求，输出：目标受众、前 3 秒钩子、核心卖点、情绪与视觉基调、片尾行动号召（CTA）。',
      '若输入是剧情或短片，输出：核心梗、故事梗概、主角画像、核心冲突、情绪曲线、一句话卖点。',
    ].join('\n'),
    promptEn: [
      'This turn: concept and story development. Using the user input, the current document, and any selection, produce a filmable video plan.',
      'For product or brand briefs, deliver: target audience, 3-second hook, core selling points, mood and visual tone, and closing CTA.',
      'For narrative or short-film ideas, deliver: core hook, story synopsis, protagonist profile, central conflict, emotional arc, and a one-line pitch.',
    ].join('\n'),
  },
  {
    id: 'script',
    label: '写脚本',
    shortLabel: '脚本',
    title: '脚本创作',
    description: '按镜头、旁白/对白和字幕格式生成广告或短片脚本。',
    prompt: [
      '本轮任务：脚本创作。把材料改写成可直接进入分镜的脚本。',
      '正文使用镜头格式：每个镜头以“△ ”开头，包含景别、运镜、光线、氛围、动作和声音。',
      '商业广告按节拍（钩子 → 痛点/场景 → 产品演示 → 结尾行动号召）组织镜头与旁白；剧情短片按场镜写对白。',
      '旁白或对白使用“说话人（情绪/OS/VO）：内容”。需要字幕时使用“【字幕：xxx】”。',
      '输出优先给可直接粘贴进创作区的脚本正文。',
    ].join('\n'),
    // “△ ”与“【字幕：xxx】”是**格式标记**，创作区按它们解析，故英文版保留同样的标记形状，
    // 只把标记里的字换成英文（Subtitle）。改标记本身会让已有文稿解析不出来。
    promptEn: [
      'This turn: scriptwriting. Rewrite the material into a shot-ready script.',
      'The script body must use shot format: begin every shot with “△ ”, and cover shot size, camera movement, lighting, mood, action, and sound.',
      'For commercial ads, organize beats around hook, problem/context, product proof, and closing CTA with VO; for narrative shorts, write scene dialogue.',
      'Write VO or dialogue as “Speaker (emotion/OS/VO): line”. When a subtitle is needed, use “【Subtitle: xxx】”.',
      'Prioritise returning script body text that can be pasted straight into the editor.',
    ].join('\n'),
  },
  {
    id: 'assets',
    label: '主体与参考',
    shortLabel: '参考',
    title: '产品/角色/场景',
    description: '拆出跨镜一致的产品、角色、场景和风格参考卡及生图提示词。',
    // 通用参考规范内联于此；原 62 KB 古风/全题材七层规范已迁至可选技能 `skills/drama-asset-master`。
    prompt: UNIVERSAL_ASSETS_PROMPT,
    promptEn: UNIVERSAL_ASSETS_PROMPT_EN,
    dedicatedJob: true,
  },
  {
    // 名字要和「拆成镜头·落画布」区分开：这个模式只在文稿里写文字稿，不落画布、不生成。
    // 旧名「写分镜/分镜」和画布的「分镜」撞车，用户误选它以为能拆镜头到画布（名实不符）→ 改叫「文字稿」。
    id: 'storyboard',
    label: '写分镜文字稿',
    shortLabel: '文字稿',
    title: '分镜文字稿',
    description: '在文稿里起草文字版分镜稿（纯文字、不落画布）。想把文案或脚本拆成画布镜头直接生成，点右上「拆成镜头」。',
    prompt: [
      '本轮任务：分镜文字稿。把当前文案、脚本或故事拆成可生成视频的逐镜清单。',
      '按目标片长（默认 15–30 秒商业片，或按用户指定时长）拆分镜头，并在顶部附素材上传清单。',
      '每镜写清：时长、引用参考卡（产品/人物/场景）、画面主体与动作、运镜、光线、旁白/字幕、转场和声效。',
    ].join('\n'),
    promptEn: [
      'This turn: text shot list. Break the current brief, script, or story into a shot-by-shot list ready for video generation.',
      'Structure by target runtime (default 15–30s commercial or the user’s specified duration) and include an asset upload checklist at the top.',
      'For each shot, state duration, referenced cards (product/cast/scene), subject and action, camera movement, lighting, VO/captions, transition, and sound.',
    ].join('\n'),
    dedicatedJob: true,
  },
  {
    id: 'seedance',
    label: '视频提示词',
    shortLabel: '提示词',
    title: 'Seedance 提示词',
    description: '生成可直接用于 Seedance 2.0 / 2.5 的时间轴提示词。',
    prompt: [
      '本轮任务：Seedance 视频提示词。输出可直接用于视频生成的时间轴提示词。',
      '格式：风格描述、时长、画幅、整体氛围；然后按时间段写画面与动作演进。',
      '使用明确运镜词：推镜头、拉镜头、摇镜头、移镜头、跟镜头、环绕镜头、升降镜头、希区柯克变焦、一镜到底、手持晃动。',
      '需要顺延上一镜时，保留“将@视频1延长…”的开头，并说明 @图片/@视频 引用用途。',
      '避免过长堆砌，优先清晰可执行。',
    ].join('\n'),
    // ⚠️ 运镜词是喂给 Seedance 的**受控词表**，「将@视频1延长…」是顺延上一镜的固定起手式。
    promptEn: [
      'This turn: Seedance video prompt. Output a timeline prompt that can be used directly for video generation.',
      'Format: style description, duration, aspect ratio, overall mood; then describe the frame and action progression by time segment.',
      'Use explicit camera-move terms: push in, pull out, pan, track, follow, orbit, crane up/down, dolly zoom, one-take, handheld shake.',
      'When extending a previous clip, keep the opening “Extend @video1 by …” and state what each @image/@video reference is used for.',
      'Avoid bloated stacking; prefer clear and executable.',
    ].join('\n'),
    dedicatedJob: true,
  },
  {
    id: 'review',
    label: '审校优化',
    shortLabel: '审校',
    title: '交付前审校',
    description: '检查产品/人物一致性、节奏、字幕安全区与合规风险。',
    prompt: [
      '本轮任务：交付前审校。检查当前文稿的问题并给出可直接替换的修订版。',
      '重点检查：产品外观/品牌信息与参考卡是否一致、前后镜头是否连贯、前 3 秒抓力与整体节奏、字幕清晰度与静音可读性、广告法及平台合规风险（严禁虚假功效承诺与违禁绝对化用语）。',
      '先列问题，再给修订版。不要输出泛泛建议。',
    ].join('\n'),
    promptEn: [
      'This turn: pre-delivery review. Find concrete issues in the current document and return a revised version ready to apply.',
      'Focus on: product appearance and brand details matching reference cards, shot-to-shot continuity, 3-second hook and pacing, caption readability with sound off, and ad/platform compliance risks (no false efficacy claims or prohibited superlatives).',
      'List the problems first, then give the revised version. Do not output vague advice.',
    ].join('\n'),
    dedicatedJob: true,
  },
]

/**
 * 内置模式在**当前界面语言**下的默认正文。
 *
 * 为什么解析落在这一处：全仓读 `mode.prompt` 的只有三个出口——defaultCreationAiPrompt、
 * listCreationAiModes、getCreationAiMode——它们都经过这里，于是「一处生效、处处生效」，
 * 不会出现某个出口还在发中文而另一个已经发英文（P1 不留并行读方）。
 *
 * 必须**同步**：getCreationAiMode() 在渲染期被调用（CreationAiPanel.tsx:133），
 * i18n.resolvedLanguage 是同步的，与 translateModelDisplayText 同构。
 * `|| ''` 是给测试环境兜底：单测里 i18n 可能没初始化，两个字段都 undefined 时不能让它抛。
 */
function builtinPromptFor(mode: CreationAiMode): string {
  const language = i18n.resolvedLanguage || i18n.language || ''
  return language.startsWith('en') && mode.promptEn ? mode.promptEn : mode.prompt
}

/** 内置默认提示词（不含用户覆盖）——「恢复默认」和「是否已自定义」的比对基准。 */
export function defaultCreationAiPrompt(modeId: unknown): string | undefined {
  const mode = CREATION_AI_MODES.find((item) => item.id === modeId)
  return mode ? builtinPromptFor(mode) : undefined
}

/**
 * 取模式定义，并把用户在设置里改过的系统提示词**盖在 prompt 上**。
 *
 * 为什么覆盖发生在这里而不是各调用点：这是全仓拿模式的唯一入口（渲染期的 activeMode、
 * popover 的 autoPrompt 全都经过它），盖在这一层
 * 等于「一处生效、处处生效」，不会漏掉某个调用点拿到旧默认值（P2 修根因）。
 * 覆盖值来自模块级同步快照（systemPromptOverrides.ts），所以本函数仍是同步的。
 */
/**
 * 用户自建的提示词长成一个 CreationAiMode，和内置的平起平坐（用户 2026-08-18 拍板）。
 *
 * 两条能力声明是**定死的**，不给用户多一个开关（他要的是「存一段提示词」，不是配权限）：
 *  · chatOnly 不设 → 能写文稿，仍走既有待批卡确认；
 *  · dedicatedJob: true → 他明确选了这条路，不被拆分镜意图路由劫走（承接 08-17 D 项）。
 */
function customToMode(custom: CustomSystemPrompt): CreationAiMode {
  return {
    id: custom.id,
    label: custom.name,
    shortLabel: custom.name,
    title: custom.name,
    description: '',
    prompt: custom.prompt,
    dedicatedJob: true,
    custom: true,
  }
}

/**
 * 「本轮能选哪些提示词」的**唯一真相源**：内置 7 个（已盖上用户覆盖）+ 用户自建 N 个。
 *
 * 根因备忘（2026-08-18）：选择器过去手写条目、还把模式名硬编码成 `onModeChange('assets')`，
 * 于是 7 个内置模式里有 5 个在 UI 上根本不存在——提示词写了、设置里能编辑、就是调不起来。
 * 改成所有选择面都从这里 derive 之后，新增模式自动出现在列表里，不会再有「搁浅的模式」。
 * 结构测试钉死这条（见 creationAiModes.test.ts）。
 */
export function listCreationAiModes(): CreationAiMode[] {
  const overrides = getSystemPromptOverrides()
  const builtin = CREATION_AI_MODES.map((mode) => {
    const prompt = resolveEffectivePrompt(builtinPromptFor(mode), readOverride(overrides, mode.id))
    return prompt === mode.prompt ? mode : { ...mode, prompt }
  })
  return [...builtin, ...getCustomSystemPrompts().map(customToMode)]
}

/**
 * 取模式定义，并把用户在设置里改过的系统提示词盖在 prompt 上。自定义 id 也认。
 * 认不出的 id（比如选中的自定义提示词刚被删掉）→ 回退第一个内置模式，绝不返回空提示词。
 */
export function getCreationAiMode(modeId: unknown): CreationAiMode {
  const custom = getCustomSystemPrompts().find((item) => item.id === modeId)
  if (custom) return customToMode(custom)
  const mode = CREATION_AI_MODES.find((item) => item.id === modeId) || CREATION_AI_MODES[0]
  const override = readOverride(getSystemPromptOverrides(), mode.id)
  const prompt = resolveEffectivePrompt(builtinPromptFor(mode), override)
  return prompt === mode.prompt ? mode : { ...mode, prompt }
}

/**
 * 能力声明驱动能力执行（P4）：chatOnly 模式是纯问答，不接受任何写文档工具。
 * 这是「本模式能不能写文档」的单一判定源——UI 的写卡渲染/工具受理都查它，
 * 不再只靠 prompt 文字软约束（软约束挡不住模型仍发 insert/replace/append）。
 */
export function modeAllowsWriteTools(mode: CreationAiMode): boolean {
  return !mode.chatOnly
}

/**
 * 「本轮能不能被跨面板意图路由劫走」的单一判定源（同 modeAllowsWriteTools 的能力声明范式）。
 *
 * 根因备忘（2026-08-17）：旧写法把模式名硬编码成 `activeMode.id === 'storyboard'`，
 * 于是「素材规划」这种同样是用户明确选择的专职模式漏在守卫外——用户选了素材规划、
 * 说一句带「画面/镜头/场景」的话，就被 routeCreationIntent 劫持去拆分镜。
 * 改成读模式自己的能力声明后，新增专职模式只要打 dedicatedJob 就自动受保护，不会再漏。
 */
export function modeAllowsIntentRouting(mode: CreationAiMode): boolean {
  return !mode.dedicatedJob
}
