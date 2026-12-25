import { fovToFocalMm } from '../workbench/generationCanvas/nodes/director/model/cameraLens'
import { DIRECTOR_PROJECT_META_KEY } from '../workbench/generationCanvas/nodes/director/model/directorNodeMeta'
import { createDefaultProject } from '../workbench/generationCanvas/nodes/director/model/directorProject'
import type { DirectorPrimitiveType, Vec3 } from '../workbench/generationCanvas/nodes/director/model/directorTypes'
import type { GenerationCanvasNode } from '../workbench/generationCanvas/model/generationCanvasTypes'
import type { Sample } from './sample'

// Scene data only. The renderer and its models remain owned by the production director.
export function directorNode({ words }: Sample): GenerationCanvasNode {
  const project = createDefaultProject(words.director)
  const scene = project.scenes[0]
  const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
  function prop(name: string, type: DirectorPrimitiveType, position: Vec3, scale: Vec3, color: string) {
    scene.objects.push({
      id: 'prop-' + scene.objects.length, type, name, position, scale, color,
      rotation: v(0, 0, 0), visible: true, locked: false,
    })
  }
  const [robot, boy, street] = words.references
  scene.sceneConfig.skyColor = '#49364a'
  scene.sceneConfig.gridVisible = false
  prop(street, 'cube', v(0, -0.06, 0), v(6, 0.12, 12), '#986950')
  for (const x of [-2.6, 2.6]) {
    prop(street, 'cube', v(x, 1.8, -1.5), v(0.5, 3.6, 8), '#7b4437')
    for (const z of [-3, -1, 1]) prop(street, 'cube', v(x * 0.9, 2, z), v(0.1, 0.9, 0.7), '#ffd481')
  }
  prop(robot, 'cylinder', v(-0.36, 0.24, 0), v(0.35, 0.48, 0.35), '#b58048')
  prop(robot, 'sphere', v(-0.36, 0.62, 0), v(0.5, 0.45, 0.45), '#cfb590')
  for (const x of [-0.45, -0.27]) prop(robot, 'sphere', v(x, 0.64, 0.2), v(0.1, 0.1, 0.1), '#253647')
  prop(boy, 'cylinder', v(0.55, 0.42, 0), v(0.48, 0.84, 0.42), '#de913c')
  prop(boy, 'sphere', v(0.45, 1, 0.08), v(0.52, 0.52, 0.52), '#eab180')
  prop(boy, 'sphere', v(0.45, 1.13, 0.02), v(0.55, 0.35, 0.54), '#422f2e')
  scene.lights.push({
    id: 'sunset', name: street, type: 'point', color: '#ffbf78', intensity: 25,
    position: v(-1.2, 2, -1), yaw: 0, pitch: 0, enabled: true, visible: true, locked: false,
    castShadow: true, distance: 9, decay: 2,
  })
  scene.cameras.push({
    id: 'alley', name: words.director, position: v(0, 1, 3.5), yaw: 0, pitch: 0, roll: 0,
    lookAtType: 'coordinates', lookAtCoords: v(0, 0.75, 0), fov: 42, focalLengthMm: fovToFocalMm(42),
  })
  return {
    id: 'director', title: words.director, kind: 'director', categoryId: 'shots',
    position: { x: 840, y: 110 }, size: { width: 300, height: 169 },
    meta: { [DIRECTOR_PROJECT_META_KEY]: project },
  }
}
