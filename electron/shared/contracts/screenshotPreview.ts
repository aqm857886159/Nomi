import type { SurfacePortBindingWire } from '../surfacePortBinding'

/** One main-to-renderer preview. Only confirmed pixels enter the project asset store. */
export type ScreenshotPreview = Readonly<{
  png: Uint8Array<ArrayBuffer>
  surfaceBinding: SurfacePortBindingWire
}>
