#!/usr/bin/env bash
# CI 里用 apt 装东西的唯一写法，要 root：bash scripts/ci-apt-install.sh <会调 apt-get 的整条命令>
# 同一条命令跑两遍。第一遍只下载、限时：没下完就换 Ubuntu 主站接着下，下过的不重下。
# 第二遍才安装，包都在本机了，不会被杀在装到一半。
# 为什么要限总时长：镜像掉到每秒几十 KB 时一直「有动静」，apt 自己的超时管不到（30 天 58 次，最长 15 分钟，看过的 10 次全在机器就近的镜像上）。
# 每次都连软件清单一起下：清单没下来时 apt 只发警告、照样算成功，光重装永远是「找不到这个包」。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt_dir=${NOMI_APT_DIR:-/etc/apt}
# 容器镜像的 docker-clean 会删掉下好的包，清掉它，不然第二遍不限时地重下一遍。文件按名字先后读，要排在它后面才清得掉。
conf="$apt_dir/apt.conf.d/zz-nomi-ci"
settings='#clear APT::Update::Post-Invoke; #clear DPkg::Post-Invoke;
Acquire::Retries "0"; Acquire::http::Timeout "10"; Acquire::https::Timeout "10"; DPkg::Lock::Timeout "300";'

for seconds in 45 60 300; do
  printf '%s\nAPT::Get::Download-Only "true";\n' "$settings" > "$conf"
  if timeout --kill-after=2s "$seconds" "$@"; then
    printf '%s\n' "$settings" > "$conf"
    exec "$@"
  fi
  # 普通日志，不发 ::warning::：注解卫生检查会把它当意外警告打红。
  echo "[ci-apt-install] ${seconds} 秒内没下完或失败，从 archive.ubuntu.com 接着下"
  find "$apt_dir" \( -name '*.list' -o -name '*.sources' -o -name apt-mirrors.txt \) -exec perl -pi -e 's{//[a-z0-9.-]+\.(archive\.ubuntu\.com)}{//$1}g' {} +
done
echo "::error::apt 连续 3 次没下完：$*"
exit 1
