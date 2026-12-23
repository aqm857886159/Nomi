import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  runCatalogGenerationTask,
  type CatalogTaskRunOptions,
  type GenerationNodeResults,
} from './catalogTaskActions'

export type GenerateVideoOptions = CatalogTaskRunOptions

export async function generateVideo(
  node: GenerationCanvasNode,
  options: GenerateVideoOptions,
): Promise<GenerationNodeResults> {
  return runCatalogGenerationTask(node, options)
}
