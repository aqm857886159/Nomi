import { registerMainCanvasReadExecutionRuntime, type CanvasReadExecutionRuntime } from './canvasReadExecutionRuntime'
import { registerCanvasReadSurfaceIpc, type CanvasReadSurfaceIpcCapture } from './canvasReadSurfaceIpc'
import { canvasReadSurfaceRuntime } from './canvasReadSurfaceRuntime'
import { readProjectForOpening } from '../projects/projectOpenRead'

export type { CanvasReadExecutionRuntime }

export type DesktopCanvasReadRuntime = CanvasReadExecutionRuntime & Readonly<{
  surfaceCapture: CanvasReadSurfaceIpcCapture
}>

/** Static GUI-main assembly; register before the first BrowserWindow exists. */
export function registerDesktopCanvasReadRuntime(): DesktopCanvasReadRuntime {
  const surfaceCapture = registerCanvasReadSurfaceIpc({
    registry: canvasReadSurfaceRuntime.registry,
    ownerAuthority: canvasReadSurfaceRuntime.ownerAuthority,
    readProjectForOpening,
  })
  const execution = registerMainCanvasReadExecutionRuntime({
    surfaceRegistry: canvasReadSurfaceRuntime.registry,
  })
  return Object.freeze({ ...execution, surfaceCapture })
}
