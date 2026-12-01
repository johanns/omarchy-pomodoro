// Pure logic for the Pomodoro plugin. No QML or Quickshell imports, so the
// same file runs under node for Model.test.js.

const PHASES = ["focus", "break"];
const SESSION_STATES = ["idle", "focus", "paused", "held", "break"];
const FOCUS_PRESETS = [15, 25, 50, 90];
const DEFAULT_FOCUS = 25;
const BREAK_LENGTHS = { short: 5, long: 15 };
const DEFAULT_BREAK = "short";

const MINUTE_MS = 60000;
const EXTEND_MS = 5 * MINUTE_MS;
// The most time any phase may have left, also the bound on restored state.
const MAX_REMAINING_MS = 180 * MINUTE_MS;
const MAX_COMPLETED = 100000;

const STATE_VERSION = 3;

// Players are recorded by MPRIS bus name; a saved record holds at most
// MAX_MEDIA of them.
const MPRIS_PREFIX = "org.mpris.MediaPlayer2.";
const MAX_MEDIA_NAME = 255;
const MAX_MEDIA = 16;

// Any number snaps to the closest preset, a tie to the lower one (20 -> 15,
// 70 -> 50); anything else is the default.
function nearestPreset(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) {
		return DEFAULT_FOCUS;
	}
	return FOCUS_PRESETS.reduce(
		(best, p) => (Math.abs(p - n) < Math.abs(best - n) ? p : best),
		FOCUS_PRESETS[0],
	);
}

const asBool = (value, fallback) => {
	if (value === true || value === false) {
		return value;
	}
	if (value === "true") {
		return true;
	}
	if (value === "false") {
		return false;
	}
	return fallback;
};

const clampInt = (value, min, max, fallback) => {
	const n = Number(value);
	if (!Number.isFinite(n)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, Math.round(n)));
};

const clampMs = (ms, maxMs) => {
	const n = Number(ms);
	if (!Number.isFinite(n) || n < 0) {
		return 0;
	}
	return Math.min(maxMs, Math.round(n));
};

// Settings come from shell.json and are untrusted: every value is bounded
// and typed here before anything reads it. Keys from the first version
// (shortBreakMinutes, longBreakMinutes, sessionsBeforeLongBreak,
// autoStartBreaks, autoStartFocus) are ignored.
function normalizeSettings(raw) {
	const s = raw && typeof raw === "object" ? raw : {};
	return {
		focusMinutes: nearestPreset(s.focusMinutes),
		breakLength: Object.prototype.hasOwnProperty.call(
			BREAK_LENGTHS,
			s.breakLength,
		)
			? s.breakLength
			: DEFAULT_BREAK,
		notify: asBool(s.notify, true),
		chime: asBool(s.chime, false),
		breakScreen: asBool(s.breakScreen, false),
		pauseWhenLocked: asBool(s.pauseWhenLocked, true),
		pauseMedia: asBool(s.pauseMedia, false),
	};
}

const isPhase = (value) => PHASES.includes(value);
const isBreak = (phase) => phase === "break";

const phaseForSession = (state) => (state === "break" ? "break" : "focus");
const isRunningSession = (state) => state === "focus" || state === "break";
const isHeldSession = (state) => state === "held";

function phaseMinutes(phase, settings) {
	return isBreak(phase)
		? BREAK_LENGTHS[settings.breakLength]
		: settings.focusMinutes;
}

const phaseDurationMs = (phase, settings) =>
	phaseMinutes(phase, settings) * MINUTE_MS;

// The phase that follows `phase`, and the completed-focus count after it.
// Focus and break alternate; a finished focus session adds one to the count.
function advance(phase, completedFocus) {
	const done = clampInt(completedFocus, 0, MAX_COMPLETED, 0);
	if (phase === "focus") {
		return {
			phase: "break",
			completedFocus: Math.min(MAX_COMPLETED, done + 1),
		};
	}
	return { phase: "focus", completedFocus: done };
}

// Five more minutes on the current phase: remaining and duration both grow,
// so progress keeps its meaning. Null when the result would pass the cap.
function extend(remainingMs, durationMs) {
	const remaining = clampMs(remainingMs, MAX_REMAINING_MS) + EXTEND_MS;
	if (remaining > MAX_REMAINING_MS) {
		return null;
	}
	return {
		remainingMs: remaining,
		durationMs: Math.min(
			MAX_REMAINING_MS,
			clampMs(durationMs, MAX_REMAINING_MS) + EXTEND_MS,
		),
	};
}

