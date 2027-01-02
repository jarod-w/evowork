# THIRD PARTY NOTICES

> **本文件由 `scripts/gen-third-party-notices.mjs` 生成，不要手改。**
> 依据 CLAUDE.md **K5**（许可与品牌）：保留内核的 `LICENSE` / `NOTICE`，并建立与维护本清单。
> 它同时是 P4-2（法务过审）的送审输入 —— 法务排期是外部等待，清单必须先于它存在。

## 1. 执行内核（随产品分发）

EvoWork 把 `openai/codex` 当作**不可变的执行内核**，桌面安装包内含其编译产物（Q1=A / D9）。

| 项 | 值 |
|---|---|
| 项目 | openai/codex |
| 许可证 | Apache License 2.0 |
| 签出 | `d583e73c4d` |
| LICENSE 首行 | Apache License |

**分发义务（Apache-2.0 §4）**：

1. 安装包内保留 `LICENSE` 原文与 `NOTICE`（若存在）；
2. 修改过的文件需标注（本项目的修改全部集中在 `patches/evowork/`，见 K1 与 `scripts/patch-budget.mjs`）；
3. **不得使用 Codex / OpenAI 商标**做产品标识（K5，且 Apache-2.0 §6 本身不授予商标许可）。

内核 `NOTICE` 原文：

```text
OpenAI Codex
Copyright 2025 OpenAI

This project includes code derived from [Ratatui](https://github.com/ratatui/ratatui), licensed under the MIT license.
Copyright (c) 2016-2022 Florian Dehau
Copyright (c) 2023-2025 The Ratatui Developers
```

## 2. 运行时依赖（npm，生产依赖）

共 699 个包。

### ⚠️ 需要法务单独看的许可证

| 包 | 版本 | 许可证 |
|---|---|---|
| `dompurify` | 3.4.14 | **(MPL-2.0 OR Apache-2.0)** |
| `lightningcss` | 1.33.0 | **MPL-2.0** |
| `lightningcss-darwin-arm64` | 1.33.0 | **MPL-2.0** |
| `node-forge` | 1.4.5 | **(BSD-3-Clause OR GPL-2.0)** |

这些许可证在**桌面分发**（依赖被打进安装包）下的义务与 MIT/Apache 不同，需逐个确认。

### 全部

