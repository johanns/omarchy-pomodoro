import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import qs.Commons as Commons
import "Model.js" as Model

// The single timer behind every copy of the bar widget. The bar builds one
// widget per monitor, so the countdown, the phase changes, the chime, the
// notification and the break screen live here, once; the widgets only read
// and call in.
//
// Runtime state is saved to ~/.local/state/omarchy/pomodoro.json, never
// under the plugin directory: a write there would reload the plugin.
Item {
  id: root

  property var shell: null

  // Raw per-widget settings from the bar entry in shell.json, pushed in by
  // the widget. Everything reads the bounded copy in `cfg`.
  property var settings: ({})
  readonly property var cfg: Model.normalizeSettings(settings)

  // Plain initial values: restore() and onCfgChanged assign these; they are
  // not bindings on cfg.
  property string sessionState: "idle"
  readonly property string phase: sessionState === "break" ? "break" : "focus"
  readonly property bool running: sessionState === "focus" || sessionState === "break"
  property double endsAt: 0
  property int durationMs: 25 * 60000
  property int remainingMs: 25 * 60000
  property int completedFocus: 0
  property bool restored: false
  // Esc or Hide on the break screen keeps it away for the rest of the break.
  property bool breakScreenHidden: false
  readonly property bool lockHeld: sessionState === "held"
  // Bumped by every saved state change. A lock read remembers the value it
  // was started under, and its answer is ignored once the state has moved on.
  property int stateEpoch: 0
  // Testing only, set through the `simulateLock` IPC method and never saved:
  // true or false replaces every lock read with that answer; null reads the
  // real lock state.
  property var lockOverride: null
  // Bus names of the media players this plugin paused when the break screen
  // appeared; they resume when it goes away. Saved with the timer state.
  property var mediaPaused: []
  // Each expired break awaiting its lock result owns a separate record.
  // Neither a late answer nor a new overlay can overwrite another record.
  property var pendingMedia: ({})
  // False until a few seconds after restore(): the bar widget pushes the
  // settings and Quickshell loads each player's properties (CanPlay,
  // PlaybackStatus) only after the service starts, and a resume before that
  // finds no player it can resume.
  property bool mediaReady: false
  // Set by the first settings push from the bar widget; until then cfg
  // holds defaults (Break screen off), which would read as "screen gone".
  property bool settingsPushed: false
  // The break screen state media was last paused or resumed for. Phase
  // changes flip breakScreenShown more than once inside one call, so media
  // acts on the settled value at the end of the event, compared with this.
  property bool mediaShown: false
  // Bound at load: Quickshell fills the player list a moment after the
  // first read, so a one-off read when the break screen appears could
  // find it empty. The list is a Qt sequence, not a JS Array; slice copies
  // it into one for Model.js.
  readonly property var mediaPlayers: Mpris.players ? Array.prototype.slice.call(Mpris.players.values) : []

  readonly property bool paused: sessionState === "paused" || sessionState === "held"
  readonly property bool engaged: sessionState !== "idle"
  readonly property real progress: Model.fraction(remainingMs, durationMs)
  readonly property bool breakScreenShown: Model.shouldShowBreakScreen(phase, running, cfg, breakScreenHidden)

  readonly property string chimePath: "/usr/share/sounds/freedesktop/stereo/complete.oga"

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  function start() {
    transition("start");
  }

  function pause() {
    transition("pause");
  }

  function toggle() {
    // Resolve the gesture before checking the deadline: Stop on a break
    // remains Stop even if the break expires just before the click.
    if (sessionState === "break")
      stop();
    else
      transition("toggle");
  }

  function reset() {
    stop();
  }

  function resetCount() {
    completedFocus = 0;
    saveState();
  }

  function skip() {
    transition("skip");
  }

  function stop() {
    transition("stop");
  }

  // A command arriving after a deadline settles that completion first.
  // Except for Stop, it must not act on the newly entered phase.
  function settleDeadline(now) {
    if (!running || endsAt > now)
      return false;
    complete(now);
    return true;
  }

  function transition(action) {
    const now = Date.now();
    if (settleDeadline(now) && action !== "stop")
      return;
    const next = Model.nextSessionState(sessionState, action);
    if (next !== sessionState)
      enterSessionState(next, now);
  }

  // A new phase or Idle takes its configured preset. A focus pause, hold,
  // or resume preserves its active duration and exact remaining time.
  function enterSessionState(next, now) {
    const previous = sessionState;
    const fresh = previous === "idle" || previous === "break" || next === "break" || next === "idle";
    if (fresh) {
      durationMs = Model.phaseDurationMs(next === "break" ? "break" : "focus", cfg);
      remainingMs = durationMs;
      breakScreenHidden = false;
    } else if (running) {
      remainingMs = Math.max(0, Math.round(endsAt - now));
    }
    endsAt = next === "focus" || next === "break" ? now + remainingMs : 0;
    // A fresh break must run its own media sync even if the deferred
    // visibility callbacks for two consecutive breaks coalesce.
    if (next === "break")
      mediaShown = false;
    sessionState = next;
    persist();
    if (next === "break")
      syncMedia();
  }

  function extend() {
    const now = Date.now();
    if (settleDeadline(now) || sessionState !== "break")
      return;
    const next = Model.extend(Math.max(0, Math.round(endsAt - now)), durationMs);
    if (!next)
      return;
    durationMs = next.durationMs;
    remainingMs = next.remainingMs;
    endsAt = now + next.remainingMs;
    persist();
  }

  function hideBreakScreen() {
    if (sessionState === "break")
      breakScreenHidden = true;
  }

  // The break screen is the trigger, not the break: a playing video under it
  // cannot be seen.
  function syncMedia() {
    if (mediaReady)
      Qt.callLater(applyMedia);
  }

  function applyMedia() {
    const shown = breakScreenShown;
    if (shown === mediaShown && (shown || mediaPaused.length === 0))
      return;
    mediaShown = shown;
    const action = Model.mediaOnBreakScreen(shown, cfg, false);
    if (action === "pause")
      pauseMedia();
    else if (action === "resume")
      resumeMedia();
  }

  // Only players that fit in the record are paused, so every paused player
  // can be resumed.
  function pauseMedia() {
    const playing = Model.playersToPause(mediaPlayers);
    // Reserve slots for earlier breaks whose lock answers have not
    // arrived. Otherwise a later break could fill the bounded record and
    // lose ownership of players we still owe a resume decision.
    const reserved = Object.values(pendingMedia).reduce((names, record) => Model.mergeMediaPaused(names, record), mediaPaused);
    const eligible = Model.mergeMediaPaused(reserved, playing);
    const names = playing.filter(name => eligible.includes(name));
    const merged = Model.mergeMediaPaused(mediaPaused, names);
    if (names.length === 0)
      return;
    for (const p of mediaPlayers) {
      if (!p || names.indexOf(p.dbusName) === -1)
        continue;
      if (p.canPause)
        p.pause();
      else
        p.togglePlaying();
    }
    mediaPaused = merged;
    console.log("jg.pomodoro: paused media " + names.join(", "));
    saveState();
  }

  // Before mediaReady the players' properties may not be loaded, and a
  // resume would find nothing to resume and drop the record; the record is
  // kept and resumed once media is ready.
  function resumeMedia() {
    if (!mediaReady || mediaPaused.length === 0)
      return;
    resumeRecorded(mediaPaused);
    mediaPaused = [];
    saveState();
  }

  function resumeRecorded(recorded) {
    const players = Model.playersToResume(recorded, mediaPlayers);
    for (const p of players) {
      if (p.canPlay)
        p.play();
      else
        p.togglePlaying();
    }
    console.log("jg.pomodoro: resumed media " + players.map(p => p.dbusName).join(", "));
  }

  function clearMedia() {
    if (mediaPaused.length === 0)
      return;
    console.log("jg.pomodoro: media left paused " + mediaPaused.join(", "));
    mediaPaused = [];
    saveState();
  }

  function tick() {
    if (!running)
      return;
    const now = Date.now();
    if (!settleDeadline(now))
      remainingMs = Math.round(endsAt - now);
  }

  // Natural expiry is the only transition that counts a focus period.
  // A break-end lock read holds the next focus while its answer is pending.
  function complete(now) {
    if (!running)
      return;
    const finished = phase;
    const next = Model.advance(finished, completedFocus);
    if (cfg.notify)
      notifyCompleted(finished, next.phase);
    if (Model.shouldChime(cfg))
      chime();
    completedFocus = next.completedFocus;
    const readLock = finished === "break" && cfg.pauseWhenLocked;
    const recorded = readLock ? mediaPaused : [];
    if (readLock)
      mediaPaused = [];
    enterSessionState(readLock ? "held" : Model.nextSessionState(sessionState, "expire"), now);
    if (readLock) {
      pendingMedia[stateEpoch] = recorded;
      breakEndRead.read(stateEpoch);
    }
  }

  // An unreadable answer counts as unlocked, so the timer behaves as it does
  // with the toggle off.
  function lockAnswer(text, exitCode) {
    const locked = exitCode === 0 ? Model.parseLockAnswer(text) : null;
    if (locked === null) {
      console.warn("jg.pomodoro: lock state unreadable (omarchy-shell lock isLocked, exit " + exitCode + ": " + String(text).trim() + "); treating the session as unlocked");
      return false;
    }
    return locked;
  }

  // Timer and media have separate epochs: a manual focus action invalidates
  // automatic resume, but the same break's media still needs its decision.
  function handleBreakEndRead(epoch, locked) {
    if (epoch === stateEpoch && lockHeld && !Model.breakEndHolds(locked, cfg))
      transition("unlock");
    const recorded = pendingMedia[epoch];
    delete pendingMedia[epoch];
    if (!recorded || recorded.length === 0 || locked)
      return;
    // The lock policy was selected at expiry, not when its answer arrives.
    // If a new overlay is already up, defer playback until that overlay
    // closes; otherwise resume only the earlier break's eligible players.
    if (breakScreenShown || !mediaReady) {
      mediaPaused = Model.mergeMediaPaused(mediaPaused, recorded);
      saveState();
    } else {
      resumeRecorded(recorded.filter(name => !mediaPaused.includes(name)));
    }
  }

  function handleLockCheck(epoch, locked) {
    if (epoch !== stateEpoch)
      return;
    const left = running ? Math.round(endsAt - Date.now()) : remainingMs;
    const action = Model.lockCheck({
      phase: phase,
      running: running,
      lockHeld: lockHeld,
      remainingMs: left
    }, locked, cfg);
    if (action === "pause")
      transition("lock");
    else if (action === "resume")
      transition("unlock");
  }

  // Test hooks behind the IPC methods simulateLock, checkLock and
  // finishPhase, so the lock behavior can be tried without locking the
  // screen or waiting out a phase.
  function simulateLock(value) {
    lockOverride = Model.parseLockOverride(value);
    console.log("jg.pomodoro: simulated lock state " + (lockOverride === null ? "off" : (lockOverride ? "locked" : "unlocked")));
  }

  function checkLock() {
    periodicRead.read(stateEpoch);
  }

  // The current phase ends now, as if its countdown had reached zero.
  function finishPhase() {
    if (running)
      complete(Date.now());
  }

  function notifyCompleted(finished, nextPhase) {
    const minutes = Commons.I18n.formatNumber(Model.phaseMinutes(nextPhase, cfg));
    const focusDone = finished === "focus";
    const title = strings.t(focusDone ? "notify.focusDone.title" : "notify.breakDone.title");
    const body = strings.t(focusDone ? "notify.focusDone.body" : "notify.breakDone.body").arg(minutes);
    // Arguments go as an argv array, never through a shell string.
    Quickshell.execDetached(["omarchy-notification-send", "--app-name", "Pomodoro", "-u", "normal", "-g", focusDone ? "" : "", Model.plainText(title), Model.plainText(body)]);
  }

  function chime() {
    if (chimeProc.running)
      return;
    chimeProc.running = true;
  }

  function statusText() {
    return JSON.stringify({
      sessionState: sessionState,
      phase: phase,
      running: running,
      paused: paused,
      remainingMs: remainingMs,
      remaining: Model.formatClock(remainingMs),
      durationMs: durationMs,
      completedFocus: completedFocus,
      focusMinutes: cfg.focusMinutes,
      breakLength: cfg.breakLength,
      breakScreenShown: breakScreenShown,
      pauseWhenLocked: cfg.pauseWhenLocked,
      lockHeld: lockHeld,
      pauseMedia: cfg.pauseMedia,
      mediaPaused: mediaPaused,
      simulatedLock: lockOverride === null ? "off" : (lockOverride ? "locked" : "unlocked")
    });
  }

  // Every state change a lock read could be stale against goes through here.
  function persist() {
    stateEpoch += 1;
    saveState();
  }

  // The media record is saved without moving the epoch: a lock read is not
  // stale against it.
  function saveState() {
    if (!restored)
      return;
    stateFile.setText(Model.serializeState({
      sessionState: sessionState,
      phase: phase,
      running: running,
      endsAt: endsAt,
      durationMs: durationMs,
      remainingMs: running ? Math.max(0, Math.round(endsAt - Date.now())) : remainingMs,
      completedFocus: completedFocus,
      lockHeld: lockHeld,
      mediaPaused: mediaPaused
    }, Date.now()) + "\n");
  }

  function restore(raw) {
    const state = Model.parseState(raw, cfg, Date.now());
    completedFocus = state.completedFocus;
    endsAt = state.endsAt;
    durationMs = state.durationMs;
    remainingMs = state.remainingMs;
    mediaPaused = state.mediaPaused;
    sessionState = state.sessionState;
    restored = true;
    if (lockHeld && !cfg.pauseWhenLocked)
      transition("disableLock");
    // Let the initial settings push arrive before settling an overdue phase.
    if (!Model.keepMediaRecord(phase, running))
      clearMedia();
    if (settingsPushed && running)
      tick();
    mediaStartup.start();
    // A hold carried over a restart waits for the first periodic check, a
    // minute in: during shell startup the lock service may not answer yet,
    // or may not have recovered a lock that outlived the old shell, and an
    // early "false" would start focus on the lock screen.
  }

  // A preset change affects Idle immediately, never an active phase.
  onCfgChanged: {
    if (!cfg.pauseWhenLocked && lockHeld)
      transition("disableLock");
    if (engaged)
      return;
    durationMs = Model.phaseDurationMs("focus", cfg);
    remainingMs = durationMs;
    saveState();
  }

  onBreakScreenShownChanged: syncMedia()

  Timer {
    id: mediaStartup
    interval: 3000
    onTriggered: root.startMedia()
  }

  onSettingsChanged: {
    settingsPushed = true;
    if (restored && running)
      Qt.callLater(tick);
    startMedia();
  }

  // Media reacts once the startup wait is over and the settings are in.
  // The baseline makes the first sync act: a break screen that is up pauses
  // what plays now and merges it into a restored record; a restored record
  // with no break screen up resumes.
  function startMedia() {
    if (mediaReady || !restored || !settingsPushed || mediaStartup.running)
      return;
    mediaReady = true;
    mediaShown = !breakScreenShown && mediaPaused.length > 0;
    syncMedia();
  }

  Timer {
    interval: 1000
    running: root.restored && root.settingsPushed && root.running
    repeat: true
    onTriggered: root.tick()
  }

  // The lock check for "Pause when locked": once a minute while a focus
  // session runs or the lock holds one. Breaks are not checked; their end
  // reads the lock state itself.
  Timer {
    interval: 60000
    running: root.restored && root.cfg.pauseWhenLocked && root.phase === "focus" && (root.running || root.lockHeld)
    repeat: true
    onTriggered: periodicRead.read(root.stateEpoch)
  }

  // One read of `omarchy-shell lock isLocked`. The shell does not publish
  // its lock service to plugins, so its IPC answer is the lock state.
  // Each answer retains the epoch of the read that produced it. A later
  // request waits for a fresh read instead of relabeling an earlier answer.
  component LockRead: Process {
    property int epoch: 0
    property var pendingEpochs: []
    // Counts reads, so a late "stopped running" from one read cannot end
    // the next.
    property int generation: 0
    property bool done: true
    signal answered(int epoch, bool locked)

    function read(forEpoch) {
      if (root.lockOverride !== null) {
        const simulated = root.lockOverride;
        Qt.callLater(() => answered(forEpoch, simulated));
        return;
      }
      if (!done) {
        if (epoch !== forEpoch && !pendingEpochs.includes(forEpoch))
          pendingEpochs.push(forEpoch);
        return;
      }
      epoch = forEpoch;
      generation += 1;
      done = false;
      running = true;
    }

    function finish(forGeneration, exitCode) {
      if (done || forGeneration !== generation)
        return;
      done = true;
      const queued = pendingEpochs.shift();
      answered(epoch, root.lockAnswer(out.text, exitCode));
      if (queued !== undefined)
        Qt.callLater(() => read(queued));
    }

    command: ["omarchy-shell", "lock", "isLocked"]
    stdout: StdioCollector {
      id: out
      waitForEnd: true
    }
    onExited: exitCode => finish(generation, exitCode)
    // A command that never starts emits no exit; it only stops running.
    onRunningChanged: {
      if (running)
        return;
      const g = generation;
      Qt.callLater(() => finish(g, -1));
    }
  }

  LockRead {
    id: periodicRead
    onAnswered: (epoch, locked) => root.handleLockCheck(epoch, locked)
  }

  LockRead {
    id: breakEndRead
    onAnswered: (epoch, locked) => root.handleBreakEndRead(epoch, locked)
  }

  // The chime is a fixed system sound through pw-play. A missing player or
  // file ends with a nonzero exit, which is logged with its stderr and
  // otherwise ignored.
  Process {
    id: chimeProc
    command: ["pw-play", root.chimePath]
    stderr: StdioCollector {
      id: chimeErr
      waitForEnd: true
    }
    onStarted: console.log("jg.pomodoro: chime started")
    onExited: exitCode => {
      if (exitCode !== 0)
        console.warn("jg.pomodoro: chime failed, pw-play exit " + exitCode + ": " + chimeErr.text.trim());
      else
        console.log("jg.pomodoro: chime played");
    }
  }

  FileView {
    id: stateFile
    path: Quickshell.env("HOME") + "/.local/state/omarchy/pomodoro.json"
    blockLoading: true
    atomicWrites: true
    printErrors: false
  }

  // One full-screen break window per monitor; each shows and hides from the
  // shared state here.
  Variants {
    model: Quickshell.screens
    BreakScreen {
      service: root
    }
  }

  Component.onCompleted: {
    let raw = "";
    try {
      raw = stateFile.text();
    } catch (e) {
      raw = "";
    }
    restore(raw);
  }
}
