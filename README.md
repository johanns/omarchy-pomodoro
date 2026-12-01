# Pomodoro for the Omarchy shell

Plugin id: `jg.pomodoro`. A focus/break countdown in the bar with a control panel.

Focus periods of 15, 25, 50 or 90 minutes and breaks of 5 (short) or 15 (long)
minutes, picked with one tap in the panel. Each finished phase starts the next one.
A session continues until you choose Stop.
When focus or break time runs out, the plugin can send a desktop notification or
play a chime. It can show a countdown on every monitor during breaks and optionally
pause playing media while the break screen is visible.
With lock pausing enabled, focus pauses while the screen is locked; breaks continue.

## Install

```
omarchy plugin add https://github.com/johanns/omarchy-pomodoro.git --enable
```

Then place it: `omarchy plugin enable jg.pomodoro centerEnd` (or any of `left`,
`centerBegin`, `centerEnd`, `right`, `tray`). Update later with `omarchy plugin update jg.pomodoro`.

Requires Omarchy with the Quickshell shell (`omarchy-shell`).

## Files

| File                   | Role                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `manifest.json`        | Plugin manifest (`service` + `bar-widget` kinds)                                                    |
| `Service.qml`          | The single timer. Holds phase, remaining time, completed sessions; sends notifications; saves state |
| `Panel.qml`            | Bar widget and `KeyboardPanel` with controls and settings                                           |
| `BreakScreen.qml`      | Full-screen break view, one window per monitor, driven by the service                               |
| `Model.js`             | Pure logic: settings bounds, phase order, formatting, state (de)serialization                       |
| `Model.test.js`        | `npm test` runs the logic tests                                                                     |
| `tests/lock-trials.py` | Runs the "Pause focus when locked" cases against the live shell through the test IPC methods        |
| `i18n/en.json`         | Strings. Add `<code>.json` per Omarchy language code                                                |
| `package.json`         | Development scripts and the Biome dev dependency; not needed to run the plugin                      |
| `biome.json`           | Biome format and lint rules for JS, JSON and HTML                                                   |
| `.qmlformat.ini`       | qmlformat settings for the QML files                                                                |

The timer lives in the service, not the widget, because the bar builds one
widget per monitor. Runtime state is saved to
`~/.local/state/omarchy/pomodoro.json` and restored on shell start, so a
running session survives `omarchy restart shell`. State version 3 distinguishes idle,
manual pause (including at full duration), and lock hold. Versions 1 and 2 remain
readable: an old stopped/paused break restores to idle focus with the count preserved
and no media autoplay. An old full-duration stopped focus without a lock hold restores
to idle; the older format cannot distinguish it from an immediate pause.

## Bar widget

- Left click: open or close the panel
- Right click: Start focus, Pause, Resume, or Stop (during a break)
- Middle click: skip to the next phase while focusing, paused, or on a break
- Horizontal bar: glyph plus `mm:ss`. Vertical bar: glyph with minutes left under it

Idle always shows Start focus, never Start break. Stop ends the entire session and
returns to idle focus at the selected preset. Reset count is a separate panel action;
Stop preserves the number of naturally completed focus periods.

## Panel keys

Space or Enter activates the primary action before navigating, or the selected
control after navigating. R stops, S or N skips, E extends a running break, Esc closes.
Use j/k or arrows to move between rows and h/l to move within a row.

## Break screen

With the **Show break screen** toggle on, every monitor shows the break countdown while a
break runs: the phase, time left, a Pac-Man progress row, and Stop (Space or R),
Skip (S or N), and +5 min (E). Breaks cannot be paused. Esc or a click on the
backdrop hides the screen for the rest of that break without stopping the countdown.
Skip starts the next focus period; Stop ends the whole session.

## Completion alerts

With **Notify on completion** on, the plugin sends a desktop notification when focus
or break time runs out. With **Chime on completion** on, the system sound
`/usr/share/sounds/freedesktop/stereo/complete.oga` plays through `pw-play` when a
focus period or break finishes. Stop and Skip do not themselves send a completion
notification or play the chime. A missing player or file is logged and otherwise ignored. Test it with
`omarchy-shell jg.pomodoro chime`.

## Phase changes

A finished focus period starts its break at once, and a finished break starts the
next focus period at once (unless waiting for unlock). Skip starts the next phase
immediately without counting a completion; Stop ends the session. Pause and Resume
apply only to focus. +5 min applies only to a running break and is capped at 180
minutes remaining. Changes to presets affect the next phase, not an active phase.