const shouldChime = (settings) => settings.chime === true;

// What a periodic lock check does to the timer, with "Pause when locked" on:
// "pause" stops a running focus session while the session is locked;
// "resume" continues a focus session the lock paused or held once the
// session is unlocked; "none" otherwise. Breaks keep running while locked,
// and a focus session the owner paused is never continued here. A running
// session with no time left is about to finish, so it is not paused: a
// pause would store zero, skip the phase change, and restart focus at full
// length on unlock.
function lockCheck(state, locked, settings) {
	if (settings.pauseWhenLocked !== true || state.phase !== "focus") {
		return "none";
	}
	if (state.running && locked === true) {
		return state.remainingMs > 0 ? "pause" : "none";
	}
	if (!state.running && state.lockHeld === true && locked === false) {
		return "resume";
	}
	return "none";
}

// Whether a break that has just ended leaves the next focus session held
// instead of starting it.
const breakEndHolds = (locked, settings) =>
	settings.pauseWhenLocked === true && locked === true;

// State transitions are independent of the clock. The service supplies
// remaining time, settings, effect ordering, and the break-end lock result.
function nextSessionState(state, action) {
	if (!SESSION_STATES.includes(state)) {
		return "idle";
	}
	switch (action) {
		case "start":
			return state === "idle" || state === "paused" || state === "held"
				? "focus"
				: state;
		case "pause":
			return state === "focus" || state === "held" ? "paused" : state;
		case "stop":
		case "reset":
			return "idle";
		case "skip":
			if (state === "focus" || state === "paused") {
				return "break";
			}
			return state === "break" ? "focus" : state;
		case "toggle":
			if (state === "focus") {
				return "paused";
			}
			return state === "break" ? "idle" : "focus";
		case "expire":
			if (state === "focus") {
				return "break";
			}
			return state === "break" ? "focus" : state;
		case "lock":
			return state === "focus" ? "held" : state;
		case "unlock":
			return state === "held" ? "focus" : state;
		case "disableLock":
			return state === "held" ? "paused" : state;
		default:
			return state;
	}
}

// The answer of `omarchy-shell lock isLocked`: true, false, or null when it
// is neither.
function parseLockAnswer(text) {
	const answer = String(text ?? "").trim();
	if (answer === "true") {
		return true;
	}
	if (answer === "false") {
		return false;
	}
	return null;
}

// The argument of the `simulateLock` IPC method, for testing: "locked" or
// "unlocked" replaces every lock read with that answer; anything else
// (normally "off") goes back to reading the real lock state.
function parseLockOverride(value) {
	const v = String(value ?? "")
		.trim()
		.toLowerCase();
	if (v === "locked") {
		return true;
	}
	if (v === "unlocked") {
		return false;
	}
	return null;
}

// The break screen shows while a break is running, the toggle is
// on, and the user has not hidden it for this break.
const shouldShowBreakScreen = (phase, running, settings, hiddenForBreak) =>
	isBreak(phase) &&
	running === true &&
	settings.breakScreen === true &&
	hiddenForBreak !== true;

const isMediaName = (name) =>
	typeof name === "string" &&
	name.length > MPRIS_PREFIX.length &&
	name.length <= MAX_MEDIA_NAME &&
	name.startsWith(MPRIS_PREFIX);

// A record of paused players read from the state file: bus names only, no
// duplicates, at most MAX_MEDIA. Anything else reads as empty.
function validMediaPaused(value) {
	if (!Array.isArray(value)) {
		return [];
	}
	const names = [];
	for (const name of value) {
		if (names.length === MAX_MEDIA) {
			break;
		}
		if (isMediaName(name) && !names.includes(name)) {
			names.push(name);
		}
	}
	return names;
}

const mergeMediaPaused = (recorded, names) =>
	validMediaPaused(
		(Array.isArray(recorded) ? recorded : []).concat(
			Array.isArray(names) ? names : [],
		),
	);

