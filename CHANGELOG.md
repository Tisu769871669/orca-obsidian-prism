# 更新说明

[中文](#中文) | [English](#english)

## 中文

### 2.12.0（2026-12-25，自 2.7.1 以来）

**新外观「晨线」，默认启用**
- 输入框上方是一道地平线：多打几行字它会升高，有字可发时星会亮，正在生成时星变成停止键。
- 推理强度换成弯的星空滑块，额度面板换成双环，剩多少一眼看清。
- 深色、浅色都有。喜欢原来的样子，在 Prism 面板的「外观」里选「经典」。
- 晨线如果出错，会自动退回经典，不影响打字。

**界面支持英文**
- 面板、底栏、弹窗、日志和安装提示都有英文，默认跟着 Orca 的界面语言。
- 在 Prism 面板的「语言」里可以选自动、中文或 English，马上生效。
- 中文界面的文字和排版没有变。

**更省显卡**
- 晨线更省显卡。在一台 RTX 4060 笔记本上和 2.9.0 比，显卡占用：不操作时 5.41% → 1.65%，滚动时 11.31% → 5.23%，生成回复时 8.90% → 2.20%。量的是 2.11.1；2.7.1 没有量过。
- 窗口没有焦点时，动画会原地暂停；最小化后完全停下。
- 滚动长对话和生成回复时，脚本要做的事更少；换会话、换模型后读数更新更快（这两样是在仿真页上量的）。

**设置更可靠**
- 开着几个窗口时，各改各的设置不会互相覆盖。
- 设置写进文件后才算保存；断线或重载后会接着保存。
- 设置文件损坏时会提示，并保留原文件，不再用默认值盖掉。

**额度和读数**
- 官方 Claude 额度跟着 Orca 当前选中的账号走，不会拿别的账号的数来顶。
- 页面上不再出现账号邮箱，只显示短代号。
- 底栏弹窗不再跑到屏幕角落，也不再刚打开就关上。

**安装和卸载**
- 新增 `npm run check:orca`：只读检查这台电脑上的 Orca 能不能用。
- macOS 和 Linux 上，安装会给出能直接照做的命令。
- 能找到放在 OneDrive 桌面上的 Orca 快捷方式。
- 卸载能停掉用 `npm run daemon` 启动的后台程序，之前停不掉。

**其他**
- 引擎同步到上游 Obsidian Prism v1.1.1，选模型面板认得 Gemini Helium。
- 只向 Orca 自己的窗口发送数据，本机的其他网页收不到。
- 已在 Orca 1.4.322 的 Linux 桌面版上验证。

从 2.7.1 升级：`git pull` 后运行 `npm run install:skin`，设置会保留。更新后默认是晨线。

## English

### 2.12.0 (2026-12-25, since 2.7.1)

**A new look, Horizon, on by default**
- A horizon sits above the message box. It rises as you type more lines, its star lights up when there is something to send, and the star becomes Stop while a reply is generating.
- The effort control is now a curved starfield slider, and the quota panel uses two rings so you can see what is left at a glance.
- It comes in dark and light. To keep the previous look, choose Classic under Look in the Prism panel.
- If Horizon ever fails, Prism falls back to Classic and typing is unaffected.

**English interface**
- The panel, readouts, popovers, logs and installer now speak English. By default Prism follows Orca's language.
- Pick Auto, 中文 or English under Language in the Prism panel. It applies at once.

**Lighter on the GPU**
- Horizon asks less of the GPU. On an RTX 4060 laptop, compared with 2.9.0, GPU use went from 5.41% to 1.65% when idle, 11.31% to 5.23% while scrolling, and 8.90% to 2.20% while a reply streams. This was measured on 2.11.1; 2.7.1 was not measured.
- Animations pause when the window loses focus and stop when it is minimized.
- Scrolling long chats and streaming replies take less script work, and readouts update sooner after you switch chats or models (both measured on a mock page).

**More reliable settings**
- Changing different settings in several windows no longer overwrites one with another.
- A change counts as saved only once it is on disk, and saving resumes after a disconnect or reload.
- A damaged settings file is reported and kept, not replaced with defaults.

**Quota and readouts**
- Official Claude quota follows the account selected in Orca and never borrows another account's numbers.
- Account emails no longer reach the page; you see a short code instead.
- Popovers no longer jump to a corner of the screen or close as soon as they open.

**Install and uninstall**
- New `npm run check:orca`: a read-only check of whether Prism can work with your Orca.
- On macOS and Linux, the installer now prints a command you can use as is.
- Orca shortcuts on a OneDrive desktop are found.
- Uninstall now stops a background process started with `npm run daemon`.

**Other**
- Engine synced to upstream Obsidian Prism v1.1.1; the model picker knows Gemini Helium.
- Data goes only to Orca's own windows, not to other local pages.
- Verified on the Linux desktop build of Orca 1.4.322.

To upgrade from 2.7.1, run `git pull`, then `npm run install:skin`. Your settings are kept, and the look becomes Horizon.
