import { tour as tourSteps } from './tourSteps.mjs'

export type Locale = 'zh-CN' | 'en'
export const tour = tourSteps as readonly {
  readonly id: 'script' | 'storyboard' | 'canvas' | 'price' | 'agent' | 'timeline'
  readonly mode: 'creation' | 'storyboard' | 'generation' | 'preview'
  readonly 'zh-CN': string
  readonly en: string
}[]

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
