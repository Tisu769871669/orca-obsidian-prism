# 晨线外观：怎么测

```sh
node tests/horizon/pages.mjs --part type|pages|look|pets [--shots 存图目录]  # 打字和点击 / 各种页面 / 切换和退回 / 宠物站在弧线上，四段互不依赖
node tests/horizon/english.mjs [--look horizon|classic] [--shots 存图目录]    # 英文界面：6 种宽度和缩放下不截断、不换行、不剩中文；切换语言、卸载
node tests/horizon/daemon.mjs                                             # 真守护进程：设置不被回写、换外观记得住、出错进 daemon.log
node tests/perf/look.mjs --against <2.10.0 目录> --set static             # 经典外观必须逐像素相同
node tests/perf/measure.mjs [--root <2.10.0 目录>] [--look horizon|classic] [--scenes idle,blur,scroll,stream]
node tests/perf/behavior.mjs --part react|life|guard [--look classic]
```

- 仿真页（`tests/perf/mock-orca.html`）的输入区结构照 Orca 1.4.319 的 `native-chat/composer`、`pane/dock` 写。Orca 改了结构，先改它再改 `src/horizon-bridge.js` 的 `anatomy()`。
- 认不出结构的输入框保持 Orca 原样；晨线抛错会整套退回经典，并在 `daemon.log` 记一条。`__orcaPrismDebug.breakHorizon()` 可以故意弄坏一次。
- `look` 没存过就当晨线、`language` 没存过就当自动，只在读的时候这么算。不要把它加进 `DEFAULT_CONFIG`，否则任何一次保存都会把它写进用户的设置。
- `--part pets` 逐帧量脚底到弧线的距离：静止不超过 1.5 像素，走动、跳、拖着时不超过 2 像素。`--verbose 1` 打印每一处的数，`--root <旧版目录>` 量别的版本。
