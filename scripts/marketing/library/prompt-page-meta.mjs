// 提示词各页共用的面包屑和页面信息。
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import { localizedPath } from '../shell.mjs'
import { copyFor } from './common.mjs'
import { libraryPaths } from './data.mjs'

export const crumbsFor = (locale, tail = []) => [
  { name: copyFor(locale).crumbHome, path: '/' },
  { name: copyFor(locale).prompts.name, path: libraryPaths.prompts },
  ...tail,
]

export function metadataFor(locale, runtimeFacts, { path, title, description, imageAlt, crumbs, pageType, graph = [], image, unlisted }) {
  const content = contentByLocale[locale]
  return { unlisted, ...buildMetadata(locale, {
    path: localizedPath(locale, path),
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType,
    image,
    meta: { title, description, imageAlt },
    alternates: { 'zh-CN': path, en: localizedPath('en', path) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph,
  }, runtimeFacts) }
}