// The bus names of the players to pause when the break screen appears:
// every one that is playing and can pause or toggle.
function playersToPause(players) {
	if (!Array.isArray(players)) {
		return [];
	}
	return players
		.filter(
			(p) =>
				p &&
				p.isPlaying === true &&
				(p.canPause === true || p.canTogglePlaying === true) &&
				isMediaName(p.dbusName),
		)
		.map((p) => p.dbusName);
}

// The players to resume when the break screen goes away: those in the
// record that still exist, are not playing, and can play or toggle. A
// player the owner restarted during the break is left alone.
function playersToResume(recorded, players) {
	if (!Array.isArray(players)) {
		return [];
	}
	const names = validMediaPaused(recorded);
	return players.filter(
		(p) =>
			p &&
			names.includes(p.dbusName) &&
			p.isPlaying !== true &&
			(p.canPlay === true || p.canTogglePlaying === true),
	);
}

// What happens to media when the break screen appears (`shown` true) or
// goes away. "pause" with the toggle on; "resume" the recorded players,
// whatever the toggle, since the plugin paused them; "wait" when the break
// ran out with "Pause when locked" on, so the break-end lock read decides:
// locked clears the record, unlocked resumes it.
function mediaOnBreakScreen(shown, settings, breakRanOut) {
	if (shown) {
		return settings.pauseMedia === true ? "pause" : "none";
	}
	return breakRanOut === true && settings.pauseWhenLocked === true
		? "wait"
		: "resume";
}

// The break-end lock read settles a record that waited for it: a break
// that ran out on the lock screen leaves the players for the owner to
// start ("clear"); otherwise they resume.
const mediaOnBreakEnd = (locked, settings) =>
	breakEndHolds(locked, settings) ? "clear" : "resume";

// A saved record only survives a running break. A break that ended while
// the shell was down leaves its players paused.
const keepMediaRecord = (phase, running) => isBreak(phase) && running === true;

// Seconds still to go, rounded up so the display never shows 00:00 while
// time remains.
const remainingSeconds = (ms) =>
	Math.max(0, Math.ceil(clampMs(ms, 1e12) / 1000));

const pad2 = (n) => String(n).padStart(2, "0");

// Shared letter shortcuts; other keys, including Space and Escape, are
// handled by each view.
function timerActionForText(text) {
	switch (text) {
		case "r":
		case "R":
			return "stop";
		case "s":
		case "S":
		case "n":
		case "N":
			return "skip";
		case "e":
		case "E":
			return "extend";
		default:
			return "";
	}
}

// Localize ASCII digits without changing separators or other characters.
function localizeDigits(text, formatNumber) {
	return String(text)
		.split("")
		.map((ch) => (ch >= "0" && ch <= "9" ? formatNumber(Number(ch)) : ch))
		.join("");
}

// "mm:ss", or "h:mm:ss" past an hour. Digits are plain ASCII; the caller
// localizes them.
function formatClock(ms) {
	const total = remainingSeconds(ms);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	if (hours > 0) {
		return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
	}
	return `${pad2(minutes)}:${pad2(seconds)}`;
}

// The short label for a vertical bar slot: whole minutes left while there
// is at least one, and bare seconds below that.
function formatShort(ms) {
	const total = remainingSeconds(ms);
	return String(total >= 60 ? Math.ceil(total / 60) : total);
}

function fraction(remainingMs, durationMs) {
	if (!(durationMs > 0)) {
		return 0;
	}
	const f = 1 - clampMs(remainingMs, durationMs) / durationMs;
	return Math.max(0, Math.min(1, f));
}

// A fresh, idle state at the start of a focus session.
const initialState = (settings) => ({
	sessionState: "idle",
	phase: "focus",
	running: false,
	endsAt: 0,
	durationMs: phaseDurationMs("focus", settings),
	remainingMs: phaseDurationMs("focus", settings),
	completedFocus: 0,
	lockHeld: false,
	mediaPaused: [],
});

