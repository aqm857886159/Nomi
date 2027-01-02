// Windows 安装器的普查（设计卡 ★9 的 M3 与反例 CX5–CX7）：docs/plan/2026-10-29-installer-keep-user-files.md。
//
// 真装真升真卸只能在 .github/workflows/win-installer.yml 的 Windows 作业里跑；这里在默认 vitest 车道（任何平台）守住
// 「那个作业量的东西还是对的」：
//   · 任务书点名的每个覆盖面都有场景认领，场景登记 ↔ 执行器 ↔ 设计卡 ★9 表一一对应；
//   · 工作流在 Windows 机器上跑全部场景、反例开着、不带 --only，旧版是 v0.24.0；
//   · 它是发版硬门：desktop-rc.yml 恰好一个作业无条件调用它、finalize 依赖它，desktop-release.yml 只晋级 success 的候选版；
//   · 执行器种「默认位置」用户数据的地方，还是应用代码里新项目的默认位置（「文档」\Nomi Projects）；
//   · build/installer.nsh 没有 `RMDir /r`、4 个钩子都在，常量和 scenarios.mjs 逐字一致，引入的清单路径就是生成器写的路径；
//   · package.json 的打包配置还是 installer.nsh 能处理的形状；
//   · 每个反例要改的那一句在 installer.nsh 里恰好一处；
//   · electron-builder 的 NSIS 模板逐字节没变（installer.nsh 依赖它的钩子顺序和宏名）。
// 每条判据都配一条「必红」自检：拿改坏的副本喂进去，必须报出来。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerInstallerCompileTests } from '../../scripts/packaging/installer-compile.cases.mjs'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { installerRoute } from './in-app-update.mjs'
import { COUNTEREXAMPLES, DEFAULT_PROJECTS_FOLDER, MARKER_VALUE_NAME, REQUIRED_COVERAGE, SCENARIOS } from './scenarios.mjs'
import { DEFAULT_OLD_VERSION, SCENARIO_RUNNERS, appStarts, applyMutation, counterexamplesFor, expectedTopLevelNames, installerTrusts, parseOldVersion } from './windows-installer-scenarios.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(import.meta.url)
const { computeInstallerManifest, manifestPaths, renderNsh } = require('../../scripts/packaging/installer-manifest.cjs')

const INSTALLER_NSH = 'build/installer.nsh'
const WORKFLOW = '.github/workflows/win-installer.yml'
const RC_WORKFLOW = '.github/workflows/desktop-rc.yml'
const RELEASE_WORKFLOW = '.github/workflows/desktop-release.yml'
const CALLED_AS = `./${WORKFLOW}`
const DESIGN_CARD = 'docs/plan/2026-10-29-installer-keep-user-files.md'
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

const temps = []
afterEach(() => {
  for (const dir of temps.splice(0)) cleanupTestTemp(dir)
})

/**
 * electron-builder 26.18.0 的 NSIS 模板指纹。build/installer.nsh 依赖的东西都在这几个文件里：钩子的插入点与顺序
 * （customHeader / customInit / customRemoveFiles / customInstall）、
 * 登记卸载器的定位与执行（installUtil.nsh 的 GetInQuotes / uninstallOldVersion）、清单卸载所保留的原子语义。
 * 这里红了：逐个重读变了的文件，确认上面每一条还成立，必要时改 installer.nsh；再更新这张表——
 * 改 tests/installer/ 下的文件会触发 Windows 安装作业，真装真升真卸再验一遍。
 */
const TEMPLATE_FINGERPRINTS = Object.freeze({
  'installer.nsi': '8811964416d122612c3e7601728af5d3f998d677918df829a4e8b4c739c8b9f8',
  'installSection.nsh': '74c4dbb4163cdd90ca4850b75d304e916235c882d6af7b5cdad63bffbc977072',
  'uninstaller.nsh': '9ee2dac4593478083e8aa6f8487287ce9401006ccd50ecc538871d133ea4a42c',
  'assistedInstaller.nsh': '8aa1230e9717b428664d613fcc5c6a060883410b34cb7853b517fe11b4ee0a76',
  'multiUser.nsh': '9aca256695c289ec8a875143101fae8c6236bc8c6a7cf369bbe8b4986e09c9cb',
  'multiUserUi.nsh': 'f7a4524244e68dc0782a759e076e5e55fadef0f22bbccf33100a4ab59d69c066',
  'common.nsh': '281e8071663d2ef3e9f00bb27e6ef09d2c2b52b85458da07082f2b186100e259',
  'include/installUtil.nsh': '97bd546b5cd2aaf16b77bc9e2be8a18962dd74ab5c4d23b35b163ca89bf4dd2a',
  'include/installer.nsh': '0e319437dd01dcbf911f3f48f664fde0cefbaef704f1cdb1739f63d563f5d4a0',
  'include/extractAppPackage.nsh': 'e4174388a0f7a1df0b85a0742aa1ea7a4b2b18f9f29dccd6ef10a66212f68148',
  'include/allowOnlyOneInstallerInstance.nsh': '23af250b7a6d29890b1b51432f8c718d5c2e1bdfce412cfaf97f5c1a72f7f74b',
  'include/getProcessInfo.nsh': '1aa6bd7afc8b82534c26c878d2716fd12b7e215b11e2d5becd0d605085b88590',
})

