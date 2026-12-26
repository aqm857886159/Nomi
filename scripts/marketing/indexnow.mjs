// IndexNow（https://www.indexnow.org/documentation）：发布后告诉搜索引擎哪些地址变了。
// 这个 key 按协议就是公开放在站点根目录的文件内容，只用来证明「提交的人管得了这个站」，不是账号密码。
export const INDEXNOW_KEY = 'nomiaqm-indexnow-public-key'
export const INDEXNOW_KEY_FILE = `marketing/${INDEXNOW_KEY}.txt`
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'

/** 从站点地图取要通知的地址：lastmod 不早于 since；没给 since 就取最新那一天改过的。 */
export function indexNowPayload(sitemapXml, siteUrl, since) {
  const entries = [...sitemapXml.matchAll(/<url>[\s\S]*?<\/url>/g)].map(([block]) => ({
    loc: block.match(/<loc>([^<]+)<\/loc>/)?.[1],
    lastmod: block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] ?? '',
  }))
  const from = since ?? entries.map((entry) => entry.lastmod).sort().at(-1)
  return {
    host: new URL(siteUrl).host,
    key: INDEXNOW_KEY,
    urlList: entries.filter((entry) => entry.loc && entry.lastmod >= from).map((entry) => entry.loc),
  }
}
