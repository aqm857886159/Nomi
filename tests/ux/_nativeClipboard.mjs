// Playwright serializes these functions into the Electron main process. Return
// the write so keyboard input waits for the OS clipboard on Electron 44+.
export function writeClipboardFile({ clipboard, ClipboardItem }, fileUrl) {
  if (!ClipboardItem) return clipboard.writeText(fileUrl)
  return clipboard.write([new ClipboardItem({ 'text/uri-list': fileUrl })])
}

export function writeClipboardImage({ clipboard, ClipboardItem, nativeImage }, file) {
  const image = nativeImage.createFromPath(file)
  if (!ClipboardItem) return clipboard.writeImage(image)
  const png = new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
  return clipboard.write([new ClipboardItem({ 'image/png': png })])
}
