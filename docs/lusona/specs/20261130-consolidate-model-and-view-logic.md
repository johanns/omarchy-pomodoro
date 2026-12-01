# Spec 20261130-consolidate-model-and-view-logic: Consolidate model and view logic

Created: 2026-11-30
Updated: 2026-11-30

Kind: refactor
Work item: [completed history](../history/2026-11-week-05.md#2026-11-30--consolidate-model-and-view-logic)
Context: [proposals](../notes/refactor-and-cleanup-proposals.md), [lifecycle agreement](20261129-focus-and-break-session-lifecycle.md).

## Agreement

- Outcome: remove repeated session-state predicates, panel behavior row definitions,
  shortcuts and digit conversion, and identical media test fixtures.
- Scope: approved changes 1–4 in the review reply. Obsolete media policy removal,
  feature changes, persistence-format changes, UI redesign, IPC changes and live
  desktop changes are excluded.
- Preserve established lifecycle semantics, exact state JSON and migrations,
  action ordering, navigation, locale updates, shortcut guards, and media/lock
  effects.
- Completion: characterization and regression checks green, isolated plugin
  validation and lint compared with baseline, visual/isolated QML verification,
  independent review of the shared model/persistence change, and local commit
  where permitted. No push or publication.

### Acceptance criteria

- [x] AC1: Derive phase, running and held consistently from sessionState in model
  and service; omit redundant serializer caller fields while preserving output
  and v1/v2/v3 restore behavior.
- [x] AC2: Panel behavior settings have one row definition used by visual and
  keyboard navigation; row order, widths, selected-preset landing and clamps
  remain unchanged.
- [x] AC3: Shared shortcut mapping and digit conversion preserve exact letter
  handling, overlay guards and acceptance, independent Space/Esc handling,
  ASCII-only digit transformation and live locale bindings.
- [x] AC4: Identical media player mocks use the existing factory; no cases or
  assertions are lost.

### TDD policy

- Level: targeted, selected by the owner in chat on 2026-11-30.
- Characterization before production edits: all five persisted states and derived
  flags, navigation through all settings and presets, unknown/hidden overlay
  shortcuts, localized digit output. Existing tests cover lifecycle/media
  behavior; restructuring starts green and stays green.

## Execution

- Independently refactor UI and media test fixtures after baseline checks.
- Integrate UI helper additions before changing model predicates and service
  serializer input. Add model characterization first; rerun model and service
  regression checks after the increment.
- Compare full suite, read-only Biome and QML lint, isolated validation and
  visual rendering with baseline; independent review of the actual diff.

## Evidence

- Baseline commit: `64f089c`. `npm test` passed 36 model, 19 service and
  8 UI tests (63 total); `python3 tests/service-trials.py` passed 17 actual QML
  checks. Baseline isolated Wayland trials passed 5 panel and 4 overlay checks.
- Targeted characterization before production edits: model 37/37 and service
  20/20 passed with exact v3 JSON assertions for all five states, including
  contradictory flags in model inputs. UI 12/12 passed with navigation, shortcut
  guards and localized digit tests against original production logic. Media
  fixture-only change passed 19/19 before and after replacing five mocks.
  No expected-red cycle for a behavior-preserving refactor.
- Final `npm test`: 37 model, 20 service, 12 UI checks (69/69), including all
  previous tests. Offscreen `python3 tests/service-trials.py`: 17/17.
- Isolated Wayland panel and break overlay trials: 9/9 both before and after,
  using actual QML in a temporary headless Sway compositor with a temporary
  state file, no desktop D-Bus session, notifications, chime or media. Compared
  panel captures (idle, focus, paused, break) and break overlay visually; controls,
  order, labels and layout match. First baseline Sway launch in the sandbox
  could not open a Wayland socket; the same isolated trial passed with approved
  execution outside the sandbox (one diagnostic retry, resolved).
- Independent review: zero actionable defects; independently reran 69 automated
  and 17 offscreen checks, traced state migrations and effect ordering, and
  verified the actual QML helper binding updated 01:23 to ۰۱:۲۳ on an isolated
  English-to-Persian language file switch in both baseline and refactored code.
  Applied recommendation to preserve the direct paused-property dependency on
  sessionState; reran suite and offscreen checks.
- Repository-wide Biome check passed. qmlformat output matches all three QML
  files. qmllint exit 0, 142 warnings versus 141 before: one additional standard
  outer-id reference on the behavior-row repeater (same unqualified category
  as existing references); no new missing-property or type warnings.
  Isolated production-only tree passed `omarchy plugin validate`. Direct
  working-tree validation rejects the pre-existing node_modules symlink.
- No live shell restart, desktop state migration, real playback or physical lock
  trial performed or required for this refactor. Existing media setup/acceptance
  and unrelated untracked screensaver notes unchanged.

## Current handoff

- Approved: user requested changes 1–4 and selected targeted TDD in chat.
- Completed: AC1–AC4 and independent review; verification recorded above.
  No human acceptance or live deployment required by this behavior-preserving
  agreement. No push or publication authorized.
- Local commit includes these changes and their records.
- Next action: none for this change; obsolete media-policy cleanup remains a
  distinct unapproved proposal.
