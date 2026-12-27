#!/usr/bin/env node
// 协调专用，真付费只跑一次：旧的自带配音停用后，六个旧音色在 Seed Audio 1.5 上各念一句中文、一句英文（共 12 句，每句三四秒，
// 按 $0.15 / 分钟合计约 $0.1），带项目号经 nomi:tasks:run 提交，确认每个结果是项目里能读回、能解码的音频文件；
// 12 个文件按「旧音色-语言」拷进证据目录，给人听音色像不像。
// 每句只发一次（maxRetries 0）；凭据密文只在 openPaidWalk 里拷进隔离副本，跑完删掉。
// 零额度演练（同一条主进程路径、本机假服务、真 WAV / MP3 字节、真落盘关口）：tests/ux/tts-save-expected-kind-real.rehearsal.walk.mjs。
import { openPaidWalk } from './_paidRun.mjs'
import { DUBBING_MODEL, runDubbingSample } from './_ttsSaveSample.mjs'

const paid = await openPaidWalk('tts-save-expected-kind-real.paid.mjs', 'tts-save-expected-kind-real', [DUBBING_MODEL], {
  // 这次修复会原样进产物的字面量：用户文件的门拒收生成产物的错误码。产物里没有它 = 跑的不是修好的构建，花钱前拒跑。
  buildMarkers: ['local_file_import_refuses_generated_output'],
})
const { walk } = paid
let failure
try {
  await runDubbingSample(walk)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
}
