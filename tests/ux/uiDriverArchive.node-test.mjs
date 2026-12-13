// 常驻驱动退出归档的回归测试（Round 12 §3）：
//   · 旧案反例（RED 形态证明）：不归档直接删 tempRoot 会丢失 user-data/logs/* 与 projects/<proj>/.nomi/runs/<run>/run.json；
//   · 正例（GREEN 合同）：经 archiveAndCleanupTempRoot 与真实 ui.mjs down 退出时，先完整保留上述文件到证据目录 out，再清理 tempRoot。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import {
  LOGS_ARCHIVE_SUBDIR,
  RUNS_ARCHIVE_SUBDIR,
  archiveAndCleanupTempRoot,
  archiveDriverEvidence,
} from './uiDriverArchive.mjs'

const runFile = promisify(execFile)
const uxDir = path.dirname(fileURLToPath(import.meta.url))
const client = path.join(uxDir, 'ui.mjs')
const driver = path.join(uxDir, 'ui-driver.mjs')
const probe = new URL('./fixtures/uiIpcProbe.mjs', import.meta.url).href

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
  return filePath
}

function withProbeNodeOptions(env) {
  return {
    ...env,
    NODE_OPTIONS: [env.NODE_OPTIONS, `--import=${probe}`].filter(Boolean).join(' '),
  }
}

test('old-case RED proof: deleting temp instance dir without archiving loses user-data/logs and run.json', () => {
  const sandbox = makeTempDir('ui-down-archive-red-')
  const tempRoot = makeTempDir('ui-driver-oldcase-')
  const out = path.join(sandbox, 'out')
  try {
    fs.mkdirSync(out, { recursive: true })
    writeFile(path.join(out, 'driver.log'), 'driver boot\n')
    const logFile = writeFile(path.join(tempRoot, 'user-data', 'logs', 'nomi-2026-12-13.log'), '[main] stall ms=4075\n')
    const runFilePath = writeFile(
      path.join(tempRoot, 'projects', 'w1-audit-proj', '.nomi', 'runs', 'run-001', 'run.json'),
      JSON.stringify({ runId: 'run-001', status: 'failed' }),
    )
    assert.equal(fs.existsSync(logFile), true)
    assert.equal(fs.existsSync(runFilePath), true)

    // 旧行为：直接删除 tempRoot，没有先归档到 out。
    cleanupTestTemp(tempRoot)

    assert.equal(fs.existsSync(tempRoot), false)
    assert.equal(fs.existsSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi-2026-12-13.log')), false)
    assert.equal(
      fs.existsSync(path.join(out, RUNS_ARCHIVE_SUBDIR, 'w1-audit-proj', '.nomi', 'runs', 'run-001', 'run.json')),
      false,
    )
  } finally {
    cleanupTestTemp(tempRoot)
    cleanupTestTemp(sandbox)
  }
})

test('positive GREEN: archiveAndCleanupTempRoot preserves user-data/logs and projects/**/.nomi/runs/** before deleting tempRoot', () => {
  const sandbox = makeTempDir('ui-down-archive-green-')
  const tempRoot = makeTempDir('ui-driver-green-')
  const out = path.join(sandbox, 'out')
  const order = []
  try {
    writeFile(path.join(out, 'driver.log'), 'existing driver log\n')
    writeFile(path.join(out, 'errors.log'), 'existing error log\n')
    writeFile(path.join(out, 'commands.jsonl'), '{"action":"shot"}\n')
    writeFile(path.join(out, '01-home.zh-CN.light.png'), 'png-bytes')

    writeFile(path.join(tempRoot, 'user-data', 'logs', 'nomi-2026-12-13.log'), 'main log line\n')
    writeFile(path.join(tempRoot, 'user-data', 'logs', 'crash', 'crash-1.log'), 'crash detail\n')
    writeFile(
      path.join(tempRoot, 'projects', '我的测试项目 (W1)', '.nomi', 'runs', 'run-01', 'run.json'),
      JSON.stringify({ runId: 'run-01', kind: 'image' }),
    )
    writeFile(
      path.join(tempRoot, 'projects', '我的测试项目 (W1)', '.nomi', 'runs', 'run-01', 'jobs', 'job-a', 'runtime-envelope.json'),
      JSON.stringify({ jobId: 'job-a', state: 'failed' }),
    )
    writeFile(
      path.join(tempRoot, 'projects', 'nested-group', 'second-project', '.nomi', 'runs', 'run-02', 'run.json'),
      JSON.stringify({ runId: 'run-02', kind: 'video' }),
    )
    // 与 runs 无关的工程文件不应混进 runs-archive。
    writeFile(path.join(tempRoot, 'projects', '我的测试项目 (W1)', 'manifest.json'), '{"ignored":true}')

    const summary = archiveAndCleanupTempRoot({
      tempRoot,
      out,
      cleanup: (dir) => {
        // 断言清理发生时，归档文件已经落进 out（顺序约束：先归档、后删除）。
        const logArchived = fs.existsSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi-2026-12-13.log'))
        const runArchived = fs.existsSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, '我的测试项目 (W1)', '.nomi', 'runs', 'run-01', 'run.json'),
        )
        order.push({ phase: 'before-cleanup', logArchived, runArchived, tempStillExists: fs.existsSync(dir) })
        cleanupTestTemp(dir)
        order.push({ phase: 'after-cleanup', tempStillExists: fs.existsSync(dir) })
      },
    })

    assert.deepEqual(order, [
      { phase: 'before-cleanup', logArchived: true, runArchived: true, tempStillExists: true },
      { phase: 'after-cleanup', tempStillExists: false },
    ])
    assert.equal(summary.logsCopied, 2)
    assert.equal(summary.runsCopied, 3)
    assert.deepEqual(summary.errors, [])
    assert.equal(fs.existsSync(tempRoot), false)

    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi-2026-12-13.log'), 'utf8'), 'main log line\n')
    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'crash', 'crash-1.log'), 'utf8'), 'crash detail\n')
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, '我的测试项目 (W1)', '.nomi', 'runs', 'run-01', 'run.json'),
          'utf8',
        ),
      ),
      { runId: 'run-01', kind: 'image' },
    )
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, '我的测试项目 (W1)', '.nomi', 'runs', 'run-01', 'jobs', 'job-a', 'runtime-envelope.json'),
          'utf8',
        ),
      ),
      { jobId: 'job-a', state: 'failed' },
    )
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, 'nested-group', 'second-project', '.nomi', 'runs', 'run-02', 'run.json'),
          'utf8',
        ),
      ),
      { runId: 'run-02', kind: 'video' },
    )
    assert.equal(fs.existsSync(path.join(out, RUNS_ARCHIVE_SUBDIR, '我的测试项目 (W1)', 'manifest.json')), false)

    // 既有证据文件必须原封不动。
    assert.equal(fs.readFileSync(path.join(out, 'driver.log'), 'utf8'), 'existing driver log\n')
    assert.equal(fs.readFileSync(path.join(out, 'errors.log'), 'utf8'), 'existing error log\n')
    assert.equal(fs.readFileSync(path.join(out, 'commands.jsonl'), 'utf8'), '{"action":"shot"}\n')
    assert.equal(fs.readFileSync(path.join(out, '01-home.zh-CN.light.png'), 'utf8'), 'png-bytes')
  } finally {
    cleanupTestTemp(tempRoot)
    cleanupTestTemp(sandbox)
  }
})

