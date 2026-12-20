/**
 * 引导旅途的预置内容：「修好一个小机器人」示例片。
 *
 * 全是事先备好的数据——剧本文本（打字回放用）+ 分镜方案（落画布走真实流水线，唯一入口
 * demoCanvasLanding.ts：登记方案 → 绑定这份方案落画布 → 挂成图）。零模型、零额度、零网络。
 * 两个固定角色（小孩 + 小机器人）正好演「身份锁」卖点；屋顶夕阳镜演站位 + 运镜。
 */
import type { StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { getAppLocale } from '../../i18n'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererError } from '../../desktop/rendererLog'

/** 示例项目名（带「示例：」前缀，和用户真项目一眼区分）。不导出：建项目只能经 getDemoProjectName 按界面语言取名。 */
const DEMO_PROJECT_NAME = '示例：修好一个小机器人'

export function getDemoProjectName(): string {
  return getAppLocale() === 'en' ? 'Example: Fixing a Little Robot' : DEMO_PROJECT_NAME
}

/** seedKey：带它的项目永不被空壳 GC 回收，且与真项目隔离（projectRepository 机制）。 */
export const DEMO_PROJECT_SEED_KEY = 'example:robot-rescue'

/** 打字回放的剧本（无台词暖系微叙事，逐字敲进创作编辑器）。 */
export const DEMO_STORY = [
  '黄昏的小巷，一个坏掉的小机器人歪在墙角，零件散落一地。',
  '放学路过的小孩蹲下来，好奇地看着它。',
  '他把小机器人抱回家，在台灯下一颗螺丝一颗螺丝地修。',
  '当最后一颗螺丝拧紧，小机器人的眼睛「叮」地亮了起来。',
  '两个人爬上屋顶，并排坐着，看夕阳一点点沉下去。',
].join('\n')

const EN_DEMO_STORY = [
  'At dusk in a quiet alley, a broken little robot slumps against a wall with its parts scattered nearby.',
  'A child walking home from school crouches down and looks at it curiously.',
  'He carries the robot home and repairs it one screw at a time under a desk lamp.',
  'As the last screw tightens, the robot’s eyes light up with a cheerful chime.',
  'The two climb onto the rooftop and sit side by side as the sun slowly disappears.',
].join('\n')

export function getDemoStory(): string {
  return getAppLocale() === 'en' ? EN_DEMO_STORY : DEMO_STORY
}

/**
 * 分镜方案：2 个角色锚（小孩 / 小机器人）+ 1 个场景锚（屋顶）+ 8 个镜头。
 * clientId 稳定（kid / robot / rooftop / shot-N），落画布后控制器靠 clientIdToNodeId
 * 拿到真实节点 id 给聚光精准指向。
 */
