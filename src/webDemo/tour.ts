export type Locale = 'zh-CN' | 'en'
export const tour = [
  { id: 'script', mode: 'creation', 'zh-CN': '读剧本', en: 'Read the script' },
  { id: 'storyboard', mode: 'storyboard', 'zh-CN': '拆成分镜表', en: 'Break it into shots' },
  { id: 'canvas', mode: 'generation', 'zh-CN': '在画布上铺开', en: 'Explore the canvas' },
  { id: 'price', mode: 'generation', 'zh-CN': '点生成，先看价', en: 'Check the estimate' },
  { id: 'agent', mode: 'generation', 'zh-CN': '让 Agent 先问你 · 回放', en: 'Ask before spending · Replay' },
  { id: 'timeline', mode: 'preview', 'zh-CN': '在时间轴上顺一遍', en: 'Review the timeline' },
] as const

export type Step = typeof tour[number]['id']
export type BlockedAction = 'generate' | 'export' | 'edit' | 'project' | 'agent' | 'settings'

// The site owns the poster, controls and dialog. The isolated frame owns the live project.
export function createTour(
  show: (step: typeof tour[number]) => void,
  gate: (action: BlockedAction) => void,
) {
  let index = 0
  const go = (id: Step) => {
    const next = tour.findIndex(step => step.id === id)
    if (next === -1) return
    index = next
    show(tour[index])
  }
  return {
    go,
    next: () => go(tour[(index + 1) % tour.length].id),
    send: () => { if (tour[index].id === 'price') gate('generate') },
  }
}
