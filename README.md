<div align="center">

<br />

<img src="./docs/screenshots/alcove-mark.svg" width="76" height="76" alt="Alcove desk lamp mark" />

<h1>Alcove</h1>

<p>
  <strong>An offline desktop focus timer, subject checklist, and study log.</strong><br />
  No accounts, no cloud sync, no browser tabs to lose—just one quiet window backed by local SQLite.
</p>

<p>
  <img src="https://img.shields.io/badge/Bun-1.3+-1d211e?style=flat-square&logo=bun&logoColor=eae6dc" alt="Bun" />
  <img src="https://img.shields.io/badge/Svelte-5-9c581e?style=flat-square&logo=svelte&logoColor=fffdf9" alt="Svelte 5" />
  <img src="https://img.shields.io/badge/SQLite-Local-2e6b56?style=flat-square&logo=sqlite&logoColor=fffdf9" alt="SQLite" />
  <img src="https://img.shields.io/badge/Windows-Single_.exe-1d211e?style=flat-square" alt="Windows Single Executable" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4a4942?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#views">Views</a> &nbsp;·&nbsp;
  <a href="#whats-inside">Features</a> &nbsp;·&nbsp;
  <a href="#shortcuts">Shortcuts</a> &nbsp;·&nbsp;
  <a href="#how-it-fits-together">Architecture</a> &nbsp;·&nbsp;
  <a href="#running-locally">Run & Build</a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/focus-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/focus-light.png" />
  <img src="./docs/screenshots/focus-dark.png" width="880" alt="Alcove Focus Desk" />
</picture>

<br />
<sub>Adapts automatically to your GitHub dark or light theme.</sub>

</div>

---

## Views

Alcove pairs a minimal `48px` borderless desk bar with three switchable workspaces and a distraction-free Zen view.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/focus-dark.png" alt="Focus Desk in Evening Walnut theme" />
      <br />
      <strong>Evening Walnut</strong> &nbsp;·&nbsp; Low-glare slate ground with warm brass focus accents
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/focus-light.png" alt="Focus Desk in Daylight Linen theme" />
      <br />
      <strong>Daylight Linen</strong> &nbsp;·&nbsp; Warm oatmeal paper palette with copper and sage cues
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/overview-dark.png" alt="Weekly Overview cadence chart and subject shares" />
      <br />
      <strong>Weekly Overview</strong> &nbsp;·&nbsp; 7-day cadence bars, streak tracking, and subject share
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/zen-mode.png" alt="Zen Focus distraction-free view" />
      <br />
      <strong>Zen Focus (<kbd>Z</kbd> / <kbd>F11</kbd>)</strong> &nbsp;·&nbsp; Hides chrome & sidebar for pure countdown focus
    </td>
  </tr>
</table>

---

## What's inside

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Rhythm & Pacing</h3>
      Configurable focus, short break, and long break durations, <code>-5m</code> / <code>+5m</code> nudges on the fly, long-break interval tracking (<code>Block 1/4</code>), and optional auto-start for breaks or the next focus block.
    </td>
    <td width="50%" valign="top">
      <h3>Subjects & Checklist</h3>
      Color-tagged subjects, per-session topic notes, forgotten-session backfill via <strong>+ Log</strong>, and an inline checklist scoped to your active subject so tasks stay tied to real blocks.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Web Audio Engine</h3>
      Built-in synthesizer produces soft end-of-block chimes alongside brown noise and filtered rain generators with independent volume sliders—zero downloaded MP3s or network requests.
    </td>
    <td width="50%" valign="top">
      <h3>Frameless Win32 Desktop Host</h3>
      Custom borderless window built with <code>webview-bun</code> and <code>bun:ffi</code> (<code>user32.dll</code> + <code>dwmapi.dll</code>), supporting Aero snap, edge resize, drag-to-unmaximize, and smooth Zen fullscreen.
    </td>
  </tr>
</table>

---

## Shortcuts

Every primary action stays on the keyboard while the timer is on screen.

| Shortcut | Action | Notes |
| :---: | :--- | :--- |
| <kbd>Space</kbd> | Start / pause countdown | Ignored while typing in inputs |
| <kbd>R</kbd> | Reset current block | Restores configured duration |
| <kbd>S</kbd> | Skip to next mode | Focus → Short / Long break |
| <kbd>M</kbd> | Cycle ambient sound | Off → Brown noise → Rain |
| <kbd>Z</kbd> / <kbd>F11</kbd> | Toggle Zen Focus | Enters fullscreen on desktop |
| <kbd>Esc</kbd> | Exit Zen / fullscreen | Returns to the regular desk |
| <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> | Switch mode | Focus / Short / Long *(when paused)* |
| <kbd>?</kbd> | Desk & shortcuts menu | Quick theme toggle & key reference |

---

## How it fits together

Vite bundles the Svelte UI into a single HTML file (`dist/index.html`) that `index.ts` embeds directly inside a standalone Windows GUI executable (`out/Alcove.exe`). When opened in a standard browser via `bun run dev`, the frontend transparently swaps the SQLite IPC bridge for an in-memory fallback store.

```mermaid
flowchart LR
    UI["Svelte 5 UI<br/>(src/App.svelte)"] <-->|WebView IPC| Host["Bun Host<br/>(index.ts)"]
    UI -->|AudioContext| Sound["Synth & Noise<br/>(src/audio.ts)"]
    Host -->|bun:sqlite| DB["Local Store<br/>(study-tracker.sqlite)"]
    Host -->|bun:ffi| Win["Win32 + DWM<br/>(src/window.ts)"]
```

---

## Running locally

Requires [Bun](https://bun.com) v1.3+. On Windows 10/11, Microsoft Edge WebView2 is used for desktop rendering.

```bash
git clone https://github.com/Rhythm2310/Alcove.git
cd Alcove
bun install
```

<table>
  <tr>
    <th>Command</th>
    <th>What it runs</th>
  </tr>
  <tr>
    <td><code>bun run dev</code></td>
    <td>Starts Vite dev server (browser mode with in-memory session storage)</td>
  </tr>
  <tr>
    <td><code>bun start</code></td>
    <td>Builds <code>dist/index.html</code> and opens the desktop WebView window</td>
  </tr>
  <tr>
    <td><code>bun test</code></td>
    <td>Runs database, timer, analytics, CSV safety, and Win32 geometry tests</td>
  </tr>
  <tr>
    <td><code>bun run compile</code></td>
    <td>Builds standalone <code>out/Alcove.exe</code> with the Windows GUI subsystem patched in</td>
  </tr>
</table>

<details>
<summary><strong>Where data & CSV exports are saved</strong></summary>

- **Compiled Windows binary (`out/Alcove.exe`):** stores `study-tracker.sqlite` and exported `study-log-YYYY-MM-DD.csv` files under `%LOCALAPPDATA%\Alcove\`.
- **Local dev (`bun start`):** stores `study-tracker.sqlite` in the repository root (ignored by `.gitignore`).
- **Browser dev (`bun run dev`):** uses an ephemeral in-memory store and triggers browser downloads for CSV exports.

</details>

---

<div align="center">
  <sub>Released under the <a href="./LICENSE">MIT License</a>.</sub>
</div>
