/**
 * 官网演示台的示例片「修好一个小机器人」：事先写好的分镜方案，落画布走真实流水线（./robotLanding.ts）。
 * 两个固定角色（小孩 + 小机器人）正好演「身份锁」卖点；屋顶夕阳镜演站位 + 运镜。
 * 成图由 scripts/onboarding/generate-demo-stills.mjs 生成，随包在 resources/onboarding-demo/。
 */
import type { StoryboardPlan } from '../../workbench/generationCanvas/agent/storyboardPlan'
import { getAppLocale } from '../../i18n'

/**
 * 分镜方案：2 个角色锚（小孩 / 小机器人）+ 1 个场景锚（屋顶）+ 8 个镜头。
 * clientId 稳定（kid / robot / rooftop / shot-N），落画布后演示靠 clientIdToNodeId 拿到真实节点 id。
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
