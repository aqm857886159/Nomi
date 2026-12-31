import type { StoryboardProfile } from './storyboardPlan'

export const DEFAULT_STORYBOARD_PROFILE_KEY = 'genre.free-form'

/**
 * 两个内置片种模板 —— 这份 TS 表就是唯一真相源。
 *
 * 2026-09-07 更正一条说了很久的谎：这里原本写着「skill.json 的两个内置片种模板」，
 * 而 `skills/workbench-storyboard-planner/skill.json` 里确实有过一个同名的
 * `storyboardProfile` 块——但它从来没有被读过。它不在 manifest 的 zod schema 里，
 * 解析时被静默剥掉，从未进入 SkillRecord。两份甚至已经漂了（那边写中文字面量
 * 「景别·运镜」，这边是 i18n key）。清单退场时那个块一并删掉，这里补上实情。
 *
 * profile 只声明文本骨架，不另存结构化列。
 */
export const STORYBOARD_PROFILES: Record<string, StoryboardProfile> = {
  'genre.short-drama': {
    aspect: '9:16',
    dialogue: true,
    promptSkeleton: [
      { key: 'shotSize', label: 'storyboardEditor.promptSkeleton.segment.shotSize', kind: 'enum', options: ['远景', '全景', '中景', '近景', '特写'] },
      { key: 'emotion', label: 'storyboardEditor.promptSkeleton.segment.emotion', kind: 'enum', options: ['紧张', '温柔', '压抑', '轻松', '孤独'] },
    ],
  },
  [DEFAULT_STORYBOARD_PROFILE_KEY]: {
    aspect: '16:9',
    dialogue: false,
    promptSkeleton: [],
  },
}

/** 新建时项目自动沿用自由格式就交给片种。人明确选过的同值不能折叠，存量不走这里。 */
export function storyboardProjectAspect(aspect: string | undefined, explicit: boolean): string | undefined {
  return !explicit && aspect === STORYBOARD_PROFILES[DEFAULT_STORYBOARD_PROFILE_KEY].aspect ? undefined : aspect
}

export function storyboardProfileForKey(key?: string): StoryboardProfile {
  const profile = STORYBOARD_PROFILES[key || DEFAULT_STORYBOARD_PROFILE_KEY] ?? STORYBOARD_PROFILES[DEFAULT_STORYBOARD_PROFILE_KEY]
  return structuredClone(profile)
}

