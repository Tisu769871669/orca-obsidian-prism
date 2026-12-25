# 开发与测试

纯 Node.js，没有 npm 依赖。以下命令在 `orca-obsidian-prism/orca-obsidian-prism` 目录里运行。

```bash
npm test                                             # 全部单元测试
node tests/horizon/daemon.mjs                        # 真后台程序 + 仿真页
node tests/horizon/pages.mjs --part type             # 晨线页面检查，另有 pages、look、pets 三段
node tests/horizon/english.mjs                       # 英文界面在各种宽度和缩放下放不放得下
```

页面检查需要 Playwright 的 Chromium，或用 `PRISM_CHROMIUM` 指定。写法见 [`tests/horizon`](../orca-obsidian-prism/tests/horizon) 和 [`tests/perf`](../orca-obsidian-prism/tests/perf)。README 的图用 [`docs/demo`](./demo) 重拍。

## 目录

| 目录 | 内容 |
| :--- | :--- |
| `orca-obsidian-prism/src/` | Orca 适配层、后台程序和晨线 |
| `orca-obsidian-prism/vendor/` | 上游原文件，由 `upstream-lock.json` 锁定，不要改 |
| `obsidian-prism-themes/` | Orca 原生主题插件 |
| `design/` | 晨线的设计稿和原型，不参与运行 |

## 界面文字

中文直接写在代码里，外面包一层：`tr('还剩 {0}', 数)`。英文写在 [`src/i18n-en.js`](../orca-obsidian-prism/src/i18n-en.js)，键就是中文原文。加载时就定下来的常量用 `later('原文')`，显示时再 `tr()`。后台程序和命令行照写中文，输出时统一翻。漏包或漏翻，`npm test` 会指出是哪个文件哪一行。

## 同步上游

```bash
node ./scripts/sync-upstream.mjs --check --upstream-dir <上游目录>
```

`--triage` 按影响分级，`--sync --dry-run` 预演同步。
