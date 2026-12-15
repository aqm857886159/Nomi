// 产品检测与 FFmpeg 安装自检共用这份规则。构建时由 plainCjsSources 原样复制到 dist-electron/video/。
/* global module */
'use strict'

// 检测用这个下限拿全集，前端滑杆再往上筛。太低会把运镜或闪光当切点。
const SHOT_CUT_DETECT_THRESHOLD = 0.1

function buildDetectFilter(threshold) {
  return `select='gt(scene,${threshold})',metadata=print:file=-`
}

// metadata=print 每帧两行。frame:N 是选中后的序号，只有整数 pts 能让联系表精确点名源帧。
function parseShotCutOutput(stdout) {
  const cuts = []
  const re = /pts:(\d+)\s+pts_time:([\d.]+)[\s\S]*?lavfi\.scene_score=([\d.]+)/g
  let match = re.exec(stdout)
  while (match) {
    const pts = Number.parseInt(match[1] ?? '', 10)
    const seconds = Number.parseFloat(match[2] ?? '')
    const score = Number.parseFloat(match[3] ?? '')
    if (Number.isFinite(pts) && Number.isFinite(seconds) && Number.isFinite(score)) cuts.push({ seconds, score, pts })
    match = re.exec(stdout)
  }
  return cuts
}

module.exports = { SHOT_CUT_DETECT_THRESHOLD, buildDetectFilter, parseShotCutOutput }
