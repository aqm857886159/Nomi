import { describe, expect, it } from 'vitest'
import { resolveFilmstripRequest } from './useFilmstrip'

describe('resolveFilmstripRequest', () => {
  it('uses the project encoded in a cross-project local asset URL', () => {
    const videoUrl = 'nomi-local://asset/project%20a/assets/generated/video.mp4'
    expect(resolveFilmstripRequest(videoUrl)).toEqual({ videoUrl, projectId: 'project a', key: `project a::${videoUrl}` })
  })

  // 2026-12-23 实测：一段还是网页链接的视频，打开项目时主进程整段下了 3 遍，胶片条占一遍。
  it('还是网页链接的不抽：等后台存到本机，不让主进程为一条胶片再下一遍', () => {
    expect(resolveFilmstripRequest('https://cdn.test/video.mp4')).toBeNull()
    expect(resolveFilmstripRequest('')).toBeNull()
  })
})
