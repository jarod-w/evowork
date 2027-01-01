#!/bin/bash
# On an ephemeral GitHub runner only. Model a stable application identity without
# giving CI distribution credentials or modifying Safe Storage ACLs.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${CI_RUNNER_KIND:-}" = github-hosted
umask 077
tmp=$(mktemp -d "$RUNNER_TEMP/evowork-sign.XXXXXX")
kc="$tmp/test.keychain-db"
cleanup() {
  if [ -f "$tmp/trusted" ]; then
    sudo -n security remove-trusted-cert -d "$tmp/cert.pem"
  fi
  security delete-keychain "$kc" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
ssl="$(brew --prefix openssl@3)/bin/openssl"
pass=$("$ssl" rand -hex 32)
"$ssl" req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=EvoWork CI $GITHUB_RUN_ID/" \
  -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature' \
  -addext 'extendedKeyUsage=critical,codeSigning' \
  -keyout "$tmp/sign.pem" -out "$tmp/cert.pem" 2>/dev/null
"$ssl" pkcs12 -export -legacy -inkey "$tmp/sign.pem" -in "$tmp/cert.pem" \
  -out "$tmp/test.p12" -passout "pass:$pass"
security create-keychain -p "$pass" "$kc"
security unlock-keychain -p "$pass" "$kc"
security import "$tmp/test.p12" -k "$kc" -P "$pass" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$pass" "$kc" >/dev/null
# macOS codesign needs a trusted code-signing identity. Scope this to one
# non-CA leaf, code signing only, and remove trust before the apps are run.
touch "$tmp/trusted"
sudo -n security add-trusted-cert -d -r trustRoot -p codeSign -k "$kc" "$tmp/cert.pem"
identity=$("$ssl" x509 -in "$tmp/cert.pem" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :)
security find-identity -v -p codesigning "$kc" | grep -F "$identity"
if [ "${1:-}" = probe ]; then
  echo 'int main(void){return 0;}' | clang -x c - -o "$tmp/probe"
  codesign --force --timestamp=none --keychain "$kc" --sign "$identity" "$tmp/probe"
  codesign --verify --strict "$tmp/probe"
  exit 0
fi
for tree in previous current; do
  app="$tree/installed/EvoWork.app"
  # Replace the outer ad hoc signature only. Check the nested code and ASAR.
  archive="$app/Contents/Resources/app.asar"
  shasum -a 256 "$archive" > "$tmp/archive.sha256"
  codesign --force --timestamp=none --keychain "$kc" --sign "$identity" "$app"
  codesign --verify --deep --strict "$app"
  shasum -a 256 -c "$tmp/archive.sha256"
  codesign -d -r- "$app" 2>&1 | grep '^designated =>' > "$tmp/$tree.req"
  grep -F 'com.evowork.desktop' "$tmp/$tree.req"
done
cmp "$tmp/previous.req" "$tmp/current.req"
