# Orca Obsidian Prism (Unofficial Community Port for Orca)

[简体中文](./README.md) | **English**

[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-blue.svg)](./LICENSE)
[![Upstream: RMvdesi/obsidian-prism](https://img.shields.io/badge/Upstream-RMvdesi%2Fobsidian--prism-8b5cf6.svg)](https://github.com/RMvdesi/obsidian-prism)
[![Target: stablyai/orca](https://img.shields.io/badge/Target-stablyai%2Forca%20(MIT)-0ea5e9.svg)](https://github.com/stablyai/orca)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-22c55e.svg)](https://nodejs.org/)

> **Non-Affiliation & Non-Endorsement Disclaimer**
>
> This repository is an **unofficial community port** adapting **[Obsidian Prism (`RMvdesi/obsidian-prism`)](https://github.com/RMvdesi/obsidian-prism)** for the **[Orca (`stablyai/orca`)](https://github.com/stablyai/orca)** desktop application, released under **GNU General Public License v3.0 only (`GPL-3.0-only`)**.
>
> This project is **not** affiliated with, authorized by, or endorsed by **RMvdesi / Obsidian Prism** or **Stably AI / Orca**. All upstream optical, physics, and WebGL2 rendering modules in `vendor/` are preserved verbatim with full copyright and license attribution (see [NOTICE](./NOTICE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)).

---

## Visual Preview

| Obsidian Dark | Warm Charcoal | Daylight / Alabaster |
| :---: | :---: | :---: |
| ![Obsidian Dark](./obsidian-prism-themes/images/prism-aura-obsidian.png) | ![Warm Charcoal](./obsidian-prism-themes/images/prism-aura-warm.png) | ![Daylight Crystal](./obsidian-prism-themes/images/prism-aura-light.png) |

---

## Packages Included

This repository ships two companion packages that can be used together or independently:

| Directory | Role | Highlights |
| :--- | :--- | :--- |
| [`orca-obsidian-prism/`](./orca-obsidian-prism) | **Zero-Invasion CDP Optical UI & Motion Suite** | Injects the Obsidian Prism optical UI, WebGL2 shaders, periodic model picker, effort slider, physical vial, and pixel mascots into Orca via local Chrome DevTools Protocol (CDP), with a live control panel and 100% reversible uninstallation. |
| [`obsidian-prism-themes/`](./obsidian-prism-themes) | **Native Orca Theme Plugin (Manifest v2)** | 6 full 79-token Orca UI themes and matching 16-color terminal themes derived from upstream Obsidian Prism color tokens (Obsidian Dark, Warm Charcoal, Titanium Dark, Daylight Crystal, Warm Alabaster, Titanium Nebula). |

---

## Key Features

### 1. Optical Surfaces & Live Control Panel
- **6 Optical Surfaces × 4 Accent Tones**: Automatically follows the active Orca theme or overrides it with any of the 6 Obsidian Prism optical surfaces, accent tones, 3 corner curvature presets, and 4 ambient glow levels.
- **Titlebar Control Popover & Clean Config Separation (`v2.6.1+`)**: Live toggles persist to a git-ignored `orca-obsidian-prism/user-config.state.json`, keeping the factory [`orca-obsidian-prism/config.json`](./orca-obsidian-prism/config.json) template untouched; toggling the master switch off immediately tears down all injected DOM and styles cleanly.

### 2. Verbatim Upstream Physics, Optics & WebGL2 Engines (`vendor/`)
- **2D & 3D Periodic Model Picker**: 2D flat periodic table and 3D WebGL2 PBR mechanical keyboard selector with OLED sub-display and switch audio feedback.
- **Starfield Reasoning Effort Slider & WebGL2 Crystal Bar (`v2.7.1` Capsule Support)**: 22-particle physics effort rail and Voronoi-faceted refracting crystal bar, adapted for Orca's newer model dropdown capsule effort slider while preserving native Ultracode and quick-action toggles.
- **Conversation Optics & Stream Choreography**: GPU Canvas prism rim lighting around the composer, horizon breathing aura, character matrix ripples, smooth stream text reveal, and FastDOM smooth caret.
- **Pixel Mascots & Habitat Lighting**: Four-species pixel mascot stage (crab, whale, cat, dragon) with dynamic habitat props docked to the composer, workspace footer, or bottom-right corner.
- **Physical Liquid Vial & Telemetry Strip**: WebGL2/Canvas shallow-water vial displaying context utilization, per-session KV cache hit rate, precision TPS / TTFT, and Compact advisor alerts.

### 3. Orca-Specific Adaptation, Multi-Pool Routing & Security Boundaries (`v2.5.7` → `v2.7.1`)
- **Plan A Precision Stream Telemetry & Session-Isolated KV Cache**: Tracks accurate Time-to-First-Token (TTFT) and throughput (TPS) isolated per `conversationKey` scope across session and model switches; read-only incremental scanner for local Antigravity / Codex / Claude (including Orca-managed `claude-profiles`) JSONL transcripts with `cacheRead` / `cacheCreation` breakdown (never touches or locks Orca's SQLite database), ensuring fresh 0-turn sessions never inherit stale averages.
- **Zero-Crosstalk Multi-Provider Pool Routing (`v2.6.0` / `v2.7.0`)**: Deterministic routing across Gemini (AGY), Claude (AGY shared pool), Codex, official **Claude Code Pro (`cc-pro`)**, and optional **Magpie multi-provider quota pools** (both window-based and balance/7-day cost pools).
- **Optional Read-Only CC Pro Quota (Strict Fail-Closed)**: Discovers local Orca-managed `claude-profiles` credentials and queries only when an explicit proxy (`ccProProxyUrl` / `ORCA_PRISM_CC_PRO_PROXY` / profile `settings.json`) is configured via `http(s)` CONNECT or `socks5h://`, never falling back to direct unproxied calls and never exposing `ccProProxyUrl` to the renderer process.
- **Strict Non-Invasive Guarantees**:
  - **Never modifies** any Orca binary or `app.asar` archive;
  - **Never stores, logs, injects into the renderer, or transmits** API keys, cookies, tokens, or proxy credentials to any third party (optional local CC Pro quota checks read the local Claude OAuth token in memory solely to query the official `api.anthropic.com/api/oauth/usage` endpoint when an explicit proxy is configured; logs and error summaries are automatically redacted);
  - Runs in **local-only mode by default** with zero hardcoded private servers or unconfigured outbound calls;
  - Installation only appends `--remote-debugging-port=0` to local Orca shortcuts while backing up original arguments for 100% lossless restoration on uninstall.

---

## Requirements

- **Orca Desktop App**: `>= 1.4.246` (Electron)
- **Node.js**: `>= 22.0.0` (zero external npm dependencies; pure native ESM)
- **Operating System**:
  - **Windows (Full Support)**: Automated shortcut patching, silent logon daemon startup script (`.vbs`), and full rollback uninstaller.
  - **macOS / Linux**: Launch Orca manually with `--remote-debugging-port=0`, then run `npm run daemon` or `npm run inject` inside `orca-obsidian-prism/`.

---

## Quick Start

### 1. Install the Optical UI & Motion Suite (`orca-obsidian-prism/`)

```bash
git clone https://github.com/Tisu769871669/orca-obsidian-prism.git
cd orca-obsidian-prism/orca-obsidian-prism

# 1. Install (adds --remote-debugging-port=0 to Orca shortcuts, sets up silent startup, and starts daemon)
npm run install:skin

# Optional: skip Windows logon startup script
# node ./install.mjs --no-startup

# 2. Restart Orca so the local CDP debugging port becomes active
npm run restart:orca
```

Other scripts:

```bash
# One-shot injection without staying resident
npm run inject

# Run daemon directly
npm run daemon

# Cleanly uninstall (stops daemon, tears down injected UI, removes startup script, restores shortcuts)
npm run uninstall:skin
```

### 2. Install the Native Orca Theme Pack (`obsidian-prism-themes/`)

Copy [`obsidian-prism-themes/`](./obsidian-prism-themes) into your Orca plugins directory (or load it as a local plugin from Orca settings), then pick any `Obsidian Prism` UI and terminal theme in Orca's theme switcher.

---

## Optional: Self-Hosted Remote Telemetry & Explicit CC Pro Proxy Configuration

By default, the open-source release operates in **local-only mode** and makes zero requests to private endpoints. Official **Claude Code Pro (`cc-pro`)** quota checks are also strictly **fail-closed** and never connect directly without an explicit proxy.

If you run your own compatible telemetry / health-check server (optionally serving `quotas.magpie_providers` or `quotas.cc_pro`), or want an explicit proxy for local CC Pro OAuth quota checks, copy [`orca-obsidian-prism/local.config.example.json`](./orca-obsidian-prism/local.config.example.json) to `orca-obsidian-prism/local.config.json` (git-ignored along with `user-config.state.json`) or set environment variables:

| Field (`local.config.json`) | Environment Variable | Description | Default |
| :--- | :--- | :--- | :--- |
| `telemetryEndpoint` | `ORCA_PRISM_TELEMETRY_URL` | Optional remote quota/session telemetry API (`?live=0` / `?live=1`, with optional Magpie pools) | `""` (disabled) |
| `cloudHealthUrl` | `ORCA_PRISM_CLOUD_HEALTH_URL` | Optional remote health endpoint (e.g. `/health`) | `""` (disabled) |
| `cloudLabel` | `ORCA_PRISM_CLOUD_LABEL` | Display label for the remote leg in connectivity tooltips | `"云端遥测"` |
| `ccProProxyUrl` | `ORCA_PRISM_CC_PRO_PROXY` | Optional explicit proxy for CC Pro OAuth quota checks (`http://`, `https://`, `socks5h://`; also honored in `user-config.state.json` or managed `settings.json`, stripped from renderer config) | `""` (direct disabled) |
| `cloudHostAliases` | `ORCA_PRISM_CLOUD_HOSTS` | Array or comma-separated aliases normalized to the primary cloud host | `[]` |
| `localHostAliases` | `ORCA_PRISM_LOCAL_HOSTS` | Array or comma-separated aliases normalized to the local host | `[]` |

---

## Testing & Upstream Synchronization

The project includes 12 zero-dependency unit test suites covering quota parsing, CC Pro explicit proxy & static leak checks, multi-pool routing, telemetry view-model isolation, capsule effort slider bridging, single-flight de-duplication, local-config fallbacks, session-level KV matching & Plan A audits, stream telemetry, shortcut round-trips, compact advice, and upstream `vendor/` API contracts:

```bash
cd orca-obsidian-prism
npm test
```

To audit or synchronize upstream updates from a local clone of `RMvdesi/obsidian-prism` against [`orca-obsidian-prism/upstream-lock.json`](./orca-obsidian-prism/upstream-lock.json):

```bash
node ./scripts/sync-upstream.mjs --check --upstream-dir <path-to-upstream-repo>
```

---

## License & Upstream Credits

- This repository as a whole is licensed under **GNU General Public License v3.0 only (`GPL-3.0-only`)**. See [`LICENSE`](./LICENSE) for the full text.
- Deep appreciation to **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)** (`RMvdesi` and community contributors) for the original optical UI, motion, and WebGL2 engines, as well as the permissively licensed (MIT) upstream projects absorbed therein (`0DNANCY/agy-claude-style`, `ATtacK030130/antigrative-dashboard`, `LLYSH-HANNARI/antigravity-Codex-Claude-effort-slider`, `yiheng8023/antigravity-chinese`, `wp3171216237/dsh-TUI`, etc.). All original copyright notices, `NOTICE` terms, and MIT license texts are preserved verbatim in [`NOTICE`](./NOTICE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
- Built to integrate non-invasively with **[stablyai/orca](https://github.com/stablyai/orca)** (MIT License).
- Any redistribution or derivative work based on this repository must remain open-source under **GPL-3.0-only** and comply with GPL-3.0 Sections 5 & 7 (complete source availability, preserved attribution/notices, prominent modification dates, and non-endorsement).
