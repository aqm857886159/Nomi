// 上线拦一道：页面里还有没拍完的位置（静帧、空框，都带 data-launch-pending）就不许上线。
// 只由 go-live.sh 调用，不进 check:site：样页在分支上照样能生成、给人看。
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] ?? 'marketing')
const pending = fs.readdirSync(root, { recursive: true })
  .map(String)
  .filter((file) => file.endsWith('.html'))
  .flatMap((file) => {
    const count = (fs.readFileSync(path.join(root, file), 'utf8').match(/<[a-z][^>]*\sdata-launch-pending[=\s>]/g) ?? []).length
    return count ? [`${file}：${count} 处`] : []
  })
if (pending.length) {
  console.error(`还有没拍完的位置（静帧或占位框），不能上线：\n${pending.join('\n')}`)
  process.exit(1)
}