/** 打包时真正用的那份模板：electron-builder 自己解析到的 app-builder-lib（仓库里可能同时装着别的版本）。 */
function templateDir() {
  const builderDir = path.dirname(require.resolve('electron-builder/package.json'))
  const libPackage = createRequire(path.join(builderDir, 'package.json')).resolve('app-builder-lib/package.json')
  return path.join(path.dirname(libPackage), 'templates', 'nsis')
}

function fingerprintProblems(dir) {
  return Object.entries(TEMPLATE_FINGERPRINTS).flatMap(([rel, expected]) => {
    const file = path.join(dir, ...rel.split('/'))
    if (!fs.existsSync(file)) return [`${rel}: missing`]
    const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    return actual === expected ? [] : [`${rel}: ${actual}`]
  })
}

/** NSIS 源码只留指令：去掉 /* *\/ 块注释、以 ; 或 # 开头的注释（整行或行尾），引号里的内容换成空格。 */
function nsisCode(source, maskStrings = true) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((line) => {
    let out = ''
    let quote = null
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (quote) {
        if (ch === '$' && line[i + 1] === '\\' && line[i + 2] === quote) {
          out += maskStrings ? '   ' : line.slice(i, i + 3)
          i += 2
        } else if (ch === quote) {
          quote = null
          out += ch
        } else {
          out += maskStrings ? ' ' : ch
        }
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
        out += ch
        continue
      }
      if ((ch === ';' || ch === '#') && (i === 0 || /\s/.test(line[i - 1]))) break
      out += ch
    }
    return out
  }).join('\n')
}

/** 递归删目录的指令（RMDir 带 /r，不管和别的开关怎么排）。注释和字符串里提到的不算。 */
function recursiveRemovals(source) {
  const hits = []
  nsisCode(source).split('\n').forEach((line, index) => {
    for (const match of line.matchAll(/\bRMDir\b((?:\s+\/[A-Za-z]+)+)/gi)) {
      if (/\/r\b/i.test(match[1])) hits.push(`line ${index + 1}: ${line.trim()}`)
    }
  })
  return hits
}

const HOOKS = ['customHeader', 'customInit', 'customRemoveFiles', 'customInstall']

function hookCounts(source) {
  const code = nsisCode(source)
  return Object.fromEntries(HOOKS.map((hook) => [hook, [...code.matchAll(new RegExp(`^\\s*!macro\\s+${hook}\\b`, 'gm'))].length]))
}

/** Exactly one initialization call, no alternate entry or undocumented custom hooks. */
function replacementWiringProblems(source) {
  const code = nsisCode(source)
  const init = /^\s*!macro customInit\s*\n([\s\S]*?)^\s*!macroend/m.exec(code)?.[1] ?? ''
  const calls = code.match(/^\s*Call nomiReplaceUntrustedUninstaller\s*$/gm) ?? []
  const problems = []
  if (calls.length !== 1 || !/^\s*Call nomiReplaceUntrustedUninstaller\s*$/m.test(init)) problems.push('replacement must be called once, only inside customInit')
  const actual = [...code.matchAll(/^\s*!macro\s+(custom\w+)\b/gm)].map((m) => m[1]).sort()
  if (JSON.stringify(actual) !== JSON.stringify([...HOOKS].sort())) problems.push('only the four documented hooks are allowed')
  return problems
}

