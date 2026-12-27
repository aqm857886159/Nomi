// ci-install-chromium.sh 的「超时就结束整组」必须真的连孙进程一起结束：
// 2026-10-07 main 4c88addfc 那次，外层 timeout 只杀了直接子进程，留下的进程占着锁，后面每次重试都失败。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { fileURLToPath } from 'node:url'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ci-install-chromium.sh')
const source = fs.readFileSync(script, 'utf8')
const fn = source.slice(source.indexOf('run_group_with_timeout() {'), source.indexOf('\n}\n', source.indexOf('run_group_with_timeout() {')) + 3)

function runBash(body) {
  return spawnSync('bash', ['-c', `set -euo pipefail\n${fn}\n${body}`], { encoding: 'utf8', timeout: 60000 })
}

test('超时会结束这一次起的整个进程组（孙进程也不留下）', () => {
  const marker = `nomi-ci-group-${process.pid}`
  // 只数这一次起的 sleep：秒数按本进程取一个别人不会用的数。按「sleep 30」数的是整台机器，
  // 别的任务正好用 sleep 30 轮询时就误报残留（2026-10-24 多条线共用一台 Mac，所有人的 gates 都红在这里）。
  const seconds = 3000 + (process.pid % 997)
  const result = runBash(`set +e; run_group_with_timeout 2 bash -c 'sleep ${seconds} & sleep ${seconds} & wait' ${marker}; echo "rc=$?"; sleep 1; ps -eo comm=,args= | awk '$1 == "sleep" && $2 == "sleep" && $3 == "${seconds}"' | wc -l`)
  assert.match(result.stdout, /rc=124/)
  const leftover = Number(result.stdout.trim().split('\n').pop())
  assert.equal(leftover, 0, `超时后还剩 ${leftover} 个子孙进程：${result.stdout}${result.stderr}`)
})

test('没超时就原样返回命令的退出码', () => {
  assert.match(runBash(`set +e; run_group_with_timeout 10 bash -c 'exit 0'; echo "rc=$?"`).stdout, /rc=0/)
  assert.match(runBash(`set +e; run_group_with_timeout 10 bash -c 'exit 3'; echo "rc=$?"`).stdout, /rc=3/)
})

