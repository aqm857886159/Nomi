import { cloneBuiltinCategories, type ProjectCategory } from '../project/projectCategories'
import { getAppLocale } from '../../i18n'

export type ProjectTemplateId =
  | 'commercial-ad'
  | 'explain-first-ad'
  | 'product-demo'
  | 'free-form'
  | 'manga-short'

export type ProjectTemplateCategory = 'commercial' | 'story' | 'blank'

export type ProjectTemplate = {
  id: ProjectTemplateId
  category: ProjectTemplateCategory
  name: string
  description: string
  enabledCategories: string[]
  seedDocument: string
  /** Suggested first-active category when the project opens. */
  defaultCategoryId: string
}

export const PROJECT_TEMPLATES: Record<ProjectTemplateId, ProjectTemplate> = {
  'commercial-ad': {
    id: 'commercial-ad',
    category: 'commercial',
    name: 'AI 产品广告片',
    description: '15–30 秒商业广告 / 投流片，预设分镜 / 产品与道具 / 场景 / 角色 / 声音',
    enabledCategories: ['shots', 'prop', 'scene', 'cast', 'audio'],
    seedDocument:
      '# 15–30 秒产品广告脚本\n\n@产品 主体 { 产品名 / 外观包装 / 不可走样细节 }\n\n## 1. 前 3 秒钩子（0–3s）\n\n## 2. 痛点与使用场景（3–10s）\n\n## 3. 核心卖点演示（10–20s）\n\n## 4. 结尾定格与行动号召（20–25s）\n',
    defaultCategoryId: 'shots',
  },
  'explain-first-ad': {
    id: 'explain-first-ad',
    category: 'commercial',
    name: '讲道理救场广告',
    description: '30–45 秒科普反转带货片（麻烦 → 原理 → 产品结构救场）',
    enabledCategories: ['shots', 'prop', 'scene', 'cast', 'audio'],
    seedDocument:
      '# 讲道理救场广告（45s）\n\n- 日常麻烦：\n- 底层原理：\n- 可视结构卖点：\n- 开头 / 原理 / 救场 / 定格分镜：\n',
    defaultCategoryId: 'shots',
  },
  'product-demo': {
    id: 'product-demo',
    category: 'commercial',
    name: '软件 / SaaS 产品演示',
    description: '30–60 秒产品功能演示，预设分镜 / 场景 / 产品与道具 / 声音',
    enabledCategories: ['shots', 'scene', 'prop', 'audio'],
    seedDocument: '# 30 秒产品 Demo 脚本\n\n1. 问题（5s）：\n2. 方案（10s）：\n3. 演示（10s）：\n4. CTA（5s）：\n',
    defaultCategoryId: 'shots',
  },
  'free-form': {
    id: 'free-form',
    category: 'blank',
    name: '自由创作',
    description: '5 分类全开，无预设内容',
    enabledCategories: ['shots', 'cast', 'scene', 'prop', 'audio'],
    seedDocument: '',
    defaultCategoryId: 'shots',
  },
  'manga-short': {
    id: 'manga-short',
    category: 'story',
    name: 'AI 剧情短片 / 短剧',
    description: '剧情短片、动画或微短剧，预设分镜 / 角色 / 场景 / 产品与道具 / 声音',
    enabledCategories: ['shots', 'cast', 'scene', 'prop', 'audio'],
    seedDocument: '# 第一幕\n\n@角色 主角 { 简述外观 / 性格 / 目标 }\n\n# 第二幕\n\n# 第三幕\n',
    defaultCategoryId: 'shots',
  },
}

export const PROJECT_TEMPLATE_LIST: ProjectTemplate[] = [
  PROJECT_TEMPLATES['commercial-ad'],
  PROJECT_TEMPLATES['explain-first-ad'],
  PROJECT_TEMPLATES['product-demo'],
  PROJECT_TEMPLATES['free-form'],
  PROJECT_TEMPLATES['manga-short'],
]

const EN_PROJECT_TEMPLATES: Record<ProjectTemplateId, ProjectTemplate> = {
  'commercial-ad': {
    ...PROJECT_TEMPLATES['commercial-ad'],
    name: 'AI Product Ad',
    description: '15–30s commercial or feed ad with storyboard, product/prop, scene, cast, and audio categories.',
    seedDocument:
      '# 15–30s Product Ad Brief\n\n@Product Hero { name / packaging / details that must stay exact }\n\n## 1. 3s Hook (0–3s)\n\n## 2. Problem & Context (3–10s)\n\n## 3. Product Proof (10–20s)\n\n## 4. End Frame & CTA (20–25s)\n',
  },
  'explain-first-ad': {
    ...PROJECT_TEMPLATES['explain-first-ad'],
    name: 'Explain-First Ad',
    description: '30–45s problem-to-mechanism product ad (everyday friction → why it happens → product feature rescue).',
    seedDocument:
      '# Explain-First Product Ad (45s)\n\n- Everyday friction:\n- Mechanism (why it happens):\n- Visible product feature:\n- Shots (Friction / Mechanism / Rescue / End card):\n',
  },
  'product-demo': {
    ...PROJECT_TEMPLATES['product-demo'],
    name: 'Product & SaaS Demo',
    description: '30–60s software or product walkthrough with storyboard, scene, product/prop, and audio categories.',
    seedDocument:
      '# 30-second Product Demo Script\n\n1. Problem (5s):\n2. Solution (10s):\n3. Demo (10s):\n4. CTA (5s):\n',
  },
  'free-form': {
    ...PROJECT_TEMPLATES['free-form'],
    name: 'Freeform',
    description: 'All five categories enabled with no preset content.',
  },
  'manga-short': {
    ...PROJECT_TEMPLATES['manga-short'],
    name: 'AI Animated & Story Short',
    description: 'Narrative short film, animation, or episode with storyboard, character, scene, product/prop, and audio categories.',
    seedDocument:
      '# Act One\n\n@Character Protagonist { appearance / personality / goal }\n\n# Act Two\n\n# Act Three\n',
  },
}

export function getProjectTemplate(id: string | null | undefined): ProjectTemplate {
  const templates = getAppLocale() === 'en' ? EN_PROJECT_TEMPLATES : PROJECT_TEMPLATES
  if (id && (id in templates)) return templates[id as ProjectTemplateId]
  return templates['free-form']
}

/** Builds the categories array for a template: builtins, with non-enabled marked hidden. */
export function buildTemplateCategories(template: ProjectTemplate): ProjectCategory[] {
  const enabled = new Set(template.enabledCategories)
  return cloneBuiltinCategories().map((cat) => ({
    ...cat,
    isHidden: !enabled.has(cat.id),
  }))
}
