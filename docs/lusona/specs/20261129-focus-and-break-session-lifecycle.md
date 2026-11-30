# Spec 20261129-focus-and-break-session-lifecycle: Focus and break session lifecycle

Created: 2026-11-29
Updated: 2026-11-29

Kind: bug fix / behavior change
Work item: [completed history](../history/2026-11-week-05.md#2026-11-29--focus-and-break-session-lifecycle)
Context: [product](../product.md), [investigation](../notes/focus-and-break-session-lifecycle.md).

## Agreement

- User and problem: The owner wants to start and stop a whole focus/break session, not
  independently start, pause, or reset arbitrary phases. Today Pause works on breaks,
  Stop aliases Skip, and Reset or Skip can leave an idle break. Starting from the bar
  can therefore launch a break instead of a new focus session.
- Desired outcome: A session begins only with focus, alternates active focus and
  breaks automatically, and ends only when stopped. Focus can pause; breaks cannot.
  Stop always returns to Start focus, even while paused or held by the screen lock.
  Skip advances the current phase and starts the next; it does not stop the session.
- Scope: Timer transitions, countdown and count, panel and bar gestures, break screen,
  shortcuts, IPC, persisted timer state and migration, lock and media effects of
  transitions, documentation and regression tests.
- Exclusions: New settings, changed duration presets, activity detection, changes to
  the 60-second lock-check interval, new media behavior unrelated to transitions,
  visual redesign, statistics/history, macOS implementation and publishing.
- Constraints: Preserve one shared timer across monitors, existing settings and bounded
  state parsing, platform translations, and model test vectors reusable for macOS.
  Prior [preset](20261104-preset-durations-and-break-screen.md),
  [lock](20261106-hold-focus-until-return.md) and
  [media](20261107-pause-media-under-break-screen.md) agreements remain in force
  except where explicitly revised below. Follow the Omarchy plugin guide.
- Completion condition: AC1–AC16 met; model and integration regression checks pass;
  `npm test` and `omarchy plugin validate .` pass; live or simulated desktop trials
  verify the changed controls, lock and media behavior; independent review of the
  shared state/IPC contract and persistence migration; owner accepts the result.
  No push without separate authorization.

### Session states and controls

These names describe observable behavior, not a required implementation representation.

| State              | Countdown                           | Primary action | Other timer actions |
| ------------------ | ----------------------------------- | -------------- | ------------------- |
| Idle               | Full selected focus preset, stopped | Start focus    | None                |
| Focusing           | Running                             | Pause          | Stop, Skip          |
| Focus paused       | Remaining focus, stopped            | Resume         | Stop, Skip          |
| Focus held by lock | Remaining or full focus, stopped    | Resume         | Stop                |
| Break              | Running                             | Stop           | Skip, +5 min        |

Reset count is a separate action, available independently of timer state. Hiding the
break screen changes its visibility, not the session state.

### Transition agreement

| Current state            | Event                                        | Next state         | Countdown / effect                        |
| ------------------------ | -------------------------------------------- | ------------------ | ----------------------------------------- |
| Idle                     | Start / primary timer action                 | Focusing           | Full selected focus preset                |
| Idle                     | Stop, Reset, Pause, Skip, Extend or unlock   | Idle               | No change                                 |
| Focusing                 | Pause / primary timer action                 | Focus paused       | Preserve remaining focus                  |
| Focus paused             | Start, Resume / primary timer action         | Focusing           | Continue remaining focus                  |
| Focusing or Focus paused | Skip                                         | Break              | Full selected break; no completion count  |
| Focusing                 | Natural expiry                               | Break              | Full selected break; increment count once |
| Focusing                 | Lock detected, setting on                    | Focus held by lock | Preserve remaining focus                  |
| Focus paused             | Lock or unlock                               | Focus paused       | Never auto-resume                         |
| Focus held by lock       | Unlock detected / manual Start or Resume     | Focusing           | Continue held focus                       |
| Focus held by lock       | Explicit Pause / turn lock setting off       | Focus paused       | Preserve time; cancel auto-resume         |
| Break                    | Skip                                         | Focusing           | Full selected focus; no completion count  |
| Break                    | Natural expiry, unlocked or lock setting off | Focusing           | Full selected focus                       |
| Break                    | Natural expiry, locked and lock setting on   | Focus held by lock | Full selected focus                       |
| Break                    | Lock / unlock before expiry                  | Break              | Continue uninterrupted                    |
| Break                    | Extend                                       | Break              | +5 min, subject to cap                    |
| Break                    | Hide overlay                                 | Break              | Continue uninterrupted                    |
| Any active state         | Stop / legacy Reset                          | Idle               | Full selected focus, stopped              |

Unlisted timer actions are no-ops. Explicit Start is not the same as the primary
timer action when Break is running; Start during Break has no effect. Only an active
focus expiration or a Skip from Focusing/Focus paused can enter Break.

### Acceptance criteria

- [x] AC1 — Legal states: After every settled transition, the service and both views
  agree on one of the five states above. Idle always means full configured focus,
  not running, with no pending automatic resume. A full-duration manual pause
  remains paused (including Pause immediately after Start); a full-duration lock
  hold remains active and distinguishable from Idle. No paused or ready break exists.
- [x] AC2 — Start only focus: Starting a new session by any supported entry point
  (bar gesture, panel button, keyboard activation or IPC) from Idle begins a full
  focus countdown, never a break. Idle exposes Start focus, not Start break;
  idle Skip and Extend cannot create or prepare a break. No stale or invalid saved
  state may make an idle start select break. Starting while already running has
  no effect; starting while focus is paused or held resumes that focus.
- [x] AC3 — Manual focus pause: Pause freezes remaining focus, including a pause at
  the original duration. Resume continues that remaining time. A manual pause is
  not resumed by lock/unlock or changing the lock setting. Pause in Break or Idle
  has no effect; explicit Pause while lock-held cancels its automatic resume.
- [x] AC4 — Stop: From each active state, Stop resets to Idle using the currently
  selected focus preset, with zero elapsed progress, no deadline, no pause/lock hold,
  no extension, no pending next-phase start, no break screen and no stale hidden-for-break
  flag. It does not start focus until the owner chooses Start focus. Repeated Stop
  is harmless. Stop does not fabricate phase completion, increment or clear the count,
  or issue a completion notification/chime itself (a deadline already reached is
  handled under AC6).
- [x] AC5 — Skip: From Focusing or Focus paused, Skip immediately starts a full break
  without incrementing the count. From Break, Skip immediately starts full focus.
  In Idle or Focus held by lock, Skip has no effect. Skip does not produce a finish
  notification/chime. Unlike Stop it keeps the session active. Manual Skip from
  Break retains the existing explicit-start behavior even if locked.
- [x] AC6 — Natural completion: Expiry of running focus increments the completed-focus
  count exactly once and starts the configured break. Expiry of running break
  starts full focus, subject to AC7. Preserve configured notification/chime on
  natural completion of either phase. No duplicate completion from stale ticks or
  callbacks. If a timer command is handled after the deadline but before the expiry
  callback, settle expiry once first; Stop then ends the resulting session, while
  other commands targeting the expired phase do not also advance the new phase.
- [x] AC7 — Lock behavior: Preserve the existing lock setting, default, check interval,
  unreadable-lock fallback and suspend behavior. Break counts down while locked.
  A lock check pauses running focus only when time remains. Break expiry consults
  the lock when the setting is on; while the result is pending, hold the next focus
  at full duration. If locked, retain the hold; the next unlock check resumes it.
  Turning the setting off during a hold leaves a manual pause. Stop or manual
  override invalidates earlier lock-driven transitions, including a pending break-end
  answer; a stale response cannot start focus after Stop or affect a newer session.
- [x] AC8 — Presets and extension: Idle immediately reflects the selected focus
  preset. Focusing, Focus paused, Focus held and Break keep the active phase's
  duration when settings change; the next matching phase uses the new selection.
  +5 min changes only a running break, preserving progress semantics and the existing
  180-minute remaining-time cap. An unavailable Extend is a no-op.
- [x] AC9 — Count: Maintain the existing persisted count of naturally completed focus
  periods independently of active session state. Stop, Skip, Resume, settings changes,
  and legacy Reset leave it unchanged. A separate, discoverable Reset count panel
  action and existing `resetCount` IPC clear only the count, without altering the timer.
- [x] AC10 — UI: The panel shows state-appropriate labels, status and only legal actions
  in the state table; the bar reflects the same state. Break never displays Pause/Resume
  or phase Reset. Active focus has Stop; idle has Start focus. Keep the current
  theme, duration controls, settings, progress indicator and multi-monitor layout.
  All displayed labels are translated through the existing catalog mechanism and
  keyboard navigation never lands on an unavailable action.
- [x] AC11 — Input equivalence: Panel primary action, its keyboard activation and bar
  right-click use the state table (Start focus / Pause / Resume / Stop). Left-click
  continues to open/close the panel; middle-click invokes legal Skip. Break-screen Space
  or R invokes Stop, S/N invokes Skip, E extends, Esc/backdrop hides. Panel R and legacy
  Reset IPC map to Stop, not resetting a phase or count; S/N invokes legal Skip;
  panel keyboard navigation continues to activate the selected control. Explicit
  IPC `start`, `pause`, `skip`, `stop`, `extend`, `reset`, `toggleTimer` and
  `resetCount` obey the same semantics. IPC `toggle` retains its panel-visibility
  meaning. Diagnostic `finishPhase` completes a running phase only; it cannot start
  an idle session or complete a paused/held phase.
- [x] AC12 — Break overlay and media: Show the overlay on all displays only during
  a running break when enabled and not hidden. Esc/backdrop hides it without stopping
  the timer; Stop and Skip close it immediately. Preserve the accepted media policy:
  explicit manual overlay exits resume only recorded plugin-paused players; locked
  natural break expiry clears the record without resuming; unlocked natural expiry
  resumes eligible recorded players. A stale media decision must not affect a
  newer break's record. No player is started as a consequence of a later unlock
  after a locked natural break expiry.
- [x] AC13 — State restoration: New saved state distinguishes Idle, manual pause at
  full duration, and a lock hold at full duration; restoring any valid state retains
  count, appropriate remaining time and active duration. Running phases retain their
  deadline and elapsed downtime counts; expired running phases follow the existing
  natural-completion and lock behavior once. Idle restore uses the configured focus
  preset after settings arrive. Restore never implicitly starts a manually paused
  or stopped session.
- [x] AC14 — Legacy migration: Read supported existing v1/v2 state and settings,
  including lock holds and media records. Legacy stopped/paused break normalizes
  to Idle at the selected focus preset without starting another phase or changing
  count; clear a discarded break's media record without starting playback at launch,
  following the existing ended-break restoration policy. Legacy stopped focus with
  positive remaining less than duration restores paused; zero or full remaining with
  no lock hold restores Idle (legacy format cannot distinguish immediate pause). A valid lock
  hold restores held focus. Retain current malformed/unknown-state fallback and bounds.
- [x] AC15 — Documentation: README, manifest action description and test hooks describe
  Start focus, Pause/Resume, Stop versus Skip, count reset, shortcuts, IPC behavior,
  supported restoration and lock behavior. Old behavior is not described as current.
  The Omarchy spec is the behavioral reference for future macOS parity work, not an
  authorization to implement it.
- [x] AC16 — Verification: Automated tests cover the transition matrix (including
  invalid actions, expiry/count, preset changes, extension, migration and asynchronous
  lock/media boundaries). Update existing tests and `tests/lock-trials.py` that depend
  on the old Reset/Skip setup, without weakening unaffected assertions. `npm test` and
  `omarchy plugin validate .` pass. Exercise bar/panel and overlay controls, keyboard
  navigation, stop during hold/pending lock, relaunch and media handling through desktop
  trials with the user's timer state protected; report unrun checks rather than claim a pass.

### Decisions and uncertainty

- Accepted by owner, 2026-11-29, chat and question dialog: the proposed matrix, including
  no paused breaks, Stop returning to Idle, Skip starting the next phase, and count
  independent of Stop. Additional chat instruction: starting from the menu bar can only
  start a new focus session, never a break. AC2 makes this invariant apply to every
  entry point without changing the existing panel-opening gesture.
- Revisions: supersede the conflicting parts of the
  [2026-11-04 preset spec](20261104-preset-durations-and-break-screen.md) AC6/AC12/Q5
  (pause a break), [2026-11-05 actions decision](../notes/break-screen-mirrors-panel-actions.md)
  (Stop alias/phase Reset), and [2026-11-06 lock spec](20261106-hold-focus-until-return.md)
  AC4/AC7/AC11 (hold distinct from Idle; no Skip while held; Stop returns to Idle).
  Preserve natural chaining, explicit Skip on a running break, and the lock/media policy.
- Routine details decided for this spec: legacy Reset/R aliases Stop; extend is legal only
  during Break per the matrix (including IPC); Reset count is a separate accessible action.
  Deadline precedence is defined in AC6 to make competing events deterministic. Legacy
  paused-break conversion does not autoplay media on launch. No implementation representation
  or storage format is prescribed; reading supported existing files is required.
- No open behavior question blocks implementation. macOS specification is an older parity
  snapshot; reconciling its full port requirements is outside this change.

### TDD policy

- Level: strict
- Selected by user: owner, 2026-11-29, question dialog: "Strict (Recommended for a state machine)".
- Test-first: every new or changed testable behavior; record failing and passing checks
  for legal and illegal transitions, the start-only-focus invariant, immediate pause,
  stop/skip/count, expiry, lock hold and stale messages, settings/extension, and persisted
  state/migration. Exercise service/IPC behavior through observable checks rather than
  merely restating implementation details.
- Required regression coverage: AC16, including existing media, lock and preset tests;
  inspect QML controls and run desktop trials for UI and effects not covered by automated
  model tests. Required independent review of persistence and shared timer contracts.

### Bug evidence

- Expected: starting a session starts focus; only focus pauses; Stop ends the whole session.
- Observed on source revision `9587694`: break toggle pauses, break Stop starts focus,
  break Reset and focus Skip produce an idle break. Immediate focus Pause can look idle.
  The isolated transition probe reproduced these results and the model suite passed 31 tests.
  See [observed results and method](../notes/focus-and-break-session-lifecycle.md#evidence).
- Impact: after a phase reset or Skip from focus, the generic Start can launch a break;
  no consistent session-ending control exists. The service conflates stopped phases and
  session state. No live UI interaction was performed in the investigation.

## Evidence

- Strict TDD, initial red/green: model red 25 pass / 11 fail then 36/36 pass;
  service red 0/11 then 11/11 pass; UI contract red 0/8 then 8/8 pass.
  Actual assertion failures concerned the old transition, state migration, control and
  shortcut behavior, not setup errors.
- Independent review by a non-implementing agent reproduced the delayed-lock media
  policy, overlapping break record loss, restore-held-with-lock-off and initial settings
  ordering defects. Corrections added regressions first: 12/16 pass then 16/16 pass.
  Re-review found coalesced overlay sync and record-capacity cases (16/18 red, 18/18 green);
  final double-Skip/Hide case (18/19 red, 19/19 green). Independent re-review confirmed
  all findings resolved and the full suite passed.
- Final `npm test`: 63/63 (36 model, 19 service and 8 UI contract).
  Biome check passes; `qmllint -I .qml-imports --max-warnings -1 Service.qml Panel.qml
  BreakScreen.qml` exits 0 with existing static type/qualification warnings.
- [Isolated QML/Wayland and IPC trials](../evidence/2026-11-29-session-lifecycle/README.md):
  17 offscreen QML + 9 actual Wayland UI + 20 actual IPC checks passed. Captures
  inspected. No live user state or playback modified; real lock and media effects
  were simulated. Real Hyprland multi-monitor placement and live playback were not
  directly verified; the owner accepted the delivered behavior in chat.
- Plugin validation passes on a clean deployable source tree; the direct working-tree
  command fails because pre-existing ignored development directories contain symlinks
  (node_modules/.bin/biome and .qml-imports/qs). The validator rejects any symlink in
  a plugin directory; do not remove the development environment to pass the check.
- No outstanding independent review finding. Local implementation commit `102a322`;
  no push or publication.
- Live migration verified after that commit: before restart, the old plugin reported
  idle break at 05:00 with count 9. Backed up the state to
  `/tmp/pomodoro-before-session-lifecycle.PozcTL`, restarted the shell, and checked
  `omarchy-shell jg.pomodoro status`: `sessionState=idle`, `phase=focus`,
  `running=false`, remaining/duration 25:00, count 9. No test commands changed
  the user's live countdown or playback.

## Current handoff

- Authorized work: implementation of the accepted lifecycle, strict TDD, 2026-11-29
  user `lusona:implement` invocation.
- Completed: AC1–AC16 implementation and automated/simulated verification; actual
  live migration preserved the user's nine completed focus periods.
- Human acceptance: accepted by the owner in chat ("accept"), 2026-11-29.
- Delivery: local implementation commit `102a322`; loaded on the user's desktop.
  No push or publication authorized.
- Next action: none for this change.
