# 和 Orca 的兼容情况

Prism 不改 Orca 的文件，靠认界面结构工作，所以 Orca 升级可能影响它。升级后运行 `npm run check:orca`，就知道哪些还在。

## 核对过的版本

| Orca | 怎么核对的 | 结果 |
| :--- | :--- | :--- |
| 1.4.322 | 官方 Linux 安装包，隔离环境里真实运行 | 注入、晨线、底栏、推理滑块、保存设置、重载、卸载都正常 |
| 1.4.319 | 仿真页按它的源码搭建 | 自动检查通过 |
| 1.4.258、264、270、277、285、315 | 抽查源码 | 输入框和工具栏的结构都在 |
| 1.4.246 | 抽查源码 | 窗口入口和预加载接口在，但没有晨线要认的输入框结构，不建议使用 |

没有验证：Windows 和 macOS 上的 1.4.322，以及真实显卡下的观感。

## 依赖哪些东西

| 用来做什么 | 认什么 | 没有它会怎样 |
| :--- | :--- | :--- |
| 找到窗口 | `out/renderer/` 下的 `index.html`、`space.html`、`popout.html` | 整个外观不出现，日志里有一条说明 |
| 确认开发版窗口 | `window.api.runtime.subscribe` | 只影响从源码运行的 Orca；安装版不要求 |
| 实时速率 | `window.api.runtime.subscribe` | 退回用页面文字估算 |
| 界面语言 | `<html lang>`（1.4.319 起），更早的版本读 `window.api.settings` 里的 `uiLanguage` | 看系统语言，仍可手动选 |
| 输入框 | `.native-chat-composer-card` | 退回用模型按钮推断；晨线不画 |
| 晨线 | `[data-composer-field]`、`[data-native-chat-root]`、`[class~="group/toolbar"]`、工具栏最后一个按钮 | 该输入框保持 Orca 原样 |
| 停止状态 | `[data-native-chat-critical-action="stop"]`、`[data-native-chat-working]` | 星不会变成停止的样子，点击照常 |
| 模型与推理强度 | `[data-composer-control="model"]`、`[data-option-id="effort"]`、菜单里的搜索框 | 用 Orca 原来的菜单 |
| 会话、模型和上下文数据 | React 内部属性 `surface`、`contextUsage`、`sessionId` 等 | 对应读数显示「待读取」 |
| 上下文按钮 | `[data-native-chat-context-usage]`，或以「上下文」「Context」开头的标签 | 点它打开 Orca 自己的卡片 |
| 账号额度 | `button[data-usage-trigger]` | 不显示官方额度 |
| 思考过程的样式 | 以「已思考」「推理」「Thought」「Reasoning」等开头的折叠按钮 | 只少一条装饰线 |

最容易受升级影响的是 React 内部属性，它们没有公开约定。
