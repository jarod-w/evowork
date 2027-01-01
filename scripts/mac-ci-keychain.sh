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
security create-keychain -p "$pass" "$kc"
security set-keychain-settings -lut 7200 "$kc"
security unlock-keychain -p "$pass" "$kc"
# Each ad hoc build has its own CDHash. Grant only these two binaries access
# to newly generated test wrapping keys. The app itself writes the provider
# secret later. Electron may derive its name from the bundle or package name.
for name in 'EvoWork' '@evowork/desktop'; do
  service="$name Safe Storage"
  security add-generic-password -s "$service" -a "$name" -w "$(openssl rand -base64 16)" \
    -T "$old/Contents/MacOS/EvoWork" -T "$new/Contents/MacOS/EvoWork" "$kc"
  security set-generic-password-partition-list -s "$service" -a "$name" \
    -S "cdhash:$a,cdhash:$b" -k "$pass" "$kc" >/dev/null
  security find-generic-password -s "$service" -a "$name" "$kc" >/dev/null
done
security list-keychains -d user -s "$kc"
security default-keychain -d user -s "$kc"
security default-keychain -d user | grep -F "$kc"
# The VM, including the isolated keychain, is discarded after this job.
