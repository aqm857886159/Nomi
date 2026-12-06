import { describe, expect, it } from 'vitest'
import { APIMART_AUDIO_MODELS } from '../../../../electron/catalog/apimartAudios'
import { APIMART_IMAGE_MODELS } from '../../../../electron/catalog/apimartImages'
import { APIMART_VIDEO_MODELS } from '../../../../electron/catalog/apimartVideos'
import { APIMART_AUDIO_LAB_ROWS, APIMART_IMAGE_LAB_ROWS, APIMART_VIDEO_LAB_ROWS } from './apimartLabRows'

const project = (rows: readonly { modelKey: string; labelZh: string; archetypeId: string; mappings: readonly { taskKind: string }[] }[]) =>
  rows.map((row) => [row.modelKey, row.labelZh, row.archetypeId, [...new Set(row.mappings.map((mapping) => mapping.taskKind))]])

describe('下架取景台的目录行 = APIMart 内置目录真身', () => {
  it('图片行逐行一致', () => expect(APIMART_IMAGE_LAB_ROWS).toEqual(project(APIMART_IMAGE_MODELS)))
  it('视频行逐行一致', () => expect(APIMART_VIDEO_LAB_ROWS).toEqual(project(APIMART_VIDEO_MODELS)))
  it('音频行逐行一致', () => expect(APIMART_AUDIO_LAB_ROWS).toEqual(project(APIMART_AUDIO_MODELS)))
})
