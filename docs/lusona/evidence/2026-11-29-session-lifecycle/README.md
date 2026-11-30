# Session lifecycle verification — 2026-11-29

Base revision: `9587694`; implementation and specification in the working tree.
Scope: [session lifecycle AC1–AC16](../../specs/20261129-focus-and-break-session-lifecycle.md).

## Actual QML and IPC trials

- `python3 tests/service-trials.py`: 17/17 passed. Quickshell ran with a temporary
  state file; only the Wayland-only BreakScreen was stubbed. Tested start, pause
  at full duration, skip both phases, break pause rejection, extend, stop, count,
  lock hold, late unlock response, relaunch, changed preset, and v2 break migration.
- A separate headless Sway compositor (1280×720) loaded the actual Service.qml and
  BreakScreen.qml, with notification, chime and media disabled and a temporary state
  file. Four checks passed: break overlay appears, stays visible, Stop returns to
  Idle and closes it, Hide leaves the break running. Visual inspection confirmed
  the countdown, progress, Stop, Skip and +5 min; no Pause/Resume/Reset.
  [Break screen capture](break-screen.png).
- A second isolated Wayland trial (1920×1080) loaded the actual Panel.qml with a mock
  Omarchy bar host, real shell UI components and the same service. Five checks passed:
  idle Start focus; activating primary produced running focus; activating again
  paused focus; S skipped to break; activating primary stopped to idle Start focus.
  The [panel captures](panel-states.png), left to right, are Idle, Focusing, Focus
  paused and Break. Inspected the themed controls, countdown and independent count
  reset; all four action rows fit.
- `tests/lock-trials.py` executed against that isolated shell's actual
  `jg.pomodoro` IPC handlers using `quickshell -p <temporary config> ipc call`
  in place of the live-shell launcher, and with a temporary state path. All 20
  checks passed, including the lock and unlock cases, Stop while held, explicit
  Pause on break, idle rejecting Skip/Extend/finishPhase, and primary Stop on break.

## Boundaries

Actual Qt binding/event-loop, layer-shell rendering and IPC were exercised without
changing the owner's timer. The shell's real lock state was simulated and the
D-Bus session bus was deliberately absent; media playback decisions were exercised
using deterministic player doubles in the service tests. Real Hyprland/multi-monitor
placement and live playback were not observed. The temporary compositor and shell
were stopped at the end of each trial.

## Live migration after local commit

Before reload, the running plugin reported a stopped break at 05:00 with 9
completed focus periods. The state file was copied to
`/tmp/pomodoro-before-session-lifecycle.PozcTL` before `omarchy restart shell`.
After restart, read-only IPC status reported Idle (focus, not running) at 25:00,
the selected focus preset, with count 9. The live timer was not started and
no playback test ran on the user's desktop.
