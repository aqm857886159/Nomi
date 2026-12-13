/**
 * Cross-layer discriminated union primitives for asynchronous remote/IPC state.
 *
 * Impossible-by-construction guarantees (P0 / Proposal #8):
 * - `CollectionRemoteState.ready.items` is a non-empty tuple `readonly [T, ...T[]]`, so a cold-start
 *   `[]` cannot construct `ready` at compile time.
 * - `confirmed_empty` is mutually exclusive with `uninitialized`, `loading`, and `failed`, and requires
 *   an explicit domain reason derived from verified host evidence.
 * - `assertNever` enforces compile-time exhaustiveness in consumers switching on `state.status`.
 */

export type NonEmptyReadonlyArray<T> = readonly [T, ...T[]]

export type EmptyCatalogReason = 'catalog_empty' | 'kind_empty'

export type RemoteState<T, E = Error> =
  | { readonly status: 'uninitialized' }
  | { readonly status: 'loading'; readonly stale?: T }
  | { readonly status: 'failed'; readonly error: E; readonly stale?: T }
  | { readonly status: 'ready'; readonly data: T; readonly revision: number }

export type CollectionRemoteState<T, E = Error, R extends string = EmptyCatalogReason> =
  | { readonly status: 'uninitialized' }
  | { readonly status: 'loading'; readonly stale?: NonEmptyReadonlyArray<T> }
  | { readonly status: 'failed'; readonly error: E; readonly stale?: NonEmptyReadonlyArray<T> }
  | { readonly status: 'confirmed_empty'; readonly reason: R; readonly revision: number }
  | { readonly status: 'ready'; readonly items: NonEmptyReadonlyArray<T>; readonly revision: number }

export function isNonEmptyReadonlyArray<T>(items: readonly T[]): items is NonEmptyReadonlyArray<T> {
  return items.length > 0
}

export function toNonEmptyReadonlyArray<T>(
  items: readonly T[] | undefined | null,
): NonEmptyReadonlyArray<T> | undefined {
  return items && items.length > 0 ? (items as NonEmptyReadonlyArray<T>) : undefined
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled discriminated state: ${JSON.stringify(value)}`)
}
