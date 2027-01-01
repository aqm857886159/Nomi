// 上线只拦未完成的占位。已署名的创作者作品可以独立出页，无须另拍样片。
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
  console.error(`页面里还有未完成的占位，不能上线：\n${pending.join('\n')}`)
  process.exit(1)
}
