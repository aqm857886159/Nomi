#!/usr/bin/env node
// 提交闸（scripts/claude-hooks/commit-bypass-check.sh）的行为测试。
//
// 为什么值得为一个 hook 写测试：它的失效是**静默**的——放行了一次绕过 pre-commit 的提交，
// 输出和正常放行一模一样，只有事后（或者永远不）才看得见，而代价是敏感数据永久进历史。
// `install-claude-hooks.cjs --check` 只拦「装的和仓里的不一致」，拦不住「仓里那份逻辑本身错了」。
//
// 开发本闸门时，两个**分列**的坑各自让全部拦截静默失效，两次都是「hook 正常退出 0」：
//   ① 用 TAB 当 IFS 分隔符——tab 是 IFS whitespace，`read` 折叠连续分隔符并吃掉空字段，
//      于是「选项列为空、配置列有值」的 `git -c core.hooksPath=… cherry-pick` 把配置读进了选项列；
//   ② 改用 \001——bash 内部拿它当 CTLESC，`read` 直接把它吃掉，一列都不分。
// 这两次都只有「跑真 hook 看退出码」测得到，读源码是读不出来的。所以这里测的是**判决**
// （exit 2 = 拒绝 / exit 0 = 放行），不是实现细节：怎么分列、用什么正则都可以改。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

const hookDir = path.dirname(fileURLToPath(import.meta.url))
const HOOK = path.join(hookDir, 'commit-bypass-check.sh')

/** 跑一次真实 hook，喂真实的 PreToolUse 载荷。返回退出码（2 = 拒绝）。 */
function verdict(command, cwd = '/tmp/nomi-commit-guard-probe', env = {}) {
  const result = spawnSync('bash', [HOOK], {
    input: Buffer.from(JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }), 'utf8'),
    env: { ...process.env, CLAUDE_PROJECT_DIR: '', ...env },
  })
  return { status: result.status, stderr: (result.stderr || Buffer.alloc(0)).toString('utf8') }
}

const denied = (command) => {
  const { status, stderr } = verdict(command)
  assert.equal(status, 2, `应当拒绝但没拒绝：${command}\n${stderr}`)
  // 拒绝必须带人话说明「为什么」和「正确做法」——只有退出码的闸门会被当成故障绕过去。
  assert.match(stderr, /提交闸门/, `拒绝时没给说明：${command}`)
  assert.match(stderr, /正确做法/, `拒绝时没给正确做法：${command}`)
}
const allowed = (command) => {
  const { status, stderr } = verdict(command)
  assert.equal(status, 0, `应当放行但被拦了：${command}\n${stderr}`)
}

describe('提交闸：五种绕过写法一律拒绝（不是留痕）', () => {
  test('① git -c core.hooksPath= —— 今天两个子 agent 实际写出的那条', () => {
    denied('git -c core.hooksPath=.git/hooks commit -m "wip"')
    denied('git -c core.hooksPath=/dev/null commit -m "wip"')
    // 前面还有别的全局选项 / 别的命令，一样要认出来。
    denied('git --no-pager -c core.hooksPath=/dev/null commit -m "wip"')
    denied('git add -A && git -c core.hooksPath=/dev/null commit -m "wip"')
  })

  test('② --no-verify', () => {
    denied('git commit --no-verify -m "wip"')
    denied('git -C /some/tree commit --no-verify -m "wip"')
    // 前面挂了别的短选项也不能把它挤掉（`-s` 不带值，不该吞掉后一个 token）。
    denied('git commit -s --no-verify')
  })

  test('③ -n（commit 的短写法）', () => {
    denied('git commit -n -m "wip"')
    denied('git commit -nm "wip"')
    // 引号拆分混淆子命令或 git 本身（#2274 回归防护）
    denied("git com''mit -n -m x")
    denied("g''it commit -n -m x")
  })

  test('④ HUSKY=0 一类钩子管理器开关（前置环境赋值）', () => {
    denied('HUSKY=0 git commit -m "wip"')
    denied('env HUSKY=0 git commit -m "wip"')
    denied('SKIP_SIMPLE_GIT_HOOKS=1 git commit -m "wip"')
  })

  test('⑤ core.hooksPath 的环境变量覆盖形式', () => {
    denied(
      'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m "wip"',
    )
  })

  test('其它会产生提交的子命令同样覆盖（不只 commit）', () => {
    denied('git -c core.hooksPath=/dev/null merge --continue')
    denied('git -c core.hooksPath=/dev/null cherry-pick abc123')
    denied('cd /tmp && git -c core.hooksPath=/dev/null revert HEAD')
    denied('git -c core.hooksPath=/dev/null rebase --continue')
    denied('git -c core.hooksPath=/dev/null am patch.mbox')
    denied('git -c core.hooksPath=/dev/null pull --rebase=false')
  })

  test('git commit-tree 天生不跑 hook —— 不需要任何标志就是绕口', () => {
    denied('git commit-tree abc123 -p HEAD')
  })
})

describe('提交闸：拦下时看得清拦的是哪条命令', () => {
  // macOS 自带的 bash 3.2 在 UTF-8 环境里会把紧跟变量名的全角标点吞进变量名，提示就成了乱码。
  test('UTF-8 环境里提示写得出子命令和环境变量', () => {
    const utf8 = (command) => verdict(command, undefined, { LC_ALL: 'en_US.UTF-8' }).stderr
    assert.match(utf8('git -c core.hooksPath=/dev/null revert HEAD'), /（子命令：revert）/)
    assert.match(utf8('HUSKY=0 git commit -m "wip"'), /（HUSKY=0，子命令：commit）/)
  })

  test('钩子脚本里变量后面紧跟中文或全角标点的，一律写成 ${变量}', () => {
    // Linux 的新版 bash 不出乱码，所以 CI 上靠这条字面检查守住全部钩子。
    const bad = readdirSync(hookDir)
      .filter((name) => name.endsWith('.sh'))
      .flatMap((name) =>
        readFileSync(path.join(hookDir, name), 'utf8')
          .split('\n')
          .flatMap((line, i) => (/\$[A-Za-z_]\w*[^\t -~]/.test(line) ? [`${name}:${i + 1}`] : [])),
      )
    assert.deepEqual(bad, [])
  })
})

