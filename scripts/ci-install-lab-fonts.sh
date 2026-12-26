#!/usr/bin/env bash
# Run as root so timeout owns apt's process group. Two attempts including TERM→KILL fit in 120s.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
install_fonts() {
  timeout --kill-after=5s 50s apt-get -o Acquire::Retries=0 -o DPkg::Lock::Timeout=10 \
    -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 \
    install -y --no-install-recommends "fonts-inter${1:+=$1}" "fonts-noto-cjk${2:+=$2}"
}
install_fonts "$@" || {
  echo "[ci-install-lab-fonts] Font installation failed ($?), retrying once" >&2
  install_fonts "$@"
}
