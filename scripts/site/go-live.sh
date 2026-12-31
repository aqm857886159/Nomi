#!/bin/bash
# 官网只从这里上线：pnpm run site:go（加 -- 只试：点完预览就停，线上不动）
# 传到预览地址 → 像用户一样全点一遍 → 全过才换到线上 → 等各处都铺好 → 线上再点一遍，不对就退回上一版。有一处打不开就上不去。
set -o pipefail
fail() { echo "✖ $*" >&2; exit 1; }
if [ "$#" -gt 0 ]; then
  [ "$1" = -- ] && shift
  [ "$#" = 1 ] && [ "$1" = 只试 ] || fail "只接受无参数上线或 -- 只试"
fi
cd "$(dirname "$0")/../.." || exit 1
L=$(mktemp -d) || exit 1
# Node 默认不读系统的代理设置，要走代理才连得上预览地址的电脑会停在「预览没通过」。没设代理时这句不起作用。
export NODE_USE_ENV_PROXY=1
clean() { state=$(git status --porcelain) && [ -z "$state" ] || fail "无法确认工作区干净，先检查本地改动"; }
clean
git merge-base --is-ancestor HEAD origin/main || echo "提醒：这一版还不在主线上。它上线以后，谁再从主线发，会把它盖掉"
# check:site 先生成文档、页面和站点地图再核对，并且不改写入库素材。独立演示在这里补打包。
{ pnpm run check:site &&
  pnpm run build:site-demo && node scripts/check-site-live-demos.mjs --built; } > "$L/查" 2>&1 ||
  fail "查站没过，详见 $L/查"
clean

# 只对尚未启用下载计数的站点走现有预览路径，不移除未来增设的绑定或迁移。
C=$(python3 -I -c '
import json, tempfile
d=json.load(open("wrangler.json"))
if d["name"]!="nomi" or d.pop("durable_objects")!={"bindings":[{"name":"DOWNLOAD_COUNTER","class_name":"DownloadCounter"}]} or d.pop("migrations")!=[{"tag":"v1-download-counter","new_sqlite_classes":["DownloadCounter"]}]:
    raise SystemExit("计数器配置变化，先核对预览和迁移方式")
d["preview_urls"]=True
d.setdefault("triggers",{}).setdefault("crons",[])
with tempfile.NamedTemporaryFile(mode="w", dir=".", suffix=".json", delete=False) as f:
    json.dump(d,f)
    print(f.name)
') || fail "无法生成预览配置"
T="${C%.json}.crons.json"
trap 'rm -f "$C" "$T"' EXIT
worker() { npx --yes wrangler@4 "$@" --name nomi --config "$C"; }
# 定时不跟着版本切换走，得单独设。读和写都用上面那份配置，只换里面的定时。
triggers() {
  python3 -I -c '
import json, sys
d=json.load(open(sys.argv[1])); d["triggers"]["crons"]=json.loads(sys.argv[3])
json.dump(d,open(sys.argv[2],"w"))
' "$C" "$T" "$1" && C="$T" FORCE_COLOR=0 worker triggers deploy "${@:2}"
}
# 只读：线上的定时、workers.dev 和预览地址，和这份配置有没有差别。
crons_are() { triggers "$1" --dry-run --show-diff > "$L/定时" 2>&1 && grep -q '^No changes detected' "$L/定时"; }
# 线上现在的定时：拿「一条都没有」去比，被减掉的就是现有的。读出来再比一次，对得上才算数。
crons_now() {
  local now='[]'
  crons_are "$now" || { now=$(python3 -I -c 'import json, re, sys; print(json.dumps(re.findall(r"^-\s+\"([^\"]+)\"", sys.stdin.read(), re.M)))' < "$L/定时") && crons_are "$now"; } && echo "$now"
}
set_crons() { triggers "$1" > "$L/设定时" 2>&1 && crons_are "$1"; }
# 只读结构化回执。不把部署留言、分流第一项或部署 ID 当作可退的版本。
receipt() {
  python3 -I -c '
import json, re, sys, uuid
kind=sys.argv[1]
def check(ok):
    if not ok: raise SystemExit("无法确认 Wrangler 回执 "+kind)
def version(v):
    check(str(uuid.UUID(v))==v)
    return v
if kind=="status":
    d=json.load(sys.stdin)
    v,=d["versions"]
    check(v["percentage"]==100 and re.fullmatch("[a-zA-Z0-9_-]+",d["id"]))
    print(d["id"],version(v["version_id"]))
elif kind=="bindings":
    d=json.load(sys.stdin)
    check(d["id"]==sys.argv[2] and not any(b.get("name")=="DOWNLOAD_COUNTER" or b["type"]=="durable_object_namespace" for b in d["resources"]["bindings"]))
else:
    d,=(r for r in map(json.loads,sys.stdin) if r.get("type")=="version-"+kind)
    check(d["worker_name"]=="nomi" and d["version"]==1)
    if kind=="upload":
        v=version(d["version_id"])
        check(re.fullmatch("https://"+v[:8]+r"-nomi\.[a-z0-9-]+\.workers\.dev",d.get("preview_url") or ""))
        print(v,d["preview_url"])
    else:
        check(re.fullmatch("[a-zA-Z0-9_-]+",d["deployment_id"]))
        print(d["deployment_id"])
' "$@"
}
current() { worker deployments status --json | receipt status; }
crons=$(python3 -I -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))["triggers"]["crons"]))' "$C") &&
  crons_before=$(crons_now) || fail "线上的定时读不出来，或者 workers.dev、预览地址和配置不一样，未上线，详见 $L/定时"
