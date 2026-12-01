# Notes: group-break-screen-settings

Context: owner requested moving Pause focus when locked above Show break screen and
grouping Pause media on break screen beneath the latter. Only the media setting
depends on Show break screen; focus locking remains independent.

## Agreement

- Approved in chat: order Notify on completion, Chime on completion, Pause focus
  when locked, Show break screen, Pause media on break screen. Visually indent
  the media setting and disable its control when Show break screen is off.
- Preserve the saved pauseMedia preference when disabled; re-enable it when
  Show break screen is on. Do not change service/media policy, translation labels
  or other behavior.
- Keyboard and mouse must respect availability; skip the disabled row while
  navigating and move the cursor back to Show break screen on disable.
- TDD: targeted, carried forward from the owner's explicit selection for the
  preceding UI copy change in this conversation. Test order and dependent
  interaction before editing production QML.

## Evidence

- Baseline commit `f5f6699`: 74/74 tests passed (37 model, 20 service, 17 UI).
- Targeted TDD red: 16 UI tests passed and 5 failed on old order, disabled-row
  navigation, relocation, stale keyboard activation, and absent mouse enable
  binding. Green: 21/21 UI checks. A separate order-consistency test failed
  on the original manifest schema order (21 pass, 1 fail), then 22/22 passed
  after synchronizing the schema with the panel. README settings order matches.
- Final `npm test`: 79/79 (37 model, 20 service, 22 UI). Offscreen
  `python3 tests/service-trials.py`: 17/17. Biome, qmlformat equality and
  diff checks passed. Isolated production plugin validated. QML lint exit 0,
  143 warnings versus 142 before (one extra unqualified outer-id access,
  same existing warning category).
- Actual isolated Quickshell/Wayland: 12 checks each at 1920×1080 and
  1600×900, 24/24 total. Verified order, skip disabled row, re-enable,
  change media preference when enabled, preserve it after disabling the
  parent, relocate keyboard cursor, and independent focus locking.
  [Disabled/enabled comparison](../evidence/2026-11-30-group-break-screen-settings/media-control-disabled-enabled.png):
  the indented media row and its wrapped description fit at both tested
  heights; disabled row is visibly dimmed. Existing 720p clipping tracked
  separately in [work queue](../work.md).
- No changes to model, service, translation keys, setting defaults, or
  persisted formats. No live shell restart, lock, media playback or push.

## Current handoff

- Completed: grouped dependent control; settings order synchronized; automated
  and isolated-render verification passed. Local commit only.
- Next action: none for this change.
