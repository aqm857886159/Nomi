import React from 'react'
import type { ContentDeepLinkKind } from '../../../electron/shared/contracts/deepLink'
import i18n from '../../i18n'
import { showInfoToast } from '../../utils/showInfoToast'

export const CONTENT_DEEP_LINK_EVENT = 'nomi-content-deep-link' as const

export type RoutableContentDeepLinkKind = Extract<ContentDeepLinkKind, 'skill' | 'prompt'>

export type ContentDeepLinkRequest = Readonly<{
  kind: RoutableContentDeepLinkKind
  slug: string
  requestId: number
}>

type ContentDeepLinkEventDetail = {
  kind?: unknown
  slug?: unknown
}

let pendingRequest: ContentDeepLinkRequest | null = null
let deferredDepth = 0
let nextRequestId = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getPendingContentDeepLink(): ContentDeepLinkRequest | null {
  return deferredDepth > 0 ? null : pendingRequest
}

export function setContentDeepLinkDeferred(deferred: boolean): void {
  const next = deferred ? deferredDepth + 1 : Math.max(0, deferredDepth - 1)
  if (next === deferredDepth) return
  deferredDepth = next
  emit()
}

export function requestContentDeepLink(target: { kind: RoutableContentDeepLinkKind; slug: string }): ContentDeepLinkRequest {
  const slug = target.slug.trim()
  nextRequestId += 1
  const request: ContentDeepLinkRequest = Object.freeze({ kind: target.kind, slug, requestId: nextRequestId })
  pendingRequest = request
  emit()
  return request
}

export function consumeContentDeepLink(requestId: number): void {
  if (pendingRequest?.requestId !== requestId) return
  pendingRequest = null
  emit()
}

/** @internal 只给测试用 */
export function resetContentDeepLinkForTest(): void {
  pendingRequest = null
  deferredDepth = 0
  nextRequestId = 0
  emit()
}

export function usePendingContentDeepLink(): ContentDeepLinkRequest | null {
  return React.useSyncExternalStore(subscribe, getPendingContentDeepLink, getPendingContentDeepLink)
}

export function useContentDeepLinkHost(handlers: {
  onBeforeRoute?: () => void
  onCaseUnavailable?: (slug: string) => void
}): void {
  const handlersRef = React.useRef(handlers)
  handlersRef.current = handlers

  React.useEffect(() => {
    const onContentDeepLink = (event: Event) => {
      const detail = (event as CustomEvent<ContentDeepLinkEventDetail>).detail
      if (!detail || typeof detail !== 'object') return
      const kind = detail.kind
      const slug = typeof detail.slug === 'string' ? detail.slug.trim() : ''
      if (!slug) return
      if (kind === 'case') {
        if (handlersRef.current.onCaseUnavailable) handlersRef.current.onCaseUnavailable(slug)
        else showInfoToast(i18n.t('libraries.layout.caseComingSoon'), 'content-deep-link:case')
        return
      }
      if (kind === 'skill' || kind === 'prompt') {
        handlersRef.current.onBeforeRoute?.()
        requestContentDeepLink({ kind, slug })
      }
    }
    window.addEventListener(CONTENT_DEEP_LINK_EVENT, onContentDeepLink)
    return () => { window.removeEventListener(CONTENT_DEEP_LINK_EVENT, onContentDeepLink) }
  }, [])
}
