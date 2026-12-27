import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const MIME_TABLE = Object.fromEntries(
  'html=text/html; charset=utf-8|xml=application/xml; charset=utf-8|txt=text/plain; charset=utf-8|json=application/json; charset=utf-8|svg=image/svg+xml|png=image/png|jpg=image/jpeg|jpeg=image/jpeg|webp=image/webp|css=text/css; charset=utf-8|js=application/javascript; charset=utf-8'
    .split('|')
    .map((entry) => entry.split('=')),
)

// 缺省状态码按 Cloudflare Pages _redirects 官方语义是 302（不是 301），所以漏写状态码的下线规则会被 301 校验拦下。
export function parseRedirects(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim().split(/\s+/))
    .filter(([from, to]) => Boolean(from && to))
    .map(([from, to, status]) => ({ from, to, status: Number(status) || 302 }))
}

function resolveStaticFile(dirPath, pathname) {
  const decoded = decodeURIComponent(pathname)
  const trimmed = decoded.replace(/^\/+/, '')
  const candidates = decoded === '/' || decoded.endsWith('/') ? [`${trimmed}index.html`] : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`]
  for (const candidate of candidates) {
    const full = path.resolve(dirPath, candidate)
    if ((full === dirPath || full.startsWith(`${dirPath}${path.sep}`)) && fs.existsSync(full) && fs.statSync(full).isFile()) return full
  }
  return null
}

export async function startStaticSiteServer(dirPath) {
  const redirectsPath = path.join(dirPath, '_redirects')
  const redirects = fs.existsSync(redirectsPath) ? parseRedirects(fs.readFileSync(redirectsPath, 'utf8')) : []
  const byPath = new Map(redirects.map((rule) => [rule.from, rule]))
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://127.0.0.1')
    const redir = byPath.get(pathname)
    if (redir) return void res.writeHead(redir.status, { location: redir.to }).end()
    const filePath = resolveStaticFile(dirPath, pathname)
    if (!filePath) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
    res.writeHead(200, { 'content-type': MIME_TABLE[path.extname(filePath).slice(1).toLowerCase()] || 'application/octet-stream' })
    fs.createReadStream(filePath).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const close = () => {
    server.closeAllConnections?.()
    return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  }
  return { origin: `http://127.0.0.1:${server.address().port}`, redirects, close }
}
