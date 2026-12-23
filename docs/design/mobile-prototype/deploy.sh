#!/usr/bin/env bash
# 打包并上传到演示服务器。目标目录在 Apache 的 IP 站点根下，重写规则会跳过真实目录，不需要改服务器配置。
set -euo pipefail
cd "$(dirname "$0")"

HOST="${DEPLOY_HOST:-root@115.190.115.161}"
DIR="${DEPLOY_DIR:-/opt/evowork/site/mobile-prototype}"
URL="${DEPLOY_URL:-http://115.190.115.161/mobile-prototype/}"

node build.mjs
ssh -o BatchMode=yes "$HOST" "mkdir -p '$DIR'"
scp -o BatchMode=yes dist/index.html dist/app.js "$HOST:$DIR/"
ssh -o BatchMode=yes "$HOST" "chmod 755 '$DIR' && chmod 644 '$DIR'/*"
curl -fsS -o /dev/null "$URL"
echo "已部署：$URL"