test('系统依赖（apt）整条用 sudo 起：限时的和被限的同是 root，超时杀得掉，不留人占着锁', () => {
  assert.match(source, /sudo env [^\n]*ci-apt-install\.sh" \\\n +node node_modules\/playwright\/cli\.js install-deps chromium/)
  assert.doesNotMatch(source, /install --with-deps/)
})

test('重试只记普通日志、不发 ::warning:: 注解（注解卫生检查会把它当意外警告）；三次都失败才 ::error::', () => {
  assert.doesNotMatch(source, /echo "::warning::/)
  assert.match(source, /::error::/)
})

const mirror = 'mirror+file:/etc/apt/apt-mirrors.txt'
const nobleSources = [
  'Types: deb', `URIs: ${mirror}`, 'Suites: noble noble-updates',
  'Components: main universe', 'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', '',
  'Types: deb', 'URIs: http://security.ubuntu.com/ubuntu/', 'Suites: noble-security',
  'Components: main universe', 'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', '',
].join('\n')
const jammyList = [
  `deb [arch=amd64 signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] ${mirror} jammy main`,
  'deb https://archive.ubuntu.com/ubuntu jammy-updates main',
  'deb-src http://security.ubuntu.com/ubuntu jammy-security main', '',
].join('\n')

const mainList = 'sources.list'
const dropIn = 'sources.list.d/'
const ubuntuList = dropIn + 'ubuntu.list'
const ubuntuSources = dropIn + 'ubuntu.sources'
const comment = '# Sources configured in sources.list.d\n'
const vendorLine = 'deb [arch=amd64] https://archive.ubuntu.com.vendor.invalid/ubuntu jammy main # ubuntu.com\n'
const vendorStanza = 'Types: deb\nURIs: https://repo.vendor.invalid/packages\nSuites: stable\nComponents: main\n'
const badParts = {
  [dropIn + 'vendor.list']: 'deb https://packages.microsoft.com/ubuntu/24.04/prod noble main\n',
  [dropIn + 'another.sources']: vendorStanza,
}
const movedParts = Object.fromEntries(Object.keys(badParts).map(name => [name, null]))
const foldedOfficial = [
  'Types: deb', 'Uris: HTTP://PORTS.UBUNTU.COM:80/ubuntu-ports   https://canonical.com',
  '# continuation follows the comment', `\t${mirror}  file:/etc/apt/apt-mirrors.txt`,
  'Suites: noble', 'Components: main', '',
].join('\n')
const mixedSources = [
  foldedOfficial,
  'Types: deb\nURIs: https://archive.ubuntu.com https://repo.vendor.invalid\nSuites: noble\n',
  'Types: deb\nURIs: https://canonical.com\n# still in URIs\n https://repo.vendor.invalid\n',
  'Types: deb\n# URIs: https://canonical.com\nSuites: noble\n',
  'Types: deb\nURIs:\nComponents: main\n',
  nobleSources,
].join('\n')

for (const { name, files, changes, officialFile } of [
  {
    name: 'noble', files: { [mainList]: comment, [ubuntuSources]: nobleSources, ...badParts },
    changes: movedParts, officialFile: ubuntuSources,
  },
  {
    name: 'jammy', files: { [mainList]: jammyList + vendorLine, ...badParts },
    changes: { [mainList]: jammyList, ...movedParts }, officialFile: mainList,
  },
  {
    name: '官方源只在 ubuntu.list', files: { [mainList]: comment, [ubuntuList]: jammyList.trimEnd(), ...badParts },
    changes: movedParts, officialFile: ubuntuList,
  },
  {
    name: '第三方整文件改名 ubuntu.sources', files: { [mainList]: jammyList, [ubuntuSources]: vendorStanza },
    changes: { [ubuntuSources]: null }, officialFile: mainList,
  },
  {
    name: '混合 list 分片',
    files: {
      [mainList]: comment, [ubuntuList]: comment + vendorLine + jammyList + 'invalid entry\n',
      [dropIn + 'empty.list']: '# disabled\n',
    },
    changes: { [ubuntuList]: comment + jammyList, [dropIn + 'empty.list']: null }, officialFile: ubuntuList,
  },
  {
    name: 'DEB822 多 URI 和折行按整段筛选',
    files: {
      [mainList]: comment, [ubuntuSources]: mixedSources,
      [dropIn + 'regional.sources']: foldedOfficial.trimEnd(),
      [dropIn + 'disabled.sources']: '# URIs: https://archive.ubuntu.com\n',
    },
    changes: { [ubuntuSources]: foldedOfficial + '\n' + nobleSources, [dropIn + 'disabled.sources']: null },
    officialFile: ubuntuSources,
  },
]) {
  test(`${name}: 故障源移走后用官方源安装系统依赖，再下载 Chromium`, (t) => {
    const root = makeTempDir('ci-chromium')
    t.after(() => cleanupTestTemp(root))
    const put = (name, value, mode) => fs.writeFileSync(path.join(root, name), value, { mode })
    const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
    for (const dir of ['etc/apt/sources.list.d', 'etc/apt/apt.conf.d', 'bin', 'backup']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true })
    }
    for (const [name, value] of Object.entries(files)) put('etc/apt/' + name, value, 0o600)
    put('etc/apt/apt-mirrors.txt', 'https://archive.ubuntu.com/ubuntu/\tpriority:2\n')

    // The old script also reaches our fake apt without touching the host.
    put('bin/sudo', '#!/bin/sh\nexec "$@"\n', 0o755)
    put('bin/timeout', '#!/bin/sh\nshift 2\nexec "$@"\n', 0o755)
    put('bin/node', `#!/bin/sh
[ "$*" = 'node_modules/playwright/cli.js install-deps chromium' ] || exit 2
apt-get update && apt-get install libnss3
`, 0o755)
    put('bin/pnpm', `#!/bin/sh
[ "$*" = 'exec playwright install chromium' ] || exit 2
echo browser >> steps
`, 0o755)
    put('bin/apt-get', `#!/bin/sh
set -eu
echo "$*$(grep -q Download-Only etc/apt/apt.conf.d/zz-nomi-ci && echo ' 只下载')" >> steps
for f in etc/apt/sources.list etc/apt/sources.list.d/*.list etc/apt/sources.list.d/*.sources; do
  [ -f "$f" ] || continue
  if grep -Eq 'packages[.]microsoft[.]com|vendor[.]invalid' "$f"; then
    echo '403 Forbidden: repository is no longer signed' >&2
    exit 100
  fi
done
if [ "$1" = install ]; then
  [ -f "$OFFICIAL_FILE" ] && grep -qF '${mirror}' "$OFFICIAL_FILE" && grep -q 'archive.ubuntu.com' etc/apt/apt-mirrors.txt ||
    { echo 'Unable to locate package libnss3' >&2; exit 100; }
fi
`, 0o755)

    const result = spawnSync('bash', [script, 'etc/apt', 'backup'], {
      cwd: root, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
        RUNNER_ENVIRONMENT: 'github-hosted', OFFICIAL_FILE: 'etc/apt/' + officialFile },
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(read('steps'), 'update 只下载\ninstall libnss3 只下载\nupdate\ninstall libnss3\nbrowser\n')
    for (const [name, original] of Object.entries(files)) {
      const active = 'etc/apt/' + name
      const backup = 'backup/' + name
      const changed = Object.hasOwn(changes, name)
      if (changed) assert.equal(read(backup), original, name)
      else assert.equal(fs.existsSync(path.join(root, backup)), false, name)
      if (changes[name] === null) {
        assert.equal(fs.existsSync(path.join(root, active)), false, name)
      } else {
        assert.equal(read(active), changed ? changes[name] : original, name)
        assert.equal(fs.statSync(path.join(root, active)).mode & 0o777, changed ? 0o644 : 0o600, name)
      }
    }
  })
}

// 装浏览器依赖和装字体共用 ci-apt-install.sh。假 apt 只在换到主站以后才下得动；假 timeout 把「龟速」当场变成超时。
// 两种旧案：2026-12-26 运行 51999183900，镜像连不上时 update 只警告、退出 0，光重装永远是「找不到这个包」；
// 作业 157283365763，镜像每秒 28.7 KB，22.7 MB 下了 13 分钟，apt 自己的超时一直没动静。
for (const { name, mirror, main = 'ok', status = 0, limits, installs = 1 } of [
  { name: '一次就通：不换站、不多跑', mirror: 'ok', limits: [45] },
  { name: '镜像连不上：换主站，清单和包一起重下', mirror: 'dead', limits: [45, 60] },
  { name: '镜像龟速：到点断开换主站', mirror: 'slow', limits: [45, 60] },
  { name: '两边都不行：试满三次判失败，一次都不装', mirror: 'slow', main: 'dead', limits: [45, 60, 300], status: 1, installs: 0 },
]) {
  for (const [kind, file, text] of [
    ['云端机器', 'apt-mirrors.txt', 'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\n'],
    ['浏览器容器', 'sources.list.d/ubuntu.sources', 'Types: deb\nURIs: http://azure.archive.ubuntu.com/ubuntu/\n'],
  ]) {
    test(`apt 装包（${kind}）${name}`, (t) => {
      const root = makeTempDir('nomi-ci-apt-')
      t.after(() => cleanupTestTemp(root))
      for (const dir of ['etc/sources.list.d', 'etc/apt.conf.d', 'bin']) fs.mkdirSync(path.join(root, dir), { recursive: true })
      const put = (file, text) => fs.writeFileSync(path.join(root, file), text, { mode: 0o755 })
      put('etc/' + file, text)
      // 浏览器容器自带的清包规则：装完、更新完就删掉下好的包，要在它之后读到「清掉」才算数。
      put('etc/apt.conf.d/docker-clean', 'DPkg::Post-Invoke { "rm"; };\nAPT::Update::Post-Invoke { "rm"; };\n')
      put('bin/timeout', `#!/bin/sh
echo "$2" >> limits
shift 2
"$@"
`)
      put('bin/apt-get', `#!/bin/sh
site=$MAIN; grep -Eq '(azure|ec2)' "etc/$SOURCES" && site=$MIRROR
only=; cat etc/apt.conf.d/* | grep -q 'APT::Get::Download-Only "true"' && only=1
for hook in DPkg APT::Update; do
  cat etc/apt.conf.d/* | grep -o "[^ ]* *$hook::Post-Invoke[^ ]*" | tail -1 | grep -q clear || rm -f deb
done
case "$1 $site $only" in
  'update ok '*) touch index ;;
  'update slow '*) touch index ;;
  'update dead '*) echo 'W: Failed to fetch' >&2 ;;
  'install ok 1') touch deb ;;
  'install slow 1') exit 124 ;;
  'install dead 1') echo 'E: Unable to locate package' >&2; exit 100 ;;
  'install '*) [ -f deb ] || exit 100; echo x >> installed ;;
esac
`)
      const result = spawnSync('bash', [path.join(path.dirname(script), 'ci-apt-install.sh'), 'sh', '-c', 'apt-get update && apt-get install fonts-inter'], {
        cwd: root, encoding: 'utf8', timeout: 15000,
        env: { ...process.env, PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH, NOMI_APT_DIR: 'etc', SOURCES: file, MIRROR: mirror, MAIN: main },
      })
      const lines = (file) => (fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8').trim().split('\n') : [])
      assert.equal(result.status, status, result.stderr)
      assert.deepEqual(lines('limits'), limits.map((seconds) => `${seconds}`))
      assert.equal(lines('installed').length, installs)
      assert.equal(/azure|ec2/.test(fs.readFileSync(path.join(root, 'etc', file), 'utf8')), limits.length === 1, '一次就通时不该动镜像')
    })
  }
}