function serializeState(state, now) {
	const sessionState = SESSION_STATES.includes(state.sessionState)
		? state.sessionState
		: "idle";
	const phase = phaseForSession(sessionState);
	const running = isRunningSession(sessionState);
	return JSON.stringify({
		version: STATE_VERSION,
		sessionState,
		phase,
		running,
		endsAt: running ? Math.round(state.endsAt) : 0,
		durationMs: Math.round(state.durationMs),
		remainingMs: Math.round(state.remainingMs),
		completedFocus: state.completedFocus,
		lockHeld: isHeldSession(sessionState),
		mediaPaused: validMediaPaused(state.mediaPaused),
		savedAt: Math.round(now),
	});
}

// A version 1 file (one break phase per length, no stored duration) maps onto
// the version 2 shape; the duration comes from the current settings.
function migrateV1(data, settings) {
	const phase =
		data.phase === "shortBreak" || data.phase === "longBreak"
			? "break"
			: data.phase;
	return Object.assign({}, data, {
		version: 2,
		phase: phase,
		durationMs: isPhase(phase) ? phaseDurationMs(phase, settings) : 0,
	});
}

// The old shape cannot distinguish an untouched focus phase from a focus
// paused at its full duration. Only a recorded lock hold takes precedence.
// A stopped break is no longer a legal state.
function legacySessionState(data, durationMs, remainingMs) {
	if (data.running === true) {
		return data.phase;
	}
	if (data.phase === "break") {
		return "idle";
	}
	if (data.lockHeld === true) {
		return "held";
	}
	return remainingMs > 0 && remainingMs !== durationMs ? "paused" : "idle";
}

// Restore a saved state, bounding all time and count fields. A running timer
// retains its absolute deadline, including one that expired while the shell
// was down. Before the service settles that expiry, discard any old media
// record: a break that ended during downtime must not resume playback.
function parseState(raw, settings, now) {
	const fresh = initialState(settings);
	let data;
	try {
		data = JSON.parse(String(raw ?? ""));
	} catch (e) {
		return fresh;
	}
	if (!data || typeof data !== "object") {
		return fresh;
	}
	if (data.version === 1) {
		data = migrateV1(data, settings);
	}
	const legacy = data.version === 2;
	if (
		legacy
			? !isPhase(data.phase)
			: data.version !== STATE_VERSION ||
				!SESSION_STATES.includes(data.sessionState)
	) {
		return fresh;
	}
	const phase = legacy ? data.phase : phaseForSession(data.sessionState);
	const durationMs =
		clampMs(data.durationMs, MAX_REMAINING_MS) ||
		phaseDurationMs(phase, settings);
	const remainingMs = clampMs(data.remainingMs, MAX_REMAINING_MS);
	const sessionState = legacy
		? legacySessionState(data, durationMs, remainingMs)
		: data.sessionState;
	const completedFocus = clampInt(data.completedFocus, 0, MAX_COMPLETED, 0);
	if (sessionState === "idle") {
		fresh.completedFocus = completedFocus;
		return fresh;
	}

	const running = isRunningSession(sessionState);
	const state = {
		sessionState,
		phase,
		running,
		endsAt: 0,
		durationMs,
		remainingMs,
		completedFocus,
		lockHeld: isHeldSession(sessionState),
		mediaPaused: [],
	};
	if (running) {
		const endsAt = Number(data.endsAt);
		if (
			!Number.isFinite(endsAt) ||
			endsAt <= 0 ||
			endsAt - now > MAX_REMAINING_MS
		) {
			return fresh;
		}
		state.endsAt = endsAt;
		state.remainingMs = clampMs(endsAt - now, MAX_REMAINING_MS);
		if (sessionState === "break" && state.remainingMs > 0) {
			state.mediaPaused = validMediaPaused(data.mediaPaused);
		}
	} else if (state.remainingMs === 0) {
		// Legacy held states could have been saved at zero; they previously
		// resumed at full duration. A v3 pause/hold at zero is invalid.
		if (legacy && sessionState === "held") {
			state.remainingMs = state.durationMs;
		} else {
			return fresh;
		}
	}
	// A phase never has more left than it lasts. Legacy files with a longer
	// preset keep their time, as do an inconsistent but bounded duration and
	// remaining time.
	state.durationMs = Math.max(state.durationMs, state.remainingMs);
	return state;
}

// Strip anything markup-shaped from text headed for a sink whose text
// format the plugin cannot set, such as the bar tooltip or a notification.
const plainText = (value) => String(value ?? "").replace(/[<>&]/g, " ");
