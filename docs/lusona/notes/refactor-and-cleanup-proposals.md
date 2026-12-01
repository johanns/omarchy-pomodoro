# Notes: refactor-and-cleanup-proposals

Context: owner requested a code cleanup review and preview before implementation.

## 2026-11-30 — Refactoring candidates

### Scope and evidence

- Reviewed plugin source, test infrastructure and existing behavior agreements at
  commit `64f089c`. Two specialist reviews covered the model and UI.
- `npm test`: 63/63 passed (36 model, 19 service, 8 UI contract).
- Read-only Biome check of four JS source/test files: passed.
- `qmllint -I .qml-imports *.qml`: exit 0, 141 existing warnings.
- `omarchy plugin validate .`: rejected the existing
  `node_modules/.bin/biome` symlink. Validation of a temporary copy containing
  the production QML, model, manifest and translations passed.
- No desktop or live lock/media trials run. Existing untracked screensaver
  investigation notes left untouched.

### Review proposals

1. `Panel.qml:43–55,650–667`: define behavior setting keys once, derive
   cursor rows and widths from the list, and use it for the toggle repeater.
   Preserve ordering, selected-preset landing and column clamping.
2. `Panel.qml:232–239`, `BreakScreen.qml:81–99`: put the exact R, S/N
   and E shortcut mapping (both cases) in a shared pure helper. Preserve the
   overlay's Space, Esc, visibility guards and event acceptance, and panel
   action dispatch. Also consolidate the identical digit conversion in
   `Panel.qml:65–67` and `BreakScreen.qml:32–34` through a formatter callback;
   preserve live locale bindings and ASCII-only digit replacement.
3. `Model.js:378–389,452–479`, `Service.qml:28–29,37,69–70,139,145`:
   share phase/running/held derivation from sessionState; keep legacy migration
   order and validation. Omit the three ignored phase/running/lockHeld fields
   from the serializer input at `Service.qml:392–402`, not its output.
4. `tests/service.test.js:357–507,536–549`: reuse the existing player fixture
   for identical media mocks (retain any differing capabilities and initial
   states). Keep all assertions and test cases.
5. Separate, higher-risk follow-up: `Model.js:302–320` retains two obsolete
   media decision paths. The only production call to mediaOnBreakScreen
   always passes false for breakRanOut; mediaOnBreakEnd has no production
   caller. Confirm no external/parity consumer before changing the two
   internal interfaces; replace outdated unit expectations only with coverage
   of the actual break-end policy. Preserve the captured-policy decision,
   pending record capacity, deferred ordering and stale lock handling. Media
   owner's acceptance remains pending in the existing work queue.

### Verification and constraints for proposed implementation

- Targeted TDD was recommended at review.
  Add missing characterization coverage while still green: navigation through
  all settings and preset rows, unknown/hidden overlay shortcuts, localized
  digit output and all five persisted states (including contradictory legacy
  flags where relevant).
- Run existing and added tests after each approved increment. Verify lint and
  the isolated plugin tree; compare panel and overlay states visually. For
  shared model/persistence or media changes use independent review and
  regression trials. Preserve IPC names, v1/v2 reads and v3 JSON, count,
  timings, labels, displayed UI, media/lock decisions and settings.
- Keep the explicit transition switch, single service, IPC wrappers and
  shell-injected property. Do not introduce a general-purpose view or state
  framework, rework lock/media scheduling, redesign the UI, or sweep
  QML warnings as part of these changes. A shared plain-text component is
  optional; current owned text elements explicitly select plain text.

## Current handoff

The owner approved changes 1–4 from the review reply and selected targeted TDD. The [refactoring spec](../specs/20261130-consolidate-model-and-view-logic.md) owns implementation and verification. The separate media-policy cleanup remains unapproved.
