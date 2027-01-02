// one-home-refs 规则测试夹具

// ruleid: one-home-reference-layout-again
export function orderedSentMediaReferenceUrls() { return [] }
// ok: one-home-reference-layout-again
export function readPlacement() { return [] }

// ruleid: one-home-slot-media-table
export const badSlotMedia = { first_frame: 'image' }
// ruleid: one-home-slot-media-table
export const badMediaSlot = { video: 'video_ref' }
// ok: one-home-slot-media-table
export const goodOther = { foo: 'bar' }

// ruleid: one-home-slot-wire-key-table
export const badWire = { first_frame: 'firstFrameUrl' }
// ruleid: one-home-slot-wire-key-table
export const STANDARD_LIST_KEY = 'referenceImageUrls'
// ruleid: one-home-slot-wire-key-table
export function referencesViewFromParams() { return {} }
// ok: one-home-slot-wire-key-table
export const okWire = { title: 'firstFrame' }

// ruleid: one-home-reference-key-list
export const badRefKeys = ['firstFrameUrl', 'lastFrameUrl']
// ok: one-home-reference-key-list
export const okSingleRefKey = ['firstFrameUrl', 'prompt']

// ruleid: one-home-own-image-address-check
export const badImgRe = /^(https?:|nomi-local:)/i
// ok: one-home-own-image-address-check
export const okHttpRe = /^https?:/i

declare function nodeHasImageReference(): boolean
// ruleid: one-home-dead-has-image
export const badDead = nodeHasImageReference()
// ok: one-home-dead-has-image
export const okAlive = true

// ruleid: one-home-own-reference-url-walk
export function collectProviderUrls() { return [] }
// ok: one-home-own-reference-url-walk
export function collectOtherUrls() { return [] }
