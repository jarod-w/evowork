#!/bin/bash
# Hosted VM only. Provision two test clients in an empty, temporary data
# keychain. No login items, no wildcard grants and no distribution credentials.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${CI_RUNNER_KIND:-}" = github-hosted
umask 077
tmp=$(mktemp -d "$RUNNER_TEMP/evowork-keys.XXXXXX")
kc="$tmp/disposable.keychain-db"
pass=$(openssl rand -hex 32)
old="$PWD/previous/installed/EvoWork.app"
new="$PWD/current/installed/EvoWork.app"
hash_app() {
  codesign --verify --deep --strict "$1"
  codesign -dv --verbose=4 "$1" 2>&1 | sed -n 's/^CDHash=//p'
}
a=$(hash_app "$old")
b=$(hash_app "$new")
[[ "$a" =~ ^[a-f0-9]{40}$ && "$b" =~ ^[a-f0-9]{40}$ && "$a" != "$b" ]]
echo "Verified distinct installed app identities $a $b"
create_test_keychain() {
  security create-keychain -p "$pass" "$1"
  security set-keychain-settings -lut 7200 "$1"
  security unlock-keychain -p "$pass" "$1"
  security list-keychains -d user -s "$1"
  security default-keychain -d user -s "$1"
  security default-keychain -d user | grep -F "$1"
}
# Discover Electron's exact service in a separate brand-new keychain.
# Read attribute metadata only, never the password or ciphertext.
probe="$tmp/probe.keychain-db"
create_test_keychain "$probe"
node current/apps/desktop/test/mac-installed.mjs probe "$old"
metadata=$(security dump-keychain "$probe")
service=$(printf '%s\n' "$metadata" | sed -n 's/^ *"svce"<blob>="\(.*\)"$/\1/p')
account=$(printf '%s\n' "$metadata" | sed -n 's/^ *"acct"<blob>="\(.*\)"$/\1/p')
printf "%s\n" "$metadata" | grep -E "svce|acct|class:" || true
test -n "$account"
test "$service" = "$account Safe Storage"
echo "Discovered test service: $service"
create_test_keychain "$kc"
echo "MAC_TEST_KEYCHAIN=$kc" >> "$GITHUB_ENV"
# These permissions are only for this newly provisioned synthetic fixture.
security add-generic-password -s "$service" -a "$account" -w "$(openssl rand -base64 16)" \
    -T "$old/Contents/MacOS/EvoWork" -T "$new/Contents/MacOS/EvoWork" "$kc"
security set-generic-password-partition-list -s "$service" -a "$account" \
    -S "cdhash:$a,cdhash:$b" -k "$pass" "$kc" >/dev/null
security find-generic-password -s "$service" -a "$account" "$kc" >/dev/null
