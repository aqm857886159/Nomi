// Shared renderer data contracts are browser code. Desktop runtimes and transports are not.
export function forbiddenModule(id: string) {
  const path = id.replace(/\\/g, '/').split('?')[0]
  return /^(?:node:|electron(?:\/|$)|@electron\/)/.test(path)
    || /\/(?:node_modules\/electron|electron\/(?:preload|main|ipc))(?:[./]|$)/i.test(path)
    || path.includes('__vite-browser-external')
}

export function assertBrowserChunk(modules: string[], code: string) {
  const forbidden = modules.find(forbiddenModule)
  if (forbidden || /\b(?:ipcRenderer|ipcMain|contextBridge)\b/.test(code)) {
    throw new Error('Desktop transport in web demo: ' + (forbidden ?? 'IPC'))
  }
}
