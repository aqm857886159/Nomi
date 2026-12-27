#!/usr/bin/env node
// 跑完看三样（都在证据目录 report.json 的 dubbing 里，一句一行）：
//   1. 钱：`quoteOverCharge` = 约价 ÷ 真扣，每行要在 1 到 1.5 之间。低于 1 = 报少了；高过 1.5 = 估秒数的那条式子要调（seedAudio15WireFacts.ts 的 spokenLineSeconds）；null = 没拿到真扣，按 taskId 去后台查。
//   2. 嗓子：先听 echo-zh、onyx-zh（男声，一个沉稳、一个低沉）和 nova-zh、shimmer-zh（女声，一个开朗、一个轻柔），两两分得开就行；alloy-zh 是默认的那个，要听着最普通、不抢戏。
//   3. 念对没有：fable 先听 fable-en（英式男声），再听 fable-zh 是不是把中文念清楚；每一条都只许念引号里那句，念出「用 @音频1 的音色朗读」就是写法不对。
// 协调专用，真付费只跑一次：旧的自带配音停用后，六个旧音色在 Seed Audio 1.5 上各念一句中文、一句英文（共 12 句，每句三四秒，
// 按 $0.15 / 分钟合计约 $0.1），带项目号经 nomi:tasks:run 提交，确认每个结果是项目里能读回、能解码的音频文件；
// 12 个文件按「旧音色-语言」拷进证据目录，给人听音色像不像。
// 每句只发一次（maxRetries 0）；凭据密文只在 openPaidWalk 里拷进隔离副本，跑完删掉。
// 零额度演练（同一条主进程路径、本机假服务、真 WAV / MP3 字节、真落盘关口）：tests/ux/tts-save-expected-kind-real.rehearsal.walk.mjs。
import { openPaidWalk } from './_paidRun.mjs'
import { DUBBING_MODEL, runDubbingSample } from './_ttsSaveSample.mjs'

const paid = await openPaidWalk('tts-save-expected-kind-real.paid.mjs', 'tts-save-expected-kind-real', [DUBBING_MODEL], {
  // 会原样进产物的两个字面量：用户文件的门拒收生成产物的错误码、把台词拼成「用谁的嗓子朗读」的那一步。
  // 产物里没有它们 = 跑的不是修好的构建，花钱前拒跑。
  buildMarkers: ['local_file_import_refuses_generated_output', 'apimart-seed-audio-voice-line'],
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
