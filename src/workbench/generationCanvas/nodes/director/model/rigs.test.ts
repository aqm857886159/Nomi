import { describe, expect, it } from 'vitest'
import { BODY_TYPE_PRESETS, boneName, jointAxisLabelKey, mirrorBoneRotations } from './rigs'

describe('rigs', () => {
  it('maps semantic bones per rig', () => {
    expect(boneName('mixamo', 'leftHand')).toBe('mixamorigLeftHand')
    expect(boneName('ue4', 'leftHand')).toBe('hand_l')
  })

  it('ships the 8 body types and mirrors limb rotations across sides', () => {
    expect(BODY_TYPE_PRESETS).toHaveLength(8)
    const mirrored = mirrorBoneRotations({ mixamorigLeftArm: { x: 10, y: 20, z: 30 } }, 'mixamo', 'left')
    expect(mirrored.mixamorigRightArm).toEqual({ x: 10, y: -20, z: -30 })
    expect(jointAxisLabelKey('leftForeArm', 'x')).toBe('director.joint.foreArm.x')
    expect(jointAxisLabelKey('head', 'z')).toBe('director.joint.head.z')
  })
})
