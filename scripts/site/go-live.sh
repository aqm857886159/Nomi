#!/bin/bash
# 官网只从这里上线：pnpm run site:go（加 -- 只试：点完预览就停，线上不动）
# 传到预览地址 → 像用户一样全点一遍 → 全过才换到线上 → 等各处都铺好 → 线上再点一遍，不对就退回上一版。有一处打不开就上不去。
set -o pipefail; [ "$1" = -- ] && shift; T=$(cd "$(dirname "$0")/../.." && pwd) || exit 1; W="npx --yes wrangler@4"; L=$(mktemp -d); cd "$T" || exit 1
[ -z "$(git status --porcelain)" ] || { echo "✖ 有没提交的改动，先提交"; exit 1; }
{ node scripts/build-marketing-site.mjs --check && pnpm run check:site; } > "$L/查" 2>&1 || { echo "✖ 查站没过"; grep -E '✖|FAIL|Error' "$L/查" | head -8; exit 1; }
# 下载计数的存储没开通前先不带它（计数失败时也要能下载，修好后再带上）
C=wrangler.go.json; trap 'rm -f "$T/$C"' EXIT
python3 -I -c "import json;d=json.load(open('wrangler.json'));d.pop('durable_objects',None);d.pop('migrations',None);d['preview_urls']=True;json.dump(d,open('$C','w'))"
WRANGLER_OUTPUT_FILE_PATH="$L/传.json" $W versions upload --name nomi --config $C > "$L/传" 2>&1 || { echo "✖ 没传上去"; tail -6 "$L/传"; exit 1; }
read -r V P < <(python3 -I -c "
import json
for l in open('$L/传.json'):
    d=json.loads(l)
    if d.get('type')=='version-upload': print(d['version_id'], d.get('preview_url') or '')")
[ -n "$P" ] || { echo "✖ 没拿到预览地址，不上线（版本 $V）"; exit 1; }
echo "预览 $P"; for i in $(seq 20); do curl -sf -o /dev/null --max-time 10 "$P/" && break; sleep 3; done
node scripts/site/click-site.mjs "$P" || { echo "✖ 预览里就有打不开的，没换到线上"; exit 1; }
[ "$1" = 只试 ] && { echo "只试：预览全过，线上没动"; exit 0; }
OLD=$($W deployments status --name nomi --config $C 2>/dev/null | grep -oE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' | head -1)
$W versions deploy "$V@100%" --name nomi --config $C -y > "$L/换" 2>&1 || { echo "✖ 没换成，线上还是旧的"; tail -5 "$L/换"; exit 1; }
(cd marketing && find . -name '*.html' ! -name 404.html) | node scripts/site/settled.mjs || echo "五分钟了还没铺齐，照样点一遍，由它定"
node scripts/site/click-site.mjs || { echo "✖ 线上不对，退回 $OLD"; $W rollback "$OLD" --name nomi --config $C --message "线上点不通，退回" 2>&1 | tail -2; exit 1; }
echo "✅ 已上线 $V（上一版 $OLD）"; node scripts/site/indexnow-notify.mjs --send 2>&1 | tail -1
