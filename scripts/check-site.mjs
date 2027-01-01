#!/usr/bin/env node
// 官网静态检查的唯一入口（2026-10-02）：原来的 check:site-data / site-editorial / site-pricing / site-links /
// site-locales / site-schema / site-descriptions / site-attribution / sitemap 九个独立脚本名并进这里，
// 作为子项依次跑完再汇总（一次报全，不第一个红就停）。判据本身一行没改：每一项仍是原来的脚本。
// 唯一会停的是「生成页面」这几步：页面没写出来，后面每一项都会对着空目录报「没有页面」「链接不通」
// （2026-12-31：真原因是一句「入库的字节表过期」，被 100 + 317 处白报淹掉，还白跑四分钟）。
// 目录里从没生成过页面也不用先跑 build:site：这几步自己会生成。也不许改成先跑它——它会顺手改对过期的入库文件，真该红的就绿了。
// 门岗账本：这九个全部零红，单独占九个 check:* 名字只增加维护面，不增加防护。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const node = (label, ...args) => ({ label, command: process.execPath, args })
const generate = (label, ...args) => ({ ...node(label, ...args), generates: true })
const pair = (name, extraTests = []) => [
  node(`${name} (tests)`, '--test', `./scripts/${name}.node-test.mjs`, ...extraTests),
  node(name, `./scripts/${name}.mjs`),
]

export const SITE_STEPS = [
  node('site-data', '--import', 'tsx', 'scripts/site/export-site-data.mts', '--check'),
  // 生成产物不再入库（#434）：检查前现构建（落入 .gitignore 忽略路径，--check-tracked 守住已入库字节表与发版素材不漂移）。
  generate('marketing docs (build)', 'scripts/build-marketing-docs.mjs'),
  generate('marketing site (build & check tracked)', 'scripts/build-marketing-site.mjs', '--check-tracked'),
  generate('sitemap (build)', 'scripts/build-marketing-sitemap.mjs'),
  node('marketing site (verify)', 'scripts/build-marketing-site.mjs', '--check'),
  node('sitemap (verify)', 'scripts/build-marketing-sitemap.mjs', '--check'),
  node('docs-site (tests)', '--test', './tests/ux/marketing-pages.static.mjs', './scripts/marketing/docs-site.node-test.mjs', './scripts/marketing/fonts.node-test.mjs', './scripts/marketing/community-qr.node-test.mjs', './scripts/marketing/home-features-quickstart-resources.node-test.mjs', './scripts/marketing/changelog.node-test.mjs', './scripts/marketing/page-dates.node-test.mjs', './scripts/marketing/library/skills-pages.node-test.mjs'),
  node('site browser (tests)', '--test', './scripts/marketing/library/prompts-pages.node-test.mjs', './scripts/site/click-site.node-test.mjs'),
  node('alternatives (tests)', '--test', './scripts/marketing/alternatives.node-test.mjs'),
  ...pair('check-site-live-demos'),
  ...pair('check-site-editorial', ['./scripts/marketing/library/models-pages.node-test.mjs']),
  ...pair('check-site-works'),
  ...pair('check-site-external-links'),
  ...pair('check-site-pricing'),
  ...pair('check-site-links'),
  ...pair('check-site-locales'),
  ...pair('check-site-schema'),
  ...pair('check-site-descriptions'),
  ...pair('check-site-attribution'),
  ...pair('check-site-orphan-lines'),
  ...pair('check-site-notes'),
  ...pair('check-site-layout'),
  ...pair('check-site-no-lang-redirect'),
  node('paused-features list (tests)', '--test', './scripts/check-site-paused-features.node-test.mjs'),
  node('paused-features list', '--import', 'tsx', './scripts/check-site-paused-features.mts'),
  node('marketing-home static', 'tests/ux/marketing-home.static.mjs'),
  node('marketing-libraries static', 'tests/ux/marketing-libraries.static.mjs'),
]

export function runSiteChecks(steps = SITE_STEPS, cwd = repoRoot) {
  const failed = []
  for (const step of steps) {
    console.log(`▶ ci:site · ${step.label}`)
    const result = spawnSync(step.command, step.args, { cwd, stdio: 'inherit', shell: step.shell === true })
    if ((result.status ?? 1) === 0) continue
    failed.push(step.label)
    if (step.generates) return { failed, stoppedAt: step.label }
  }
  return { failed, stoppedAt: null }
}

function main() {
  const { failed, stoppedAt } = runSiteChecks()
  if (stoppedAt) {
    console.error(`\n✖ ci:site 停在「${stoppedAt}」：页面没有生成出来，后面的检查没有跑。原因就是上面这一步自己打印的那几行。`)
    return 1
  }
  if (failed.length > 0) {
    console.error(`\n✖ ci:site 红了（${failed.length} 项）：${failed.join('、')}`)
    return 1
  }
  console.log(`\n✅ ci:site：${SITE_STEPS.length} 个子项全部通过`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main()
