# 晨线外观用到的第三方素材

上游的声明在 `../THIRD_PARTY_NOTICES.md`，那份文件被 `upstream-lock.json` 锁着，不要往里加东西；我们自己加的写在这里。

- **Jost**：`src/horizon.css` 内嵌了它的子集（拉丁字母与数字，字重 200–600），字体名改为 “Prism Jost”。许可是 SIL OFL 1.1，全文见 `OFL-Jost.txt`。
- **品牌图标**：`src/horizon-panels.js` 里的 Claude、OpenAI、Gemini、DeepSeek 图标取自 [LobeHub Icons](https://github.com/lobehub/lobe-icons)（npm 包 `@lobehub/icons-static-svg`），许可是 MIT，全文见 `MIT-lobe-icons.txt`。许可只覆盖图标文件，商标归各自所有者（Anthropic、OpenAI、Google、DeepSeek）；这里只用来标明额度属于哪一家，不代表它们认可本项目。
