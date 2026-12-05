#!/bin/bash
# electron-builder 把本文件当作 dmgbuild（CUSTOM_DMGBUILD_PATH）。
# 打包脚本把 EVOWORK_NODE 设成正在跑的 node，避免构建机的 PATH 里没有 node。
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
node_bin=${EVOWORK_NODE:-node}
exec "$node_bin" "$here/dmgbuild-license.mjs" "$@"
