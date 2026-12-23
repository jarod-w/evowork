# EvoWork 手机端（`apps/mobile` · iOS & Android）

设计基线：[28-mobile.md](../../docs/design/28-mobile.md)（v0.2，M-Q1–M-Q10 已确认，总纲 D13 / §10.1.13）。

## 目录与当前进度（M0 脚手架）

- `src/client/mobile-client.ts`：手机端核心 E2EE 客户端，**仅依赖 `@evowork/mobile-protocol/client`**（零 `node:*`、零 `Buffer`，Hermes 安全），已完成配对、任务列表/发起（强制 `ask`）、远程审批接收与幂等回复、本地表单校验。
- `src/native/contracts.ts`：iOS / Android 原生能力抽象（扫单找边、受限相册、Keychain/Keystore、系统语音听写、临时文件清理）。
- `app.json`：Expo Prebuild 双端配置（iOS 16+ 相机/麦克风/听写权限说明；Android API 29+ 关闭 `allowBackup`、禁止全量相册与定位权限、声明 `offline_non_gms` 扫单策略）。
- `metro.config.mjs`：monorepo Metro 扩展配置，启用 `unstable_enablePackageExports` 解析 `@evowork/mobile-protocol/client`。

## 接入 React Native / Expo Prebuild 真机构建步骤

为保持主仓库离线 `pnpm run check` 不被原生工具链阻塞，Expo / React Native 依赖在具备 Xcode 与 Android SDK 的开发机上按需安装：

1. 在 `pnpm-workspace.yaml` 视需要放行 RN 原生脚本依赖（或以独立 lockfile 安装 `expo`、`react-native`、`expo-secure-store`、`expo-camera`、`expo-image-picker`、`react-native-quick-crypto`）。
2. 在 `apps/mobile/metro.config.js` 中调用 `extendExpoMetroConfig(getDefaultConfig(__dirname))`。
3. 按平台实现 `src/native/contracts.ts` 的 5 个原生适配器：
    - **iOS**：`VisionKit`（`VNDocumentCameraViewController`）+ `PHPickerViewController` + Keychain `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` + `SFSpeechRecognizer`。
    - **Android（含无 GMS 国产机型）**：无 GMS 离线边缘检测与透视矫正 + Android 系统 `Photo Picker` + Android Keystore + `SpeechRecognizer`。
4. 生成原生工程并跑真机：
    - iPhone：`npx expo prebuild --platform ios && npx expo run:ios --device`
    - Android（含无 GMS 真机）：`npx expo prebuild --platform android && npx expo run:android --device`

## 运行当前三端联调测试（MobileClient ↔ Relay ↔ DesktopMobileHost）

```bash
pnpm vitest run --project mobile
```
