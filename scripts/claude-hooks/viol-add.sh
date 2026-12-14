#!/usr/bin/env bash
# violations.log 写入助手（ACE 式 ID + hits 计数 + 结构化 class/status）。
# 「是不是同一个坑/属哪 class」的语义判断由调用者（我 / reflect-and-propose 技能）决定；
# 这里只做确定性的增/改。
# 并发安全：所有写入经 python fcntl.flock 串行化——macOS 无 flock 二进制，故用 fcntl
#   （后端评审 2026-06-27：原版无锁 read-modify-write 全文件重写，并行会话会丢写）。
# 行格式（结构化，向后兼容旧 5 字段平铺行；text 内不得含 '|'）：
#   vNN | hits=N | first=YYYY-MM-DD | last=YYYY-MM-DD | <text> [| class=<slug>] [| context=<kind>] [| status=...] | dates=YYYY-MM-DD,...
#   缺省 status=active；status=dead 的行 self-check 不再注入（= 软 prune，留历史不删）。
# 用法：
#   viol-add.sh "<一句话坑>" [--class <slug>] [--context <kind>]   新增 hits=1（自动分配下一个 id）
#   viol-add.sh --bump <id>                      已有坑再犯一次：hits++ 且更新 last
#   viol-add.sh --set <id> <key> <val>           设结构化尾字段（如 --set v03 status dead）
# 归因枚举与启用日期由 scripts/lib/context-attribution.json 决定。
set +e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)" || exit 1
SCHEMA_PATH="$SCRIPT_DIR/../lib/context-attribution.json"
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -z "$ROOT" ] && { echo "no project root"; exit 1; }
LOG="$ROOT/.claude/violations.log"
TODAY="${NOMI_VIOLATIONS_TODAY:-$(date +%Y-%m-%d)}"
command -v python3 >/dev/null 2>&1 || { echo "need python3"; exit 1; }

python3 - "$LOG" "$TODAY" "$SCHEMA_PATH" "$@" <<'PY'
import sys, os, fcntl, json
from datetime import date

log, today, schema_path, *args = sys.argv[1:]

def fail(message):
    print(message, file=sys.stderr)
    sys.exit(1)

try:
    with open(schema_path, encoding='utf-8') as stream:
        schema = json.load(stream)
    since, kinds, labels = schema['since'], schema['kinds'], schema['labels']
    if date.fromisoformat(since).isoformat() != since or not isinstance(kinds, list) or not kinds:
        raise ValueError('invalid since or kinds')
    if not all(isinstance(k, str) and k and isinstance(labels[k], str) and labels[k] for k in kinds):
        raise ValueError('invalid kind or label')
    choices = ' | '.join(f'{kind}={labels[kind]}' for kind in kinds)
except (OSError, ValueError, KeyError, TypeError) as error:
    fail(f'无法读取 context-attribution.json：{error}')

def validate_context(kind):
    if kind not in kinds:
        fail(f'--context <kind> 必须是 {choices}')

# 日志用竖线分隔字段，一次调用只允许写入一行。
if any('|' in arg or (arg and arg.splitlines() != [arg]) for arg in args):
    fail('字段不能含竖线或换行')

def parse(ln):
    return [p.strip() for p in ln.split('|')]

lock = open(log + '.lock', 'w')
fcntl.flock(lock, fcntl.LOCK_EX)
try:
    lines = open(log).read().splitlines() if os.path.exists(log) else []

    if args and args[0] == '--bump':
        idv = args[1] if len(args) > 1 else ''
        if not idv or len(args) != 2:
            print('用法: viol-add.sh --bump <id>'); sys.exit(1)
        found = False
        for i, ln in enumerate(lines):
            p = parse(ln)
            if len(p) >= 5 and p[0] == idv and p[1].startswith('hits='):
                try: h = int(p[1][5:])
                except Exception: h = 1
                p[1] = 'hits=%d' % (h + 1)
                for index, field in enumerate(p[5:], start=5):
                    if field.startswith('dates='):
                        p[index] += ',' + today
                        break
                else:
                    previous = p[3][len('last='):]
                    if len(previous) == 5:  # 给旧 MM-DD 固定年份，避免以后每年重新算作近期
                        year = int(today[:4]) - (previous > today[5:])
                        previous = '%04d-%s' % (year, previous)
                    p.append('dates=%s,%s' % (previous, today))
                p[3] = 'last=%s' % today
                lines[i] = ' | '.join(p)
                found = True
        msg = ('bumped ' + idv) if found else ('id not found: ' + idv)

    elif args and args[0] == '--set':
        if len(args) != 4:
            print('用法: viol-add.sh --set <id> <key> <val>'); sys.exit(1)
        idv, key, val = args[1], args[2].strip(), args[3]
        if not key or '=' in key:
            fail('无效的尾字段名')
        if key == 'context':
            validate_context(val)
        found = False
        for i, ln in enumerate(lines):
            p = parse(ln)
            if len(p) >= 5 and p[0] == idv:
                head, tail = p[:5], p[5:]
                kv = {}
                for t in tail:
                    if '=' in t:
                        k, _, v = t.partition('='); kv[k.strip()] = v.strip()
                kv[key] = val
                if 'dates' in kv:
                    kv['dates'] = kv.pop('dates')  # 命中明细留在行末
                lines[i] = ' | '.join(head + ['%s=%s' % (k, v) for k, v in kv.items()])
                found = True
        msg = ('set %s %s=%s' % (idv, key, val)) if found else ('id not found: ' + idv)

    else:
        text = args[0] if args else ''
        if not text or text.startswith('--'):
            fail('用法: viol-add.sh "<坑>" [--class <slug>] [--context <kind>] | --bump <id> | --set <id> <k> <v>')
        options = {}
        for index in range(1, len(args), 2):
            flag = args[index]
            value = args[index + 1] if index + 1 < len(args) else None
            if flag == '--context':
                validate_context(value)
            elif flag != '--class' or not value or value.startswith('--'):
                fail('用法: viol-add.sh "<坑>" [--class <slug>] [--context <kind>]')
            if flag in options:
                fail(f'重复参数 {flag}')
            options[flag] = value
        cls = options.get('--class')
        context = options.get('--context')
        if context is None and today >= since:
            fail(f'--context <kind> 自 {since} 起必填，未涉及时用 --context not-context-related（{labels["not-context-related"]}）。{choices}')
        nums = []
        for ln in lines:
            tok = parse(ln)[0]
            if tok[:1] == 'v' and tok[1:].isdigit(): nums.append(int(tok[1:]))
        nid = 'v%02d' % ((max(nums) if nums else 0) + 1)
        row = '%s | hits=1 | first=%s | last=%s | %s' % (nid, today, today, text)
        if cls: row += ' | class=%s' % cls
        if context: row += ' | context=%s' % context
        lines.append(row + ' | dates=' + today)
        msg = 'added ' + nid

    open(log, 'w').write('\n'.join(lines) + '\n')
    print(msg)
finally:
    fcntl.flock(lock, fcntl.LOCK_UN)
    lock.close()
PY
