import { contentByLocale } from '../../scripts/marketing/content.mjs'
import { localizedPath } from '../../scripts/marketing/routes.mjs'

// Starlight 会为未翻译的文章生成默认语言副本。它们不发布，也不能进入 Pagefind。
export function onRequest({ locals }) {
  const route = locals.starlightRoute
  if (route.isFallback) route.entry.data.pagefind = false
  if (route.lang === 'ja') {
    // 保留 Starlight 的手机菜单与语言切换，侧栏只列已发布的日文入口。
    route.sidebar = ['docs', 'quickstart', 'features', 'models', 'pricing', 'faq'].map((key) => ({
      type: 'link',
      label: contentByLocale.ja.nav[key] ?? contentByLocale.ja.footer[key],
      href: localizedPath('ja', '/' + key),
      isCurrent: key === 'docs',
      attrs: {},
    }))
  }
}
