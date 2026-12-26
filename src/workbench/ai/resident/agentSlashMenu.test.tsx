import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import i18n from '../../../i18n'
import type { SkillListItemDto } from '../../api/skillApi'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import type { V4ComposerReference } from '../v4/agentPanelV4Types'

vi.mock('../../assets/PromptEditor', () => ({
  default: () => null,
}))

vi.mock('../../../design', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../design')>()
  const pass = ({ children }: { children?: React.ReactNode }) => children ?? null
  return {
    ...actual,
    Tooltip: pass,
    TooltipTrigger: pass,
    TooltipContent: () => null,
    TooltipProvider: pass,
    HoverCard: pass,
    HoverCardTrigger: pass,
    HoverCardContent: () => null,
  }
})

import { AgentPanelV4Composer } from '../v4/AgentPanelV4Composer'
import { buildAgentSlashRows, useAgentSlashMenu } from './agentSlashMenu'

const SAMPLE_SKILLS: readonly SkillListItemDto[] = [
  {
    name: 'brand-film-director',
    origin: 'builtin',
    description: '做产品/品牌宣传片',
    cover: 'nomi-local://skill/brand.png',
    stageLabels: ['创作'],
    curation: {
      kind: 'skill',
      title: { 'zh-CN': '产品宣传短片', en: 'Brand Film' },
      summary: { 'zh-CN': '把产品卖点做成短宣传视频。', en: 'Turn product highlights into a short promo film.' },
      group: { 'zh-CN': '创作流程', en: 'Workflow' },
      preview: { provenance: 'illustration' },
    },
  } as unknown as SkillListItemDto,
  {
    name: 'storyboard-planner',
    origin: 'builtin',
    description: '为故事编排镜头',
    cover: 'nomi-local://skill/storyboard.png',
    stageLabels: ['分镜'],
    curation: {
      kind: 'skill',
      title: { 'zh-CN': '分镜规划', en: 'Storyboard Planner' },
      summary: { 'zh-CN': '把短故事拆成有序镜头。', en: 'Break a short story into ordered shots.' },
      group: { 'zh-CN': '创作流程', en: 'Workflow' },
      preview: { provenance: 'illustration' },
    },
  } as unknown as SkillListItemDto,
  {
    name: 'my-custom-writer',
    origin: 'user',
    description: '我的自定义写作技能',
    stageLabels: [],
  } as unknown as SkillListItemDto,
  {
    name: 'effect-should-not-be-in-skills',
    origin: 'builtin',
    description: '效果不应出现在技能段',
    stageLabels: [],
    curation: {
      kind: 'effect',
      title: { 'zh-CN': '不应出现的效果', en: 'Hidden Effect' },
      summary: { 'zh-CN': '不应出现', en: 'Hidden' },
      group: { 'zh-CN': '构图', en: 'Composition' },
    },
  } as unknown as SkillListItemDto,
]

const SAMPLE_PROMPTS: readonly LibraryPrompt[] = [
  {
    id: 'effect-dolly-track',
    title: '推轨跟拍',
    prompt: 'Smooth dolly tracking behind the walking subject',
    mediaUrl: 'nomi-local://prompt/dolly.jpg',
    mediaType: 'image',
    promptType: 'video',
    origin: 'curated',
    source: 'Nomi',
    sourceId: 'builtin-effects',
    sourceUrl: '',
    tags: [],
    curation: {
      kind: 'effect',
      title: { 'zh-CN': '推轨跟拍', en: 'Dolly Tracking' },
      summary: { 'zh-CN': '平稳推轨跟拍主体。', en: 'Smooth dolly tracking shot.' },
      group: { 'zh-CN': '运镜', en: 'Camera Move' },
      preview: { provenance: 'illustration' },
    },
  } as unknown as LibraryPrompt,
  {
    id: 'public-over-shoulder',
    title: '过肩对话',
    prompt: 'Long-lens over-the-shoulder shot',
    mediaUrl: 'nomi-local://prompt/ots.jpg',
    mediaType: 'image',
    promptType: 'image',
    origin: 'public',
    source: 'Public',
    sourceId: 'pub-1',
    sourceUrl: '',
    tags: [],
  } as unknown as LibraryPrompt,
]

const SAMPLE_USER_PROMPTS: readonly LibraryPrompt[] = [
  {
    id: 'user-prompt-1',
    title: '黄昏剪影',
    prompt: 'Warm dusk silhouette against amber sky',
    mediaUrl: '',
    mediaType: 'image',
    promptType: 'image',
    origin: 'user',
    source: '',
    sourceId: 'user',
    sourceUrl: '',
    tags: [],
  } as unknown as LibraryPrompt,
]

