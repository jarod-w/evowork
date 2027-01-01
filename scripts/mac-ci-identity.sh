#!/bin/bash
# Only disposable hosted macOS runners. No distribution credentials, no changes
# to login keychain items, no saved private keys, no uploading test-signed apps.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${CI_RUNNER_KIND:-}" = github-hosted
umask 077
tmp=$(mktemp -d "$RUNNER_TEMP/evowork-sign.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
ssl="$(brew --prefix openssl@3)/bin/openssl"
# Use a one-day non-CA leaf limited to code signing. Only its public certificate
# lives in the disposable runner for the duration of this job.
"$ssl" req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=EvoWork CI $GITHUB_RUN_ID ${1:-app}/" \
  -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature' \
  -addext 'extendedKeyUsage=critical,codeSigning' \
  -keyout "$tmp/sign.pem" -out "$tmp/cert.pem" 2>/dev/null
case "$(uname -m)" in
  arm64) arch=aarch64; sha=d1a532150adaf90048260d76359261aa716abafc45c53c5dc18845029184334a ;;
  x86_64) arch=x86_64; sha=14ef11bedd51a8d95eafd767939ae96d5900e5a61511bef75bb21db6e7c74140 ;;
  *) exit 1 ;;
esac
tool="apple-codesign-0.29.0-$arch-apple-darwin"
curl -fsSL --retry 3 "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/$tool.tar.gz" -o "$tmp/tool.tgz"
echo "$sha  $tmp/tool.tgz" | shasum -a 256 -c -
tar -C "$tmp" -xzf "$tmp/tool.tgz" "$tool/rcodesign"
sign_test_copy() {
  "$tmp/$tool/rcodesign" sign --config-file /dev/null --timestamp-url none --shallow \
    --pem-file "$tmp/sign.pem" --pem-file "$tmp/cert.pem" "$1"
  codesign --verify --deep --strict "$1"
}
# The VM and its certificate store are discarded by GitHub after this job.
sudo -n security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$tmp/cert.pem"
if [ "${1:-}" = probe ]; then
  echo 'int main(void){return 0;}' | clang -x c - -o "$tmp/probe"
  sign_test_copy "$tmp/probe"
  exit 0
fi
for tree in previous current; do
  app="$tree/installed/EvoWork.app"
  archive="$app/Contents/Resources/app.asar"
  shasum -a 256 "$archive" > "$tmp/archive.sha256"
  sign_test_copy "$app"
  shasum -a 256 -c "$tmp/archive.sha256"
  codesign -d -r- "$app" 2>&1 | grep '^designated =>' > "$tmp/$tree.req"
  grep -F 'com.evowork.desktop' "$tmp/$tree.req"
done
cmp "$tmp/previous.req" "$tmp/current.req"
