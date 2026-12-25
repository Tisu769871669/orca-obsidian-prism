# Orca Obsidian Prism

**简体中文** | [English](./README_EN.md)

给 [Orca](https://github.com/stablyai/orca) 桌面版换一套外观：对话底部变成一道晨线，发送键是线上的星，额度、速率和上下文就在输入框旁边。不改 Orca 的任何文件，随时能一键关掉或卸载。

![打字、发送、生成、拖动推理强度](./docs/images/horizon.webp)

> 社区做的非官方移植，移植自 RMvdesi 的 [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)，与 RMvdesi、Stably AI / Orca 都没有隶属或背书关系。许可证 GPL-3.0-only。

## 长什么样

| 晨线（默认），深色 | 晨线，浅色 |
| :---: | :---: |
| ![晨线深色](./docs/images/horizon-dark.webp) | ![晨线浅色](./docs/images/horizon-light.webp) |
| **推理强度滑块** | **额度面板** |
| ![推理强度滑块](./docs/images/effort.webp) | ![额度面板](./docs/images/quota.webp) |

喜欢光晕和流光边的，可以在面板里换成「经典」外观：

![经典外观](./docs/images/classic-dark.webp)

以上都用[演示页](./docs/demo)拍摄，跑的是本仓库的真实代码，对话、项目名和额度是编的。

## 能做什么

- **两套外观**：晨线安静、省显卡，经典有光晕、波纹和流光边。深浅色跟着 Orca 走，也能单独选配色。
- **读数就在手边**：剩余额度、生成速率、缓存命中和上下文占用，点开看详情。
- **推理强度滑块**：拖动选档，点一下就切换。还有元素周期表式的选模型面板。
- **像素宠物**：螃蟹、小猫、虎鲸、小龙，站在输入框上方，也可以隐藏。
- **一键总开关**：关掉后界面立刻回到 Orca 原样。
- **中文和英文**：默认跟着 Orca 的界面语言，也能在面板里手动选，马上生效。

每一项的细节见 [功能说明](./docs/features.md)。

## 安装

需要 Orca 桌面版 1.4.258 以上、[Node.js](https://nodejs.org/) 22 以上和 Git。没有其他依赖，不用跑 `npm install`。

### Windows

```bash
git clone https://github.com/Tisu769871669/orca-obsidian-prism.git
cd orca-obsidian-prism/orca-obsidian-prism
npm run install:skin
```

然后等 Orca 里的任务跑完，完全退出它，再从桌面或任务栏的快捷方式打开。几秒后右上角出现 **Prism** 按钮，就装好了。

安装只做三件事：给 Orca 的快捷方式加上 `--remote-debugging-port=0`（原参数会备份）、写一个开机自启脚本、启动后台程序。不想开机自启，就改用 `node ./install.mjs --no-startup`。

### macOS / Linux

命令相同，但不会改快捷方式，也没有开机自启。装完后完全退出 Orca，自己带参数打开：

```bash
open -a Orca --args --remote-debugging-port=0        # macOS
orca-ide --remote-debugging-port=0                   # Linux
```

重启电脑后，再跑一次 `npm run install:skin` 启动后台程序。

### 没出现？

在 Orca 开着的时候运行 `npm run check:orca`。它只读不改，会告诉你卡在哪一步。

## 改设置

点右上角的 **Prism** 按钮，改了立刻生效，自动保存在 `orca-obsidian-prism/user-config.state.json`。这个文件不会进 Git，更新也不会动它。

接自建额度接口、给官方额度查询配代理，见 [可选配置](./docs/configuration.md)。

## 更新

```bash
git pull
npm run install:skin
```

设置会保留。改了什么见 [更新说明](./CHANGELOG.md)。

## 卸载

```bash
npm run uninstall:skin
```

它会停掉后台程序，把打开着的窗口恢复原样，删掉自启脚本，还原快捷方式。然后删除整个文件夹即可。请先卸载再删文件夹，否则快捷方式的原参数没处还原。

## 安全

- 不改 Orca 的程序文件，也不改 `app.asar`。
- 默认只读本机数据。没有内置任何服务器地址，也不上传对话、密钥或账号。
- 外观靠 Orca 的本机调试端口工作。端口只在本机开放，但**本机的其他程序也能连上它**，介意的话不要安装。
- 官方 Claude 额度查询默认关闭，只有你配了代理才会请求 `api.anthropic.com`。

## 只想要配色

[`obsidian-prism-themes/`](./obsidian-prism-themes) 是 Orca 原生主题插件，有 6 套界面配色和 6 套终端配色，可以单独用。在 Orca 里打开 **设置 → 插件**，启用插件后选择从文件夹安装，选中这个目录，再到外观设置里挑一套。

## 更多

- [功能说明](./docs/features.md) · [可选配置](./docs/configuration.md) · [和 Orca 的兼容情况](./docs/compatibility.md) · [开发与测试](./docs/development.md)

## 许可与致谢

本项目以 [GPL-3.0-only](./LICENSE) 发布。渲染、动效和宠物引擎来自 **RMvdesi** 的 [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)，`vendor/` 里是未经修改的原文件。它吸收的 MIT 项目与全部版权声明见 [NOTICE](./NOTICE) 和 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)；字体和品牌图标的来源见 [licenses/](./orca-obsidian-prism/licenses)。

再分发或改作时，请同样遵守 GPL-3.0-only：公开对应源码，保留版权与 NOTICE，标明修改，并保留非官方声明。
