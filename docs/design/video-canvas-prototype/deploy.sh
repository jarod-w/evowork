#!/usr/bin/env bash
# 上传视频分镜画布原型到演示服务器。目标目录在 Apache 的 IP 站点根下，重写规则会跳过真实目录，不需要改服务器配置。
set -euo pipefail
cd "$(dirname "$0")"

HOST="${DEPLOY_HOST:-root@115.190.115.161}"
DIR="${DEPLOY_DIR:-/opt/evowork/site/video-canvas-prototype}"
URL="${DEPLOY_URL:-http://115.190.115.161/video-canvas-prototype/}"

ssh -o BatchMode=yes "$HOST" "mkdir -p '$DIR'"
scp -o BatchMode=yes index.html option-a.html option-b.html "$HOST:$DIR/"
ssh -o BatchMode=yes "$HOST" "chmod 755 '$DIR' && chmod 644 '$DIR'/*.html"
curl -fsS -o /dev/null "$URL"
curl -fsS -o /dev/null "${URL}option-a.html"
curl -fsS -o /dev/null "${URL}option-b.html"
echo "已部署："
echo "  · 独立画布：${URL}"
echo "  · 方案 A（右侧结果 Tab）：${URL}option-a.html"
echo "  · 方案 B（侧栏独立工作室）：${URL}option-b.html"
