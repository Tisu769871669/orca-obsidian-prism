# Orca Obsidian Prism

[简体中文](./README.md) | **English**

A new look for the [Orca](https://github.com/stablyai/orca) desktop app. The bottom of the chat becomes a dawn horizon, Send is the star on it, and quota, speed and context sit right beside the message box. It never edits Orca's files, and you can switch it off or uninstall it at any time.

![Typing, sending, streaming and dragging the effort slider](./docs/images/horizon-en.webp)

> An unofficial community port of [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism) by RMvdesi. Not affiliated with or endorsed by RMvdesi or Stably AI / Orca. Licensed under GPL-3.0-only.

Prism speaks English and Chinese. It follows Orca's language, or you can pick one in the panel.

## What it looks like

| Horizon (default), dark | Horizon, light |
| :---: | :---: |
| ![Horizon dark](./docs/images/horizon-dark-en.webp) | ![Horizon light](./docs/images/horizon-light-en.webp) |
| **Effort slider** | **Quota panel** |
| ![Effort slider](./docs/images/effort-en.webp) | ![Quota panel](./docs/images/quota-en.webp) |

If you prefer glows and a prismatic border, switch **Look** to Classic in the panel:

![Classic look](./docs/images/classic-dark-en.webp)

The settings panel:

<img src="./docs/images/panel-en.webp" width="520" alt="Settings panel">

All images come from the [demo page](./docs/demo). It runs this repository's real code with made-up chats, projects and quota numbers.

## What it does

- **Two looks.** Horizon is calm and light on the GPU; Classic has glows, ripples and a flowing border. Both follow Orca's light or dark theme, or a palette you pick.
- **Readouts within reach.** Remaining quota, generation speed, cache hits and context use. Click one for details.
- **Effort slider.** Drag to choose a level. There is also a periodic-table model picker.
- **Pixel pets.** A crab, cat, orca and dragon stand above the message box, or stay hidden.
- **One master switch.** Turn it off and Orca looks untouched again.
- **English and Chinese.** Auto follows Orca; a manual choice applies at once.

See [Features](./docs/features.md) (Chinese) for the details.

## Install

You need Orca desktop 1.4.258 or later, [Node.js](https://nodejs.org/) 22 or later, and Git. There are no other dependencies, so no `npm install`.

### Windows

```bash
git clone https://github.com/Tisu769871669/orca-obsidian-prism.git
cd orca-obsidian-prism/orca-obsidian-prism
npm run install:skin
```

Let any running work in Orca finish, quit Orca completely, then open it from its desktop or taskbar shortcut. When a **Prism** button appears at the top right a few seconds later, you are done.

The installer does three things: it adds `--remote-debugging-port=0` to Orca's shortcuts (backing up the original arguments), adds a startup script, and starts a background process. To skip the startup script, run `node ./install.mjs --no-startup` instead.

### macOS / Linux

Use the same commands. Shortcuts are left alone and nothing runs at startup, so quit Orca completely and open it with the flag yourself:

```bash
open -a Orca --args --remote-debugging-port=0        # macOS
orca-ide --remote-debugging-port=0                   # Linux
```

After a reboot, run `npm run install:skin` again to start the background process.

### Nothing showed up?

Run `npm run check:orca` while Orca is open. It only reads, and it reports which step failed.

## Settings

Click the **Prism** button at the top right. Changes apply at once and are saved to `orca-obsidian-prism/user-config.state.json`, which Git ignores and updates never touch.

To connect your own quota endpoint or set a proxy for official quota checks, see [Optional configuration](./docs/configuration.md) (Chinese).

## Update

```bash
git pull
npm run install:skin
```

Your settings are kept. See the [changelog](./CHANGELOG.md#english) for what changed.

## Uninstall

```bash
npm run uninstall:skin
```

This stops the background process, restores open windows, removes the startup script and puts the shortcuts back. Then delete the folder. Uninstall before you delete it, because the original shortcut arguments are stored inside.

## Safety

- Orca's program files and `app.asar` are never modified.
- By default it only reads data on your computer. No server address is built in, and chats, keys and accounts are never uploaded.
- It works through Orca's local debugging port. The port is open only on your computer, but **other programs on that computer can connect to it too**. Don't install Prism if that worries you.
- Official Claude quota checks are off by default. Prism contacts `api.anthropic.com` only after you set a proxy.

## Just want the colors?

[`obsidian-prism-themes/`](./obsidian-prism-themes) is a native Orca theme plugin with 6 interface themes and 6 terminal themes, and it works on its own. In Orca, open **Settings → Plugins**, turn plugins on, install from a folder, choose this directory, then pick a theme in the appearance settings.

## License and credits

Released under [GPL-3.0-only](./LICENSE). The rendering, motion and pet engines come from [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism) by **RMvdesi**; `vendor/` holds the original files, unmodified. The MIT projects it builds on and all copyright notices are in [NOTICE](./NOTICE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Font and brand-icon sources are in [licenses/](./orca-obsidian-prism/licenses).

If you redistribute or modify this project, GPL-3.0-only applies to you too: publish the corresponding source, keep the copyright and NOTICE files, state your changes, and keep the non-affiliation notice.
