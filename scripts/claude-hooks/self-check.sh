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

# 设计卡：碰花钱 / 长跑 / 可打断 / 新界面（原【设计流程】+【画新面】两块合成一块；词表收窄，只留这四类的信号词）
if hit_block design-card '付费|扣费|花钱|确认.*生成|批量生成|长跑|队列|取消|中断|断网|新页面|新面板|新界面|画新|新增.*(面板|页面|界面|区域)|从零.*(设计|做)|出个样|样张|mockup'; then
  echo "【设计卡】碰花钱 / 长跑 / 可打断 / 新界面 → 动手前先写设计卡 docs/engineering/design-card.md（四类 9 格全填，其他改动只填 ★1/2/3/4/9），写进任务书或 docs/plan，PR 正文 ## 设计卡 放链接；四类合并前还要另一条线独立验收（## 独立验收，验收线编号不能与实现线相同）｜可见 UI 按 P5/R8 先看真界面与 docs/design/nomi-design-system.md（加/挪控件看 §1.5），在 Claude Design 画布出高保真稿，核对后交用户拍板，落 docs/design/boards/ 下的 .board.json 清单，再用生产组件和真实宿主数据复刻。手写 HTML/widget 只作 exploration；逐态核对，跑 check:board-parity 和 check:mockup-contracts（docs/engineering/design-pipeline.md）"
  echo ""
fi
# 接入模型（R5.1）：官方能力默认全接。词表只留「在接模型」的信号，避免每轮都响。
if hit_block model-integration '接入模型|接模型|新模型|模型档案|模型能力|archetype|供应商模型'; then
  echo "【接入模型 · R5.1】先按官方现役文档把能力列全。默认全部暴露并能用：改控件、节点、请求映射、花费预估、预览和测试去适应模型。对齐最近已接入型号、不新开机制、不新增参数、节点一次一张、默认值够用，都不是砍能力的理由。没在本次交付的写进能力矩阵（官方能力、出处、Nomi 落点、状态），未交付要有具体原因和后续；付费封印只排期，不砍范围。正本 docs/engineering/rules.json 的 R5.1，细节 docs/engineering-rules.md。"
  echo ""
fi
# 碰框架 / 三方库 / SDK（R5.1 / R5.4）：词表收窄，只留依赖与供应商接口的信号词；登记目录直接从 framework-boundaries.json 派生（单源）
FB_SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FB_FILE="$ROOT/docs/engineering/framework-boundaries.json"
[ -f "$FB_FILE" ] || FB_FILE="$FB_SCRIPT_ROOT/docs/engineering/framework-boundaries.json"
FB_PRIOR_ART_INFO=""
if [ -f "$FB_FILE" ]; then
  FB_PRIOR_ART_INFO="$(node -e '
    const fs = require("fs");
    try {
      const fb = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const raw = new Set();
      for (const fw of fb.frameworks || []) {
        for (const c of fw.capabilities || []) for (const s of c.scope || []) raw.add(String(s).replace(/\/+$/, ""));
        for (const s of fw.surface?.scope || []) raw.add(String(s).replace(/\/+$/, ""));
      }
      const scopes = [...raw].filter(Boolean).sort();
      const top = scopes.filter((s) => !scopes.some((p) => p !== s && s.startsWith(p + "/")));
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      process.stdout.write(top.map(esc).join("|") + "\t" + top.map((s) => s + "/").join("、"));
    } catch {}
  ' "$FB_FILE" 2>/dev/null)"
fi
FB_SCOPE_RX="${FB_PRIOR_ART_INFO%%$'\t'*}"
FB_SCOPE_LABEL="${FB_PRIOR_ART_INFO#*$'\t'}"
PRIOR_ART_RX='package\.json|SDK|框架|三方库|第三方|依赖升级|MCP|供应商 ?API|@xyflow|pi-coding-agent|pi-agent-core|mcpProtocol|核心依赖'
if [ -n "$FB_SCOPE_RX" ]; then
  PRIOR_ART_RX="$PRIOR_ART_RX|$FB_SCOPE_RX"