/** All file mutation operands are enumerated; an unowned sidecar cannot be inferred from its name. */
function mutatorTargetProblems(source) {
  const allowed = new Set([
    '$INSTDIR', '$INSTDIR\\${_P}', '$INSTDIR\\$0', '$INSTDIR\\${UNINSTALL_FILENAME}', '$INSTDIR\\uninstallerIcon.ico',
    '$PLUGINSDIR\\old-install\\$0', '$PLUGINSDIR\\old-install\\${UNINSTALL_FILENAME}', '$PLUGINSDIR\\nomi-safe-uninstaller.exe', '$nomiUninstaller',
  ])
  const problems = []
  const unquote = (s) => /^["'`]/.test(s) ? s.slice(1, -1) : s
  for (const [index, raw] of nsisCode(source, false).split('\n').entries()) {
    const line = raw.trim()
    const tokens = (line.match(/"[^"]*"|'[^']*'|`[^`]*`|\S+/g) ?? []).map(unquote)
    const op = tokens.shift()?.toLowerCase()
    let paths = []
    if (['delete', 'rmdir', 'rename', 'copyfiles'].includes(op)) paths = tokens.filter((x) => !x.startsWith('/'))
    if (op === 'file') {
      const output = tokens.find((x) => x.toLowerCase().startsWith('/oname='))
      if (!output || tokens.at(-1) !== '${UNINSTALLER_OUT_FILE}') problems.push(`line ${index + 1}: File must extract the packaged uninstaller to an explicit target`)
      paths = output ? [output.slice('/oname='.length)] : []
    }
    if (op === 'system::call') {
      if (!/kernel32::MoveFileExW\(/.test(line) || !/, i 11\)/.test(line)) problems.push(`line ${index + 1}: unexpected filesystem API or flags`)
      paths = [...line.matchAll(/w\s+"([^"]+)"/g)].map((m) => m[1])
      if (paths.length !== 2) problems.push(`line ${index + 1}: MoveFileExW must have two explicit paths`)
    }
    for (const target of paths) if (!allowed.has(target)) problems.push(`line ${index + 1}: unowned mutation target ${target}`)
    if (/^(?:StrCpy|StrCat)\s+\$nomiUninstaller\b/i.test(line)) problems.push(`line ${index + 1}: registered path cannot be synthesized`)
  }
  if (!/ReadRegStr \$nomiUninstaller[^\n]+UninstallString/.test(source) || !/Call GetInQuotes\s*\n\s*Pop \$nomiUninstaller/.test(source)) problems.push('replacement path must come from template-style registry parsing')
  return problems
}

/** 工作流判据：Windows 上跑执行器、全部场景、反例开着、旧版对、参数齐、推送路径罩住安装器相关文件。返回问题清单。 */
function workflowProblems(text) {
  const problems = []
  const workflow = yaml.load(text)
  const jobs = Object.values(workflow.jobs ?? {})
  const steps = jobs.filter((job) => /^windows-/.test(String(job['runs-on']))).flatMap((job) => job.steps ?? [])
  const runner = steps.filter((step) => typeof step.run === 'string' && step.run.includes('tests/installer/windows-installer-scenarios.mjs'))
  if (runner.length !== 1) problems.push(`expected one Windows-runner step running the scenario runner, found ${runner.length}`)
  for (const step of runner) {
    if (!/(^|\s)--counterexamples(\s|$)/.test(step.run)) problems.push('the runner step does not pass --counterexamples')
    if (/(^|\s)--only(\s|=|$)/.test(step.run)) problems.push('the runner step passes --only (every scenario must run)')
    for (const flag of ['--old', '--old-sums', '--old-version', '--latest', '--latest-sums', '--latest-version', '--new', '--manifest', '--unpacked', '--work', '--report']) {
      if (!new RegExp(`(^|\\s)${flag}\\s`).test(step.run)) problems.push(`the runner step is missing ${flag}`)
    }
  }
  // 旧版本号只有一个来源：作业环境变量 OLD_VERSION = 手动输入，否则默认值；下载的 tag 和传给执行器的版本都读它。
  const jobEnv = jobs.filter((job) => /^windows-/.test(String(job['runs-on']))).map((job) => job.env?.OLD_VERSION)
  if (jobEnv.length !== 1 || jobEnv[0] !== `\${{ inputs.old_version || '${DEFAULT_OLD_VERSION}' }}`) problems.push(`the job env OLD_VERSION must be inputs.old_version falling back to ${DEFAULT_OLD_VERSION} (pull-request and release-gate runs have no input)`)
  if (!steps.some((step) => typeof step.run === 'string' && step.run.includes('gh release download "v$env:OLD_VERSION" '))) {
    problems.push('no step downloads the old release installer by v$env:OLD_VERSION')
  }
  if (!steps.some((step) => /npm pkg set "version=\d+\.\d+\.\d+"/.test(step.run ?? ''))) problems.push('the build under test must get a plain x.y.z version (the in-app update of A17 looks for the latest release)')
  if (!runner.every((step) => step.run.includes('--old-version "$env:OLD_VERSION"'))) problems.push('the runner step does not pass --old-version "$env:OLD_VERSION"')
  const triggers = workflow.on ?? {}
  const dispatchDefault = triggers.workflow_dispatch?.inputs?.old_version?.default
  if (dispatchDefault !== DEFAULT_OLD_VERSION) problems.push(`workflow_dispatch input old_version default must be ${DEFAULT_OLD_VERSION}, got ${dispatchDefault}`)
  if (triggers.workflow_call && typeof triggers.workflow_call === 'object' && triggers.workflow_call.inputs?.old_version) problems.push('workflow_call must not take old_version (the release gate always runs the default)')
  if (!('workflow_dispatch' in triggers)) problems.push('workflow_dispatch trigger missing')
  if (!('workflow_call' in triggers)) problems.push(`workflow_call trigger missing (${RC_WORKFLOW} calls this workflow as a release gate)`)
  // push 的 paths 拿推送前的提交来比，新分支和并过主干的分支会白跑；pull_request 比的是这份请求对主干的差。
  if ('push' in triggers) problems.push('push trigger must stay off (it runs branches that never touched the installer)')
  if (!triggers.schedule?.length) problems.push('schedule trigger missing (it keeps windows-2025 exercised when nobody touches the installer)')
  const paths = triggers.pull_request?.paths ?? []
  const covered = (file) => paths.some((pattern) => (pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : pattern === file))
  for (const file of [INSTALLER_NSH, 'scripts/packaging/installer-manifest.cjs', 'scripts/after-pack-mac.cjs', 'tests/installer/scenarios.mjs', 'tests/installer/windows-installer-scenarios.mjs', 'tests/installer/dialog-watcher.ps1', 'tests/installer/late-deleter-gate.mjs', 'tests/installer/installerScenarios.structure.test.mjs', 'electron/update/updateSources.ts', WORKFLOW]) {
    if (!covered(file)) problems.push(`pull_request.paths does not cover ${file}`)
  }
  return problems
}

/** 发版硬门判据：候选版工作流恰好一个作业调用本工作流、不带条件，finalize 依赖它。返回问题清单。 */
function releaseGateProblems(text) {
  const problems = []
  const jobs = yaml.load(text).jobs ?? {}
  const callers = Object.entries(jobs).filter(([, job]) => job.uses === CALLED_AS)
  if (callers.length !== 1) problems.push(`expected one ${RC_WORKFLOW} job calling ${CALLED_AS}, found ${callers.length}`)
  for (const [id, job] of callers) {
    if (job.with !== undefined) problems.push(`the ${id} job passes inputs (${Object.keys(job.with)}); the release gate must run the default old version`)
    if (job.if !== undefined) problems.push(`the ${id} job has a condition (${job.if}); the release gate must run on every candidate`)
    if (![].concat(jobs.finalize?.needs ?? []).includes(id)) problems.push(`finalize does not need ${id}, so a red installer run would not stop the candidate`)
  }
  return problems
}

describe('installer scenario registry', () => {
  it('every coverage area the brief names is claimed by at least one scenario, and scenarios only claim registered areas', () => {
    const claimed = new Set(SCENARIOS.flatMap((scenario) => scenario.covers))
    expect(Object.keys(REQUIRED_COVERAGE).filter((area) => !claimed.has(area))).toEqual([])
    expect([...claimed].filter((area) => !Object.hasOwn(REQUIRED_COVERAGE, area))).toEqual([])
  })

  it('scenario ids and card numbers are unique, and the runner has exactly one function per scenario', () => {
    expect(new Set(SCENARIOS.map((scenario) => scenario.id)).size).toBe(SCENARIOS.length)
    expect(new Set(SCENARIOS.map((scenario) => scenario.card)).size).toBe(SCENARIOS.length)
    for (const scenario of SCENARIOS) {
      expect(scenario.card).toMatch(/^A\d+$/)
      expect(scenario.title.length).toBeGreaterThan(0)
      expect(typeof SCENARIO_RUNNERS[scenario.id]).toBe('function')
    }
    expect(Object.keys(SCENARIO_RUNNERS).sort()).toEqual(SCENARIOS.map((scenario) => scenario.id).sort())
  })

  it('matches the ★9 table of the design card row for row', () => {
    const rows = [...read(DESIGN_CARD).matchAll(/^\| (A\d+) \| `([a-z0-9-]+)` \|/gm)].map((match) => [match[1], match[2]])
    expect(Object.fromEntries(rows)).toEqual(Object.fromEntries(SCENARIOS.map((scenario) => [scenario.card, scenario.id])))
  })
})

describe('Windows installer workflow', () => {
  it('runs every scenario and the counterexamples on a Windows runner against the v0.24.0 release by default (any older version by manual dispatch), on pull requests that touch the installer', () => {
    expect(workflowProblems(read(WORKFLOW))).toEqual([])
  })

  it('points the runner at the installer and manifest this repository actually builds', () => {
    const pkg = JSON.parse(read('package.json'))
    const productName = pkg.build.productName
    const installer = pkg.build.artifactName.replace('${productName}', productName).replace('${os}', 'win').replace('${arch}', 'x64').replace('${ext}', 'exe')
    const manifestJson = path.relative(repoRoot, manifestPaths(repoRoot, productName, 'x64').json).split(path.sep).join('\\')
    const run = yaml.load(read(WORKFLOW)).jobs.scenarios.steps.find((step) => step.run?.includes('windows-installer-scenarios.mjs')).run
    expect(run).toContain(`--new ${pkg.build.directories.output}\\${installer}`)
    expect(run).toContain(`--manifest ${manifestJson}`)
    expect(run).toContain(`--unpacked ${pkg.build.directories.output}\\win-unpacked`)
  })

  it('CX7: the workflow check goes red when the runner is narrowed to one scenario or loses the counterexamples', () => {
    const text = read(WORKFLOW)
    expect(workflowProblems(text.replaceAll('--counterexamples', '--counterexamples --only old-to-new-user-folder'))).toContain('the runner step passes --only (every scenario must run)')
    expect(workflowProblems(text.replaceAll('--counterexamples', ''))).toContain('the runner step does not pass --counterexamples')
    expect(workflowProblems(text.replaceAll('runs-on: windows-2025', 'runs-on: ubuntu-24.04'))).toContain('expected one Windows-runner step running the scenario runner, found 0')
    expect(workflowProblems(text.replaceAll('      - tests/installer/**\n', ''))).toContain('pull_request.paths does not cover tests/installer/scenarios.mjs')
    expect(workflowProblems(text.replace('  pull_request:\n', '  push:\n'))).toContain('push trigger must stay off (it runs branches that never touched the installer)')
    expect(workflowProblems(text.replaceAll('gh release download "v$env:OLD_VERSION" ', 'gh release download v0.23.9 '))).toContain('no step downloads the old release installer by v$env:OLD_VERSION')
    expect(workflowProblems(text.replaceAll("inputs.old_version || '0.24.0'", "inputs.old_version || '0.23.9'"))).toContain(`the job env OLD_VERSION must be inputs.old_version falling back to ${DEFAULT_OLD_VERSION} (pull-request and release-gate runs have no input)`)
    expect(workflowProblems(text.replaceAll("default: '0.24.0'", "default: '0.23.2'"))).toContain(`workflow_dispatch input old_version default must be ${DEFAULT_OLD_VERSION}, got 0.23.2`)
    expect(workflowProblems(text.replaceAll('          --old-version "$env:OLD_VERSION"\n', ''))).toContain('the runner step does not pass --old-version "$env:OLD_VERSION"')
    expect(workflowProblems(text.replace('version=0.0.1', 'version=0.0.1-installer-test'))).toContain('the build under test must get a plain x.y.z version (the in-app update of A17 looks for the latest release)')
    expect(workflowProblems(text.replace('  workflow_call:\n', ''))).toContain(`workflow_call trigger missing (${RC_WORKFLOW} calls this workflow as a release gate)`)
  })

  it('parses --old-version: default 0.24.0, x.y.z accepted, anything else is an error', () => {
    expect(DEFAULT_OLD_VERSION).toBe('0.24.0')
    expect(parseOldVersion(undefined)).toBe('0.24.0')
    expect(parseOldVersion('0.23.2')).toBe('0.23.2')
    expect(parseOldVersion('0.22.5')).toBe('0.22.5')
    for (const bad of ['v0.23.2', '0.23', '0.23.2-rc1', '', '0.23.2; rm', 'latest', true]) expect(() => parseOldVersion(bad)).toThrow(/--old-version/)
  })

  it('is a release gate: the release candidate runs it unconditionally, finalize waits for it, and only a successful candidate is promoted', () => {
    expect(releaseGateProblems(read(RC_WORKFLOW))).toEqual([])
    expect(read(RELEASE_WORKFLOW)).toContain('test "$(jq -r .conclusion rc-run.json)" = "success"')
  })

  it('CX8: the release-gate check goes red when the candidate stops waiting for the installer job, drops it or makes it conditional', () => {
    const text = read(RC_WORKFLOW)
    const candidate = yaml.load(text)
    candidate.jobs.finalize.needs = candidate.jobs.finalize.needs.filter(job => job !== 'windows-installer')
    expect(releaseGateProblems(yaml.dump(candidate))).toContain('finalize does not need windows-installer, so a red installer run would not stop the candidate')
    expect(releaseGateProblems(text.replace(`uses: ${CALLED_AS}`, 'uses: ./.github/workflows/win-gate.yml'))).toContain(`expected one ${RC_WORKFLOW} job calling ${CALLED_AS}, found 0`)
    expect(releaseGateProblems(text.replace(`    uses: ${CALLED_AS}`, `    if: false\n    uses: ${CALLED_AS}`))).toContainEqual(expect.stringMatching(/^the windows-installer job has a condition/))
  })
})

describe('which side the in-app update got its installer from', () => {
  const INSTALLER = 'Nomi-win-x64.exe'
  const own = (file, answer, extra) => ({ url: `https://nomiaqm.com/o/r/releases/download/v1.0.0/${file}`, answer, ...extra })
  const github = (file, answer) => ({ url: `https://github.com/o/r/releases/download/v1.0.0/${file}`, answer })
  const route = (ownDomain, ...requests) => installerRoute(requests, { installerName: INSTALLER, ownDomain })
  const GONE = 'net::ERR_NAME_NOT_RESOLVED'

  it('own domain up: the installer must come from it', () => {
    expect(route('up', own('latest.yml', 200), own(INSTALLER, 200))).toEqual({ from: 'nomiaqm.com' })
    expect(route('up', own('latest.yml', 302), github('latest.yml', 302), own(INSTALLER, 200))).toEqual({ from: 'nomiaqm.com', note: expect.stringContaining('did not answer everything itself: 302 /o/r/releases/download/v1.0.0/latest.yml') })
    expect(route('up', own('latest.yml', 200), own(INSTALLER, 302), github(INSTALLER, 302)).problem).toContain('did not come from nomiaqm.com')
    expect(route('up', own('latest.yml', 200), own(INSTALLER, 'net::ERR_ABORTED'), github(INSTALLER, 302)).problem).toContain('did not come from nomiaqm.com')
    expect(route('up', github('latest.yml', 302), github(INSTALLER, 302)).problem).toBe('nomiaqm.com was never asked')
  })

  it('own domain up, but Cloudflare challenged the machine: switching to GitHub is a note, not a failure', () => {
    const challenged = own('latest.yml', 403, { challenged: true })
    expect(route('up', challenged, own(INSTALLER, 403, { challenged: true }), github(INSTALLER, 302))).toEqual({ from: 'github.com', note: expect.stringContaining('Cloudflare challenged') })
    expect(route('up', own('latest.yml', 403), github(INSTALLER, 302)).problem).toContain('did not come from nomiaqm.com')
    expect(route('up', challenged).problem).toContain('did not come from nomiaqm.com')
  })

  it('own domain cut off: it must have been tried, must not have answered, and GitHub must deliver', () => {
    expect(route('cut', own('latest.yml', GONE), own(INSTALLER, GONE), github(INSTALLER, 302))).toEqual({ from: 'github.com' })
    expect(route('cut', github(INSTALLER, 302)).problem).toBe('nomiaqm.com was never asked')
    expect(route('cut', own('latest.yml', 200), github(INSTALLER, 302)).problem).toContain('still answered after it was cut off')
    expect(route('cut', own('latest.yml', GONE)).problem).toContain('did not come from github.com')
  })
})

describe('which Nomi is the one left open', () => {
  it('reads it from the log the app itself writes: an instance that found another one open and quit does not count', async () => {
    const logs = makeTempDir('installer-app-logs-')
    let version = '0.0.1'
    vi.doMock('electron', () => ({ app: { isPackaged: true, getVersion: () => version, getPath: () => logs } }))
    try {
      expect(appStarts(path.join(logs, 'none'))).toEqual([])
      const { installMainLogger, logError } = await import('../../electron/logging/logger')
      installMainLogger()
      version = '0.25.2'
      installMainLogger()
      expect(appStarts(logs)).toEqual(['0.0.1', '0.25.2'])
      logError('main', 'single-instance-exit', undefined, { reason: 'another Nomi instance is already using this profile' })
      expect(appStarts(logs)).toEqual(['0.0.1'])
    } finally {
      vi.doUnmock('electron')
    }
  })
})

describe('the default project location the runner seeds', () => {
  it('is still the app default: Documents\\Nomi Projects (electron/runtimePaths.ts)', () => {
    const source = read('electron/runtimePaths.ts')
    expect(source).toContain(`return "${DEFAULT_PROJECTS_FOLDER}";`)
    expect(source).toContain('path.join(app.getPath("documents"), defaultProjectsFolderName(appName))')
  })
})

describe('build/installer.nsh', () => {
  const source = read(INSTALLER_NSH)

  it('never removes a directory recursively and defines the four hooks it relies on, once each', () => {
    expect(recursiveRemovals(source)).toEqual([])
    expect(hookCounts(source)).toEqual(Object.fromEntries(HOOKS.map((hook) => [hook, 1])))
  })

  it('CX5: the RMDir check catches a recursive removal however it is written, and ignores comments and strings', () => {
    expect(recursiveRemovals(`${source}\n  RMDir /r "$INSTDIR"\n`)).toHaveLength(1)
    expect(recursiveRemovals(`${source}\n  RMDir /REBOOTOK /r $INSTDIR ; tail comment\n`)).toHaveLength(1)
    expect(recursiveRemovals(`${source}\n  rmdir /R "$INSTDIR\\locales"\n`)).toHaveLength(1)
    expect(recursiveRemovals('; RMDir /r $INSTDIR\n# RMDir /r x\n/* RMDir /r y */\nDetailPrint "RMDir /r is not used"\n')).toEqual([])
    expect(hookCounts(source.replace('!macro customRemoveFiles', '!macro customRemoveFilesOff'))).toMatchObject({ customRemoveFiles: 0 })
  })

  it('replacement wiring is exclusive to customInit', () => {
    expect(replacementWiringProblems(source)).toEqual([])
    expect(replacementWiringProblems(source.replace('  Call nomiReplaceUntrustedUninstaller\n', ''))).not.toEqual([])
    expect(replacementWiringProblems(`${source}\nCall nomiReplaceUntrustedUninstaller\n`)).not.toEqual([])
  })

  it('mutator targets cannot escape the owned files, plugin directory or registered uninstaller', () => {
    expect(mutatorTargetProblems(source)).toEqual([])
    expect(mutatorTargetProblems(`${source}\nDelete "$INSTDIR.nomi-keep\\x"\n`)).toContainEqual(expect.stringContaining('unowned mutation target'))
    expect(mutatorTargetProblems(`${source}\nRename "$INSTDIR\\$0" "$INSTDIR.nomi-keep\\x"\n`)).toContainEqual(expect.stringContaining('unowned mutation target'))
    expect(mutatorTargetProblems(`${source}\nStrCpy $nomiUninstaller "$INSTDIR.nomi-keep\\x"\n`)).toContainEqual(expect.stringContaining('cannot be synthesized'))
  })

  it('uses the same literals as the scenario runner', () => {
    const lines = source.split('\n')
    expect(lines).toContain(`!define NOMI_REMOVES_ONLY_OWN_FILES "${MARKER_VALUE_NAME}"`)
    expect(source).not.toMatch(/NOMI_KEEP_|Pending[12$]|nomiKeepAside|nomiRecover|customCheckAppRunning|customUnInstallCheck/)

  })

  it('includes the manifest at the path the generator writes, and only uses macros the generator renders', () => {
    const include = /^!include "\$\{PROJECT_DIR\}\\(.+)"$/m.exec(source)?.[1]
    const generated = path.relative('/project', manifestPaths('/project', '${PRODUCT_FILENAME}', 'x64').nsh).split(path.sep).join(String.fromCharCode(92))
    expect(include).toBe(generated)
    const rendered = renderNsh({
      version: '1.0.0', files: ['Nomi.exe'], dirs: ['resources'], topLevelNames: ['Nomi.exe', 'resources'],
      legacyUpgrade: { versions: [], files: [] },
    })
    const used = new Set([...source.matchAll(/\bNOMI_INSTALLER_[A-Z_]+\b/g)].map((match) => match[0]))
    expect([...used].filter((name) => !rendered.includes(`!macro ${name} _M`) && !rendered.includes(`!define ${name} `))).toEqual([])
    expect(used.size).toBeGreaterThanOrEqual(3)
  })

  it('retires only the Electron 43 DLLs missing from the new payload during legacy upgrade, including rollback', () => {
    const appOutDir = makeTempDir('installer-electron-45-')
    temps.push(appOutDir)
    fs.mkdirSync(path.join(appOutDir, 'resources'))
    for (const name of ['Nomi.exe', 'dxcompiler.dll', 'electron_wer.dll']) fs.writeFileSync(path.join(appOutDir, name), '')
    const build = () => computeInstallerManifest({ appOutDir, productFilename: 'Nomi', version: '0.26.0', arch: 'x64' })
    const manifest = build()
    // v0.24.0 legacy probe in Windows run 51227815249, with original casing.
    const removed = ['dxil.dll', 'libEGL.dll', 'libGLESv2.dll']
    expect(manifest.legacyUpgrade?.files).toEqual(removed)
    expect(manifest.legacyUpgrade.versions).toContain(DEFAULT_OLD_VERSION)
    expect(manifest.legacyUpgrade.versions).not.toContain(manifest.version)
    const nsh = renderNsh(manifest)
    const legacyMacro = nsh.split('!macro NOMI_INSTALLER_LEGACY_FILES _M\n')[1].split('!macroend')[0]
    expect(legacyMacro.trimEnd().split('\n')).toEqual(removed.map((name) => `  !insertmacro \${_M} "${name}"`))
    for (const name of removed) {
      expect(manifest.files).not.toContain(name)
      expect(manifest.topLevelNames).not.toContain(name)
    }
    expect(source).toContain('!insertmacro NOMI_INSTALLER_LEGACY_FILES ${_Action}')
    expect(source).toContain('!insertmacro nomiUnUpgradeFiles nomiUnMoveOwnedFile')
    expect(source).toContain('!insertmacro nomiUnUpgradeFiles nomiUnRestoreOwnedFile')
    expect(source).toContain('${AndIfNot} ${FileExists} "$INSTDIR\\$0\\*.*"')
    expect(source).toContain('!insertmacro NOMI_INSTALLER_FILES nomiUnDeleteOwnedFile')
    fs.writeFileSync(path.join(appOutDir, 'libegl.dll'), '')
    expect(build().legacyUpgrade.files).toEqual(['dxil.dll', 'libGLESv2.dll'])
  })

  it('both replacement mutations test A1, A14 and A15 in the same built package', () => {
    for (const id of ['skip-replace', 'trust-every-version']) {
      const mutation = COUNTEREXAMPLES.find((item) => item.id === id)
      expect(mutation.alsoExpectRed.find((item) => item.scenario === 'late-deleter-after-killed-installer')).toMatchObject({ legacyImage: true, additionalFailureMatch: 'held image is not the current uninstaller' })
      expect([mutation.expectRed, ...mutation.alsoExpectRed.map((item) => item.scenario)].sort()).toEqual(['old-to-new-user-folder', 'late-deleter-after-killed-installer', 'unowned-sidecar-untouched'].sort())
    }
    const runner = read('tests/installer/windows-installer-scenarios.mjs')
    expect(runner).toContain('for (const check of checks)')
    expect(runner).toContain('production installer bytes changed during mutation checks')
  })

  it('judges by the uninstaller the old version really registered, and only runs the counterexamples that can go red on it', () => {
    expect(installerTrusts({ displayVersion: '0.24.0', marker: '' })).toBe(false)
    expect(installerTrusts({ displayVersion: '0.25.2', marker: '0.25.2' })).toBe(true)
    expect(installerTrusts({ displayVersion: '0.24.0', marker: '0.25.2' })).toBe(false)
    const cards = (trusted) => counterexamplesFor(trusted).map((item) => item.card)
    expect(cards(false)).toEqual(['CX1', 'CX2', 'CX11', 'CX3', 'CX10'])
    expect(cards(true)).toEqual(['CX1', 'CX12', 'CX10'])
  })

  it('every counterexample changes exactly one place, and CX1 really reintroduces a recursive removal', () => {
    expect(new Set(COUNTEREXAMPLES.map((counterexample) => counterexample.id)).size).toBe(COUNTEREXAMPLES.length)
    for (const counterexample of COUNTEREXAMPLES) {
      for (const check of [{ scenario: counterexample.expectRed }, ...(counterexample.alsoExpectRed ?? [])]) expect(SCENARIOS.map((scenario) => scenario.id)).toContain(check.scenario)
      expect(counterexample.failureMatch.length).toBeGreaterThan(0)
      expect(applyMutation(source, counterexample)).not.toBe(source)
    }
    expect(() => applyMutation(`${source}\n${COUNTEREXAMPLES[0].find}\n`, COUNTEREXAMPLES[0])).toThrow(/exactly one/)
    expect(recursiveRemovals(applyMutation(source, COUNTEREXAMPLES.find((item) => item.card === 'CX1')))).toHaveLength(1)
  })
})

describe('packaging configuration the installer customization depends on', () => {
  const pkg = JSON.parse(read('package.json'))

  it('includes build/installer.nsh into the assisted, per-user-or-machine, x64-only NSIS installer with the afterPack manifest', () => {
    expect(pkg.build.nsis.include).toBe(INSTALLER_NSH)
    expect(pkg.build.nsis.oneClick).toBe(false)
    expect(pkg.build.nsis.perMachine).not.toBe(true)
    expect(pkg.build.nsis.script).toBeUndefined()
    expect(pkg.build.afterPack).toBe('scripts/after-pack-mac.cjs')
    expect(pkg.build.fileAssociations ?? []).toEqual([])
    expect(pkg.build.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
  })
})

describe('electron-builder NSIS templates', () => {
  it('are byte-for-byte the 26.18.0 files build/installer.nsh was written against', () => {
    expect(fingerprintProblems(templateDir())).toEqual([])
  })

  it('CX6: the fingerprint check catches a one-byte change in any template file', () => {
    const copy = makeTempDir('installer-templates-')
    temps.push(copy)
    fs.cpSync(templateDir(), copy, { recursive: true })
    const target = path.join(copy, 'include', 'installUtil.nsh')
    const bytes = fs.readFileSync(target)
    bytes[bytes.length - 2] ^= 0x01
    fs.writeFileSync(target, bytes)
    expect(fingerprintProblems(copy)).toEqual([expect.stringMatching(/^include\/installUtil\.nsh: [0-9a-f]{64}$/)])
  })
})

describe('expectedTopLevelNames', () => {
  const manifest = { topLevelNames: ['Nomi.exe', 'resources', 'locales'], uninstallerFileName: 'Uninstall Nomi.exe' }

  it('expects only userTopLevel (no legacy resources) when app: false and legacy: false (A12 new-to-new-changed-dir)', () => {
    const expected = expectedTopLevelNames({
      app: false,
      legacy: false,
      manifest,
      legacyOnly: ['resources\\old.bin'],
      userTopLevel: ['xiangmu', 'Notes.txt'],
    })
    expect([...expected].sort()).toEqual(['notes.txt', 'xiangmu'])
    expect(expected.has('resources')).toBe(false)
  })

  it('includes legacyOnly top-level dirs plus userTopLevel when app: false and legacy: true (A1 / A5 old-to-new)', () => {
    const expected = expectedTopLevelNames({
      app: false,
      legacy: true,
      manifest,
      legacyOnly: ['resources\\old.bin'],
      userTopLevel: ['xiangmu', 'Notes.txt'],
    })
    expect([...expected].sort()).toEqual(['notes.txt', 'resources', 'xiangmu'])
  })

  it('includes manifest.topLevelNames, manifest.uninstallerFileName, and userTopLevel when app: true', () => {
    const expected = expectedTopLevelNames({
      app: true,
      manifest,
      legacyOnly: ['legacy-extra\\file.dat'],
      userTopLevel: ['xiangmu', 'Notes.txt'],
    })
    expect([...expected].sort()).toEqual(['locales', 'nomi.exe', 'notes.txt', 'resources', 'uninstall nomi.exe', 'xiangmu'])
    expect(expected.has('legacy-extra')).toBe(false)
  })
})

registerInstallerCompileTests()