describe('提交闸：正常提交必须畅通（会误报的闸门几次之后就被绕过 = 等于不存在）', () => {
  test('普通提交放行', () => {
    allowed('git commit -m "fix: 修根因"')
    allowed('git add -A && git commit -m "fix: 修根因"')
    allowed('git commit -am "fix: 修根因"')
    allowed('git merge --continue')
    allowed('git rebase --continue')
    allowed('git status')
    allowed('git push -u origin HEAD')
  })

  test('-n 只在 commit 上是 --no-verify —— 别的子命令上是另一个意思，不能误伤', () => {
    allowed('git merge -n origin/main')       // --no-stat
    allowed('git cherry-pick -n abc123')      // --no-commit（压根不产生提交）
    allowed('git log -n 5')
  })

  test('push 那条维持现状：留痕 + 审计，不由本闸门拒绝', () => {
    allowed('git push --no-verify origin HEAD')
    allowed('git -c core.hooksPath=/dev/null push origin HEAD')
  })
})

describe('提交闸：边界——这些字样出现在**提交信息或数据里**不算绕过', () => {
  test('提交信息里写了这些词，不误伤', () => {
    allowed('git commit -m "docs: 说明为什么禁用 --no-verify"')
    allowed('git commit -m "--no-verify"')
    allowed('git commit -am "--no-verify"')
    allowed('git commit -m "-n"')
    allowed('git commit -m "chore: 移除 core.hooksPath 逃生口"')
    allowed('git commit -F /tmp/--no-verify.txt')
  })

  test('`--` 之后是 pathspec，不是选项', () => {
    allowed('git commit -m "msg" -- --no-verify.md')
  })

  test('引号里的词组不是命令（只读命令不该被拦）', () => {
    allowed('echo "git commit --no-verify"')
    allowed('grep -rn "core.hooksPath" docs/')
    allowed('cat docs/lessons/commit-bypass-must-be-blocked-not-audited.md')
  })
})

describe('提交闸：命令 / 数据的边界（共用理解层的两个洞，实测中各栽一次）', () => {
  test('换行也是命令分隔符 —— 第二行起不许隐身', () => {
    // 旧共用层只把 && || ; | 当分隔符，多行命令**从第二行起整条看不见**（三个闸门一起失明）。
    denied('echo hi\ngit commit --no-verify -m "wip"')
    denied('git add -A\ngit -c core.hooksPath=/dev/null commit -m "wip"')
    // 行尾注释不许把后面的行一起吞掉。
    denied('echo a # 备注\ngit commit --no-verify -m "wip"')
  })

  test('heredoc 正文是数据不是命令 —— 但正文之后的真命令照样要看见', () => {
    // 实测：给 `gh pr create` 用 heredoc 传带 markdown 表格的正文时，`|` 把表格里的
    // 词推回命令位置，secret-guard 把它当成真的 `git commit --no-verify` 拦下了。
    allowed("gh pr create --body-file - <<'BODY'\n| 写法 | 用例 |\n|---|---|\n| `--no-verify` | `git commit --no-verify` |\nBODY")
    allowed("cat > /tmp/note.md <<'EOF'\n禁止 git -c core.hooksPath=/dev/null commit\nEOF")
    allowed('cat <<-EOF\n\tgit commit --no-verify\nEOF')
    denied("cat > /tmp/note.md <<'EOF'\n| `git commit --no-verify` |\nEOF\ngit commit --no-verify -m \"wip\"")
  })

  test('跨行的提交信息仍是一个 token，不被拆成命令', () => {
    allowed('git commit -m "第一行\n第二行提到 --no-verify"')
  })
})

describe('提交闸：读不懂命令时 fail-closed', () => {
  test('引号不配对 + 出现绕过痕迹 → 拦（不猜）', () => {
    denied('git commit -m "未闭合 --no-verify')
  })

  test('引号不配对但没有绕过痕迹 → 放行（不当拦路虎）', () => {
    allowed('echo "未闭合')
  })
})

describe('杀进程闸：pkill / killall 拒绝，按准确 PID 的 kill 和只是文本里出现不误伤（2026-12-20 `pkill -f` 事故；原来只写在文字里，没人拦）', () => {
  const deniedKill = (command) => {
    const { status, stderr } = verdict(command)
    assert.equal(status, 2, `应当拒绝但没拒绝：${command}\n${stderr}`)
    assert.match(stderr, /杀进程闸门/)
    assert.match(stderr, /准确 PID/)
  }
  test('拒绝', () => {
    deniedKill('pkill -f vitest')
    deniedKill('killall node')
    deniedKill('cd /x && pkill -f check-concept-owners; echo done')
    deniedKill('sudo killall -9 Electron')
    deniedKill('echo hi\npkill -f walk')
  })
  test('放行', () => {
    allowed('kill 12345')
    allowed('grep pkill scripts/claude-hooks/*.sh')
    allowed('echo pkill -f vitest')
    allowed('echo "killall node"')
    allowed('git commit -m "禁用 pkill"')
  })
})
