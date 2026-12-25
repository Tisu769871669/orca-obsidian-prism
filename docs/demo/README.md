# 演示页

README 里的图都在这里拍：真实的 `src/` 代码，跑在仿 Orca 的页面上，对话、项目名和额度都是编的。不连真实的 Orca，也不读你的设置。

在仓库根目录运行，需要 Playwright 的 Chromium 和 ffmpeg：

```bash
node docs/demo/make.mjs shots /tmp/shots                 # 截图，可以在后面写名字只拍一部分；名字带 -en 的是英文界面
node docs/demo/make.mjs film /tmp/film                   # 动图的每一帧；英文界面用 film-en
ffmpeg -framerate 20 -i /tmp/film/%04d.png -c:v libwebp_anim -quality 96 -loop 0 docs/images/horizon.webp
```

| 文件 | 内容 |
| :--- | :--- |
| `demo.css` | 仿 Orca 的版面，不含 Prism 的样式 |
| `demo.js` | 编出来的内容 |
| `make.mjs` | 截图和录动图 |
