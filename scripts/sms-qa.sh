#!/usr/bin/env bash
# 腾讯云隔离验收。只创建临时集群和回环端口，不使用现网数据库、凭据或投递服务。
set -euo pipefail
dir=$(dirname "$0")
[[ "$dir" =~ ^/tmp/ew-sms-[a-f0-9]{12}$ && ! -L "$dir" && "$1" =~ ^[1-5][0-9]{4}$ ]]
cd "$dir"
test "$(stat -c '%u:%a' .)" = 0:700
pg=/usr/lib/postgresql/18/bin
mkdir -m700 private
chown nobody private
chmod 711 .
chmod 644 qa.mjs
run_isolated() { runuser -u nobody -- env -i PATH=/usr/bin:/bin HOME="$dir/private" "$@"; }
cleanup() {
 if test -e private/db/postmaster.pid; then run_isolated "$pg/pg_ctl" -D private/db -m fast stop >&2; fi
 cd /tmp
 rm -rf -- "$dir"
}
trap cleanup EXIT
run_isolated "$pg/initdb" -D private/db --no-locale -E UTF8 -A trust >/dev/null
run_isolated "$pg/pg_ctl" -D private/db -l "$dir/private/log" -o "-c listen_addresses='' -k $dir/private" start >&2
run_isolated EVOWORK_TEST_PG="postgresql://nobody@localhost/postgres?host=$dir/private" SMS_QA_PORT="$1" /usr/bin/node qa.mjs
