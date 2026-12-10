# AGENTS.md

This file provides guidance to coding agents (Claude Code, Codex, …) when working with code in this repository.

## Project

GNOME Shell extension (GJS, ESM modules) that polls an Uptime Kuma instance and renders monitor status in the top panel plus a popup. UUID `uptime-kuma-indicator@uptime.dumke.me`, schema id `org.gnome.shell.extensions.kuma`. Targets GNOME Shell 46–51. No npm/test toolchain — everything runs inside `gjs` as loaded by gnome-shell.

The actual extension lives in `uptime-kuma-indicator/`; the repo root is just packaging + docs.

## Common commands

All run from the repo root:

| Command | What it does |
|---|---|
| `make translations` | Compile every `.po` to `.mo` (needed before pack/install) |
| `make pack` | Build `uptime-kuma-indicator@uptime.dumke.me.shell-extension.zip` (strips `.po`/`.pot` from the zip via a backup-restore dance, only `.mo` ships) |
| `make check` | `pack` + run [Shexli](https://pypi.org/project/shexli/) (the static analyzer extensions.gnome.org runs on every upload) on the zip via `uv`; fails on any finding not listed in `.shexli-ignore` |
| `make install` | `pack` + `gnome-extensions install --force` the resulting zip |
| `make clean` | Remove the packaged zip |
| `make release` | Runs `make check`, then tags `v$VERSION` (read from `metadata.json` `version-name`), push tag, create a draft GitHub release with the zip attached (needs `gh` auth) |
| `make tag-release` | `make check`, then the same tag/push without creating a release |

After installing, GNOME Shell must be reloaded — Xorg: <kbd>Alt</kbd>+<kbd>F2</kbd> → `r`; Wayland: log out/in. Then `gnome-extensions enable uptime-kuma-indicator@uptime.dumke.me`.

### Iterating on changes

- Edit a schema key → `glib-compile-schemas uptime-kuma-indicator/schemas` (the `gschemas.compiled` is gitignored).
- Edit a translation → `make translations` (or just `make pack`/`install` which depends on it).
- Test the prefs dialog without reloading the shell: `gnome-extensions prefs uptime-kuma-indicator@uptime.dumke.me`.
- Tail extension logs: `journalctl -f -o cat /usr/bin/gnome-shell | grep -i kuma-indicator`. Log prefix in code is `[kuma-indicator]`. Log level is controlled by the `log-level` GSetting (`error`/`info`/`debug`).
- There is no test suite. The fastest UI smoke test is enabling Demo Data in prefs — `mockMonitors()` from `utils/parsers.js` feeds the indicator without any network.

## Architecture

Three source files do the real work; everything else is plumbing.

### `uptime-kuma-indicator/extension.js` — panel indicator + lifecycle

- `Extension` subclass owns a `MonitorFetcher` and a `GLib.timeout_add_seconds` poll loop driven by the `refresh-seconds` GSetting (min 10s, see schema).
- The `PanelMenu.Button` shows a colored health dot + Up/Down/Total summary; popup is a scrollable `PopupMenu` of monitors with status/latency/relative-time. Status → CSS class via `STATUS_CLASS_MAP` (`ok`/`warn`/`fail`/`unknown`), styled in `stylesheet.css`.
- Suspend/resume handling: subscribes to `org.freedesktop.login1` `PrepareForSleep` over D-Bus and rebuilds the Soup session on resume — important when touching network teardown.
- Optional badge rendering uses `Rsvg` + `Cairo` to rasterize Uptime Kuma SVG status badges to PNG, cached under `$XDG_CACHE_HOME/uptime-kuma-indicator/badges/` with a 10-min TTL.
- Polling is stopped in `disable()`; never start GLib timeouts that aren't tracked for cleanup.

### `uptime-kuma-indicator/utils/network.js` — `MonitorFetcher`

- Single `Soup.Session` (Soup 3) with 8s timeout, 3 retries, 1.6× exponential backoff. Tracks active retry timeouts in a `Set` so `destroy()` can cancel them.
- Dispatches to one of three fetchers based on the `api-mode` GSetting:
  - `status-page` — public `status/{slug}/status.json`, parsed by `normalizeStatusPage` + heartbeat history fetch via `normalizeHeartbeatHistory`.
  - `api-key` — private REST API (default `api/monitor`) with bearer token from Secret Service, parsed by `normalizeApi`.
  - `metrics` — Prometheus scrape at `metrics` (path is hard-locked to default to avoid misconfiguration), parsed by `normalizeMetrics`. Also used opportunistically to extract uptime % from SVG badges (`BADGE_PERCENTAGE_PATTERN`).
- Tokens/API keys are loaded from GNOME Keyring (Secret Service), never from GSettings — keep it that way.

### `uptime-kuma-indicator/utils/parsers.js` — normalizers

Each `normalize*` function converts a different Uptime Kuma response shape into the same monitor record (`{ id, name, status, latency, lastCheck, ... }`) so the UI layer is source-agnostic. `STATUS_PRIORITY` defines worst-first ordering used to compute the aggregate panel state in `aggregateMonitors`. `normalizeStatus` accepts both the numeric Uptime Kuma codes (0=down, 1=up, 2=degraded, 3=maintenance) and string aliases — extend both branches when adding a status.

### `uptime-kuma-indicator/prefs.js` — Adwaita preferences

`ExtensionPreferences` subclass with an Adw fallback to plain Gtk. Builds Connection / Service Selection / Behaviour / About groups. Service Selection auto-fetches the monitor list from the configured endpoint to populate dropdowns — touches `MonitorFetcher`/`normalizeMetrics` from prefs context, so changes to those parsers must keep working without a running shell session.

### Schema and i18n

- `schemas/org.gnome.shell.extensions.kuma.gschema.xml` is the source of truth for every GSetting. Keys are kebab-case; access them via `settings.get_string('api-mode')` etc. Add a key → recompile schemas → reference it from `extension.js` and `prefs.js`.
- `locale/<lang>/LC_MESSAGES/uptime-kuma-indicator.po` plus `locale/uptime-kuma-indicator.pot`. Currently shipped: en, de, sv, ja. Note that `utils/i18n.js` is a stub (`_` is identity, `ngettext` picks by count) — actual gettext binding happens at extension load via the standard GNOME Shell extension i18n machinery, not in this file.

## Versioning / releases

`metadata.json` `version-name` is the human version (e.g. `1.5.1`) and is what `make release`/`tag-release` read. There is also a numeric `version` that GNOME EGO increments — leave alone unless preparing an EGO submission. Bump `version-name` and update the README "What's New" before tagging.

EGO reviewers reject uploads with open Shexli findings without reviewing them, so `make check` must pass before every upload; `release`/`tag-release` enforce it. Never silence a finding by adding it to `.shexli-ignore` unless it is a proven false positive, and give the reason on the same line. Typical trap: synchronous file IO (`GLib.file_get_contents`, `Gio.File.load_contents`, …) in shell code — use the `*_async` variants.

## EGO review guidelines (mandatory)

Every change must comply with the official [extensions.gnome.org review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html). Shexli catches only part of them; the rest is checked by a human reviewer, and any violation gets the upload rejected. Treat the rules below as hard requirements, not style advice.

### Lifecycle (`extension.js`)

- **Constructor / module scope = static only.** The `Extension` constructor may call `super(metadata)` and set fields to `null`, nothing else: no GObjects (not even `Gio.Settings` or `St.Widget`), no signal connections, no main loop sources, no changes to the shell. Module scope may hold constants and plain JS objects (`Map`, `RegExp`, …).
- **`enable()` creates, `disable()` undoes everything `enable()` did.** After `disable()` the shell must be in the same state as before `enable()`.
- **Destroy every object/widget** in `disable()` and set the reference to `null`. Module-scope instances must be destroyed and nulled too; dynamically stored data (`Map`, `Set`, caches) must be cleared.
- **Disconnect every signal**: store each handler id from `connect()` (GSettings, widgets, `global.*`, D-Bus `signal_subscribe`) and disconnect it in `disable()`/`destroy()`. This includes prefs-independent signals connected lazily after `enable()`.
- **Remove every main loop source** (`GLib.timeout_add`, `timeout_add_seconds`, `idle_add`) with `GLib.Source.remove(id)` in `disable()` — *also* sources whose callback returns `GLib.SOURCE_REMOVE`, because `disable()` can run before they fire. Never call `timeout_add`/`idle_add` without storing the id somewhere `destroy()` reaches.
- **No lifecycle flags** like `this._destroyed`, `this._enabled`, `this._alive` — EGO rejected 1.6.2 for exactly this. Instead: cancel pending async operations in `destroy()` (`Gio.Cancellable.cancel()`, `Soup.Session.abort()`) and return early in the callback on `Gio.IOErrorEnum.CANCELLED` (`*_finish()` throws it once the cancellable is cancelled); remove sources and disconnect signals; null the reference to a destroyed object and never use it again.
- No `GObject.Object.run_dispose()` unless unavoidable, and then with a comment explaining the real-world reason.
- Only `session-modes: user` is used — do not add `unlock-dialog`, and never disable selectively per session mode.

### Imports per process

- `extension.js` and everything it imports (`utils/*`) **must not** import `Gtk`, `Gdk` or `Adw`.
- `prefs.js` and everything it imports **must not** import `Clutter`, `Meta`, `St`, `Shell` or anything from `resource:///org/gnome/shell/ui/...`. `utils/network.js` and `utils/parsers.js` are shared by both processes, so they may only use `GLib`/`Gio`/`Soup`/`Secret` and plain JS.
- No deprecated modules: no `ByteArray` (use `TextDecoder`/`TextEncoder`), no `Lang` (ES6 classes, `bind()`), no `Mainloop` (`GLib.timeout_add`).

### IO, processes, logging, privacy

- No synchronous file IO or subprocesses in shell code (`GLib.file_get_contents`, `Gio.File.load_contents`, `replace_contents`, `GLib.spawn_sync`, `Gio.Subprocess.wait`, …) — use the `*_async` variants. Shexli flags this as EGO-X-004.
- No external scripts or binaries, no privileged subprocesses, nothing installed via pip/npm.
- **No excessive logging.** Normal operation (each poll, each fetch, each render) must not write to the journal at the default `log-level`; only real errors and important state changes. Debug output goes through the extension's logger at level `debug`.
- No telemetry, no data sent anywhere except the Uptime Kuma instance the user configured. Tokens stay in the Secret Service.
- The extension does not touch the clipboard; if that ever changes, it must be declared in the description and never be bound to a default shortcut.
- Do not interact with or reload other extensions.

### Code quality (AI-generated code policy)

EGO rejects submissions that look AI-generated. Reviewers specifically look for:

- unnecessary code: dead branches, defensive checks for things that cannot happen, wrappers that only forward, `try/catch` around code that cannot throw, duplicated helpers;
- imaginary API usage: every GJS/GI call must exist in the targeted GNOME Shell versions — verify against the API docs (gjs-docs.gnome.org) or the gnome-shell source, never guess a method name;
- comments that read like prompts or change logs ("Now we …", "Fixed: …", "As requested …", "IMPORTANT: …"). Comments explain *why*, briefly, in the same tone as the existing code;
- inconsistent style: match the surrounding indentation, naming, quoting and structure.

Keep diffs minimal and the maintainer must be able to explain every line.

### `metadata.json` and packaging

- `shell-version`: only released stable versions plus at most one development release; never future versions.
- No unnecessary keys; `donations` may only contain documented keys; `url` points to the GitHub repo; do not add `session-modes`.
- `version` is set by EGO — do not edit it by hand.
- Schema id/path must start with `org.gnome.shell.extensions` / `/org/gnome/shell/extensions`, the file must be named `<schema-id>.gschema.xml` and be included in the zip.
- No unnecessary files in the zip: no `.po`/`.pot`, build scripts, `build/` dirs, screenshots or unused assets. Check `unzip -l` on the packed zip before upload.
- Licensing: GPL-compatible; code copied from other extensions must be attributed in the shipped files. No trademarked logos/artwork without permission.

### Best practices (EGO reviewers enforce these too)

From [gjs.guide best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html); violations are read as signs of AI-generated code and lead to rejection.

- **`destroy()` order:** remove timeouts/sources → disconnect signals → release children/resources → `super.destroy()` last. No guard flag at the top.
- **No pointless `try/catch`:** never wrap code that does not throw in normal operation. `destroy()`, `connect()`, `disconnect()`, `abort()`, `GLib.Source.remove()`, `GLib.mkdir_with_parents()`, `TextEncoder`/`TextDecoder` do not throw. `try/catch` is for `*_finish()`, `JSON.parse()`, and similar calls that really throw.
- **No unnecessary checks:** no `?.()` or `typeof x === 'function'` on own methods or guaranteed APIs; no feature detection for APIs that exist in every supported shell version.
- **Timeouts:** if a function can create a timer more than once, remove the old source *directly* before creating the new one, not somewhere else.
- **No spaghetti cleanup:** the class that creates a signal connection, timeout, `Soup.Session` or `Gio.Cancellable` also cleans it up.
- **Entry point:** keep `enable()`/`disable()` next to each other, keep the `Extension` class small, split logic into modules; no empty placeholder methods.
- **Settings:** `this.getSettings()` without a schema id (it comes from `settings-schema` in `metadata.json`); set `this._settings = null` in `disable()`.
- **GObject subclasses:** `constructor()` instead of `_init()` for new code.
- **UI:** `St.Icon`/`icon_name` in the shell, `Gtk.Image` in prefs; no Unicode emojis as icons, no ASCII progress bars.
- **Formatting/comments:** max. 200 characters per line; no comments that explain trivial code, restate it line by line, or describe what was changed.
- **No duplication:** extract helpers instead of copy-pasting blocks. Prefs-only modules belong in a `prefs/` directory.
- **Avoid subprocesses;** use D-Bus for system services.

### Review history (learn from it)

Rejected uploads and why — check new changes against every entry:

- **1.6.1** — Shexli EGO-X-004: synchronous file IO in `utils/uptime-tracker.js`. → `make check` introduced.
- **1.6.2** — `this._destroyed` flag in `utils/uptime-tracker.js` (best-practices violation), plus a general warning about AI-generated code. Shexli does **not** catch this; only the manual review above does.

Reviews are public at `https://extensions.gnome.org/review/<version-pk>`; the page of any version lists all others. Read the latest one before starting work on a fix release.

### Before every release / EGO upload

1. `make check` passes (Shexli).
2. Walk through the lifecycle rules above for every file touched: each new `connect`, `timeout_add`, `idle_add`, async call and object has a matching teardown.
3. Grep the diff and the touched files for: sync IO, deprecated imports, wrong-process imports, new `console.log`/logger calls at non-debug level, lifecycle flags (`_destroyed`, `_enabled`, …), `try/catch` around non-throwing calls, `?.()`/`typeof … === 'function'` on known methods, and comments that narrate changes.
4. `make install`, reload the shell, enable → use → disable → enable again; check `journalctl -f -o cat /usr/bin/gnome-shell` for errors and log spam. Open the prefs dialog once.
5. `unzip -l` the zip and confirm it contains only what is needed.

## Conventions worth knowing

- ESM only (`import` syntax); GJS resolves `gi://` and `resource:///org/gnome/shell/...` imports.
- All long-running resources (`Soup.Session`, GLib timeouts, D-Bus subscriptions) must be torn down in `destroy()`/`disable()` — leaks survive across enable/disable cycles and can crash the shell on extension reload.
- Don't introduce node/npm tooling; `jsconfig.json` exists only for editor type-checking against Workbench's GJS type stubs.
