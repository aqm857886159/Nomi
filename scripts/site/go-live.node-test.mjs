import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'

// 跑真实发布脚本的分支和回执解析，命令边界只记账。临时目录内没有站点、凭据、npm 或网络客户端。
const before = '11111111-1111-1111-1111-111111111111'
const after = '22222222-2222-2222-2222-222222222222'
const preview = 'https://22222222-nomi.demo.workers.dev'
const oldCrons = '["0 3 * * *"]'
const fake = `
# 只留发布脚本使用的离线系统工具，禁止回落到真实的 npx、pnpm、curl。
tools=(python3 dirname mktemp rm find tail grep head seq)
commands=()
for tool in "\${tools[@]}"; do
  found=$(type -P "$tool") || { [ "$tool" = python3 ] && found=$(type -P python) || exit 2; }
  commands+=("$found")
done
PATH="$HOME/bin"
for i in "\${!tools[@]}"; do hash -p "\${commands[i]}" "\${tools[i]}" || exit 2; done
log() { echo "$*" >> "$HOME/steps"; }
git() { [ "$1" = status ] || { [ "$1" = merge-base ] && [ "$CASE" != off-main ]; }; }
pnpm() { log "$2"; }
curl() { echo 200; }
sleep() { return 1; }
node() {
  case "$1" in
    */build-marketing-site.mjs) [ "$CASE" != clean ] ;;
    */check-site-live-demos.mjs) log "$2" ;;
    */no-pending.mjs) "$NODE_BIN" "$@" ;;
    */settled.mjs) read -r page && [ "$CASE" != pending ] ;;
    */click-site.mjs)
      [ "$NODE_USE_ENV_PROXY" = 1 ] || return 1 # 不读代理设置，有的电脑连不上预览地址
      if [ -n "$2" ]; then log "preview $2"; [ "$CASE" != broken-preview ]
      else
        log live
        if [ "$CASE" = superseded ]; then echo "other $AFTER" > "$HOME/state"; fi
        [ "$CASE" = ok ] || [ "$CASE" = pending ] || [ "$CASE" = stuck-crons ] || [ "$CASE" = off-main ]
      fi ;;
    */indexnow-notify.mjs) log notify ;;
    *) return 1 ;;
  esac
}
npx() {
  [ "$1 $2" = "--yes wrangler@4" ] || return 1
  shift 2
  case "$1 $2" in
    "deployments status")
      if [ "$3" != --json ]; then echo "Message: $AFTER"; return 0; fi
      read -r id version < "$HOME/state"
      printf '{"id":"%s","versions":[{"version_id":"%s","percentage":%s}]}\\n' "$id" "$version" "$PERCENT" ;;
    "versions upload")
      log upload
      printf '{"type":"version-upload","version":1,"worker_name":"nomi","version_id":"%s","preview_url":"%s"}\\n' "$AFTER" "$URL" > "$WRANGLER_OUTPUT_FILE_PATH" ;;
    "versions deploy")
      log "deploy $3"
      echo "ours $AFTER" > "$HOME/state"
      echo '{"type":"version-deploy","version":1,"worker_name":"nomi","deployment_id":"ours"}' > "$WRANGLER_OUTPUT_FILE_PATH" ;;
    # 印的字照抄真的 wrangler 4.177.0；只读对比不记账，真写才记。
    "triggers deploy")
      config="\${*: -1}"
      if [ "$3 $4" = "--dry-run --show-diff" ]; then
        [ "$CASE" != unreadable-crons ] || return 1
        python3 -I -c 'import json, sys
want=json.load(open(sys.argv[1]))["triggers"]["crons"]; have=json.load(open(sys.argv[2]))
if want==have: print("No changes detected to routes, custom domains, cron schedules, workers.dev, or Preview URLs.")
else: print("Trigger changes (remote → local):\\n {\\n   crons: [\\n"+"".join("-    "+json.dumps(c)+"\\n" for c in have)+"".join("+    "+json.dumps(c)+"\\n" for c in want)+"   ]\\n }")' "$config" "$HOME/crons"
      else
        crons=$(python3 -I -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))["triggers"]["crons"]))' "$config")
        log "crons $crons"
        if [ "$CASE" != stuck-crons ] || [ "$crons" = "$CRONS" ]; then echo "$crons" > "$HOME/crons"; else echo '[]' > "$HOME/crons"; fi
      fi ;;
    "rollback "*)
      log "rollback $2"
      if [ "$CASE" != cancelled ]; then echo "restored $2" > "$HOME/state"; fi ;;
    *) return 1 ;;
  esac
}
`
function run(scenario, ...args) {
  const root = makeTempDir('nomi-go-live-')
  try {
    const target = path.join(root, 'scripts/site')
    fs.mkdirSync(target, { recursive: true })
    fs.mkdirSync(path.join(root, 'bin'))
    fs.copyFileSync(new URL('./go-live.sh', import.meta.url), path.join(target, 'go-live.sh'))
    fs.copyFileSync(new URL('./no-pending.mjs', import.meta.url), path.join(target, 'no-pending.mjs'))
    fs.copyFileSync(new URL('../../wrangler.json', import.meta.url), path.join(root, 'wrangler.json'))
    fs.mkdirSync(path.join(root, 'marketing'))
    fs.writeFileSync(path.join(root, 'marketing/index.html'), scenario === 'unshot' ? '<figure class="launch-film" data-launch-pending="still"></figure>' : 'demo')
    fs.writeFileSync(path.join(root, 'state'), 'initial ' + before + '\n')
    fs.writeFileSync(path.join(root, 'steps'), '')
    fs.writeFileSync(path.join(root, 'crons'), oldCrons)
    const result = spawnSync('bash', ['-c', fake + '\nsource "$0"', 'scripts/site/go-live.sh', ...args], {
      cwd: root, encoding: 'utf8',
      env: { HOME: root, TMPDIR: root, PATH: process.env.PATH, CASE: scenario, NODE_BIN: process.execPath,
        AFTER: after, CRONS: oldCrons, PERCENT: scenario === 'partial' ? '50' : '100',
        URL: scenario === 'wrong' ? preview.replace('22222222', '11111111') : preview },
    })
    if (result.error) throw result.error
    const steps = fs.readFileSync(path.join(root, 'steps'), 'utf8').split('\n').filter(Boolean)
    const crons = fs.readFileSync(path.join(root, 'crons'), 'utf8').trim()
    return { status: result.status, output: result.stdout + result.stderr, steps, crons }
  } finally { cleanupTestTemp(root) }
}