const items = {
  skills: SAMPLE_SKILLS, promptItems: SAMPLE_PROMPTS, userPromptItems: SAMPLE_USER_PROMPTS,
  activeSkillKey: 'storyboard-planner', selectedPromptId: 'effect-dolly-track',
}

describe('Agent slash rows and chip selection', () => {
  it.each([
    ['zh-CN', '推轨跟拍'],
    ['en', 'Dolly Tracking'],
  ])('keeps user entries first, effects with prompts and localized group labels in %s', async (language, dolly) => {
    const sectionSkills = i18n.t('agentPanelV4.sectionSkills', { lng: language })
    await i18n.changeLanguage(language)
    const search = (query: string) => buildAgentSlashRows({ ...items, language, sectionSkills, query })
    const rows = search('')
    expect(rows.map(row => row.id)).toEqual([
      'skill:my-custom-writer', 'skill:brand-film-director', 'skill:storyboard-planner',
      'prompt:user-prompt-1', 'prompt:effect-dolly-track', 'prompt:public-over-shoulder',
    ])
    expect([...new Set(rows.map(row => row.section))]).toEqual([
      sectionSkills,
      i18n.t('generationCommon.slash.mine', { lng: language }),
      i18n.t('generationCommon.slash.builtin', { lng: language }),
    ])
    expect(rows[1]?.illustration).toBe(true)
    expect(rows[2]?.selected).toBe(true)
    expect(rows[4]).toMatchObject({ name: dolly, selected: true, illustration: true })
    expect(search('dolly track')).toEqual([rows[4]])
    expect(search('分镜规划').length).toBe(language === 'zh-CN' ? 1 : 0)
    expect(search('nonsense')).toEqual([])
  })

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('routes the selected row to its existing chip owner', () => {
    const onSelectSkill = vi.fn()
    const onSelectPrompt = vi.fn()
    let menu!: ReturnType<typeof useAgentSlashMenu>
    function Harness() {
      menu = useAgentSlashMenu({
        ...items, onSelectSkill, onSelectPrompt, popover: null, setPopover: vi.fn(),
        getDraft: () => 'draft', clearSlashDraft: vi.fn(), focusComposer: vi.fn(),
      })
      return null
    }
    const renderer = createReactTestRenderer()
    try {
      renderer.render(<Harness />)
      menu.selectRow(menu.commandRows('storyboard')[0]!)
      expect(onSelectSkill).toHaveBeenCalledExactlyOnceWith('storyboard-planner')
      menu.selectRow(menu.commandRows('Dolly')[0]!)
      expect(onSelectPrompt).toHaveBeenCalledExactlyOnceWith(SAMPLE_PROMPTS[0])
      expect(menu.commandRows('zzzzz')).toEqual([])
    } finally { renderer.close() }
  })

  it('renders distinct home icons for skill chip (IconBooks) vs prompt chip (IconBulb) and removes on x click', () => {
    let removed: string | null = null
    const chips: readonly V4ComposerReference[] = [
      { id: 'skill:storyboard-planner', kind: 'skill', label: '分镜规划', onRemove: () => { removed = 'skill' } },
      { id: 'prompt:effect-dolly-track', kind: 'prompt', label: '推轨跟拍', onRemove: () => { removed = 'prompt' } },
    ]
    const instances = new Set<{ type: string; props: Record<string, unknown> }>()
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const node = { type, props }
        instances.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    try {
      renderer.render(<AgentPanelV4Composer chips={chips} />)
      renderer.flushPassiveEffects()
      const all = [...instances]
      expect(all.some((n) => n.props['data-v4-chip'] === 'skill')).toBe(true)
      expect(all.some((n) => n.props['data-v4-chip'] === 'prompt')).toBe(true)
      expect(all.some((n) => n.props['data-v4-chip-icon'] === 'skill')).toBe(true)
      expect(all.some((n) => n.props['data-v4-chip-icon'] === 'prompt')).toBe(true)

      const removePromptBtn = all.find(
        (n) => n.type === 'button' && typeof n.props['aria-label'] === 'string' && n.props['aria-label'].includes('推轨跟拍'),
      )
      expect(removePromptBtn).toBeDefined()
      ;(removePromptBtn!.props.onClick as () => void)()
      expect(removed).toBe('prompt')
    } finally {
      renderer.close()
    }
  })
})
