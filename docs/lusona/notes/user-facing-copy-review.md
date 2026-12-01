# Notes: user-facing-copy-review

Context: owner requests clearer copy throughout the Pomodoro plugin, with proposed wording
before editing the product.

## 2026-11-30 — Copy review

### Evidence and scope

- Reviewed `i18n/en.json`, manifest descriptions, Panel.qml, BreakScreen.qml, Model.js,
  Service.qml and README.md at commit `873e833`. A specialist copy review independently
  traced the setting triggers and lifecycle.
- Notification/chime occur on natural completion of a focus period or break, not
  manual Stop/Skip. Lock pausing applies only to focus; break expiry checks the lock
  and can hold the next focus. Focus lock/unlock is checked every minute.
- Media pauses when the break screen appears, not merely when a break begins; the
  break-screen setting must also be on. When hidden/closed, recorded players resume,
  except after natural expiry while locked with focus lock pausing enabled.
- Duration changes apply to the next phase, not a running, manually paused or held
  phase. Break screen's end-time text should not promise a focus start during lock.
- Installed Toggle.qml elides titles and wraps descriptions, nominal panel width
  360 scaled units. No render or runtime checks were run for this proposed copy.

### Approved English UI text

| Item                          | Proposed label or text                                        | Proposed description                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notification                  | Notify on completion                                          | Send a desktop notification when focus or break time runs out.                                                                                                               |
| Chime                         | Chime on completion                                           | Play a short sound when focus or break time runs out.                                                                                                                        |
| Break screen                  | Show break screen                                             | Show a full-screen countdown on every monitor during breaks.                                                                                                                 |
| Pause when locked             | Pause focus when locked                                       | Pause focus while locked and resume after unlock (checked every minute). Breaks continue; if a break ends while locked, focus waits.                                         |
| Pause media                   | Pause media on break screen                                   | Requires Show break screen. Pause playing media when it appears; resume those players when it closes, except if a break ends while locked and Pause focus when locked is on. |
| Focus section                 | Focus duration                                                | Minutes per focus period. Changes apply to the next focus period.                                                                                                            |
| Break section                 | Break duration                                                | —                                                                                                                                                                            |
| Held status                   | Waiting for unlock                                            | Tooltip: Pomodoro: focus waiting for unlock, %1 left                                                                                                                         |
| Focus count (singular/plural) | %1 focus period completed / %1 focus periods completed        | —                                                                                                                                                                            |
| Overlay end time              | Break ends at %1                                              | —                                                                                                                                                                            |
| Overlay escape hint           | Esc or click the background to hide. The break keeps running. | —                                                                                                                                                                            |
| Focus completion notice       | Focus complete                                                | Time for a %1-minute break.                                                                                                                                                  |
| Break completion notice       | Break complete                                                | Next: %1 minutes of focus.                                                                                                                                                   |

Keep Stop, Skip, Pause, Resume, Start focus, Reset count, +5 min and the keyboard hints short.
Their current behavior and button widths do not require a new action label. Keep phases
Focus/Break and other status labels. Synchronize affected manifest descriptions/schema
labels and README terminology, without changing translation keys, settings, gestures or
model behavior. The longer descriptions need a fit check on the existing panel and
overlay at practical screen sizes; shorten wording if required without losing essential
conditions.

## Implementation and verification

- Approved: owner requested “Apply wording changes and verify visual fit” and selected
  targeted TDD in chat on 2026-11-30.
- Scope: approved copy, manifest wording and README terminology only; no settings,
  behavior, layout or translation-key changes. All approved wording applied exactly.
- Baseline: commit `873e833`; `npm test` passed 69/69 (37 model, 20 service, 12 UI).
- Targeted red before catalog edits: 14 UI tests passed, 3 failed on the previous
  settings, duration and manifest copy. Green: 17/17 UI tests passed, including
  exact approved text, placeholders/plural forms, unchanged actions/hints and
  manifest consistency. All 48 translation keys and non-copy manifest values
  match the baseline.
- Final: `npm test` passed 74/74 (37 model, 20 service, 17 UI);
  `python3 tests/service-trials.py` passed 17/17. Repository-wide Biome,
  `git diff --check` and isolated production-only `omarchy plugin validate`
  passed.
- Visual verification used an isolated headless Sway compositor and actual
  Quickshell panel, service and overlay (temporary state, mocked bar host,
  simulated lock, no live session D-Bus, chime, media or notifications).
  Baseline and revised trials each passed 30 behavior checks: six panel and
  four overlay checks at each of 1920×1080, 1600×900 and 1280×720.
- Visual result: all five panel states' titles, settings descriptions, count,
  and controls fit at 1080p and 900p without horizontal truncation or vertical
  clipping. The longer copy wraps and increases panel height by about 43 px in
  the 900p comparison. Overlay text and action row fit at all three resolutions.
  [900p comparison](../evidence/2026-11-30-user-facing-copy/panel-900p-before-after.png)
  · [Five panel states](../evidence/2026-11-30-user-facing-copy/panel-states-900p.png)
  · [720p break overlay](../evidence/2026-11-30-user-facing-copy/break-720p.png).
- No live timer, lock, media, or notification-display test or desktop restart
  performed. Notification formatting verified by catalog tests.

### Follow-up proposal: compact-height panel

- [720p before/after comparison](../evidence/2026-11-30-user-facing-copy/panel-720p-before-after.png):
  both baseline and revised panels clip the bottom behavior settings at 1280×720;
  the overlay fits. The revised panel ends below the viewport; the existing
  panel was already too tall. At 900p the full copy fits, so the approved text
  is retained. No layout fix authorized.
- Proposed outcome: ensure every setting is accessible at short logical screen
  heights without clipping. Define the compact-height behavior, then verify
  keyboard navigation and scrolling/fit at 720p and normal heights, preserving
  current actions and styling. User authorization required.

### Revision after grouping the break screen settings

- Owner feedback: the "Requires Show break screen" sentence is redundant now
  that the media control is visibly nested and disabled when the parent is off.
  Approved in chat on 2026-11-30.
- Replacement: **Pause playing media when the break screen appears; resume those
  players when it closes, except if a break ends while locked and Pause focus when
  locked is on.** The former wording in the approved table records the original
  decision, superseded by this revision.
- Updated the catalog, manifest label and existing exact-copy test. Targeted
  red 21/22 UI checks then green 22/22; full suite 79/79 and Biome passed.
  No QML, model, behavior, or settings changes.

## Current handoff

- Completed: copy changes and requested visual checks; 720p panel limitation
  documented separately as a proposed layout improvement. No separate human
  acceptance or external delivery required.
- Next action: none for this copy change; compact-height panel work requires
  separate authorization. No push or publication authorized.