test('archiveDriverEvidence is idempotent and never overwrites pre-existing different evidence files', () => {
  const sandbox = makeTempDir('ui-down-archive-collision-')
  const tempRoot = path.join(sandbox, 'temp')
  const out = path.join(sandbox, 'out')
  try {
    writeFile(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi.log'), 'session-1 log\n')
    writeFile(path.join(tempRoot, 'user-data', 'logs', 'nomi.log'), 'session-2 log\n')

    const first = archiveDriverEvidence({ tempRoot, out })
    assert.equal(first.logsCopied, 1)
    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi.log'), 'utf8'), 'session-1 log\n')
    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi.archived-1.log'), 'utf8'), 'session-2 log\n')

    // 同一份内容再次归档：幂等跳过，不再新增 .archived-2。
    const second = archiveDriverEvidence({ tempRoot, out })
    assert.equal(second.logsCopied, 0)
    assert.equal(fs.existsSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi.archived-2.log')), false)
  } finally {
    cleanupTestTemp(sandbox)
  }
})

test('handles partial/missing source dirs, empty dirs, real-profile null tempRoot, and archive errors without blocking cleanup', () => {
  const sandbox = makeTempDir('ui-down-archive-edge-')
  try {
    // 1) --real-profile: tempRoot 为空，不碰任何目录。
    const realOut = path.join(sandbox, 'real-out')
    const realSummary = archiveAndCleanupTempRoot({ tempRoot: null, out: realOut })
    assert.equal(realSummary.logsCopied, 0)
    assert.equal(realSummary.runsCopied, 0)
    assert.deepEqual(realSummary.errors, [])
    assert.equal(fs.existsSync(realOut), false)

    // 2) 部分目录缺失：只有 projects 但没有 .nomi/runs，没有 user-data/logs。
    const partialTemp = makeTempDir('ui-driver-partial-')
    const partialOut = path.join(sandbox, 'partial-out')
    fs.mkdirSync(path.join(partialTemp, 'projects', 'empty-project'), { recursive: true })
    const partialSummary = archiveAndCleanupTempRoot({ tempRoot: partialTemp, out: partialOut, cleanup: cleanupTestTemp })
    assert.equal(partialSummary.logsCopied, 0)
    assert.equal(partialSummary.runsCopied, 0)
    assert.deepEqual(partialSummary.errors, [])
    assert.equal(fs.existsSync(partialTemp), false)
    assert.equal(fs.existsSync(path.join(partialOut, LOGS_ARCHIVE_SUBDIR)), false)
    assert.equal(fs.existsSync(path.join(partialOut, RUNS_ARCHIVE_SUBDIR)), false)

    // 3) 归档目标受阻（<out>/logs 已被同名普通文件占据）：记录告警，照样归档 runs 且照样删掉 tempRoot。
    const blockedTemp = makeTempDir('ui-driver-blocked-')
    const blockedOut = path.join(sandbox, 'blocked-out')
    const warnings = []
    writeFile(path.join(blockedOut, LOGS_ARCHIVE_SUBDIR), 'not-a-directory')
    writeFile(path.join(blockedTemp, 'user-data', 'logs', 'a.log'), 'log-data')
    writeFile(path.join(blockedTemp, 'projects', 'p1', '.nomi', 'runs', 'r1', 'run.json'), '{"ok":true}')

    const blockedSummary = archiveAndCleanupTempRoot({
      tempRoot: blockedTemp,
      out: blockedOut,
      cleanup: cleanupTestTemp,
      onWarning: (msg) => warnings.push(msg),
    })
    assert.equal(fs.existsSync(blockedTemp), false, 'archive failure must never prevent tempRoot cleanup')
    assert.equal(blockedSummary.runsCopied, 1, 'failure on logs must not prevent archiving runs')
    assert.ok(blockedSummary.errors.length >= 1 && warnings.length >= 1)
    assert.equal(
      fs.readFileSync(path.join(blockedOut, RUNS_ARCHIVE_SUBDIR, 'p1', '.nomi', 'runs', 'r1', 'run.json'), 'utf8'),
      '{"ok":true}',
    )

    // 4) 自定义 userDataDir（NOMI_UI_USER_DATA 在 tempRoot 之外）+ old-user 夹具 + 符号链接环不会死循环也不删外部目录。
    const customTemp = makeTempDir('ui-driver-custom-ud-')
    const customUserData = path.join(sandbox, 'external-user-data')
    const customOut = path.join(sandbox, 'custom-out')
    writeFile(path.join(customUserData, 'logs', 'custom.log'), 'external ud log\n')
    writeFile(
      path.join(customTemp, 'old-user', 'userData', 'Nomi Projects', 'legacy', '.nomi', 'runs', 'run-old', 'run.json'),
      '{"legacy":true}',
    )
    if (process.platform !== 'win32') {
      fs.mkdirSync(path.join(customTemp, 'projects'), { recursive: true })
      fs.symlinkSync(customTemp, path.join(customTemp, 'projects', 'loop-link'))
    }
    const customSummary = archiveAndCleanupTempRoot({
      tempRoot: customTemp,
      out: customOut,
      userDataDir: customUserData,
      cleanup: cleanupTestTemp,
    })
    assert.equal(customSummary.logsCopied, 1)
    assert.equal(customSummary.runsCopied, 1)
    assert.equal(fs.existsSync(customTemp), false)
    assert.equal(fs.existsSync(customUserData), true, 'external NOMI_UI_USER_DATA must not be deleted')
    assert.equal(fs.readFileSync(path.join(customOut, LOGS_ARCHIVE_SUBDIR, 'custom.log'), 'utf8'), 'external ud log\n')
    assert.equal(
      fs.readFileSync(
        path.join(customOut, RUNS_ARCHIVE_SUBDIR, 'old-user', 'userData', 'Nomi Projects', 'legacy', '.nomi', 'runs', 'run-old', 'run.json'),
        'utf8',
      ),
      '{"legacy":true}',
    )
  } finally {
    cleanupTestTemp(sandbox)
  }
})

test('real ui.mjs up -> write logs & run.json -> ui.mjs down archives both before deleting tempRoot', async () => {
  const dir = makeTempDir('ui-down-archive-e2e-')
  const out = path.join(dir, 'out')
  const env = withProbeNodeOptions({ ...process.env, NOMI_UI_DIR: dir })
  let spawnedPid = null
  try {
    const started = await runFile(process.execPath, [client, 'up', '--out', out], { env, timeout: 20_000 })
    assert.match(started.stdout, /READY/)
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'))
    spawnedPid = state.driverPid
    assert.ok(state.tempRoot && fs.existsSync(state.tempRoot), 'driver must allocate isolated tempRoot')

    writeFile(path.join(state.tempRoot, 'user-data', 'logs', 'nomi-2026-12-13.log'), 'e2e main log\n')
    writeFile(
      path.join(state.tempRoot, 'projects', '我的项目 01', '.nomi', 'runs', 'run-w1', 'run.json'),
      JSON.stringify({ runId: 'run-w1', status: 'completed' }),
    )

    const stopped = await runFile(process.execPath, [client, 'down'], { env, timeout: 20_000 })
    assert.match(stopped.stdout, /已关闭/)
    spawnedPid = null

    assert.equal(fs.existsSync(state.tempRoot), false, 'down must still delete tempRoot')
    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'nomi-2026-12-13.log'), 'utf8'), 'e2e main log\n')
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, '我的项目 01', '.nomi', 'runs', 'run-w1', 'run.json'),
          'utf8',
        ),
      ),
      { runId: 'run-w1', status: 'completed' },
    )
    assert.equal(fs.existsSync(path.join(out, 'driver.log')), true)
    assert.equal(fs.existsSync(path.join(out, 'commands.jsonl')), true)
  } finally {
    if (spawnedPid) {
      try {
        await runFile(process.execPath, [client, 'down'], { env, timeout: 10_000 })
      } catch {
        try { process.kill(spawnedPid, 'SIGKILL') } catch { /* already gone */ }
      }
    }
    cleanupTestTemp(dir)
  }
})

