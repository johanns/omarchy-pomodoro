# Notes: Focus and break session lifecycle

Context: [preset durations and break screen](../specs/20261104-preset-durations-and-break-screen.md),
[mirrored panel actions](break-screen-mirrors-panel-actions.md),
[lock behavior](../specs/20261106-hold-focus-until-return.md), and
[media behavior](../specs/20261107-pause-media-under-break-screen.md).

## 2026-11-29 — Distinguish ending a session from changing its phase

### Question and scope

- Owner request: focus may be paused; a break cannot be paused; Stop ends the entire session
  and returns to Start focus. Lay out the scenarios before reworking the state machine.
- Scope: current Omarchy model, service, panel, break screen and IPC, including
  automatic transitions, lock handling, restoration, and the completed-focus count.
- No production implementation authorized in this investigation.

### Evidence

Source inspection at commit `9587694`:

- `Service.qml:71`: paused is inferred from `!running && remainingMs < durationMs`.
  It applies to both phases and cannot distinguish a full-duration pause from idle.
- `Service.qml:83–153`: toggle starts or pauses either phase; Reset returns to the current
  phase's configured length; Stop aliases Skip; Skip from focus produces an idle break.
  Reset while already at the start of focus clears the count.
- `Service.qml:253–334`: natural completion chains phases, with a lock hold on
  the next focus where required. Lock checks only pause focus.
- `Model.js`: the saved representation permits stopped or paused break states.
- `Panel.qml` and `BreakScreen.qml`: all controls and IPC forward to the same service, including
  the break screen's Space/Pause, R/Reset and S/Skip. Bar right-click toggles the timer;
  middle-click skips. Esc/backdrop only hides the break screen.
- `npm test`: 31 tests passed, including tests of current Skip and lock behavior.
- Isolated Node VM probe: loaded Model.js and the actual JavaScript function bodies
  from Service.qml, with a fixed clock, state properties and stubs for persistence,
  media, notification and asynchronous lock IPC. Used 25-minute focus,
  5-minute break, count 3, pause-when-locked on. For the lock-end cases called
  the response handler with the current epoch. Outcomes:

| Starting state               | Action                    | Observed next state               | Count |
| ---------------------------- | ------------------------- | --------------------------------- | ----- |
| Break running, 3 min left    | Toggle / Pause            | Break paused, 3 min left          | 3     |
| Break running, 3 min left    | Stop                      | Focus running, 25 min             | 3     |
| Break running, 3 min left    | Reset                     | Break ready, 5 min                | 3     |
| Focus running                | Skip                      | Break ready, 5 min                | 3     |
| Idle focus                   | Skip                      | Break ready, 5 min                | 3     |
| Focus running, full duration | Pause immediately         | Focus not running, reported ready | 3     |
| Focus held at full duration  | Stop, then unlock         | Break ready, 5 min                | 3     |
| Focus running, expired       | Complete                  | Break running, 5 min              | 4     |
| Break running, expired       | Complete, locked result   | Focus held, 25 min                | 3     |
| Break running, expired       | Complete, unlocked result | Focus running, 25 min             | 3     |

A separate read-only source audit agreed with the findings. No live shell timer, display,
media, suspend, IPC or QML integration tests were run. The VM probe does not model QML binding
timing or asynchronous race behavior.

### Conclusion and decisions

The service models two generic phases with running/stopped state rather than an explicit
session lifecycle. This permits both paused and idle breaks and makes Stop a phase transition.

The owner confirmed the proposed transition table and strict TDD on 2026-11-29 via the
question dialog, then explicitly required that starting from the bar can only start focus.
The accepted behavior, compatibility decisions, acceptance criteria and next action now
belong to the [session lifecycle spec](../specs/20261129-focus-and-break-session-lifecycle.md).
The historical decisions in the preset, mirrored-controls and lock records link to the
replacement specification. This note retains the investigation evidence.