export function buildDemoStoryboardPlan(): StoryboardPlan {
  if (getAppLocale() === 'en') {
    return {
      title: 'Fixing a Little Robot',
      anchors: [
        {
          id: 'kid',
          kind: 'character',
          name: 'Child',
          description: 'A curious, gentle ten-year-old boy with short black hair, a mustard-yellow hoodie, a small grey backpack, dark grey trousers and white sneakers.',
          carrier: 'visual',
        },
        {
          id: 'robot',
          kind: 'character',
          name: 'Little robot',
          description: 'A knee-high old robot, small enough to carry: a round silver dome head with one short red-tipped antenna, two big round black lens eyes, one round chest lamp, and a faded orange stripe around its waist. Its eyes and chest lamp stay dark until it is repaired, then glow warm amber.',
          carrier: 'visual',
        },
        {
          id: 'rooftop',
          kind: 'scene',
          name: 'Rooftop at dusk',
          description: 'The roof of an old city apartment building, with a water tank and clotheslines against an orange-gold sunset skyline.',
          carrier: 'visual',
        },
      ],
      shots: [
        { index: 1, durationSec: 4, anchorIds: ['robot'], prompt: 'Wide shot of a dusk alley: the broken little robot sits slumped against a brick wall, one hand fallen off beside it, warm side light.' },
        { index: 2, durationSec: 3, anchorIds: ['kid', 'robot'], prompt: 'Medium shot of the child crouching to study the dark, silent little robot curiously.' },
        { index: 3, durationSec: 4, anchorIds: ['kid', 'robot'], prompt: 'Rear tracking shot as the child carries the robot home in his arms, its head peeking over his shoulder.' },
        { index: 4, durationSec: 4, anchorIds: ['kid', 'robot'], prompt: 'Medium close-up under a desk lamp: the robot sits on the desk with its chest panel open as the child tightens a screw.' },
        { index: 5, durationSec: 3, anchorIds: ['robot'], prompt: 'Close-up as the robot’s chest lamp and eyes flicker to life with a warm amber glow.' },
        { index: 6, durationSec: 3, anchorIds: ['kid', 'robot'], prompt: 'Two-shot at the desk: the child and robot look at each other, and the robot tilts its head.' },
        { index: 7, durationSec: 4, anchorIds: ['kid', 'robot', 'rooftop'], prompt: 'Medium rear shot by the rooftop water tank: the child sits by the low wall looking at the skyline, the little robot standing beside him.' },
        { index: 8, durationSec: 5, anchorIds: ['kid', 'robot', 'rooftop'], prompt: 'The camera slowly pulls far back: two small figures side by side on the rooftop beneath a vast orange-gold sky.' },
      ],
    }
  }
  return {
    title: '修好一个小机器人',
    anchors: [
      {
        id: 'kid',
        kind: 'character',
        name: '小孩',
        description: '约十岁的小男孩，黑色短发，芥末黄连帽卫衣，背灰色小书包，深灰长裤配白球鞋，眼神好奇温和。',
        carrier: 'visual',
      },
      {
        id: 'robot',
        kind: 'character',
        name: '小机器人',
        description: '齐小孩膝盖高、抱得动的旧机器人：银色圆顶脑袋，头顶一根红球短天线，两只黑色圆镜头大眼，胸口一盏圆灯，腰间一圈褪色橙条。修好之前眼睛和胸灯都是暗的，修好后亮起暖琥珀色。',
        carrier: 'visual',
      },
      {
        id: 'rooftop',
        kind: 'scene',
        name: '黄昏屋顶',
        description: '城市旧居民楼的屋顶，水箱与晾衣绳，远处楼群被夕阳染成橘金色。',
        carrier: 'visual',
      },
    ],
    shots: [
      { index: 1, durationSec: 4, anchorIds: ['robot'], prompt: '黄昏小巷远景，坏掉的小机器人瘫坐在砖墙边，一只手掉在身旁，暖光斜照。' },
      { index: 2, durationSec: 3, anchorIds: ['kid', 'robot'], prompt: '小孩蹲下，好奇地看着墙角一动不动的小机器人，中景。' },
      { index: 3, durationSec: 4, anchorIds: ['kid', 'robot'], prompt: '小孩把小机器人抱在怀里走回家，机器人从他肩头探出脑袋，背影跟镜。' },
      { index: 4, durationSec: 4, anchorIds: ['kid', 'robot'], prompt: '台灯下，小机器人坐在书桌上、胸口面板打开，小孩专注地拧螺丝，中近景。' },
      { index: 5, durationSec: 3, anchorIds: ['robot'], prompt: '小机器人胸口的圆灯「叮」地亮起，眼睛也亮成暖琥珀色，特写。' },
      { index: 6, durationSec: 3, anchorIds: ['kid', 'robot'], prompt: '书桌前，小孩与小机器人对视，机器人歪头，双人中景。' },
      { index: 7, durationSec: 4, anchorIds: ['kid', 'robot', 'rooftop'], prompt: '屋顶水箱旁，小孩背对镜头坐在矮墙边看远处楼群，小机器人站在他身旁，中景。' },
      { index: 8, durationSec: 5, anchorIds: ['kid', 'robot', 'rooftop'], prompt: '相机缓缓拉远，屋顶上并排坐着的两个小小身影，头顶是大片橘金色天空。' },
    ],
  }
}

/**
 * 画布段每个聚光 beat 指向哪个 clientId（控制器落画布后用 clientIdToNodeId 解析成
 * `[data-node-id="…"]`）。staging/trajectory 指向对应镜头卡，气泡讲「这是什么 + 跟 AI 说一句」
 * ——这两个工具现状只有对话入口、没有 UI 按钮（诚实，不假装有按钮）。
 */
export const DEMO_CANVAS_SPOTLIGHTS: Record<'character' | 'staging' | 'trajectory' | 'generate', string> = {
  character: 'kid',
  staging: 'shot-7',
  trajectory: 'shot-8',
  generate: 'shot-1',
}

/**
 * 预置成图：clientId → nomi-local URL。10 张成片由 scripts/onboarding/generate-demo-stills.mjs
 * 生成（每镜自动带出场角色的外观与参考图），压成 720px JPEG 随包走（零网络零额度）。落画布后由 runner
 * 注入对应节点的 result(status=success) → 画布即显成片，像一个做完的示例项目。
 *
 * 为什么绕主进程而不是在这儿 `new URL(..., import.meta.url)`（2026-07-30 根因修复）：
 * 那样拿到的是**构建产物 URL**——dev 下 `http://127.0.0.1:5273/src/...`、打包版
 * `file://…/dist/assets/kid-<hash>.jpg`。这个值会被 addNodeResult **写进项目文件**，而它换环境、
 * 重新构建（哈希变）、换机器（路径变）之后统统失效 → 用户看到裂图 + CSP 拒载。
 * 主进程把随包图落成该项目的真实资产，回稳定的 nomi-local URL（CSP 已放行，且项目自包含）。
 * 幂等：重看引导复用已落盘那份。图片文件与 clientId 清单住 electron/onboarding/demoAssetSeed.ts。
 */
export async function seedDemoNodeImages(projectId: string): Promise<Record<string, string>> {
  const seed = getDesktopBridge()?.assets?.seedOnboardingDemo
  if (!seed || !projectId) return {}
  try {
    return await seed({ projectId })
  } catch (error) {
    // 示例成图落不下来不阻断引导——画布照常演流水线，只是节点停在空态（诚实，不裂图）。
    logRendererError('demo-project-seed-failed', error)
    return {}
  }
}
