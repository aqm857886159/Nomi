import { useTranslation } from 'react-i18next'
import { localizedAsset, showcaseAssetUrl } from '../../../electron/shared/releaseShowcase'
import type { UpdateLocale } from '../../../electron/shared/updateReminder'

export function useUpdateLocale(): UpdateLocale {
  const { i18n } = useTranslation()
  return i18n.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export const mediaControl = 'rounded-pill bg-nomi-overlay-chip text-nomi-media-ink backdrop-blur-md hover:bg-nomi-overlay-chip-strong hover:text-nomi-media-ink'

export function useReleaseAsset(version: string, localMedia?: boolean) {
  const locale = useUpdateLocale()
  return (path: string) => localMedia
    ? `./docs/release-notes/${localizedAsset(path, locale)}`
    : showcaseAssetUrl(version, path, locale)
}
