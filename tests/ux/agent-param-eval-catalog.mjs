// 题库点到的图、视频、音频开关和 fast 变体。与文字模型同一供应商，避免多开出口。
// 隔离演练的文字模型走本机替身，媒体模型沿用安装包中的同一套档案。
export const evaluationMedia = [
  { vendorKey: 'apimart', modelKey: 'gpt-image-2' },
  { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.0' },
]
export const [evaluationImage, evaluationVideo] = evaluationMedia

export function evaluationModels(brain) {
  if (evaluationMedia.some((media) => media.vendorKey !== brain.vendorKey)) {
    throw Error('评测要求文字和媒体模型同一供应商、只经文字转发。当前题库的媒体档案在 apimart。')
  }
  return [brain, ...evaluationMedia]
}

export function requireEmptyPlan(shots) {
  if (shots.length) throw Object.assign(Error(`起始项目已带 ${shots.length} 镜。未发题，停止本场，避免把示例分镜算入作答。`), { fatal: true })
}

export function requireEvaluationCatalog(facts) {
  for (const field of ['image', 'video', 'audioSwitch', 'fastVariant']) {
    if (!facts?.[field]) throw Error(`list_models 缺少 ${field}，第一题前停止。请核对隔离目录和模型可用性。`)
  }
  return facts
}

/** 在刚锁过目录的应用进程内执行 Agent 的 list_models。只带回数量和能力位，不把目录或项目内容写进报告。 */
export async function inspectEvaluationCatalog(app) {
  return app.evaluate(async ({ app: mainApp }, handles) => {
    const requireCompiled = process.mainModule.require.bind(process.mainModule)
    const base = mainApp.getAppPath() + '/dist-electron/agentLane/'
    const { readLaneAvailableModels } = requireCompiled(base + 'laneDesktopAvailableModels.js')
    const { createLaneModelRead } = requireCompiled(base + 'laneModelRead.mjs')
    const catalog = createLaneModelRead(readLaneAvailableModels, () => undefined)
    const { details: { models } } = await catalog.execute('evaluation-catalog', {})
    const videos = models.filter((row) => row.kind === 'video' && row.model === handles.video)
    const facts = { image: models.filter((row) => row.kind === 'image' && row.model === handles.image).length, video: videos.length,
      fastVariant: videos.some((row) => row.variantIds?.includes('fast')), audioSwitch: false }
    for (const row of videos) {
      const detail = await catalog.execute('evaluation-video', { model: row.model })
      if (detail.details.model?.modes?.some((mode) => mode.params?.some((p) => p.key === 'generate_audio' && p.type === 'boolean'))) {
        facts.audioSwitch = true
        break
      }
    }
    return facts
  }, { image: evaluationImage.modelKey + '@' + evaluationImage.vendorKey, video: evaluationVideo.modelKey + '@' + evaluationVideo.vendorKey })
}
