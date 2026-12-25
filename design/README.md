# Prism 新外观样图（只是样图，没有接进 src/）

打开 `scene.html?look=ring`（甲 星环）、`?look=isle`（乙 晶岛）、`?look=dawn`（丙 晨线），后面加 `&open` 会同时打开选模型菜单和额度弹窗。窗口按 1707×1067 设计。画面里的对话、项目名和数字都是编的。

| 文件 | 内容 |
|---|---|
| `scene.html` `orca-base.css` | 按 Orca 源码和实机截图还原的界面，只管位置和字号 |
| `looks.css` | 三种外观 |
| `parts.js` `scene.js` | 刻度、星空管、地平线、切面边、宠物打光。都是画一次就停，没有循环 |
| `bake/` | 离线渲染环、岛、水晶的着色器和参数，产物在 `assets/`，界面里不跑 |
| `tools/shoot.mjs` | 截图 |

重新生成：`PW=<playwright-core 路径> CHROME=<chrome 路径> node design/bake/bake.mjs ring`，`… node design/tools/shoot.mjs <输出目录>`。

颜色规矩：冷光（青到紫）是环境和数据；琥珀只表示「你的手在这里」，也就是光标、发送、选中的推理强度。宠物直接用 `vendor/dual-mascot-rig.js` 的像素画，只在外面加了一层光。

来源：

- 字体：[Geist](https://github.com/vercel/geist-font)（许可见 `assets/OFL-Geist.txt`）和 [Jost](https://github.com/indestructible-type/Jost)（改名 “Prism Jost”，许可见 `../orca-obsidian-prism/licenses/OFL-Jost.txt`），都是 SIL OFL 1.1。
- `assets/side-*.webp`：Prism 自己的演示页画面，用 `docs/demo/make.mjs` 拍的，内容是编的。
- `marks.js`：品牌图标取自 [LobeHub Icons](https://github.com/lobehub/lobe-icons)（MIT，许可见 `../orca-obsidian-prism/licenses/MIT-lobe-icons.txt`）。商标归各自所有者，只用来标明额度属于哪一家。
- 其余图片都由 `bake/` 里的着色器生成。
