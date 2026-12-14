/**
 * Explicit marker for intentionally ignored non-fatal errors (teardown races,
 * already-handled promise rejections, optional probes, pure-Node environment
 * guards) so they remain auditable and distinct from silent empty `catch {}`.
 *
 * Do NOT use this to swallow unexpected failures in async IPC, settings,
 * persistence, or canvas/generation paths — report those via `logWarn` /
 * `logRendererWarn` or transition to an explicit error state instead.
 */
export function ignoreExpectedError(_reason: string, _error?: unknown): void {
  // Intentionally consumed with an explicit static reason.
}
