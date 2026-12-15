# Alcove

An offline desktop focus timer, subject checklist, and study log built with Bun, Svelte 5, and SQLite.

No accounts, no browser tabs to lose track of, and no background cloud sync—just a quiet window on your desk that keeps time, tracks what you worked on, and writes everything to a single local SQLite file.

## What's inside

- **Focus & break timer:** Configurable focus, short break, and long break lengths, `-5m` / `+5m` adjustments on the fly, long-break intervals, and optional auto-start for breaks or the next block.
- **Subjects & checklist:** Tag sessions by color-coded subject, attach notes, log forgotten blocks manually, and keep a checklist filtered to the active subject.
- **Weekly Overview & Session Log:** Seven-day breakdown, daily goal progress, streak counter, best study window, session history management, and CSV export (`study-log-YYYY-MM-DD.csv`).
- **Built-in Web Audio engine:** Synthesized end-of-block chimes plus brown noise and filtered rain generators with independent volume controls—no audio asset downloads needed.
- **Frameless desktop window:** Custom borderless Win32 host via `webview-bun` and `bun:ffi` with Aero snap/drag/resize, dark and light themes, and a distraction-free Zen view.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Start / pause timer |
| `R` | Reset current block |
| `S` | Skip to next mode |
| `M` | Cycle ambient audio (off / brown noise / rain) |
| `Z` / `F11` | Toggle Zen focus (fullscreen on desktop) |
| `Esc` | Exit Zen mode or fullscreen |
| `1` / `2` / `3` | Switch between Focus, Short break, Long break (while paused) |
| `?` | Toggle quick shortcuts & theme popover |

## Development

Requires [Bun](https://bun.com) v1.3+. WebView desktop mode on Windows uses Microsoft Edge WebView2 (preinstalled on Windows 10/11).

```bash
bun install
```

Run the frontend in Vite (uses an in-memory fallback store when opened in a regular browser):

```bash
bun run dev
```

Build the single-file bundle and launch the desktop window locally:

```bash
bun start
```

Run the test suite:

```bash
bun test
```

## Building the Windows executable

Compile `Alcove` into a standalone Windows GUI binary (`out/Alcove.exe`) with the console subsystem patched out:

```bash
bun run compile
```

In compiled desktop builds, SQLite data and CSV exports are stored in `%LOCALAPPDATA%\Alcove\` (`study-tracker.sqlite`). During local development (`bun start`), the database sits in the project root and is ignored by git.

## License

[MIT](./LICENSE)