## Pause focus when locked

With the **Pause focus when locked** toggle on (the default), the plugin asks the shell
whether the session is locked (`omarchy-shell lock isLocked`) once a minute while a
focus period runs or is held. It does not watch mouse or keyboard activity.

- A running focus period pauses at the first check that finds the session locked.
  Up to a minute of locked time can count against it.
- A break that ends while the session is locked leaves the next focus period at its
  full length, held by the lock. The break end reads the lock state at that moment, so this
  also covers a break that ran out during a suspend. Breaks keep running while locked.
- The first check after you unlock continues the paused focus period or starts the held
  one, up to a minute after you log in.
- Start or Resume continues held focus; Pause converts the hold into a manual pause.
  Stop (or legacy Reset) ends the session, including any pending lock-driven resume.
  Turning the toggle off during a hold leaves a manual pause.
- If the lock state cannot be read, the plugin logs a warning and treats the session
  as unlocked.

`status` reports the toggle as `pauseWhenLocked` and a session paused or held by the
lock as `lockHeld`. The explicit `sessionState` is one of `idle`, `focus`,
`paused`, `held`, or `break`.

### Testing without locking the screen

Three IPC methods let you try the lock behavior in seconds:

```sh
omarchy-shell jg.pomodoro simulateLock locked    # every lock read answers "locked"
omarchy-shell jg.pomodoro simulateLock unlocked  # every lock read answers "unlocked"
omarchy-shell jg.pomodoro simulateLock off       # read the real lock state again
omarchy-shell jg.pomodoro checkLock              # run the once-a-minute check now
omarchy-shell jg.pomodoro finishPhase            # complete a running phase as if it ran out
```

The simulated state is not saved; a shell restart returns to the real lock state.
`status` reports it as `simulatedLock`. `python3 tests/lock-trials.py` runs every
case through these methods and reports pass or fail; it changes the live timer and
saves the state file first. Turn **Pause media on break screen** off before running it, or it pauses
your media, and the locked case leaves it paused.

## Pause media on break screen

With **Pause media on break screen** on, supported media players that are playing
(MPRIS players such as browsers, Spotify and mpv) pause when the break screen appears.
It needs **Show break screen** on as well; without the break screen nothing is
paused. The panel places the media toggle underneath Show break screen and disables
it while the break screen is off, preserving the selected media preference for
the next time the break screen is enabled.

When the break screen goes away, the players the plugin paused resume. That covers
the break running out, Esc or a click on the backdrop, Skip, Stop (or legacy Reset), and turning the
Show break screen toggle off. A player you started again yourself, or one that has quit,
is left alone. Players the plugin did not pause are never touched.

With **Pause focus when locked** on, a break that runs out while the session is locked
resumes nothing: the players stay paused for you to start. Unlocking does not
resume them either.

The paused players are saved with the timer state, so a shell restart during a
break still resumes them when the break screen goes away. If the break ended while
the shell was down, they stay paused. For three seconds after the shell starts,
media is left alone while the player list and settings load. A player that starts
while the break screen is already up is not paused. Players are recorded by bus
name; after a reboot during a running break, a player that registers the same name
(for example Spotify) is resumed when that break screen goes away.

`status` reports the toggle as `pauseMedia` and the paused players' bus names as
`mediaPaused`.

## IPC

```
omarchy-shell jg.pomodoro toggleTimer   # start focus, pause, resume, or stop break
omarchy-shell jg.pomodoro start
omarchy-shell jg.pomodoro pause
omarchy-shell jg.pomodoro reset         # legacy alias for Stop; preserves count
omarchy-shell jg.pomodoro skip          # start next phase; no effect while idle or held
omarchy-shell jg.pomodoro stop          # end session; idle focus
omarchy-shell jg.pomodoro extend        # running break: five more minutes, up to 180 left
omarchy-shell jg.pomodoro hideBreakScreen
omarchy-shell jg.pomodoro resetCount    # completed focus periods back to 0
omarchy-shell jg.pomodoro chime         # play the chime now
omarchy-shell jg.pomodoro toggle        # open or close the panel
omarchy-shell jg.pomodoro status        # JSON
omarchy-shell jg.pomodoro simulateLock locked|unlocked|off  # testing, see above
omarchy-shell jg.pomodoro checkLock     # testing: run the lock check now
omarchy-shell jg.pomodoro finishPhase   # testing: complete the running phase now
```