fi
PRIOR_ART_SCOPES="${FB_SCOPE_LABEL:-docs/engineering/framework-boundaries.json 登记目录}"
if hit_block prior-art "$PRIOR_ART_RX"; then
  echo "【先查别人 · R5】结论默认是接入（P0），凭记忆判断 = 没查｜碰三方库的 API → Context7 查官方文档(R5.1)｜碰已登记核心依赖区（${PRIOR_ART_SCOPES}；真源 docs/engineering/framework-boundaries.json）写包装前必先查三项：(a) 已装 vs 最新上游 npm 版本与 changelog；(b) 官方文档 + 2–3 个同类世界一流产品；(c) 升级或框架原生 API 能否先删掉既有自写代码｜碰框架/SDK/运行时或它没用过的层 → 四列表「它提供/我们用了/我们另写了/我们拆散了」＋参考实现逐层对照（一致·有意不同[理由须是领域约束]·没想到）(R5.4)｜外部也读写的格式/协议先找规范、写偏差与理由（建议档）"
  echo ""
fi
# 调研时刻（R5 扩到交互 / 坑 / 指标，2026-10-19）：每个生命周期时刻一行，命中才出；都提醒「查 ≥3 个先例、记对决定的影响」。
# 词表刻意收窄（泛词如「设计 / 格式 / 坑」不进），免得每轮都响；落点是设计卡 ★0，不是事后补文档。
PRIOR_TAIL="查 ≥3 个先例，每条记「出处·它怎么做·对哪个决定的影响(改了/确认了)」，写进设计卡 ★0"
if hit_block research-direction '产品方向|做不做|值不值得做|要不要做|立项|竞品|对标'; then
  echo "【调研 · 产品方向】别人怎么解决这件事、用户现在怎么凑合？${PRIOR_TAIL}"
fi
if hit_block research-interaction '交互|操作方式|手势|信息架构|快捷键设计'; then
  echo "【调研 · 交互】同类产品的做法与别人踩的坑先看再画，探索图旁放调研摘要｜${PRIOR_TAIL}"
fi
if hit_block research-tech '选型|技术方案|架构方案|方案对比|换.{0,4}(库|框架)'; then
  echo "【调研 · 技术选型】近邻开源的真实代码 + 官方文档(Context7)，坏先例也写｜${PRIOR_TAIL}"
fi
if hit_block research-format '文件格式|导出格式|协议规范|OTIO|FCPXML|EDL'; then
  echo "【调研 · 外部格式】先找规范，写我们的偏差与理由｜${PRIOR_TAIL}"
fi
if hit_block research-generic '自己写|自写|造轮子|重新实现|通用能力'; then
  echo "【调研 · 通用能力】不是我们独有的 → 先找现成的(P0)；自写要登记，理由只认领域约束｜${PRIOR_TAIL}"
fi
if hit_block research-pitfalls '论坛|issue 里|postmortem|事故复盘|别人踩|踩过的坑'; then
  echo "【调研 · 别人踩的坑】读论坛 / issue / 事故复盘里真实的失败，不只读宣传页｜${PRIOR_TAIL}"
fi
if hit_block research-metrics '指标|量具|埋点|成功率|基线'; then
  echo "【调研 · 指标】每个指标点名量具(evals/<功能>/ · perf 场景 id · 走查脚本 · 使用遥测事件)，没有就写「未验证：缺量具」；按 目标→信号→指标 写，用比例不用计数｜别人怎么量同类东西(HEART / GSM)先看"
fi
if hit_block research-rules '改规则|新规则|加一条规则|规则变更|新增门岗|rules\.json'; then
  echo "【调研 · 规则本身】别人的流程模板(RFC / KEP / GOV.UK / 事故复盘)怎么管这件事？${PRIOR_TAIL}；存在性门岗会被事后补文档刷过，优先把调研放在做决定的地方"
fi
# 报完成 / 交付（R13 第二、三档）
if hit_block completion '做完|修好|验收|走查|交付|给你看|可以合了|完成了'; then
  echo "【报完成前 · R13】（P3 全文 docs/engineering/principles-detail.md）Agent/工具/契约改动 → 要有真实模型数字：工具写对率 + 回合成功率，实验室基线只证外观｜功能交付 → 设计卡 ★1 的 ≥2-3 条真实用户任务跑通闭环、冒出的问题全修掉｜画布/性能/导入/导出测试 → 素材必须是 NOMI_REAL_MEDIA_DIR 登记过的真素材，合成夹具证明不了任何事"
  echo ""
