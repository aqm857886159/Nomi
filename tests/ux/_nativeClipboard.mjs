// Playwright serializes these functions into the Electron main process. Return
// the write so keyboard input waits for the OS clipboard.
export function writeClipboardFile({ clipboard, ClipboardItem }, fileUrl) {
  return clipboard.write([new ClipboardItem({ 'text/uri-list': fileUrl })])
}

export function writeClipboardImage({ clipboard, ClipboardItem, nativeImage }, file) {
  const image = nativeImage.createFromPath(file)
  const png = new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
  return clipboard.write([new ClipboardItem({ 'image/png': png })])
}
