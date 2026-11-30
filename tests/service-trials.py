#!/usr/bin/env python3
"""Exercise the actual QML service in a separate offscreen Quickshell instance.

Uses a temporary state file and a stub for the Wayland-only break window.
No live IPC, desktop lock, media playback, notifications or user state changes.
Run: python3 tests/service-trials.py
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OMARCHY = Path(os.environ.get("OMARCHY_PATH", "/usr/share/omarchy")) / "shell"

PRELUDE = """
import QtQuick
import Quickshell
import "Pomodoro" as Pomodoro
ShellRoot {
  id: trial
  property int stage: 0
  function check(name, expected) {
    const s = JSON.parse(timer.statusText());
    const ok = Object.keys(expected).every(k => s[k] === expected[k]);
    console.log((ok ? "TRIAL_PASS " : "TRIAL_FAIL ") + name + " " + JSON.stringify(s));
  }
  Pomodoro.Service {
    id: timer
    settings: ({focusMinutes:50, breakLength:"long", notify:false, chime:false, breakScreen:false, pauseWhenLocked:true, pauseMedia:false})
  }
"""

RUN = PRELUDE + """
  Timer {
    running: true
    repeat: true
    interval: 100
    onTriggered: {
      switch (trial.stage++) {
      case 0:
        timer.simulateLock("unlocked"); timer.stop(); timer.skip(); timer.extend(); timer.finishPhase();
        trial.check("idle invariants", {sessionState:"idle",phase:"focus",running:false,durationMs:3000000});
        timer.toggle(); trial.check("start", {sessionState:"focus",running:true});
        timer.pause(); trial.check("pause", {sessionState:"paused",running:false,paused:true});
        timer.start(); timer.skip(); trial.check("skip to break", {sessionState:"break",running:true,durationMs:900000});
        timer.pause(); trial.check("break pause denied", {sessionState:"break",running:true});
        timer.extend(); trial.check("break extend", {sessionState:"break",durationMs:1200000});
        timer.toggle(); trial.check("break stop", {sessionState:"idle",phase:"focus",running:false,durationMs:3000000});
        timer.start(); timer.finishPhase(); trial.check("focus expiry", {sessionState:"break",completedFocus:1});
        timer.simulateLock("locked"); timer.finishPhase();
        trial.check("pending hold", {sessionState:"held",running:false,lockHeld:true});
        break;
      case 1:
        trial.check("held", {sessionState:"held",lockHeld:true});
        timer.stop(); timer.simulateLock("unlocked"); timer.checkLock();
        break;
      case 2:
        trial.check("unlock after stop", {sessionState:"idle",running:false,completedFocus:1});
        timer.start(); timer.skip(); timer.finishPhase(); timer.stop();
        break;
      case 3:
        trial.check("late break-end response", {sessionState:"idle",running:false,completedFocus:1});
        timer.start(); timer.pause(); trial.check("saved manual pause", {sessionState:"paused"});
        Qt.quit();
      }
    }
  }
}
"""

RESTORE = PRELUDE.replace("focusMinutes:50", "focusMinutes:90") + """
  Timer {
    running: true
    interval: 200
    onTriggered: {
      trial.check("restore pause", {sessionState:"paused",remainingMs:3000000,durationMs:3000000,completedFocus:1});
      timer.stop();
      trial.check("stop restored pause", {sessionState:"idle",durationMs:5400000,completedFocus:1});
      Qt.quit();
    }
  }
}
"""

MIGRATE = PRELUDE + """
  Timer {
    running: true
    interval: 200
    onTriggered: {
      trial.check("legacy paused break", {sessionState:"idle",phase:"focus",running:false,durationMs:3000000,completedFocus:7});
      timer.toggle();
      trial.check("legacy start is focus", {sessionState:"focus",phase:"focus",running:true,completedFocus:7});
      Qt.quit();
    }
  }
}
"""

def run():
    with tempfile.TemporaryDirectory(prefix="pomodoro-trial-") as tmp:
        work = Path(tmp)
        config = work / "config"
        config.mkdir()
        runtime = work / "runtime"
        runtime.mkdir(mode=0o700)
        for module in OMARCHY.iterdir():
            if module.name != "shell.qml":
                (config / module.name).symlink_to(module)
        plugin = config / "Pomodoro"
        plugin.mkdir()
        for name in ("Model.js", "Service.qml"):
            shutil.copy(ROOT / name, plugin / name)
        shutil.copytree(ROOT / "i18n", plugin / "i18n")
        state = work / "state.json"
        service = plugin / "Service.qml"
        original = service.read_text()
        old_path = 'Quickshell.env("HOME") + "/.local/state/omarchy/pomodoro.json"'
        assert original.count(old_path) == 1, "Service state path changed"
        service.write_text(original.replace(old_path, json.dumps(str(state))))
        # Quickshell cannot load a Wayland PanelWindow offscreen.
        (plugin / "BreakScreen.qml").write_text(
            "import QtQuick\nItem { required property var modelData; property var service }\n"
        )
        env = {**os.environ, "XDG_RUNTIME_DIR": str(runtime), "QT_QPA_PLATFORM": "offscreen"}
        env.pop("WAYLAND_DISPLAY", None)

        def trial(qml, expected):
            (config / "shell.qml").write_text(qml)
            result = subprocess.run(
                ["quickshell", "--no-color", "-p", str(config)],
                env=env, capture_output=True, text=True, timeout=15,
            )
            log = result.stdout + result.stderr
            passes = [line for line in log.splitlines() if "TRIAL_PASS " in line]
            for line in passes:
                print(line.split("TRIAL_PASS ", 1)[1].split(" {", 1)[0] + ": PASS")
            if result.returncode or "TRIAL_FAIL " in log or len(passes) != expected:
                raise RuntimeError(log)
            return len(passes)

        passed = trial(RUN, 13)
        saved = json.loads(state.read_text())
        assert saved["version"] == 3 and saved["sessionState"] == "paused", saved
        passed += trial(RESTORE, 2)
        state.write_text(json.dumps({
            "version": 2, "phase": "break", "running": False,
            "durationMs": 300000, "remainingMs": 120000,
            "completedFocus": 7, "lockHeld": False,
        }))
        passed += trial(MIGRATE, 2)
        print(f"{passed} offscreen QML service checks passed.")

if __name__ == "__main__":
    run()