| 包 | 版本 | 许可证 |
|---|---|---|
| `@0no-co/graphql.web` | 1.3.4 | MIT |
| `@antfu/install-pkg` | 2.0.1 | MIT |
| `@babel/code-frame` | 7.10.4, 7.29.20, 7.29.7 | MIT |
| `@babel/compat-data` | 7.29.17, 7.29.7 | MIT |
| `@babel/core` | 7.29.7 | MIT |
| `@babel/generator` | 7.29.21, 7.29.8 | MIT |
| `@babel/helper-annotate-as-pure` | 7.29.17 | MIT |
| `@babel/helper-compilation-targets` | 7.29.17, 7.29.7 | MIT |
| `@babel/helper-create-class-features-plugin` | 7.29.20 | MIT |
| `@babel/helper-create-regexp-features-plugin` | 7.29.20 | MIT |
| `@babel/helper-define-polyfill-provider` | 0.6.8 | MIT |
| `@babel/helper-globals` | 7.29.17 | MIT |
| `@babel/helper-member-expression-to-functions` | 7.29.18 | MIT |
| `@babel/helper-module-imports` | 7.29.17, 7.29.7 | MIT |
| `@babel/helper-module-transforms` | 7.29.20, 7.29.7 | MIT |
| `@babel/helper-optimise-call-expression` | 7.29.17 | MIT |
| `@babel/helper-plugin-utils` | 7.29.17, 7.29.7 | MIT |
| `@babel/helper-remap-async-to-generator` | 7.29.17 | MIT |
| `@babel/helper-replace-supers` | 7.29.17 | MIT |
| `@babel/helper-skip-transparent-expression-wrappers` | 7.29.17 | MIT |
| `@babel/helper-string-parser` | 7.29.20, 7.29.7 | MIT |
| `@babel/helper-validator-identifier` | 7.29.20, 7.29.7 | MIT |
| `@babel/helper-validator-option` | 7.29.17, 7.29.7 | MIT |
| `@babel/helper-wrap-function` | 7.29.18 | MIT |
| `@babel/helpers` | 7.29.7 | MIT |
| `@babel/highlight` | 7.25.9 | MIT |
| `@babel/parser` | 7.29.21, 7.29.8 | MIT |
| `@babel/plugin-proposal-decorators` | 7.29.17 | MIT |
| `@babel/plugin-proposal-export-default-from` | 7.29.17 | MIT |
| `@babel/plugin-syntax-async-generators` | 7.8.4 | MIT |
| `@babel/plugin-syntax-bigint` | 7.8.3 | MIT |
| `@babel/plugin-syntax-class-properties` | 7.12.13 | MIT |
| `@babel/plugin-syntax-class-static-block` | 7.14.5 | MIT |
| `@babel/plugin-syntax-decorators` | 7.29.17 | MIT |
| `@babel/plugin-syntax-dynamic-import` | 7.8.3 | MIT |
| `@babel/plugin-syntax-export-default-from` | 7.29.17 | MIT |
| `@babel/plugin-syntax-flow` | 7.29.17 | MIT |
| `@babel/plugin-syntax-import-attributes` | 7.29.7 | MIT |
| `@babel/plugin-syntax-import-meta` | 7.10.4 | MIT |
| `@babel/plugin-syntax-json-strings` | 7.8.3 | MIT |
| `@babel/plugin-syntax-jsx` | 7.29.17 | MIT |
| `@babel/plugin-syntax-logical-assignment-operators` | 7.10.4 | MIT |
| `@babel/plugin-syntax-nullish-coalescing-operator` | 7.8.3 | MIT |
| `@babel/plugin-syntax-numeric-separator` | 7.10.4 | MIT |
| `@babel/plugin-syntax-object-rest-spread` | 7.8.3 | MIT |
| `@babel/plugin-syntax-optional-catch-binding` | 7.8.3 | MIT |
| `@babel/plugin-syntax-optional-chaining` | 7.8.3 | MIT |
| `@babel/plugin-syntax-private-property-in-object` | 7.14.5 | MIT |
| `@babel/plugin-syntax-top-level-await` | 7.14.5 | MIT |
| `@babel/plugin-syntax-typescript` | 7.29.17 | MIT |
| `@babel/plugin-transform-arrow-functions` | 7.29.17 | MIT |
| `@babel/plugin-transform-async-generator-functions` | 7.29.18 | MIT |
| `@babel/plugin-transform-async-to-generator` | 7.29.17 | MIT |
| `@babel/plugin-transform-block-scoping` | 7.29.20 | MIT |
| `@babel/plugin-transform-class-properties` | 7.29.17 | MIT |
| `@babel/plugin-transform-class-static-block` | 7.29.17 | MIT |
| `@babel/plugin-transform-classes` | 7.29.20 | MIT |
| `@babel/plugin-transform-computed-properties` | 7.29.17 | MIT |
| `@babel/plugin-transform-destructuring` | 7.29.17 | MIT |
| `@babel/plugin-transform-export-namespace-from` | 7.29.17 | MIT |
| `@babel/plugin-transform-flow-strip-types` | 7.29.17 | MIT |
| `@babel/plugin-transform-for-of` | 7.29.17 | MIT |
| `@babel/plugin-transform-function-name` | 7.29.17 | MIT |
| `@babel/plugin-transform-literals` | 7.29.17 | MIT |
| `@babel/plugin-transform-logical-assignment-operators` | 7.29.17 | MIT |
| `@babel/plugin-transform-modules-commonjs` | 7.29.17 | MIT |
| `@babel/plugin-transform-named-capturing-groups-regex` | 7.29.17 | MIT |
| `@babel/plugin-transform-nullish-coalescing-operator` | 7.29.17 | MIT |
| `@babel/plugin-transform-numeric-separator` | 7.29.17 | MIT |
| `@babel/plugin-transform-object-rest-spread` | 7.29.17 | MIT |
| `@babel/plugin-transform-optional-catch-binding` | 7.29.17 | MIT |
| `@babel/plugin-transform-optional-chaining` | 7.29.17 | MIT |
| `@babel/plugin-transform-parameters` | 7.29.20 | MIT |
| `@babel/plugin-transform-private-methods` | 7.29.17 | MIT |
| `@babel/plugin-transform-private-property-in-object` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-display-name` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx-development` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx-self` | 7.29.7 | MIT |
| `@babel/plugin-transform-react-jsx-source` | 7.29.7 | MIT |
| `@babel/plugin-transform-react-pure-annotations` | 7.29.17 | MIT |
| `@babel/plugin-transform-regenerator` | 7.29.20 | MIT |
| `@babel/plugin-transform-runtime` | 7.29.20 | MIT |
| `@babel/plugin-transform-shorthand-properties` | 7.29.17 | MIT |
| `@babel/plugin-transform-spread` | 7.29.18 | MIT |
| `@babel/plugin-transform-sticky-regex` | 7.29.17 | MIT |
| `@babel/plugin-transform-typescript` | 7.29.20 | MIT |
| `@babel/plugin-transform-unicode-regex` | 7.29.17 | MIT |
| `@babel/preset-react` | 7.29.17 | MIT |
| `@babel/preset-typescript` | 7.29.17 | MIT |
| `@babel/runtime` | 7.29.7 | MIT |
| `@babel/template` | 7.29.17, 7.29.7 | MIT |
| `@babel/traverse` | 7.29.20 | MIT |
| `@babel/types` | 7.29.20, 7.29.8 | MIT |
| `@braintree/sanitize-url` | 7.1.2 | MIT |
| `@chevrotain/types` | 11.1.2 | Apache-2.0 |
| `@expo/cli` | 54.0.28 | MIT |
| `@expo/code-signing-certificates` | 0.0.6 | MIT |
| `@expo/config` | 12.0.14 | MIT |
| `@expo/config-plugins` | 54.0.6 | MIT |
| `@expo/config-types` | 54.0.10 | MIT |
| `@expo/devcert` | 1.2.2 | MIT |
| `@expo/devtools` | 0.1.8 | MIT |
| `@expo/env` | 2.0.12 | MIT |
| `@expo/fingerprint` | 0.15.5 | MIT |
| `@expo/image-utils` | 0.8.17 | MIT |
| `@expo/json-file` | 10.0.16, 10.2.0, 11.2.1 | MIT |
| `@expo/metro` | 54.2.0 | MIT |
| `@expo/metro-config` | 54.0.17 | MIT |
| `@expo/osascript` | 2.8.1 | MIT |
| `@expo/package-manager` | 1.14.2 | MIT |
| `@expo/plist` | 0.4.9 | MIT |
| `@expo/prebuild-config` | 54.0.9 | MIT |
| `@expo/require-utils` | 55.0.8 | MIT |
| `@expo/schema-utils` | 0.1.9 | MIT |
| `@expo/sdk-runtime-versions` | 1.0.1 | MIT |
| `@expo/spawn-async` | 1.8.0 | MIT |
| `@expo/sudo-prompt` | 9.3.2 | MIT |
| `@expo/vector-icons` | 15.1.1 | MIT |
| `@expo/ws-tunnel` | 1.0.6 | MIT |
| `@expo/xcpretty` | 4.4.7 | MIT |
| `@iconify/types` | 2.0.0 | MIT |
| `@iconify/utils` | 3.1.5 | MIT |
| `@ide/backoff` | 1.1.0 | MIT |
| `@isaacs/fs-minipass` | 4.0.1 | ISC |
| `@isaacs/ttlcache` | 1.4.1 | ISC |
| `@istanbuljs/load-nyc-config` | 1.1.0 | ISC |
| `@istanbuljs/schema` | 0.1.6 | MIT |
| `@jest/create-cache-key-function` | 29.7.0 | MIT |
| `@jest/environment` | 29.7.0 | MIT |
| `@jest/fake-timers` | 29.7.0 | MIT |
| `@jest/schemas` | 29.6.3 | MIT |
| `@jest/transform` | 29.7.0 | MIT |
| `@jest/types` | 29.6.3 | MIT |
| `@jridgewell/gen-mapping` | 0.3.13 | MIT |
| `@jridgewell/remapping` | 2.3.5 | MIT |
| `@jridgewell/resolve-uri` | 3.1.2 | MIT |
| `@jridgewell/source-map` | 0.3.11 | MIT |
| `@jridgewell/sourcemap-codec` | 1.6.0 | MIT |
| `@jridgewell/trace-mapping` | 0.3.31 | MIT |
| `@mermaid-js/parser` | 1.2.1 | MIT |
| `@noble/ciphers` | 1.3.0 | MIT |
| `@noble/curves` | 1.9.8, 2.5.2 | MIT |
| `@noble/hashes` | 1.8.0, 1.8.2, 2.4.0, 2.5.1 | MIT |
| `@noble/post-quantum` | 0.8.2 | MIT |
| `@react-native/assets-registry` | 0.81.5 | MIT |
| `@react-native/babel-plugin-codegen` | 0.81.5 | MIT |
| `@react-native/babel-preset` | 0.81.5 | MIT |
| `@react-native/codegen` | 0.81.5 | MIT |
| `@react-native/community-cli-plugin` | 0.81.5 | MIT |
| `@react-native/debugger-frontend` | 0.81.5 | BSD-3-Clause |
| `@react-native/dev-middleware` | 0.81.5 | MIT |
| `@react-native/gradle-plugin` | 0.81.5 | MIT |
| `@react-native/js-polyfills` | 0.81.5 | MIT |
| `@react-native/normalize-colors` | 0.81.5 | MIT |
| `@react-native/virtualized-lists` | 0.81.5 | MIT |
| `@sinclair/typebox` | 0.27.12 | MIT |
| `@sinonjs/commons` | 3.0.1 | BSD-3-Clause |
| `@sinonjs/fake-timers` | 10.3.0 | BSD-3-Clause |
| `@types/babel__core` | 7.20.5 | MIT |
| `@types/babel__generator` | 7.27.0 | MIT |
| `@types/babel__template` | 7.4.4 | MIT |
| `@types/babel__traverse` | 7.28.0 | MIT |
| `@types/d3` | 7.4.3 | MIT |
| `@types/d3-array` | 3.2.2 | MIT |
| `@types/d3-axis` | 3.0.6 | MIT |
| `@types/d3-brush` | 3.0.6 | MIT |
| `@types/d3-chord` | 3.0.6 | MIT |
| `@types/d3-color` | 3.1.3 | MIT |
| `@types/d3-contour` | 3.0.6 | MIT |
| `@types/d3-delaunay` | 6.0.4 | MIT |
| `@types/d3-dispatch` | 3.0.7 | MIT |
| `@types/d3-drag` | 3.0.7 | MIT |
| `@types/d3-dsv` | 3.0.7 | MIT |
| `@types/d3-ease` | 3.0.2 | MIT |
| `@types/d3-fetch` | 3.0.7 | MIT |
| `@types/d3-force` | 3.0.10 | MIT |
| `@types/d3-format` | 3.0.4 | MIT |
| `@types/d3-geo` | 3.1.1 | MIT |
| `@types/d3-hierarchy` | 3.1.7 | MIT |
| `@types/d3-interpolate` | 3.0.4 | MIT |
| `@types/d3-path` | 3.1.1 | MIT |
| `@types/d3-polygon` | 3.0.2 | MIT |
| `@types/d3-quadtree` | 3.0.6 | MIT |
| `@types/d3-random` | 3.0.4 | MIT |
| `@types/d3-scale` | 4.0.9 | MIT |
| `@types/d3-scale-chromatic` | 3.1.0 | MIT |
| `@types/d3-selection` | 3.0.11 | MIT |
| `@types/d3-shape` | 3.2.0 | MIT |
| `@types/d3-time` | 3.0.4 | MIT |
| `@types/d3-time-format` | 4.0.3 | MIT |
| `@types/d3-timer` | 3.0.2 | MIT |
| `@types/d3-transition` | 3.0.9 | MIT |
| `@types/d3-zoom` | 3.0.8 | MIT |
| `@types/geojson` | 7946.0.16 | MIT |
| `@types/graceful-fs` | 4.1.9 | MIT |
| `@types/istanbul-lib-coverage` | 2.0.6 | MIT |
| `@types/istanbul-lib-report` | 3.0.3 | MIT |
| `@types/istanbul-reports` | 3.0.4 | MIT |
| `@types/node` | 22.20.1 | MIT |
| `@types/react` | 19.1.17 | MIT |
| `@types/stack-utils` | 2.0.3 | MIT |
| `@types/trusted-types` | 2.0.7 | MIT |
| `@types/yargs` | 17.0.35 | MIT |
| `@types/yargs-parser` | 21.0.3 | MIT |
| `@ungap/structured-clone` | 1.4.0 | ISC |
| `@upsetjs/venn.js` | 2.0.0 | MIT |
| `@urql/core` | 5.2.0 | MIT |
| `@urql/exchange-retry` | 1.3.2 | MIT |
| `@xmldom/xmldom` | 0.8.15 | MIT |
| `@zip.js/zip.js` | 2.33.0 | BSD-3-Clause |
| `abort-controller` | 3.0.0 | MIT |
| `accepts` | 1.3.9 | MIT |
| `acorn` | 8.18.0 | MIT |
| `agent-base` | 7.1.4 | MIT |
| `agent-cli-detector` | 0.1.8 | MIT |
| `anser` | 1.4.10 | MIT |
| `ansi-escapes` | 4.3.2 | MIT |
| `ansi-regex` | 4.1.1, 5.0.1 | MIT |
| `ansi-styles` | 3.2.1, 4.3.0, 5.2.0 | MIT |
| `any-promise` | 1.3.0 | MIT |
| `anymatch` | 3.1.3 | ISC |
| `arg` | 5.0.2 | MIT |
| `argparse` | 1.0.10 | MIT |
| `argparse` | 2.0.1 | Python-2.0 |
| `asap` | 2.0.6 | MIT |
| `assert` | 2.1.0 | MIT |
| `async-limiter` | 1.0.1 | MIT |
| `available-typed-arrays` | 1.0.7 | MIT |
| `aws4` | 1.13.2 | MIT |
| `babel-jest` | 29.7.0 | MIT |
| `babel-plugin-istanbul` | 6.1.1 | BSD-3-Clause |
| `babel-plugin-jest-hoist` | 29.6.3 | MIT |
| `babel-plugin-polyfill-corejs2` | 0.4.17 | MIT |
| `babel-plugin-polyfill-corejs3` | 0.13.0 | MIT |
| `babel-plugin-polyfill-regenerator` | 0.6.8 | MIT |
| `babel-plugin-react-compiler` | 1.0.0 | MIT |
| `babel-plugin-react-native-web` | 0.21.4 | MIT |
| `babel-plugin-syntax-hermes-parser` | 0.29.1 | MIT |
| `babel-plugin-transform-flow-enums` | 0.0.2 | MIT |
| `babel-preset-current-node-syntax` | 1.2.0 | MIT |
| `babel-preset-expo` | 54.0.12 | MIT |
| `babel-preset-jest` | 29.6.3 | MIT |
| `badgin` | 1.2.3 | MIT |
| `balanced-match` | 1.0.2, 4.0.4 | MIT |
| `base64-js` | 1.5.1 | MIT |
| `baseline-browser-mapping` | 2.11.21, 2.11.46 | Apache-2.0 |
| `better-opn` | 3.0.2 | MIT |
| `big-integer` | 1.6.52 | Unlicense |
| `bplist-creator` | 0.1.0 | MIT |
| `bplist-parser` | 0.3.1, 0.3.2 | MIT |
| `brace-expansion` | 1.1.18, 2.1.4, 5.0.9 | MIT |
| `braces` | 3.0.3 | MIT |
| `browserslist` | 4.28.9, 4.30.0 | MIT |
| `bser` | 2.1.2 | MIT |
| `buffer` | 5.7.1 | MIT |
| `buffer-from` | 1.1.2 | MIT |
| `bytes` | 3.1.2 | MIT |
| `call-bind` | 1.0.9 | MIT |
| `call-bind-apply-helpers` | 1.0.2 | MIT |
| `call-bound` | 1.0.4 | MIT |
| `camelcase` | 5.3.1, 6.3.0 | MIT |
| `caniuse-lite` | 1.0.30001810, 1.0.30001835 | CC-BY-4.0 |
| `chalk` | 2.4.2, 4.1.2 | MIT |
| `chownr` | 3.0.0 | BlueOak-1.0.0 |
| `chrome-launcher` | 0.15.2 | Apache-2.0 |
| `chromium-edge-launcher` | 0.2.0 | Apache-2.0 |
| `ci-info` | 2.0.0, 3.9.0 | MIT |
| `cli-cursor` | 2.1.0 | MIT |
| `cli-spinners` | 2.9.2 | MIT |
| `cliui` | 8.0.1 | ISC |
| `clone` | 1.0.4 | MIT |
| `color-convert` | 1.9.3, 2.0.1 | MIT |
| `color-name` | 1.1.3, 1.1.4 | MIT |
| `commander` | 12.1.0, 2.20.3, 4.1.1, 7.2.0, 8.3.0 | MIT |
| `compressible` | 2.0.18 | MIT |
| `compression` | 1.8.2 | MIT |
| `concat-map` | 0.0.1 | MIT |
| `connect` | 3.7.0 | MIT |
| `convert-source-map` | 2.0.0 | MIT |
| `core-js-compat` | 3.52.0 | MIT |
| `cose-base` | 1.0.3, 2.2.0 | MIT |
| `cross-spawn` | 7.0.6 | MIT |
| `csstype` | 3.2.3 | MIT |
| `cytoscape` | 3.34.2 | MIT |
| `cytoscape-cose-bilkent` | 4.1.0 | MIT |
| `cytoscape-fcose` | 2.2.0 | MIT |
| `d3` | 7.9.0 | ISC |
| `d3-array` | 3.2.4 | ISC |
| `d3-array` | 2.12.1 | BSD-3-Clause |
| `d3-axis` | 3.0.0 | ISC |
| `d3-brush` | 3.0.0 | ISC |
| `d3-chord` | 3.0.1 | ISC |
| `d3-color` | 3.1.0 | ISC |
| `d3-contour` | 4.0.2 | ISC |
| `d3-delaunay` | 6.0.4 | ISC |
| `d3-dispatch` | 3.0.1 | ISC |
| `d3-drag` | 3.0.0 | ISC |
| `d3-dsv` | 3.0.1 | ISC |
| `d3-ease` | 3.0.1 | BSD-3-Clause |
| `d3-fetch` | 3.0.1 | ISC |
| `d3-force` | 3.0.0 | ISC |
| `d3-format` | 3.1.2 | ISC |
| `d3-geo` | 3.1.1 | ISC |
| `d3-hierarchy` | 3.1.2 | ISC |
| `d3-interpolate` | 3.0.1 | ISC |
| `d3-path` | 3.1.0 | ISC |
| `d3-path` | 1.0.9 | BSD-3-Clause |
| `d3-polygon` | 3.0.1 | ISC |
| `d3-quadtree` | 3.0.1 | ISC |
| `d3-random` | 3.0.1 | ISC |
| `d3-sankey` | 0.12.3 | BSD-3-Clause |
| `d3-scale` | 4.0.2 | ISC |
| `d3-scale-chromatic` | 3.1.0 | ISC |
| `d3-selection` | 3.0.0 | ISC |
| `d3-shape` | 3.2.0 | ISC |
| `d3-shape` | 1.3.7 | BSD-3-Clause |
| `d3-time` | 3.1.0 | ISC |
| `d3-time-format` | 4.1.0 | ISC |
| `d3-timer` | 3.0.1 | ISC |
| `d3-transition` | 3.0.1 | ISC |
| `d3-zoom` | 3.0.0 | ISC |
| `dagre-d3-es` | 7.0.14 | MIT |
| `dayjs` | 1.11.23 | MIT |
| `debug` | 2.6.9, 3.2.7, 4.4.3 | MIT |
| `decimal.js` | 10.6.0 | MIT |
| `deep-extend` | 0.6.0 | MIT |
| `deepmerge` | 4.3.1 | MIT |
| `defaults` | 1.0.4 | MIT |
| `define-data-property` | 1.1.4 | MIT |
| `define-lazy-prop` | 2.0.0 | MIT |
| `define-properties` | 1.2.1 | MIT |
| `delaunator` | 5.1.0 | ISC |
| `depd` | 2.0.0 | MIT |
| `destroy` | 1.2.0 | MIT |
| `detect-libc` | 2.1.2 | Apache-2.0 |
| `dompurify` | 3.4.14 | (MPL-2.0 OR Apache-2.0) |
| `dotenv` | 16.4.7, 16.6.1 | BSD-2-Clause |
| `dotenv-expand` | 11.0.7 | BSD-2-Clause |
| `dunder-proto` | 1.0.1 | MIT |
| `ee-first` | 1.1.1 | MIT |
| `electron-to-chromium` | 1.5.422, 1.5.514 | ISC |
| `emoji-regex` | 8.0.0 | MIT |
| `encodeurl` | 1.0.4, 2.0.3 | MIT |
| `env-editor` | 0.4.2 | MIT |
| `error-stack-parser` | 2.1.4 | MIT |
| `es-define-property` | 1.0.1 | MIT |
| `es-errors` | 1.3.0 | MIT |
| `es-object-atoms` | 1.1.2 | MIT |
| `es-toolkit` | 1.52.0 | MIT |
| `escalade` | 3.2.0 | MIT |
| `escape-html` | 1.0.3 | MIT |
| `escape-string-regexp` | 1.0.5, 2.0.0, 4.0.0 | MIT |
| `esprima` | 4.0.1 | BSD-2-Clause |
| `etag` | 1.8.1 | MIT |
| `event-target-shim` | 5.0.1 | MIT |
| `expo` | 54.0.38 | MIT |
| `expo-application` | 7.0.8 | MIT |
| `expo-asset` | 12.0.14 | MIT |
| `expo-camera` | 17.0.10 | MIT |
| `expo-constants` | 18.0.14 | MIT |
| `expo-crypto` | 15.0.9 | MIT |
| `expo-file-system` | 19.0.24 | MIT |
| `expo-font` | 14.0.12 | MIT |
| `expo-image-loader` | 6.0.0 | MIT |
| `expo-image-manipulator` | 14.0.8 | MIT |
| `expo-image-picker` | 17.0.11 | MIT |
| `expo-keep-awake` | 15.0.8 | MIT |
| `expo-modules-autolinking` | 3.0.28 | MIT |
| `expo-modules-core` | 3.0.30 | MIT |
| `expo-notifications` | 0.32.17 | MIT |
| `expo-secure-store` | 15.0.8 | MIT |
| `expo-server` | 1.0.7 | MIT |
| `expo-status-bar` | 3.0.9 | MIT |
| `expo-system-ui` | 6.0.9 | MIT |
| `expo-web-browser` | 15.0.11 | MIT |
| `exponential-backoff` | 3.1.3 | Apache-2.0 |
| `fast-json-stable-stringify` | 2.1.0 | MIT |
| `fastdom` | 1.0.12 | MIT |
| `fb-watchman` | 2.0.4 | MIT |
| `fdir` | 6.5.0 | MIT |
| `fflate` | 0.8.2 | MIT |
| `fill-range` | 7.1.1 | MIT |
| `finalhandler` | 1.1.2 | MIT |
| `find-up` | 4.1.0 | MIT |
| `flow-enums-runtime` | 0.0.6 | MIT |
| `fontfaceobserver` | 2.3.0 | BSD-2-Clause |
| `for-each` | 0.3.5 | MIT |
| `freeport-async` | 2.0.0 | MIT |
| `fresh` | 0.5.2 | MIT |
| `fs.realpath` | 1.0.0 | ISC |
| `fsevents` | 2.3.3 | MIT |
| `function-bind` | 1.1.2 | MIT |
| `generator-function` | 2.0.1 | MIT |
| `gensync` | 1.0.0-beta.2 | MIT |
| `get-caller-file` | 2.0.5 | ISC |
| `get-intrinsic` | 1.3.0 | MIT |
| `get-package-type` | 0.1.0 | MIT |
| `get-proto` | 1.0.1 | MIT |
| `getenv` | 2.0.0 | MIT |
| `glob` | 7.2.3 | ISC |
| `glob` | 13.0.7 | BlueOak-1.0.0 |
| `gopd` | 1.2.0 | MIT |
| `graceful-fs` | 4.2.11 | ISC |
| `hachure-fill` | 0.5.2 | MIT |
| `has-flag` | 3.0.0, 4.0.0 | MIT |
| `has-property-descriptors` | 1.0.2 | MIT |
| `has-symbols` | 1.1.0 | MIT |
| `has-tostringtag` | 1.0.2 | MIT |
| `hasown` | 2.0.4 | MIT |
| `hermes-estree` | 0.29.1, 0.32.0 | MIT |
| `hermes-parser` | 0.29.1, 0.32.0 | MIT |
| `hosted-git-info` | 7.0.2 | ISC |
| `http-errors` | 2.0.1 | MIT |
| `https-proxy-agent` | 7.0.6 | MIT |
| `iconv-lite` | 0.6.3 | MIT |
| `ieee754` | 1.2.1 | BSD-3-Clause |
| `ignore` | 5.3.2 | MIT |
| `image-size` | 1.2.1 | MIT |
| `import-meta-resolve` | 4.2.0 | MIT |
| `imurmurhash` | 0.1.4 | MIT |
| `inflight` | 1.0.6 | ISC |
| `inherits` | 2.0.4 | ISC |
| `ini` | 1.3.8 | ISC |
| `internmap` | 1.0.1, 2.0.3 | ISC |
| `invariant` | 2.2.4 | MIT |
| `is-arguments` | 1.2.0 | MIT |
| `is-callable` | 1.2.7 | MIT |
| `is-core-module` | 2.19.0 | MIT |
| `is-docker` | 2.2.1 | MIT |
| `is-fullwidth-code-point` | 3.0.0 | MIT |
| `is-generator-function` | 1.1.2 | MIT |
| `is-nan` | 1.3.2 | MIT |
| `is-number` | 7.0.0 | MIT |
| `is-regex` | 1.2.1 | MIT |
| `is-typed-array` | 1.1.15 | MIT |
| `is-wsl` | 2.2.0 | MIT |
| `isexe` | 2.0.0 | ISC |
| `istanbul-lib-coverage` | 3.2.2 | BSD-3-Clause |
| `istanbul-lib-instrument` | 5.2.1 | BSD-3-Clause |
| `jest-environment-node` | 29.7.0 | MIT |
| `jest-get-type` | 29.6.3 | MIT |
| `jest-haste-map` | 29.7.0 | MIT |
| `jest-message-util` | 29.7.0 | MIT |
| `jest-mock` | 29.7.0 | MIT |
| `jest-regex-util` | 29.6.3 | MIT |
| `jest-util` | 29.7.0 | MIT |
| `jest-validate` | 29.7.0 | MIT |
| `jest-worker` | 29.7.0 | MIT |
| `jimp-compact` | 0.16.1 | MIT |
| `js-tokens` | 4.0.0 | MIT |
| `js-yaml` | 3.15.3, 4.3.2 | MIT |
| `jsc-safe-url` | 0.2.4 | 0BSD |
| `jsesc` | 3.1.0 | MIT |
| `json5` | 2.2.3 | MIT |
| `kafkajs` | 2.2.4 | MIT |
| `katex` | 0.16.47 | MIT |
| `khroma` | 2.1.0 | Unknown |
| `kleur` | 3.0.3 | MIT |
| `lan-network` | 0.2.1 | MIT |
| `layout-base` | 1.0.2, 2.0.1 | MIT |
| `leven` | 3.1.0 | MIT |
| `lighthouse-logger` | 1.4.2 | Apache-2.0 |
| `lightningcss` | 1.33.0 | MPL-2.0 |
| `lightningcss-darwin-arm64` | 1.33.0 | MPL-2.0 |
| `lines-and-columns` | 1.2.4 | MIT |
| `locate-path` | 5.0.0 | MIT |
| `lodash-es` | 4.18.1 | MIT |
| `lodash.debounce` | 4.0.8 | MIT |
| `lodash.throttle` | 4.1.1 | MIT |
| `log-symbols` | 2.2.0 | MIT |
| `loose-envify` | 1.4.0 | MIT |
| `lru-cache` | 10.4.3, 5.1.1 | ISC |
| `lru-cache` | 11.5.2 | BlueOak-1.0.0 |
| `makeerror` | 1.0.12 | BSD-3-Clause |
| `marked` | 16.4.2 | MIT |
| `marky` | 1.3.0 | Apache-2.0 |
| `math-intrinsics` | 1.1.0 | MIT |
| `memoize-one` | 5.2.1 | MIT |
| `merge-stream` | 2.0.0 | MIT |
| `mermaid` | 11.17.2 | MIT |
| `metro` | 0.83.3 | MIT |
| `metro-babel-transformer` | 0.83.3 | MIT |
| `metro-cache` | 0.83.3 | MIT |
| `metro-cache-key` | 0.83.3 | MIT |
| `metro-config` | 0.83.3 | MIT |
| `metro-core` | 0.83.3 | MIT |
| `metro-file-map` | 0.83.3 | MIT |
| `metro-minify-terser` | 0.83.3 | MIT |
| `metro-resolver` | 0.83.3 | MIT |
| `metro-runtime` | 0.83.3 | MIT |
| `metro-source-map` | 0.83.3 | MIT |
| `metro-symbolicate` | 0.83.3 | MIT |
| `metro-transform-plugins` | 0.83.3 | MIT |
| `metro-transform-worker` | 0.83.3 | MIT |
| `micromatch` | 4.0.8 | MIT |
| `mime` | 1.6.0 | MIT |
| `mime-db` | 1.52.0 | MIT |
| `mime-types` | 2.1.35 | MIT |
| `mimic-fn` | 1.2.0 | MIT |
| `minimatch` | 3.1.5, 9.0.9 | ISC |
| `minimatch` | 10.2.6 | BlueOak-1.0.0 |
| `minimist` | 1.2.8 | MIT |
| `minipass` | 7.1.3 | BlueOak-1.0.0 |
| `minizlib` | 3.1.0 | MIT |
| `mkdirp` | 1.0.4 | MIT |
| `ms` | 2.0.0, 2.1.3 | MIT |
| `mz` | 2.7.0 | MIT |
| `nanoid` | 3.3.18 | MIT |
| `negotiator` | 0.6.5 | MIT |
| `nested-error-stacks` | 2.0.1 | MIT |
| `node-forge` | 1.4.5 | (BSD-3-Clause OR GPL-2.0) |
| `node-int64` | 0.4.0 | MIT |
| `node-releases` | 2.0.54, 2.0.70 | MIT |
| `nodemailer` | 10.3.1 | MIT-0 |
| `normalize-path` | 3.0.0 | MIT |
| `npm-package-arg` | 11.0.3 | ISC |
| `nullthrows` | 1.1.1 | MIT |
| `ob1` | 0.83.3 | MIT |
| `object-assign` | 4.1.1 | MIT |
| `object-is` | 1.1.6 | MIT |
| `object-keys` | 1.1.1 | MIT |
| `object.assign` | 4.1.7 | MIT |
| `on-finished` | 2.3.0, 2.4.2 | MIT |
| `on-headers` | 1.1.0 | MIT |
| `once` | 1.4.0 | ISC |
| `onetime` | 2.0.1 | MIT |
| `open` | 7.4.2, 8.4.2 | MIT |
| `ora` | 3.4.0 | MIT |
| `otpauth` | 9.6.0 | MIT |
| `p-limit` | 2.3.0, 3.1.0 | MIT |
| `p-locate` | 4.1.0 | MIT |
| `p-try` | 2.2.0 | MIT |
| `package-manager-detector` | 1.8.0 | MIT |
| `parse-png` | 2.1.0 | MIT |
| `parseurl` | 1.3.3 | MIT |
| `path-data-parser` | 0.1.0 | MIT |
| `path-exists` | 4.0.0 | MIT |
| `path-is-absolute` | 1.0.1 | MIT |
| `path-key` | 3.1.1 | MIT |
| `path-parse` | 1.0.7 | MIT |
| `path-scurry` | 2.0.2 | BlueOak-1.0.0 |
| `pdfjs-dist` | 6.5.438 | Apache-2.0 |
| `pg` | 8.16.3 | MIT |
| `pg-cloudflare` | 1.4.1 | MIT |
| `pg-connection-string` | 2.14.1 | MIT |
| `pg-int8` | 1.0.1 | ISC |
| `pg-pool` | 3.14.0 | MIT |
| `pg-protocol` | 1.16.1 | MIT |
| `pg-types` | 2.2.0 | MIT |
| `pgpass` | 1.0.5 | MIT |
| `picocolors` | 1.1.1 | ISC |
| `picomatch` | 2.3.2, 4.0.7 | MIT |
| `pirates` | 4.0.7 | MIT |
| `plist` | 3.1.0 | MIT |
| `pngjs` | 3.4.0 | MIT |
| `points-on-curve` | 0.2.0 | MIT |
| `points-on-path` | 0.2.1 | MIT |
| `possible-typed-array-names` | 1.1.0 | MIT |
| `postcss` | 8.4.49 | MIT |
| `postgres-array` | 2.0.0 | MIT |
| `postgres-bytea` | 1.0.1 | MIT |
| `postgres-date` | 1.0.7 | MIT |
| `postgres-interval` | 1.2.0 | MIT |
| `pretty-bytes` | 5.6.0 | MIT |
| `pretty-format` | 29.7.0 | MIT |
| `proc-log` | 4.2.0 | ISC |
| `progress` | 2.0.3 | MIT |
| `promise` | 8.3.0 | MIT |
| `prompts` | 2.4.2 | MIT |
| `punycode` | 2.3.1 | MIT |
| `qrcode-generator` | 2.0.4 | MIT |
| `qrcode-terminal` | 0.11.0 | Apache 2.0 |
| `queue` | 6.0.2 | MIT |
| `range-parser` | 1.2.1 | MIT |
| `rc` | 1.2.8 | (BSD-2-Clause OR MIT OR Apache-2.0) |
| `react` | 19.1.0, 19.2.8 | MIT |
| `react-devtools-core` | 6.1.5 | MIT |
| `react-dom` | 19.2.8 | MIT |
| `react-is` | 18.3.1 | MIT |
| `react-native` | 0.81.5 | MIT |
| `react-native-is-edge-to-edge` | 1.3.1 | MIT |
| `react-native-safe-area-context` | 5.6.2 | MIT |
| `react-refresh` | 0.14.2 | MIT |
| `regenerate` | 1.5.0 | MIT |
| `regenerate-unicode-properties` | 10.3.0 | MIT |
| `regenerator-runtime` | 0.13.11 | MIT |
| `regexpu-core` | 6.6.0 | MIT |
| `regjsgen` | 0.9.0 | MIT |
| `regjsparser` | 1.0.2 | BSD-2-Clause |
| `require-directory` | 2.1.1 | MIT |
| `require-from-string` | 2.0.2 | MIT |
| `requireg` | 0.2.2 | MIT |
| `resolve` | 1.22.14, 1.7.1 | MIT |
| `resolve-from` | 5.0.0 | MIT |
| `resolve-workspace-root` | 2.0.1 | MIT |
| `resolve.exports` | 2.0.4 | MIT |
| `restore-cursor` | 2.0.0 | MIT |
| `rimraf` | 3.0.2 | ISC |
| `robust-predicates` | 3.0.3 | Unlicense |
| `roughjs` | 4.6.6 | MIT |
| `rw` | 1.3.3 | BSD-3-Clause |
| `safe-buffer` | 5.2.1 | MIT |
| `safe-regex-test` | 1.1.0 | MIT |
| `safer-buffer` | 2.1.2 | MIT |
| `sax` | 1.6.1 | BlueOak-1.0.0 |
| `saxes` | 6.0.0 | ISC |
| `scheduler` | 0.26.0, 0.27.0 | MIT |
| `semver` | 6.3.1, 7.8.5 | ISC |
| `send` | 0.19.2 | MIT |
| `serialize-error` | 2.1.0 | MIT |
| `serve-static` | 1.16.3 | MIT |
| `set-function-length` | 1.2.2 | MIT |
| `setprototypeof` | 1.2.0 | ISC |
| `shebang-command` | 2.0.0 | MIT |
| `shebang-regex` | 3.0.0 | MIT |
| `shell-quote` | 1.12.0 | MIT |
| `signal-exit` | 3.0.7 | ISC |
| `simple-plist` | 1.3.1 | MIT |
| `sisteransi` | 1.0.5 | MIT |
| `slash` | 3.0.0 | MIT |
| `slugify` | 1.6.9 | MIT |
| `smol-toml` | 1.9.0 | BSD-3-Clause |
| `source-map` | 0.5.7, 0.6.1 | BSD-3-Clause |
| `source-map-js` | 1.2.1 | BSD-3-Clause |
| `source-map-support` | 0.5.21 | MIT |
| `split2` | 4.2.0 | ISC |
| `sprintf-js` | 1.0.3 | BSD-3-Clause |
| `stack-utils` | 2.0.6 | MIT |
| `stackframe` | 1.3.4 | MIT |
| `stacktrace-parser` | 0.1.11 | MIT |
| `statuses` | 1.5.0, 2.0.2 | MIT |
| `stream-buffers` | 2.2.0 | Unlicense |
| `strictdom` | 1.0.1 | MIT |
| `string-width` | 4.2.3 | MIT |
| `strip-ansi` | 5.2.0, 6.0.1 | MIT |
| `strip-json-comments` | 2.0.1 | MIT |
| `structured-headers` | 0.4.1 | MIT |
| `stylis` | 4.4.0 | MIT |
| `sucrase` | 3.35.1 | MIT |
| `supports-color` | 5.5.0, 7.2.0, 8.1.1 | MIT |
| `supports-hyperlinks` | 2.3.0 | MIT |
| `supports-preserve-symlinks-flag` | 1.0.0 | MIT |
| `tar` | 7.5.22 | BlueOak-1.0.0 |
| `terminal-link` | 2.1.1 | MIT |
| `terser` | 5.51.4 | BSD-2-Clause |
| `test-exclude` | 6.0.0 | ISC |
| `thenify` | 3.3.1 | MIT |
| `thenify-all` | 1.6.0 | MIT |
| `throat` | 5.0.0 | MIT |
| `tinyexec` | 1.3.1 | MIT |
| `tinyglobby` | 0.2.17 | MIT |
| `tmpl` | 1.0.5 | BSD-3-Clause |
| `to-regex-range` | 5.0.1 | MIT |
| `toidentifier` | 1.0.1 | MIT |
| `ts-dedent` | 2.3.0 | MIT |
| `ts-interface-checker` | 0.1.13 | Apache-2.0 |
| `type-detect` | 4.0.8 | MIT |
| `type-fest` | 0.21.3, 0.7.1 | (MIT OR CC0-1.0) |
| `typescript` | 5.9.3 | Apache-2.0 |
| `undici` | 6.28.1 | MIT |
| `undici-types` | 6.21.0 | MIT |
| `unicode-canonical-property-names-ecmascript` | 2.0.1 | MIT |
| `unicode-match-property-ecmascript` | 2.0.0 | MIT |
| `unicode-match-property-value-ecmascript` | 2.2.1 | MIT |
| `unicode-property-aliases-ecmascript` | 2.2.0 | MIT |
| `unpipe` | 1.0.0 | MIT |
| `update-browserslist-db` | 1.3.2, 1.4.0 | MIT |
| `util` | 0.12.5 | MIT |
| `utils-merge` | 1.0.1 | MIT |
| `uuid` | 14.0.2 | MIT |
| `validate-npm-package-name` | 5.0.1 | ISC |
| `vary` | 1.1.2 | MIT |
| `vlq` | 1.0.1 | MIT |
| `walker` | 1.0.8 | Apache-2.0 |
| `wcwidth` | 1.0.1 | MIT |
| `webidl-conversions` | 5.0.0 | BSD-2-Clause |
| `whatwg-fetch` | 3.6.20 | MIT |
| `whatwg-url-without-unicode` | 8.0.0-3 | MIT |
| `which` | 2.0.2 | ISC |
| `which-typed-array` | 1.1.24 | MIT |
| `wonka` | 6.3.6 | MIT |
| `wrap-ansi` | 7.0.0 | MIT |
| `wrappy` | 1.0.2 | ISC |
| `write-file-atomic` | 4.0.2 | ISC |
| `ws` | 6.2.9, 7.5.16, 8.21.3 | MIT |
| `xcode` | 4.0.0 | Apache-2.0 |
| `xml2js` | 0.6.0 | MIT |
| `xmlbuilder` | 11.0.1, 15.1.1 | MIT |
| `xmlchars` | 2.2.0 | MIT |
| `xtend` | 4.0.2 | MIT |
| `y18n` | 5.0.8 | ISC |
| `yallist` | 3.1.1 | ISC |
| `yallist` | 5.0.0 | BlueOak-1.0.0 |
| `yaml` | 2.9.1 | ISC |
| `yargs` | 17.7.3 | MIT |
| `yargs-parser` | 21.1.1 | ISC |
| `yocto-queue` | 0.1.0 | MIT |
| `zod` | 4.6.7 | MIT |

## 3. 解析与产物运行时

办公运行时的 Python 解释器、已安装的固定版本包及全部依赖按 08 §4 随主程序完整分发；OCR 扩展仍独立发行。
中文字体 Noto Sans SC 在构建时切成静态实例，与完整办公运行时一起分发。
主要组件的许可证清单如下；成品保留解释器与 Python 包附带的许可证文件。

| 档位 | 主要组件 | 许可证 |
|---|---|---|
| 办公扩展 · 解释器 | CPython 3.12.14（python-build-standalone 20260901，`install_only`） | PSF-2.0 |
| 办公扩展 · Python 包 | python-docx==1.2.0 · openpyxl==3.1.5 · python-pptx==1.0.2 · matplotlib==3.11.1 · pdfplumber==0.11.10 · jsonschema==4.26.0 · olefile==0.47 · xlrd==2.0.2 | MIT · MIT · MIT · PSF-2.0 · MIT · MIT · BSD-2-Clause · BSD-3-Clause |
| 办公扩展 · 中文字体 | Noto Sans SC（Google Fonts，构建时切成 wght=400 静态实例，与完整办公运行时随包分发） | SIL Open Font License 1.1 |
| OCR 候选包 · 引擎 | Tesseract 5.5.1 + Leptonica 1.85.0（固定源码，按原生平台构建） | Apache-2.0 · BSD-2-Clause |
| OCR 候选包 · 语言数据 | tessdata_fast `87416418657359cb625c412a48b6e1d6d41c29bd`（chi_sim / eng / osd） | Apache-2.0 |

> 办公扩展的版本全部钉死并带 sha256 校验，真源是 `services/runtime-installer/src/manifest.ts`；这一节由本脚本从那里读出，不手工维护。

