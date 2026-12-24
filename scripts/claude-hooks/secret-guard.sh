#!/usr/bin/env bash
# PreToolUse(Bash) hook：安全门岗加固层——专拦 `git add -f / --force`（防止强制 add 被 .gitignore 挡掉的敏感数据）。
# `git commit --no-verify / -n` 已收敛到唯一拦截owner `commit-bypass-check.sh`（不再重复检查）。
# fail-open：脚本自身异常放行（exit 0）。
set +e

INPUT="$(cat)"
# 纯 bash 快速跳过：仅当不含 git 且不含引号或转义拆分字符（'、\"、\\、\u）时才跳过，防止 a''dd / g''it 绕过。
case "$INPUT" in
  *git*|*\\u*|*"'"*|*'\"'*|*'\\'*) ;;
  *) exit 0 ;;
esac

ANALYSIS_LIB="$(dirname "$0")/_bash-command-analysis.sh"
[ -f "$ANALYSIS_LIB" ] || exit 0
# shellcheck source=/dev/null
. "$ANALYSIS_LIB"

PARSED="$(printf '%s' "$INPUT" | analyse_bash_command)"
CALLS="$(printf '%s\n' "$PARSED" | sed -n '3,$p')"
[ -n "$CALLS" ] || exit 0

ADD_FLAGS="$(printf '%s\n' "$CALLS" | awk -F'\t' '$1=="add"{print $3}')"
if flag_has "$ADD_FLAGS" f --force; then
  cat >&2 <<'EOF'
⛔ 安全门岗：git add -f / --force 会强制加入被 .gitignore 挡掉的文件。
docs/feedback/ 下的微信记录、welive.yaml、db_key、*.db 正是靠 .gitignore 保护的。
如确需 add 某个安全文件，去掉 -f，并确认它不匹配 .gitignore 的敏感规则。
EOF
  exit 2
fi

exit 0
