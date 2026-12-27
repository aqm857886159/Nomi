export type AgentTurnHandle = {
  canWrite: () => boolean
}

export function assertTurnCanWrite(canWrite: () => boolean): void {
  if (!canWrite()) throw new DOMException('Agent turn is no longer writable', 'AbortError')
}