test('ui.mjs down fallback archives remaining tempRoot if a peer exited without running driver teardown', async () => {
  const dir = makeTempDir('ui-down-archive-fallback-')
  const tempRoot = path.join(dir, 'orphan-temp')
  const out = path.join(dir, 'out')
  try {
    writeFile(path.join(tempRoot, 'user-data', 'logs', 'fallback.log'), 'fallback log\n')
    writeFile(
      path.join(tempRoot, 'projects', 'proj-fallback', '.nomi', 'runs', 'run-fb', 'run.json'),
      JSON.stringify({ runId: 'run-fb', recoveredBy: 'down-fallback' }),
    )
    fs.mkdirSync(out, { recursive: true })
    writeFile(path.join(dir, 'state.json'), JSON.stringify({ out, tempRoot }))

    // 起一个收到 quit 就直接退、不删 tempRoot 的桩进程（模拟异常退出或被强杀后的场景）。
    const peerScript = `
      import fs from 'node:fs'
      import path from 'node:path'
      const d = process.argv[1]
      fs.writeFileSync(path.join(d, 'instance.lock'), String(process.pid), { flag: 'wx' })
      fs.writeFileSync(path.join(d, 'ready'), JSON.stringify({ ipcVersion: 2, driverPid: process.pid }))
      while (!fs.existsSync(path.join(d, 'req.json'))) await new Promise((r) => setTimeout(r, 20))
      fs.writeFileSync(path.join(d, 'res.json'), JSON.stringify({ quit: true }))
      process.exit(0)
    `
    const peer = execFile(process.execPath, ['--input-type=module', '-e', peerScript, dir], { timeout: 15_000 })
    const waitDeadline = Date.now() + 5_000
    while (!fs.existsSync(path.join(dir, 'ready')) && Date.now() < waitDeadline) {
      await new Promise((r) => setTimeout(r, 25))
    }
    assert.equal(fs.existsSync(path.join(dir, 'ready')), true)

    await runFile(process.execPath, [client, 'down'], {
      env: { ...process.env, NOMI_UI_DIR: dir },
      timeout: 15_000,
    })
    if (peer.exitCode === null) peer.kill('SIGKILL')

    assert.equal(fs.readFileSync(path.join(out, LOGS_ARCHIVE_SUBDIR, 'fallback.log'), 'utf8'), 'fallback log\n')
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(out, RUNS_ARCHIVE_SUBDIR, 'proj-fallback', '.nomi', 'runs', 'run-fb', 'run.json'),
          'utf8',
        ),
      ),
      { runId: 'run-fb', recoveredBy: 'down-fallback' },
    )
  } finally {
    cleanupTestTemp(dir)
  }
})

test('structural invariant: ui-driver.mjs routes every tempRoot cleanup through archiveAndCleanupTempRoot', () => {
  const source = fs.readFileSync(driver, 'utf8')
  const rawCalls = source.match(/\bcleanupTempRoot\s*\(/g) ?? []
  assert.deepEqual(rawCalls, [], 'ui-driver.mjs must not call raw cleanupTempRoot(...) directly without archiving')
  assert.match(source, /archiveAndCleanupTempRoot\s*\(/)
})