For a Hyprland keybinding in `~/.config/hypr/bindings.lua`, use the command string
directly. The `ipc = "target.method"` form splits at the first dot and does not
work with a dotted plugin id.

```lua
o.bind("SUPER ALT, P", "omarchy-shell jg.pomodoro toggleTimer", "Pomodoro timer action")
```

## Settings

Stored inline on the bar entry in `~/.config/omarchy/shell.json`, written by the
panel. Values outside the bounds are clamped.

| Key               | Default | Values                                             |
| ----------------- | ------- | -------------------------------------------------- |
| `focusMinutes`    | 25      | 15, 25, 50, 90 (other numbers snap to the nearest) |
| `breakLength`     | `short` | `short` (5 min), `long` (15 min)                   |
| `notify`          | true    |                                                    |
| `chime`           | false   |                                                    |
| `pauseWhenLocked` | true    |                                                    |
| `breakScreen`     | false   |                                                    |
| `pauseMedia`      | false   |                                                    |

Keys from version 1.0 (`shortBreakMinutes`, `longBreakMinutes`,
`sessionsBeforeLongBreak`, `autoStartBreaks`, `autoStartFocus`) are ignored. A
version 1.0 state file is migrated on the first start.

## Development

Tools: Node.js and npm for the scripts below (`npm install` installs Biome 2.6.6),
and the Qt 6 QML tools from `qt6-declarative`, which Omarchy already installs. The
`qmlformat` and `qmllint` on `PATH` may be the Qt 5 versions from
`qt5-declarative`; the scripts call the Qt 6 ones in `/usr/lib/qt6/bin`.

| Command                           | What it does                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `npm test`                        | Runs the model, service transition and UI contract tests under Node           |
| `python3 tests/service-trials.py` | Runs real QML service/restoration trials in an isolated offscreen shell       |
| `npm run format:js`               | Formats JS, JSON and HTML with Biome                                          |
| `npm run lint:js`                 | Lints JS, JSON and HTML with Biome and applies its safe fixes                 |
| `npm run format:qml`              | Formats the QML files in place with qmlformat                                 |
| `npm run lint:qml`                | Lints the QML files with qmllint against the shell's `qs.Commons` and `qs.Ui` |

Before a commit, `npx biome check .` reports no errors and `npm test` passes.
Validate deployable files with `omarchy plugin validate .` from a clean checkout;
the validator rejects symlinks in ignored development directories such as
`node_modules` and `.qml-imports`.

Code standards:

- JS, JSON and HTML: Biome's recommended rules, tab indentation, double quotes,
  semicolons. Every `if`, `else` and loop body has braces (`useBlockStatements` is
  an error). Biome formats `docs/` but does not lint it.
- `Model.js` runs in Qt's QML JavaScript engine as well as node. Use only language
  features that Qt 6's engine supports, and check new ones under `qml6`; for
  example, `Object.hasOwn` is undefined in Qt 6.12. For this file Biome's
  `noUnusedVariables` is off (QML reads its top-level declarations through the
  import) and `noPrototypeBuiltins` is off (its fix uses `Object.hasOwn`).
- QML: qmlformat with `.qmlformat.ini`: 2-space indentation as in Omarchy's shell,
  semicolons, no column limit. qmlformat does not add braces, so write `if` bodies
  with braces by hand.
- qmllint needs the shell's modules under a `qs` directory; `lint:qml` links
  `.qml-imports/qs` to `/usr/share/omarchy/shell` (ignored by git). It exits 0 with
  warnings. The current `missing-property` warnings on `QObject` and the
  `uncreatable-type` warning on `PanelWindow` come from the shell's and
  Quickshell's type information. The `unqualified` warnings are references from
  nested components to outer ids, fixed by `pragma ComponentBehavior: Bound` and
  required properties.

Saving `i18n/*.json` applies at once: the catalogs are watched files. Edits to
`Panel.qml`, `Service.qml` or `Model.js` need `omarchy restart shell`. The shell
does rescan the plugin on save, but Quickshell 0.3.2 does not expose
`Qt.clearComponentCache`, so the rescan rebuilds the widget from the cached
component and the saved change does not show.

After `omarchy restart shell`, `python3 tests/lock-trials.py` checks the lock
behavior in the live shell; it changes the timer, saves the state file first, and
prints the command to restore it.
