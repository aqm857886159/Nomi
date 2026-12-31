#!/usr/bin/env bash
# PreToolUse(Bash) hook：安全门岗加固层——专拦 `git add -f / --force`（防止强制 add 被 .gitignore 挡掉的敏感数据）。
# `git commit --no-verify / -n` 已收敛到唯一拦截owner `commit-bypass-check.sh`（不再重复检查）。
# 命令读不懂（引号不配对、理解命令的那份脚本不在）时，里面有强制 add 的写法就拦。
set +e

INPUT="$(cat)"
# 纯 bash 快速跳过：仅当不含 git 且不含引号或转义拆分字符（'、\"、\\、\u）时才跳过，防止 a''dd / g''it 绕过。
case "$INPUT" in
  *git*|*\\u*|*"'"*|*'\"'*|*'\\'*) ;;
  *) exit 0 ;;
esac

# shellcheck source=/dev/null
. "$(dirname "$0")/_bash-command-analysis.sh"

PARSED="$(printf '%s' "$INPUT" | analyse_bash_command)"
forced_add() {
  if [ "$(printf '%s\n' "$PARSED" | sed -n '1p')" = ok ]; then
    flag_has "$(printf '%s\n' "$PARSED" | sed -n '3,$p' | awk -F'\t' '$1=="add"{print $3}')" f --force
  else
    printf '%s' "$INPUT" | grep -qE 'git[^;|&]* add( [^;|&]*)? (-[A-Za-z]*f|--force)([^A-Za-z-]|$)'
  fi
}
if forced_add; then
  cat >&2 <<'EOF'
⛔ 安全门岗：git add -f / --force 会强制加入被 .gitignore 挡掉的文件。
docs/feedback/ 下的微信记录、welive.yaml、db_key、*.db 正是靠 .gitignore 保护的。
如确需 add 某个安全文件，去掉 -f，并确认它不匹配 .gitignore 的敏感规则。
EOF
  exit 2
fi

exit 0