fi
# 修 bug（P2 全文在 docs/engineering/principles-detail.md）
if hit_block root-cause 'bug|回归|根因|修复|崩|卡死|报错'; then
  echo "【修根因 · P2】三层照 CLAUDE.md P2 交；动代码前走 .agents/skills/root-cause-remediation，先答四问：①身份 这段代码是不是在入口之后，靠解析、按类型或名字分支、列清单、自己再算一遍，去找回本该带着的信息？②状态 到点以后事情归谁跟、谁负责结束？「不知道」和没核过、过期的知道，有没有被当成失败、没发生或还对？③目的 目标那句是谁、在改之前写的？什么都不做、全部拦下时，目标测试红不红？④挡 代价落在谁身上？「不做」是不是目的的一部分？不是的话在弥补哪一条？同一处近 14 天第 3 个 fix → 先方向检查(RW)。全文 docs/engineering/rules.md#p2"
  echo ""
fi
# 方向检查（RW）：用户消息出现「第 N 轮 / 再修 / 又坏了 / 还是不对」这类反复修的信号
if hit_block direction-check '第 ?([3-9]|[三四五六七八九十]|[0-9]{2,}) ?轮|再修|又坏了|又坏|还是不对|还是有问题|修了又|反复修|越修越'; then
  echo "【方向检查 · RW】反复修的信号：先 node scripts/fix-churn.mjs <路径> 看是不是热点；命中或已是第 3 轮 → 先写特征测试钉住现状，再按 docs/engineering/direction-check-template.md 做类根因复盘（归类表、为什么一直冒、三条路对比），复盘由没参与过这几轮的线先写。用户看得到的坏结果（主按钮被换成别的动作、能力被收掉、走查只改点击才绿）同一次修进产品，不停下只改测试；只有沿原方向再加特例才交用户拍板｜fix 提交碰热点要带 Direction-Check: <复盘文档路径>（git commit-msg 会校验）"
  echo ""
fi
# 派工 / 子 agent（省 token，编排手册 §20）
if hit_block dispatch-token '派工|派活|子 ?agent|任务书|并行|开 ?lane|token|额度'; then
  echo "【派工 · 省 token】派活前先数轮次：同一处第 3 轮就停，改派复盘｜不读大文件全文，先看大小和标题再按段读，读子 agent 结论不读过程｜子 agent 同时最多 3 个（含续跑）、默认 Sonnet、不再派子 agent｜任务书写清范围 / 不碰清单 / 停点，发前跑 node scripts/check-dispatch-brief.mjs <任务书>，交货报告要短｜确定性的活用脚本｜长输出落文件、同一文件不反复读｜卡住 3 次就停下报告（编排手册 §20）"
  echo ""
fi
# 命令 / 门岗（全表在 docs/engineering/commands.md）
if hit_block commands 'gates|check:|门岗|命令|pnpm run'; then
  echo "【命令全表】CLAUDE.md 只留 gates 一行（本机完整自检）；各门岗、冒烟、数门、合并前检查命令的全表在 docs/engineering/commands.md；推送前快检与 CI 怎么分工见 docs/engineering/delivery-and-review.md｜门岗红了先读它红在哪条判据，不许抬基线或预算挤 PR(R17)"
  echo "【文件体积门岗】格式化后的代码行计数，空行和纯注释行不算；650 黄牌点名按职责拆，800 红牌拦；已超线文件冻结只减不增，压行或删注释不算。"
  echo ""
fi
# 交付 / 合并 / 交工评审
if hit_block delivery '合并|merge|收据|verify-merged|preflight|开 ?PR|交工|推送'; then
  echo "【交付 · R11/R22】开任务先 pnpm run delivery:preflight｜合并规矩（只由协调会话做；其他会话开 PR 后把号发给它，不自己合）：CI 绿 + 扫描干净就合，最多 3 个在等收据，任何一个收据红了立刻停、交人定修还是回滚｜细则 docs/engineering/delivery-and-review.md"
  echo ""
fi

cat <<'EOF'
【动手前 · 到这三刻必停（详解 CLAUDE.md）】
① 动手前按序想清楚(P5)：要做成什么 → 谁做得最好 → 约束和会被连带的另一面 → 方案 → 先做一个样 → 再铺开｜不是我们独有的先找现成的接入(P0)｜碰花钱/长跑/可打断/新界面先写设计卡 design-card
② 报完成前：全绿≠完成(P3)。截图要自己亲眼 Read 过、来自用户将跑的那个构建；没闭环别说「做完」(R13)
③ push 前：先并最新 origin/main；git 钩子自动跑快检，完整门岗以 CI 为准，CI 不绿不合并(R11/R22)
贯穿：修根因不修症状(P2)｜加新必删旧(P1)｜同一处第 3 次修 → 先做类根因复盘(RW)
EOF
