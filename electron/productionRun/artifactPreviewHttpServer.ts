import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { pipeline } from 'node:stream/promises'

import { contentTypeFromPath } from '../assets/assetPaths'
import { getArtifactPreviewSecret, resolveAssetPreviewFile, setArtifactPreviewHttpOrigin } from './artifactProjection'
import type { ProductionRunService } from './productionRunService'

// 交付④：同一 server 既解 production run-artifact token（resolveArtifactPreview），也解 canvas-asset token
// （resolveAssetPreview，可选注入——App 层用 resolveProjectRelativePath 提供）。绝不新起第二个 server。
type PreviewService = Pick<ProductionRunService, 'resolveArtifactPreview'> & {
  resolveAssetPreview?: (token: string) => { filePath: string; expiresAt: string }
}

type PreviewStreamTarget = {
  filePath: string
  statusCode: 200 | 206
  headers: Record<string, string>
  range?: { start: number; end: number }
}

function previewHeaders(filePath: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Content-Type': contentTypeFromPath(filePath),
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    ...extra,
  }
}

function parseRange(value: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || size <= 0 || (!match[1] && !match[2])) return null
  if (!match[1]) {
    const length = Number.parseInt(match[2], 10)
    return Number.isFinite(length) && length > 0 ? { start: Math.max(0, size - length), end: size - 1 } : null
  }
  const start = Number.parseInt(match[1], 10)
  const end = match[2] ? Number.parseInt(match[2], 10) : size - 1
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start && start < size
    ? { start, end: Math.min(end, size - 1) }
    : null
}

function waitForStreamOpen(stream: fs.ReadStream, res: http.ServerResponse): Promise<void> {
  if (!stream.pending) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      stream.off('open', onOpen)
      stream.off('error', onError)
      stream.off('close', onClose)
      res.off('close', onResClose)
    }
    const onOpen = () => {
      cleanup()
      resolve()
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const onClose = () => {
      cleanup()
      reject(new Error('Preview stream closed before open'))
    }
    const onResClose = () => {
      cleanup()
      stream.destroy()
      reject(new Error('Preview client disconnected before open'))
    }
    stream.once('open', onOpen)
    stream.once('error', onError)
    stream.once('close', onClose)
    res.once('close', onResClose)
  })
}

async function streamPreviewFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  target: PreviewStreamTarget,
): Promise<void> {
  if (req.method === 'HEAD') {
    res.writeHead(target.statusCode, target.headers)
    res.end()
    return
  }
  if (res.destroyed || res.writableEnded || res.closed) return
  const readStream = target.range
    ? fs.createReadStream(target.filePath, { start: target.range.start, end: target.range.end })
    : fs.createReadStream(target.filePath)
  // 从建流到移交 pipeline 之间始终挂着 error 监听；未移交 pipeline 时保留至实际 close，避免客户端提前断连后异步 open 报错逃逸。
  let handedToPipeline = false
  let earlyError: unknown = null
  const captureEarlyError = (error: unknown) => {
    earlyError = error
  }
  const releaseEarlyErrorOnClose = () => {
    if (readStream.closed) readStream.off('error', captureEarlyError)
    else readStream.once('close', () => readStream.off('error', captureEarlyError))
  }
  readStream.on('error', captureEarlyError)
  try {
    await waitForStreamOpen(readStream, res)
    if (earlyError) throw earlyError
    if (res.destroyed || res.writableEnded || res.closed) {
      readStream.destroy()
      releaseEarlyErrorOnClose()
      return
    }
    res.writeHead(target.statusCode, target.headers)
    const transfer = pipeline(readStream, res)
    handedToPipeline = true
    readStream.off('error', captureEarlyError)
    await transfer
  } catch (error) {
    readStream.destroy()
    if (handedToPipeline) readStream.off('error', captureEarlyError)
    else releaseEarlyErrorOnClose()
    if (!res.headersSent) throw error
    if (!res.destroyed && !res.writableEnded) res.destroy()
  }
}

export async function handleArtifactPreviewHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  service: PreviewService,
): Promise<boolean> {
  const parsed = new URL(req.url || '/', 'http://127.0.0.1')
  if (parsed.pathname !== '/production-preview') return false
  try {
    if (!['GET', 'HEAD'].includes(req.method || '')) throw new Error('Method not allowed')
    const keys = [...parsed.searchParams.keys()]
    if (keys.length !== 1 || keys[0] !== 'preview') throw new Error('Invalid preview query')
    const token = parsed.searchParams.get('preview') || ''
    // 先按 production run-artifact 解；它对 asset token 抛（kind 不符）→ 退到 asset 解析器。两者都拒才 404。
    let resolved: { filePath: string; expiresAt: string }
    try {
      resolved = service.resolveArtifactPreview(token)
    } catch (productionError) {
      if (!service.resolveAssetPreview) throw productionError
      resolved = service.resolveAssetPreview(token)
    }
    const stat = fs.statSync(resolved.filePath)
    if (!stat.isFile()) throw new Error('Preview is not a file')
    const rangeValue = Array.isArray(req.headers.range) ? req.headers.range[0] : req.headers.range
    let target: PreviewStreamTarget
    if (rangeValue) {
      const range = parseRange(rangeValue, stat.size)
      if (!range) {
        res.writeHead(416, previewHeaders(resolved.filePath, { 'Content-Range': `bytes */${stat.size}` }))
        res.end()
        return true
      }
      target = {
        filePath: resolved.filePath,
        statusCode: 206,
        headers: previewHeaders(resolved.filePath, {
          'Content-Length': String(range.end - range.start + 1),
          'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
        }),
        range,
      }
    } else {
      target = {
        filePath: resolved.filePath,
        statusCode: 200,
        headers: previewHeaders(resolved.filePath, { 'Content-Length': String(stat.size) }),
      }
    }
    await streamPreviewFile(req, res, target)
  } catch {
    if (!res.headersSent && !res.destroyed && !res.writableEnded && !res.closed) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('Production preview not found')
    } else if (!res.destroyed && !res.writableEnded) {
      res.destroy()
    }
  }
  return true
}

/**
 * 给一个 production 预览 service 补上 canvas-asset 解析能力（交付④），共用同一 server / 同一 HMAC secret。
 * projectRootFor 注入（真实 = resolveWorkspaceProjectDir），故本模块不硬依赖 workspace/runtimePaths、保持可测。
 */
export function withAssetPreview(
  service: Pick<ProductionRunService, 'resolveArtifactPreview'>,
  projectRootFor: (projectId: string) => string | null,
): PreviewService {
  return {
    resolveArtifactPreview: service.resolveArtifactPreview,
    resolveAssetPreview: (token: string) => resolveAssetPreviewFile({ token, secret: getArtifactPreviewSecret(), projectRootFor }),
  }
}

export function startArtifactPreviewHttpServer(service: PreviewService): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    void handleArtifactPreviewHttpRequest(req, res, service).then((handled) => {
      if (!handled && !res.headersSent && !res.destroyed && !res.writableEnded) {
        res.writeHead(404)
        res.end()
      }
    })
  })
  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      const origin = `http://127.0.0.1:${port}`
      setArtifactPreviewHttpOrigin(origin)
      resolve({
        port,
        close: () => new Promise<void>((resolveClose) => {
          server.close(() => {
            setArtifactPreviewHttpOrigin(null)
            resolveClose()
          })
          server.closeAllConnections()
        }),
      })
    })
  })
}
