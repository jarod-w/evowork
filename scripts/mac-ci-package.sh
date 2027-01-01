#!/bin/bash
# Run only on disposable GitHub-hosted runners. Do not sign with distribution keys or publish.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${CI_RUNNER_KIND:-}" = github-hosted
pnpm install --frozen-lockfile
pnpm run build
unset ELECTRON_SKIP_BINARY_DOWNLOAD
if [ "$TARGET_ARCH" = x64 ]; then
  node scripts/package.mjs --dry-run
  export CUSTOM_DMGBUILD_PATH="$PWD/scripts/dmgbuild-license.sh" EVOWORK_NODE="$(command -v node)"
  pnpm exec electron-builder --mac dmg --x64 --publish never --config build/electron-builder.yml --config.mac.identity=null
  image=(dist/release/*.dmg)
  test "${#image[@]}" = 1
  shasum -a 256 "${image[0]}"
  hdiutil verify "${image[0]}" >/dev/null
  point=$(mktemp -d)
  printf 'Y\n' | hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$point" "${image[0]}"
  trap 'hdiutil detach "$point"' EXIT
  ditto "$point/EvoWork.app" installed/EvoWork.app
else
  # Native arm64 Electron and Keychain. Only the separate x64 kernel uses Rosetta.
  # This target tests credential and text history only, not native Office or video.
  arch -x86_64 /usr/bin/true
  node --input-type=module -e "import {kernelProvenanceProblem} from './scripts/kernel-provenance.mjs'; const problem=kernelProvenanceProblem('build/kernel/mac-x64/codex-app-server',process.cwd()); if(problem)throw Error(problem)"
  sed -e 's|from: build/kernel/.*|from: build/kernel/mac-x64|' \
      -e '/^  - from: build\/office\//{N;d;}' -e '/^  - from: build\/ffmpeg\//{N;d;}' \
      build/electron-builder.yml > build/keychain.yml
  pnpm exec electron-builder --mac dir --arm64 --publish never --config build/keychain.yml --config.mac.identity=null
  ditto dist/release/mac-arm64/EvoWork.app installed/EvoWork.app
fi
app=installed/EvoWork.app
codesign --verify --deep --strict "$app"
file "$app/Contents/MacOS/EvoWork"
plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = com.evowork.desktop
