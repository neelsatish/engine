<div align="center">

<img src="ui/panel/engine-wordmark.png" width="360" alt="Engine">

<h1>Engine Desktop</h1>

<p>A voice and screen assistant with a pixel-art control panel.</p>

<p>
<img alt="Platforms" src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-desktop-1f883d?style=flat-square">
<img alt="Models" src="https://img.shields.io/badge/Gemini%20%C2%B7%20Claude%20%C2%B7%20ChatGPT%20%C2%B7%20local-models-d97757?style=flat-square">
<img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-0969da?style=flat-square">
</p>

<p><a href="#build-engine">Build Engine</a> · <a href="#second-brain">Second brain</a> · <a href="#models">Models</a> · <a href="#safety">Safety</a></p>

</div>

## Windows installer

**[Download Engine for Windows x64](https://github.com/neelsatish/engine/releases/latest/download/Engine-windows-x64-setup.exe)** · [Release notes](https://github.com/neelsatish/engine/releases/latest)

Run the installer, then press **Ctrl + Shift + F8** to open the panel. The **App** menu shows the installed version and checks for signed updates.

## Build Engine

Use Git Bash on Windows. Install Rust, Node.js 22+ and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```bash
git clone https://github.com/neelsatish/engine.git
cd engine
(cd brain && npm ci)
./build.sh dev
./app/target/debug/engine.exe --panel  # Windows
```

Build the Windows installer from the repo root with `./build.sh release --target x86_64-pc-windows-msvc --bundles nsis`. Use Tauri CLI 2.12 or later for releases. GitHub Actions builds a draft release from the matching `engine-v…` tag and signs updates when `TAURI_SIGNING_PRIVATE_KEY` is configured. Publishing the draft updates the channel used by installed apps.

The Windows panel opens with **Ctrl + Shift + F8**. Change the binding under **Shortcuts → Open panel**.

On a fresh install, select a provider under **Model** and choose your Obsidian vault under **Second brain**. Turn on the wake word in **Listening** to use **Hey Engine**. On Windows, hold **Ctrl + Alt** and circle part of the screen to share that area with Engine.

The original app is available in the [archived default branch](https://github.com/neelsatish/engine/tree/codex/backup-engine-master-2026-12-06), with its later local changes on the [original app updates branch](https://github.com/neelsatish/engine/tree/codex/engine-original-updates). Engine Desktop retains the upstream [AGPL-3.0 license](LICENSE).

## What's in this repo

| Folder | What it does |
| --- | --- |
| `app/` | The desktop shell (Rust, Tauri 2): windows, tray, hotkeys and updates. |
| `brain/` | The agent (Node): talks to the model, runs tools, keeps you safe, reads and writes the second brain, speaks replies. |
| `ui/overlay/` | What you see on screen: the character, speech bubbles, drawings and the ask bar (`ui/desktop.html` loads it). |
| `ui/panel/` | The settings panel. |
| `ui/onboarding/` | The first-run setup guide. |
| `helpers/windows/` | Voice (speech to text with Parakeet, also used on Linux) and hands (clicking, typing and reading apps). |
| `helpers/macos/` | The same two helpers for macOS, in Swift. |
| `build.sh` | Copies `ui/` into `dist/`, bundles `brain/`, builds the helpers and then the app. |

## How it works

```md
# how-it-works.md

1. Hold ⌃ + ⌥ and talk
2. Engine reads your notes
3. It answers out loud
4. It points, draws or clicks
```

## Second brain

Your notes folder is the memory.

```
your-notes/
├── AGENTS.md
├── _context/
│   └── index.md
├── _raw/
├── _research/
├── projects/
│   └── index.md
└── .agents/
```

```md
# AGENTS.md

- Read _context first
- Cite _raw, never edit it
- Put outputs in _research
```

- Every chat starts with your `AGENTS.md`

## Shortcuts

```md
# shortcuts.md

talk       ⌃ + ⌥        Ctrl + Alt
highlight  ⌃ + ⌘        (Mac: hold and circle)
type       ⌥ + ⌘        Ctrl + Shift
show       ⌃ + ⌥ + S    Ctrl + Shift + S
```

## Models

```md
# models.md

- Gemini    free key, AI Studio
- Claude    subscription
- ChatGPT   subscription
- Local     Ollama, LM Studio
```

- Free Gemini key: [AI Studio](https://aistudio.google.com/apikey)
- Local models need vision, tool calls, **32k+ context**

## Safety

Risky things start off. Defaults:

```jsonc
// Change them in the panel. Fixed rules can't be turned off.
{
  "allowActions": false, // file edits, commands, app control
  "skipAllow":    false, // risky steps ask you first
  "rawReadOnly":  true,  // fixed: _raw is never written
  "telemetry":    false  // fixed: nothing goes to the developer
}
```

- Data goes only to the model you pick ([PRIVACY.md](PRIVACY.md))

## Settings

- Starters to copy into `~/Engine Data/Data/settings.json` (keys stay in the keychain): [Classic](docs/settings.classic.example.json), [Live](docs/settings.live.example.json)

---

## Credits

- Based on [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai
- Agent: Ken Kai's [gg-framework](https://github.com/KenKaiii/gg-framework)
- Some parts adapted from Jarvis (AGPL-3.0); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- License: [AGPL-3.0](LICENSE). Share source if you ship changes
- Other licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

<sub>Art by Ken Kai. Not affiliated with Marvel, Disney or Valve. [Takedown request](https://github.com/neelsatish/engine/issues)</sub>

<p align="center"><sub>Made by <a href="https://github.com/neelsatish">Neel</a></sub></p>
