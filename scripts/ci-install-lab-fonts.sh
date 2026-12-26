#!/usr/bin/env bash
# Run as root so timeout owns apt's process group. Two attempts including TERM→KILL fit in 120s.
# 每一次都连软件清单一起重下：清单没下来时 apt 默认只发警告、照样算成功，光重装永远是「找不到这个包」。
# 第二次换官方主站，不在同一台连不上的镜像上再等一遍。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
install_fonts() {
  timeout --kill-after=2s 25s apt-get -qq -o Acquire::Retries=0 \
    -o Acquire::http::Timeout=10 -o Acquire::https::Timeout=10 update &&
  timeout --kill-after=2s 30s apt-get -o Acquire::Retries=0 -o DPkg::Lock::Timeout=10 \
    -o Acquire::http::Timeout=10 -o Acquire::https::Timeout=10 \
    install -y --no-install-recommends "fonts-inter${1:+=$1}" "fonts-noto-cjk${2:+=$2}"
}
install_fonts "$@" || {
  echo "[ci-install-lab-fonts] Font installation failed ($?), retrying once from archive.ubuntu.com" >&2
  find /etc/apt -name '*.list' -o -name '*.sources' | xargs perl -pi -e 's/azure\.(archive\.ubuntu\.com)/$1/g'
  install_fonts "$@"
}
