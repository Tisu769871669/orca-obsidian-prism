# Orca Obsidian Prism（黑曜棱镜 · Orca 非官方社区适配版）

**简体中文** | [English](./README_EN.md)

[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-blue.svg)](./LICENSE)
[![Upstream: RMvdesi/obsidian-prism](https://img.shields.io/badge/Upstream-RMvdesi%2Fobsidian--prism-8b5cf6.svg)](https://github.com/RMvdesi/obsidian-prism)
[![Target: stablyai/orca](https://img.shields.io/badge/Target-stablyai%2Forca%20(MIT)-0ea5e9.svg)](https://github.com/stablyai/orca)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-22c55e.svg)](https://nodejs.org/)

> **非官方社区适配与非背书声明（Non-Affiliation & Non-Endorsement）**
>
> 本项目是由社区维护的 **[Obsidian Prism (`RMvdesi/obsidian-prism`)](https://github.com/RMvdesi/obsidian-prism)** 面向 **[Orca (`stablyai/orca`)](https://github.com/stablyai/orca)** 桌面客户端的**非官方移植与适配套件**，遵循 **GNU General Public License v3.0 only (`GPL-3.0-only`)** 开源发布。
>
> 本项目与上游项目 **Obsidian Prism** 及其原作者 **RMvdesi** 无官方隶属、授权或背书关系；与 **Stably AI / Orca** 官方亦无隶属或背书关系。所有核心光学、物理与 WebGL2 渲染引擎均完整保留上游原文件及版权声明（详见 [NOTICE](./NOTICE) 与 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）。

---

## 视觉预览

| 深空黑曜（Obsidian Dark） | 暖炭玄岩（Warm Charcoal） | 浅色光学（Daylight / Alabaster） |
| :---: | :---: | :---: |
| ![Obsidian Dark](./obsidian-prism-themes/images/prism-aura-obsidian.png) | ![Warm Charcoal](./obsidian-prism-themes/images/prism-aura-warm.png) | ![Daylight Crystal](./obsidian-prism-themes/images/prism-aura-light.png) |

---

## 项目组成

本仓库包含两个相互配合、可独立或联合使用的组件：

| 目录 | 定位 | 核心能力 |
| :--- | :--- | :--- |
| [`orca-obsidian-prism/`](./orca-obsidian-prism) | **零侵入 CDP 光学皮肤与动效守护套件** | 通过本地 Chrome DevTools Protocol（CDP）为 Orca 桌面端注入完整黑曜棱镜视觉与交互生态，提供标题栏实时控制面板、一键总开关与 100% 无损卸载还原。 |
| [`obsidian-prism-themes/`](./obsidian-prism-themes) | **Orca 原生主题插件套件（Manifest v2）** | 基于上游色彩令牌适配的 6 套全量 79-Token UI 主题与 16 色终端主题（深空黑曜 / 暖炭玄岩 / 钛晶深蓝 / 白昼冷晶 / 暖白画册 / 星云钛白）。 |

---

## 核心特性

### 1. 光学表面与实时控制台
- **6 主题 × 4 强调色光学材质**：支持自动跟随 Orca 主题或手动切换 6 套光学表面与强调色系、3 档圆角曲率与 4 档光晕强度。
- **标题栏即时控制浮层与配置分离（`v2.6.1+`）**：所有用户偏好实时持久化至独立且被 `.gitignore` 忽略的 `orca-obsidian-prism/user-config.state.json`，保持模板 [`orca-obsidian-prism/config.json`](./orca-obsidian-prism/config.json) 只读零污染；关闭总开关即当场清理注入 DOM 与样式，零残留。

### 2. 完整复用上游物理、光学与 WebGL2 渲染引擎（`vendor/` 零改动同步基线）
- **2D / 3D 元素周期表模型选择器**：支持 2D 扁平周期表与 3D WebGL2 PBR 机械键盘视图、OLED 副屏及机械轴音效。
- **星空粒子推理强度滑块 & WebGL2 切面水晶条（`v2.7.1` 适配新版胶囊）**：22 颗星尘粒子物理轨道与 Voronoi 切面折射渲染，兼容 Orca 新版模型下拉原生胶囊推理强度滑块，并保留/保护原生 Ultracode 与快速按钮交互。
- **对话光学氛围与流式编排**：输入框 GPU Canvas 棱镜流光边框、地平线呼吸光晕、矩阵字符波纹、丝绒流式文字羽化与 FastDOM 丝滑光标。
- **像素桌宠与栖息地生态**：四物种像素桌宠（螃蟹 / 虎鲸 / 小猫 / 小龙）与多款栖息地灯光道具，支持停靠输入框顶部、工作区底部或窗口右下角。
- **实体液体物理试管 & 紧凑四胶囊遥测条**：基于 WebGL2/Canvas 的物理液面渲染，展示上下文占用、会话级 KV 缓存命中率、精确流式速率（TPS / TTFT）与 Compact 压缩建议。

### 3. 面向 Orca 的独立适配、多池路由与只读遥测边界（`v2.5.7` → `v2.7.1`）
- **Plan A 协议流速率引擎 & 会话级 KV 隔离**：精准追踪首字延迟（TTFT）与吞吐速率（TPS），并按 `conversationKey` 会话作用域严格隔离不同会话与切换模型的流式指标；只读增量解析本地 Antigravity / Codex / Claude（含 Orca 托管 `claude-profiles`）JSONL 日志（不触碰、不锁住 Orca SQLite），展示 `cacheRead` / `cacheCreation` 缓存分项，空白 0 轮会话不借用历史或全局均值。
- **多渠道配额池防串池路由（`v2.6.0` / `v2.7.0`）**：支持 Gemini（AGY）、Claude（AGY 共享池）、Codex、官方 **Claude Code Pro（`cc-pro`）** 以及可选 **Magpie 多服务商配额池**（窗口型 / 余额型与 7 日实扣统计）的零串池精准路由与双形态渲染。
- **CC Pro 官方订阅只读查额（可选，严格 Fail-Closed）**：优先发现本机 Orca 托管 `claude-profiles` 凭证，且**仅在用户显式配置代理时**经 `http(s)` CONNECT / `socks5h://` 隧道只读查询，绝不无代理裸连回落，绝不将 `ccProProxyUrl` 注入渲染进程。
- **零侵入与安全底线**：
  - **绝不修改** Orca 任何可执行二进制文件或 `app.asar`；
  - **绝不存储、打印、注入渲染进程或向任何第三方外传** API Key、Cookie、账号 Token 或代理凭据（可选的本地 CC Pro 查额仅在内存中按需读取本机 Claude OAuth 凭证，且仅在用户显式配置代理时请求官方 `api.anthropic.com/api/oauth/usage`，日志与错误摘要自动脱敏）；
  - 默认纯本地只读模式，**不向任何硬编码私有服务器发请求**；
  - 安装仅向本地 Orca 快捷方式追加 `--remote-debugging-port=0` 并备份原始参数，卸载时 100% 原样还原。

---

## 环境要求

- **Orca 桌面客户端**：`>= 1.4.246`（Electron）
- **Node.js**：`>= 22.0.0`（零第三方 npm 依赖，纯 Node.js 原生 ESM）
- **操作系统**：
  - **Windows（推荐 / 完整支持）**：内置快捷方式自动配置、开机静默守护自启脚本（`.vbs`）与无损卸载脚本。
  - **macOS / Linux**：可手动以 `--remote-debugging-port=0` 参数启动 Orca 后，运行 `npm run daemon` 或 `npm run inject` 使用核心注入能力。

---

## 快速开始

### 一、安装光学皮肤与动效守护套件（`orca-obsidian-prism/`）

```bash
git clone https://github.com/Tisu769871669/orca-obsidian-prism.git
cd orca-obsidian-prism/orca-obsidian-prism

# 1. 一键安装（为本机 Orca 快捷方式配置 --remote-debugging-port=0、配置开机静默守护并启动后台守护进程）
npm run install:skin

# （可选）如果不希望写入开机自启脚本，可传入 --no-startup：
# node ./install.mjs --no-startup

# 2. 重启 Orca 使本地调试端口生效（也可手动关闭 Orca 后从桌面/任务栏快捷方式重新打开）
npm run restart:orca
```

其他常用命令：

```bash
# 单次手动注入（不驻留守护进程）
npm run inject

# 前台/手动运行守护进程
npm run daemon

# 一键彻底卸载（停止守护进程、清理窗口注入、删除自启脚本并 100% 还原快捷方式原始参数）
npm run uninstall:skin
```

### 二、安装 Orca 原生主题插件（`obsidian-prism-themes/`）

将仓库内的 [`obsidian-prism-themes/`](./obsidian-prism-themes) 目录复制到你的 Orca 插件目录，或在 Orca 的插件设置中以本地插件方式加载该目录，随后在 Orca 主题设置中选择任意一套 `Obsidian Prism` UI 主题与终端主题即可。

---

## 可选：接入自建远端遥测与 CC Pro 显式代理

开源版本默认以**纯本地只读统计模式**运行，不会向任何私有云端发起请求；官方 **Claude Code Pro（`cc-pro`）** 只读配额亦严格遵循 Fail-Closed 原则，无显式代理配置时绝不直连外网。

如果你自行部署了兼容的远端遥测/健康检查服务（支持可选的 `quotas.magpie_providers` 多池与 `quotas.cc_pro` 字段），或需要为本机 Claude Code Pro 配额查询指定显式代理，可在 [`orca-obsidian-prism/`](./orca-obsidian-prism) 目录下复制模板文件并按需填写（`local.config.json` 与 `user-config.state.json` 均已被 `.gitignore` 忽略，不会进入 Git 版本库）：

```bash
cp ./orca-obsidian-prism/local.config.example.json ./orca-obsidian-prism/local.config.json
```

配置字段及对应环境变量（环境变量优先级高于 `local.config.json`）：

| 配置字段 | 对应环境变量 | 说明 | 默认值 |
| :--- | :--- | :--- | :--- |
| `telemetryEndpoint` | `ORCA_PRISM_TELEMETRY_URL` | 可选远端配额与会话遥测 API（支持 `?live=0` / `?live=1` 及可选 Magpie 多池） | `""`（禁用） |
| `cloudHealthUrl` | `ORCA_PRISM_CLOUD_HEALTH_URL` | 可选远端云节点健康检查端点（如 `/health`） | `""`（禁用） |
| `cloudLabel` | `ORCA_PRISM_CLOUD_LABEL` | 连接状态提示中显示的云节点名称 | `"云端遥测"` |
| `ccProProxyUrl` | `ORCA_PRISM_CC_PRO_PROXY` | 可选 CC Pro OAuth 查额显式代理（支持 `http://`、`https://`、`socks5h://`；亦可读入 `user-config.state.json` 或托管 `settings.json`，且绝不注入渲染进程） | `""`（禁用直连） |
| `cloudHostAliases` | `ORCA_PRISM_CLOUD_HOSTS` | 逗号分隔或数组：视为同一主云端宿主的别名列表 | `[]` |
| `localHostAliases` | `ORCA_PRISM_LOCAL_HOSTS` | 逗号分隔或数组：视为本机宿主的别名列表 | `[]` |

---

## 测试与上游同步机制

项目内置 12 套零外部依赖单元测试（覆盖配额解析、CC Pro 显式代理与静态脱敏检查、多池防串池路由、遥测视图模型、新版推理滑块桥接、单飞去重、本地配置降级、会话级 KV 防串台与 Plan A 审计、流式遥测、快捷方式无损往返、Compact 顾问与上游 `vendor/` 契约验证）：

```bash
cd orca-obsidian-prism
npm test
```

上游同步与契约门禁脚本位于 [`orca-obsidian-prism/scripts/sync-upstream.mjs`](./orca-obsidian-prism/scripts/sync-upstream.mjs)，配合 [`orca-obsidian-prism/upstream-lock.json`](./orca-obsidian-prism/upstream-lock.json) 锁定上游 `RMvdesi/obsidian-prism` 对应版本的全部 27 个 `vendor/` 模块及法律声明：

```bash
# 检查本地上游克隆目录相对于当前基线的差异（--check / --triage / --sync --dry-run）
node ./scripts/sync-upstream.mjs --check --upstream-dir <上游本地目录>
```

---

## 仓库目录结构

```text
.
├── LICENSE                          # GNU GPL v3.0 完整许可文本
├── NOTICE                           # 本项目修改说明与上游完整 NOTICE 原文
├── THIRD_PARTY_NOTICES.md           # 第三方开源组件与 MIT 上游版权声明全文
├── README.md                        # 中文说明文档
├── README_EN.md                     # 英文说明文档
├── obsidian-prism-themes/           # Orca 原生 6 套 UI 主题与 16 色终端主题插件
│   ├── orca-plugin.json
│   ├── themes/
│   ├── terminal/
│   └── images/
└── orca-obsidian-prism/             # Orca 零侵入 CDP 光学皮肤与动效守护套件
    ├── install.mjs                  # 一键安装（快捷方式与开机静默守护）
    ├── uninstall.mjs                # 一键无损卸载与还原
    ├── restart-orca.mjs             # 以 CDP 参数优雅重启 Orca
    ├── local.config.example.json    # 可选远端遥测配置模板
    ├── upstream-lock.json           # 上游 vendor 模块哈希锁文件
    ├── scripts/sync-upstream.mjs    # 上游差异分级与自动门禁同步工具
    ├── src/                         # Orca 适配层、CDP 客户端、守护进程与光学桥接
    ├── tests/                       # 单元测试与端到端校验脚本
    └── vendor/                      # 上游 RMvdesi/obsidian-prism 原始渲染与物理引擎
```

---

## 开源许可与上游致谢

- 本项目整体（含所有 Orca 适配层代码、脚本与主题清单）严格遵循 **GNU General Public License v3.0 only (`GPL-3.0-only`)** 开源发布，完整协议文本见 [`LICENSE`](./LICENSE)。
- 衷心感谢上游项目 **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)**（原作者 **RMvdesi** 及社区贡献者）构建了卓越的光学、物理与 WebGL2 渲染引擎，以及其所吸收的 MIT 上游社区项目（`0DNANCY/agy-claude-style`、`ATtacK030130/antigrative-dashboard`、`LLYSH-HANNARI/antigravity-Codex-Claude-effort-slider`、`yiheng8023/antigravity-chinese`、`wp3171216237/dsh-TUI` 等），全部原始版权声明与 MIT 许可全文均完整保留在 [`NOTICE`](./NOTICE) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
- 感谢 **[stablyai/orca](https://github.com/stablyai/orca)**（MIT License）提供开放的 Agent 开发环境。
- 如您基于本仓库进行二次分发或衍生开发，请同样遵守 **GPL-3.0-only** 及其第 5、7 条关于公开对应源代码、保留完整版权/NOTICE 声明、标注修改日期及非官方背书的要求。
