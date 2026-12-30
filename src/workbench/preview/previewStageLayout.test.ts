import { describe, expect, it } from 'vitest'
import { fitPreviewStageSize } from './previewStageLayout'

describe('fitPreviewStageSize', () => {
  it.each([
    [1920, 1080, 16, 9, 1920, 1080],
    [2560, 1440, 21, 9, 2560, 1097],
    [2560, 1440, 9, 16, 810, 1440],
    [1080, 1920, 9, 16, 1080, 1920],
    [480, 480, 270, 480, 270, 480],
    [0, 1080, 16, 9, 0, 0],
    [1920, 0, 16, 9, 0, 0],
  ])(
    '%i×%i room, %i:%i ratio',
    (containerWidth, containerHeight, ratioWidth, ratioHeight, width, height) => {
      expect(fitPreviewStageSize({
        containerWidth, containerHeight, ratioWidth, ratioHeight,
      })).toEqual({ width, height })
    },
  )

  it('honours an explicit ceiling', () => {
    expect(fitPreviewStageSize({
      containerWidth: 2560,
      containerHeight: 1440,
      ratioWidth: 16,
      ratioHeight: 9,
      maxWidth: 1040,
    })).toEqual({ width: 1040, height: 585 })
  })
})