echo "定时：线上现在 $crons_before，这一版 $crons"
if [ "$#" = 0 ]; then
  before=$(current) || fail "旧版不是可确认的单版本全量部署，未上线"
  read -r previous OLD <<< "$before"
  worker versions view "$OLD" --json | receipt bindings "$OLD" || fail "无法确认当前未启用下载计数，未上线"
fi
WRANGLER_OUTPUT_FILE_PATH="$L/传.json" worker versions upload > "$L/传" 2>&1 || fail "上传失败，详见 $L/传"
upload=$(receipt upload < "$L/传.json") || fail "预览地址和版本无法对应，未切换"
read -r V P <<< "$upload"
echo "预览 $P"
for ((i=0; i<20; i++)); do
  code=$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' "$P/") && [ "$code" = 200 ] && break
  sleep 3
done
[ "$i" -lt 20 ] && node scripts/site/click-site.mjs "$P" || fail "预览没通过，未切换"
[ "$#" = 0 ] || { echo "只试：预览全过，未切换线上流量"; exit 0; }
active=$(current) && [ "$active" = "$before" ] || fail "预览期间部署已变或无法确认，未切换"
echo "拟从 $OLD 换到 $V，回执目录 $L"
WRANGLER_OUTPUT_FILE_PATH="$L/换.json" worker versions deploy "$V@100%" -y > "$L/换" 2>&1 ||
  fail "切换结果未确认，先查线上部署再操作"
D=$(receipt deploy < "$L/换.json") || fail "部署回执不明，先查线上部署再操作"
ours() { active=$(current) && [ "$active" = "$D $V" ] || fail "线上已变或归属不明，不自动覆盖，先查部署"; }
ours
settled=1
(cd marketing && find . -name '*.html' ! -name 404.html) | node scripts/site/settled.mjs || settled=0
if ! node scripts/site/click-site.mjs; then
  ours
  worker rollback "$OLD" --message "线上点不通，退回" &&
    active=$(current) && read -r restored version <<< "$active" &&
    [ "$version" = "$OLD" ] && [ "$restored" != "$previous" ] && [ "$restored" != "$D" ] ||
    fail "线上检查失败，回退未确认，立即核查当前部署"
  fail "线上检查失败，已核对回退至 $OLD 的全量部署，边缘传播仍需确认"
fi
ours
# 线上点通了才动定时，所以上面退回旧版的时候，定时还是发布前的样子。
if ! set_crons "$crons"; then
  set_crons "$crons_before" && fail "已上线 $V，线上点击通过，但定时没设成，已恢复成发布前的 $crons_before。未通知，详见 $L/设定时"
  fail "已上线 $V，线上点击通过，但定时没设成，也没能确认恢复，立即核查定时"
fi
echo "定时已设好，读回来是 $crons"
[ "$settled" = 1 ] || fail "已提交切换，线上点击通过，但传播未确认。未回退、未通知"
echo "✅ 已上线 $V（上一版 $OLD）"
node scripts/site/indexnow-notify.mjs --send 2>&1 | tail -1 || fail "已上线，只有 IndexNow 通知失败，勿重复上线"