// 发布前线上的定时故意和新的不一样，这样「没动过」和「退回去了」都看得出来。
const newCrons = '["*/5 * * * *"]'
const trial = ['check:site', 'build:site-demo', '--built', 'upload', 'preview ' + preview]
const published = [...trial, 'deploy ' + after + '@100%', 'live']
test('干净工作区先生成再核，试发只走预览，同版正式核对后才通知', () => {
  const dry = run('clean', '--', '只试')
  assert.equal(dry.status, 0, dry.output)
  assert.deepEqual(dry.steps, trial)
  assert.equal(dry.crons, oldCrons)
  const live = run('ok')
  assert.equal(live.status, 0, live.output)
  assert.deepEqual(live.steps, [...published, 'crons ' + newCrons, 'notify'])
  assert.equal(live.crons, newCrons)
  assert.doesNotMatch(live.output, /不在主线/)
})
test('页面里还有待拍的静帧或占位框：查站过了也不传、不换', () => {
  const result = run('unshot')
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /待拍的静帧或占位框/)
  assert.deepEqual(result.steps, ['check:site', 'build:site-demo', '--built'])
})
test('不在主线上只提醒一句，不拦', () => {
  const result = run('off-main')
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /不在主线/)
})
test('定时没设成要报出来，恢复成发布前的样子，不说上线完成', () => {
  const result = run('stuck-crons')
  assert.notEqual(result.status, 0)
  assert.deepEqual(result.steps, [...published, 'crons ' + newCrons, 'crons ' + oldCrons], result.output)
  assert.equal(result.crons, oldCrons)
  assert.match(result.output, /定时没设成，已恢复/)
})
test('错参数、流量不明、预览版本错配或点不通均不能切换', () => {
  for (const [scenario, args, expected] of [
    ['ok', ['--dry-run'], []], ['partial', [], trial.slice(0, 3)],
    ['unreadable-crons', [], trial.slice(0, 3)],
    ['wrong', [], trial.slice(0, 4)], ['broken-preview', [], trial],
  ]) {
    const result = run(scenario, ...args)
    assert.notEqual(result.status, 0)
    assert.deepEqual(result.steps, expected, result.output)
    assert.equal(result.crons, oldCrons)
  }
})
test('线上不通只能退本次部署，拒绝回退仍返回 0 时须读回原版本判定', () => {
  for (const scenario of ['broken', 'cancelled', 'superseded', 'pending']) {
    const result = run(scenario)
    assert.notEqual(result.status, 0)
    const shouldRollback = scenario === 'broken' || scenario === 'cancelled'
    assert.deepEqual(result.steps, shouldRollback ? [...published, 'rollback ' + before] : published.concat(scenario === 'pending' ? 'crons ' + newCrons : []), result.output)
    if (shouldRollback) assert.equal(result.crons, oldCrons)
    if (scenario === 'cancelled') assert.match(result.output, /回退未确认/)
    if (scenario === 'broken') assert.match(result.output, /已核对回退/)
  }
})
