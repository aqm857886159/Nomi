export function resolveDevRemoteDebuggingPort({ isPackaged, isDev, isE2e, raw }: {
  isPackaged: boolean;
  isDev: boolean;
  isE2e: boolean;
  raw: string | undefined;
}): string | null {
  if (isPackaged !== false || !(isDev || isE2e) || typeof raw !== "string" || !raw || !/^[0-9]+$/.test(raw)) return null;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? String(port) : null;
}
