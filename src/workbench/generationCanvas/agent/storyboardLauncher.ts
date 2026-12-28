/**
 * 分镜规划师的技能标识 + 用户消息构造。
 *
 * 生产编排请求一份只读方案，用户确认后由既有 materialize 阶段落画布。
 * 规划本身是一条独立的单次模型请求，只返回 JSON，不发工具调用。
 */

import type { StoryboardPlan } from './storyboardPlan'

export const STORYBOARD_PLANNER_SKILL = {
  key: 'workbench.storyboard.planner',
  name: '故事板规划师',
} as const

/**
 * 用户亲手点「拆分镜 / 拆成镜头」时交给 Agent 的那一条：请求句 + 选中的字，**挂分镜规划技能**、结果方案照常替他打开。
 * 常驻 Agent 的分镜启动器只经这里拼，挂不挂技能不由各入口自己记得（2026-11-08：选中一句点「拆成镜头」，
 * 气泡上要见到「分镜规划」这颗技能签，才知道自己触发的是拆镜头而不是随手发了一句话）。
 */
export function storyboardLaunchMessage(request: string, displayPrompt?: string): {
  text: string
  options: { skillKey: string; openStoryboardResult: true; displayText?: string }
} {
  return {
    text: [request, displayPrompt].filter(Boolean).join('\n\n'),
    options: {
      skillKey: STORYBOARD_PLANNER_SKILL.key,
      openStoryboardResult: true,
      ...(displayPrompt ? { displayText: displayPrompt } : {}),
    },
  }
}

/**
 * 构造交给分镜规划师的用户消息。技能体（SKILL.md）已含完整方法论，这里只把剧本正文
 * 包好递进去，附一句指令。
 *
 * 两种模式（P0-9 Slice 3）：
 * - 首次拆镜头：传 storyText，规划整份方案。
 * - 修改现方案：传 currentPlan + revisionRequest，规划师基于现方案按要求改、保留其余，重出整份。
 */
/** 拆镜头模式：image=图片；video=视频；image-video=图片+视频（首帧图→视频）。 */
export type StoryboardShotMode = 'image' | 'video' | 'image-video'

/** 按模式给 planner 的镜头种类硬指令（首拆注入；改方案不注入——保留现方案里每镜已定的 shotKind）。 */
function shotModeDirective(mode: StoryboardShotMode): string {
  if (mode === 'video') {
    return '本次拆的是**视频分镜**：每个 shot 的 shotKind 必须填 "video"，按方法论给时长（durationSec）、运镜与动作演进，modelKey 从可用清单里选视频模型。'
  }
  if (mode === 'image-video') {
    return [
      '本次拆的是**图片+视频分镜**：每个逻辑镜头只允许输出一个 shot，不要把首帧图另拆成一条 image shot。',
      '每个 shot 的 shotKind 必须填 "video"，durationSec 按视频镜头填写。',
      '每个 shot 必须填 keyframe: { enabled: true, prompt: "..." }；keyframe.prompt 写一张静态首帧图：构图/景别/光线/人物姿态与表情/环境，禁止写运镜、动作演进、转场、时长感、台词/字幕/声音。',
      'shot.prompt 写视频部分：从这张首帧继续发生的动作演进、运镜、节奏与时长感。',
      'keyframe.modelKey 从可用模型清单里选图片模型；shot.modelKey 从可用模型清单里选视频模型。拿不准就留空，系统用默认模型兜底。',
      'anchorIds 只引用 anchors 里的 id，绝对不要引用 image-1、shot-1-keyframe 等系统派生 id；系统会自动创建首帧图并把它用 first_frame 连到视频。',
      '返回方案的 shots 字段必须是**数组本体**，形如 shots: [{...}, {...}]；绝对不要写成字符串，禁止 shots: "[{...}]" 或任何转义 JSON 文本。',
    ].join('\n')
  }
  return [
    '本次拆的是**图片分镜**（不是视频分镜）：每个 shot 的 shotKind 必须填 "image"，durationSec 一律填 0。',
    'prompt 写**一张静态画面**——构图/景别/光线/人物姿态与表情/环境，**禁止**写运镜（推拉摇跟）、动作演进、转场、时长感、台词/字幕/声音。',
    'modelKey 从可用模型清单里选**图片模型**（不是视频模型）；清单里没有合适的图片模型就留空（系统用默认图片模型兜底）。',
  ].join('\n')
}

export function buildStoryboardPlanningMessage(input: {
  storyText?: string
  currentPlan?: StoryboardPlan | null
  revisionRequest?: string
  shotMode?: StoryboardShotMode
  profileKey?: string
}): string {
  if (input.currentPlan && input.revisionRequest?.trim()) {
    return [
      '用户正在审阅你之前产出的分镜方案，现在要求你修改它。请基于下面的「当前方案」按用户要求改——',
      '**只改用户点名要改的部分，其余镜头/锚/已选模型/镜号一律原样保留**；改完只返回 JSON 对象，重新产出**整份**方案（不是增量、不是片段）。',
      '',
      '--- 当前方案(JSON) ---',
      JSON.stringify(input.currentPlan),
      '--- 当前方案结束 ---',
      '',
      '--- 用户的修改要求 ---',
      input.revisionRequest.trim(),
      '--- 修改要求结束 ---',
    ].join('\n')
  }
  const trimmed = (input.storyText || '').trim()
  return [
    '遵守宿主的回复语言规则；用户明确要求的语言优先。用户给定的标题、角色名、字幕和台词保持原文，除非用户要求改写或翻译。',
    '请把下面这段故事规划成一份「分镜方案」（跨镜头要一致的角色/场景/道具 + 每个镜头），只返回符合所附 JSON Schema 的结构化方案 JSON 对象——先给用户在创作区审阅、修改，不要直接写画布。',
    '',
    shotModeDirective(input.shotMode ?? 'image'),
    '片种模板只能从以下内置 profile 选择：genre.short-drama（9:16、带台词轨、骨架段 shotSize/emotion）或 genre.free-form（16:9、无骨架、纯自由文本）。默认使用 genre.short-drama；输出 profileKey，并在 storyboardProfile 中原样带出所选声明。',
    '使用有骨架模板时，先按 promptSkeleton 填 prompt，再用 promptSegments 标注每段在 prompt 中的 start/end 字符范围；范围只是可丢失的视图标注，不要另造列字段或 promptOverridden。',
    '每一镜发给模型的只有它自己的提示词和连上的图。整片统一的风格、色调、画质，用同一句原话写进每一镜的 prompt，有首帧图的也写进 keyframe.prompt；镜里出现的角色、场景、道具写上卡的名字（name）。',
    '画幅是**整片级**的：写在方案顶层 aspectRatio（如 "9:16"），只有"这一镜真的不一样"时才在那一镜的 params.aspect_ratio 上覆盖。不要把同一个画幅抄进每一镜。',
    '',
    '输出硬约束：JSON 根必须是对象，anchors/shots 必须是数组本体；不要把任何数组序列化成字符串。',
    '',
    '--- 故事正文 ---',
    trimmed,
    '--- 故事正文结束 ---',
  ].join('\n')
}
