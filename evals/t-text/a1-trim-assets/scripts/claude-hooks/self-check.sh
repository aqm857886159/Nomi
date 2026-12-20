#!/usr/bin/env bash
# UserPromptSubmit hook —— 每条用户消息前注入「三闸自检」+「最近栽过的坑」。
# 重构（2026-06-17，docs/plan/2026-06-17-discipline-system-overhaul.md）：从平铺 9 条 → 按「三个决策时刻」
# 组织(杠杆2)；顶部吐 violations.log→数据驱动、会变、针对真实毛病(杠杆3，抗横幅失明)。
# 升级（2026-06-21，docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md，S2）：
# 置顶按近 14 天命中次数取前 2，同次数按最近命中日期排序。
# 升级（2026-10-02，规则体系瘦身）：常驻只留约 0.7 KB，其余拆成关键词块；用户消息改从 stdin JSON 读（见下）。
# 升级（2026-09-03）：新增设计流程关键词检测，命中时注入一行提示；注入正文按可机器化分诊瘦身（详见 docs/engineering/rule-enforcement-audit.md）。
# 完整规则仍以 CLAUDE.md 为单一真相源。stdout 在 exit 0 被 harness 注入上下文。
set +e
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
LOG="$ROOT/.claude/violations.log"

if [ -s "$LOG" ] && command -v python3 >/dev/null 2>&1; then
  python3 - "$LOG" <<'PYTHON'
from datetime import date, timedelta
import os
import sys

override = os.environ.get('NOMI_VIOLATIONS_TODAY')
today = date.fromisoformat(override) if override else date.today()
start = today - timedelta(days=14)

def parse_date(value):
    value = value.strip()
    if len(value) == 5:  # 老日志只有 MM-DD，跨年时回到上一个年份
        year = today.year - (value > today.isoformat()[5:])
        value = '%04d-%s' % (year, value)
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None

def in_window(day):
    return day is not None and start <= day <= today

rows = []
with open(sys.argv[1]) as log:
    for line in log:
        parts = [p.strip() for p in line.split('|')]
        if len(parts) < 5 or not parts[1].startswith('hits='):
            continue
        fields = {}
        for field in parts[5:]:
            key, _, value = field.partition('=')
            fields[key.strip()] = value.strip()
        if fields.get('status') == 'dead':
            continue
        last = parse_date(parts[3][len('last='):])
        if 'dates' in fields:
            recent_hits = sum(in_window(parse_date(d)) for d in fields['dates'].split(','))
        elif in_window(last):
            # 缺少明细时，只有首尾都在窗口内才能把累计数全部算入。
            recent_hits = 1
            if in_window(parse_date(parts[2][len('first='):])):
                try:
                    recent_hits = int(parts[1][len('hits='):])
                except ValueError:
                    pass
        else:
            continue
        if recent_hits > 0:
            rows.append((recent_hits, last or date.min, parts[4]))

if rows:
    rows.sort(key=lambda row: row[:2], reverse=True)
    print('⚠️ 最近栽过的坑（别重蹈 · 来自 violations.log，按近 14 天次数排序，近期反复犯的优先）：')
    for recent_hits, _, text in rows[:2]:
        tag = '(×%d) ' % recent_hits if recent_hits > 1 else ''
        print('   · %s%s' % (tag, text))
    print()
PYTHON
fi

# ── 关键词触发的块：只在用户这条消息命中时才注入（其余时候一个字都不占）─────────────────────────
# 为什么拆出来：每轮常驻只留「删掉它 Claude 就会犯错」的一小段（调研报告 §一.1：规则越长越被无视）；
# 其余按场景在命中时注入——这是确定性触发（UserPromptSubmit 的 stdout 进上下文），不靠 agent 自觉去翻 CLAUDE.md。
# 搬走的每一段 → 由什么触发，对照表在 docs/plan/2026-10-01-rule-reminders-slimming.md。
# 用户这条消息从哪来：官方 hooks 文档里 UserPromptSubmit 通过 stdin 的 JSON（`prompt` 字段）给；没有任何文档化的 CLAUDE_USER_PROMPT
# 环境变量——旧版只读那个环境变量，关键词块很可能从来没命中过。所以先读 stdin，环境变量只当兜底（测试里用）。
PROMPT="${CLAUDE_USER_PROMPT:-}"
if [ -z "$PROMPT" ] && [ ! -t 0 ]; then
  PROMPT="$(node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{process.stdout.write(String(JSON.parse(d).prompt||""))}catch{}})' 2>/dev/null)"
fi
hit() { echo "$PROMPT" | grep -qiE "$1"; }
# 命中次数记到本机统计文件（.claude/ 整体 gitignore）：下个复查周期（2026-12-01）用它判断哪个块的词表该再收窄。
# 写失败一律静默——统计不能影响提示本身。
HITS_LOG="$ROOT/.claude/self-check-hits.log"
hit_block() {
  hit "$2" || return 1
  { mkdir -p "$(dirname "$HITS_LOG")" && printf '%s|%s
' "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)" "$1" >> "$HITS_LOG"; } 2>/dev/null
  return 0
}

if hit_block research '产品方向|做不做|值不值得做|要不要做|立项|竞品|对标|交互|操作方式|手势|信息架构|快捷键设计|选型|技术方案|架构方案|方案对比|换.{0,4}(库|框架)|文件格式|导出格式|协议规范|OTIO|FCPXML|EDL|自己写|自写|造轮子|重新实现|通用能力|论坛|issue 里|postmortem|事故复盘|别人踩|踩过的坑|指标|量具|埋点|成功率|基线|改规则|新规则|加一条规则|规则变更|新增门岗|rules\.json'; then
  echo '调研见 docs/engineering/design-card.md ★0：记出处、做法与决定。'
fi
# 报完成 / 交付（R13 第二、三档）
if hit_block completion '做完|修好|验收|走查|交付|给你看|可以合了|完成了'; then
  echo "【报完成前 · R13】（P3 全文 docs/engineering/principles-detail.md）Agent/工具/契约改动 → 要有真实模型数字：工具写对率 + 回合成功率，实验室基线只证外观｜功能交付 → 设计卡 ★1 的 ≥2-3 条真实用户任务跑通闭环、冒出的问题全修掉｜画布/性能/导入/导出测试 → 素材必须是 NOMI_REAL_MEDIA_DIR 登记过的真素材，合成夹具证明不了任何事"
  echo ""
fi
# 派工 / 子 agent（省 token，编排手册 §20）
if hit_block dispatch-token '派工|派活|子 ?agent|任务书|并行|开 ?lane|token|额度'; then
  echo "【派工 · 省 token】派活前先数轮次：同一处第 3 轮就停，改派复盘｜不读大文件全文，先看大小和标题再按段读，读子 agent 结论不读过程｜并行不设固定条数：开写码线前跑 node scripts/line-capacity.mjs，能派 Mac2 的先派 Mac2；默认 Sonnet、不再派子 agent｜任务书写清范围 / 不碰清单 / 停点，发前跑 node scripts/check-dispatch-brief.mjs <任务书>，交货报告要短｜确定性的活用脚本｜长输出落文件、同一文件不反复读｜卡住 3 次就停下报告（编排手册 §20）"
  echo ""
fi
echo '动手查 P0/P5/RW，交付核真图和闭环；推前并 main，CI 绿才合。'
