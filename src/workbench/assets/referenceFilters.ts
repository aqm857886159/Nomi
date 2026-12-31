import { useState } from 'react'
import { useLocalStorage } from '@mantine/hooks'
import { isReferencePlatform, type ReferencePlatform } from '../../../electron/shared/contracts/referenceSearch'

// TikHub /tiktok/ads/search_ads. 0 means omit the optional objective.
export const AD_PERIODS = [7, 30, 120, 180] as const
export const AD_OBJECTIVES = ['all', 'traffic', 'install', 'conversion', 'views', 'reach', 'leads', 'sales'] as const

export type ReferenceFilters = {
  platform: ReferencePlatform
  countryCode: string
  objective: number
  periodDays: number
}

export const DEFAULT_REFERENCE_FILTERS: ReferenceFilters = {
  platform: 'douyin', countryCode: 'US', objective: 0, periodDays: 30,
}

export function regionName(code: string, language: string): string | undefined {
  if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code) || code === 'ZZ') return undefined
  return new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }).of(code)
}

function restoreFilters(saved?: ReferenceFilters): ReferenceFilters {
  if (!saved || !isReferencePlatform(saved.platform)) return DEFAULT_REFERENCE_FILTERS
  return {
    platform: saved.platform,
    countryCode: regionName(saved.countryCode, 'en') ? saved.countryCode : DEFAULT_REFERENCE_FILTERS.countryCode,
    objective: Number.isInteger(saved.objective) && AD_OBJECTIVES[saved.objective] ? saved.objective : 0,
    periodDays: AD_PERIODS.find((days) => days === saved.periodDays) ?? DEFAULT_REFERENCE_FILTERS.periodDays,
  }
}

/** Only user preferences belong here. Never persist query text, results, links or credentials. */
export function useReferenceFilters(projectId: string | null) {
  const [projects, setProjects] = useLocalStorage<Record<string, ReferenceFilters>>({
    key: 'nomi:reference-filters:v1',
    defaultValue: {},
    getInitialValueInEffect: false,
  })
  const [temporary, setTemporary] = useState(DEFAULT_REFERENCE_FILTERS)
  const filters = projectId ? restoreFilters(projects?.[projectId]) : temporary
  const update = (next: ReferenceFilters) => {
    if (projectId) setProjects((previous) => ({ ...previous, [projectId]: restoreFilters(next) }))
    else setTemporary(next)
  }
  return [filters, update] as const
}
