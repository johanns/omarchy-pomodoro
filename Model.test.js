// Run with: node Model.test.js
// Loads Model.js the way QML does (plain top-level declarations) and checks
// the pure logic the service and panel depend on.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "Model.js"), "utf8");
const names = [
	"FOCUS_PRESETS",
	"BREAK_LENGTHS",
	"EXTEND_MS",
	"MAX_REMAINING_MS",
	"nearestPreset",
	"normalizeSettings",
	"phaseMinutes",
	"phaseDurationMs",
	"isBreak",
	"advance",
	"extend",
	"shouldChime",
	"shouldShowBreakScreen",
	"remainingSeconds",
	"formatClock",
	"formatShort",
	"fraction",
	"initialState",
	"serializeState",
	"parseState",
	"plainText",
	"lockCheck",
	"breakEndHolds",
	"nextSessionState",
	"parseLockAnswer",
	"parseLockOverride",
	"playersToPause",
	"playersToResume",
	"mediaOnBreakScreen",
	"validMediaPaused",
	"mergeMediaPaused",
	"mediaOnBreakEnd",
	"keepMediaRecord",
];
const M = {};
vm.runInNewContext(
	source +
		"\n;this.__exports = { " +
		names
			.map((n) => `${n}: typeof ${n} === "undefined" ? undefined : ${n}`)
			.join(", ") +
		" }",
	M,
);
const Model = M.__exports;

// Objects built inside the vm context have a different Object prototype, so
// compare by value through JSON.
function same(actual, expected) {
	assert.equal(JSON.stringify(actual), JSON.stringify(expected));
}

let passed = 0;
let failed = 0;
function test(name, fn) {
	try {
		fn();
		passed += 1;
		console.log(`ok - ${name}`);
	} catch (error) {
		failed += 1;
		console.error(`not ok - ${name}`, error);
	}
}

const MIN = 60000;

test("focus presets: any value maps to the nearest of 15, 25, 50, 90", () => {
	same(Model.FOCUS_PRESETS, [15, 25, 50, 90]);
	assert.equal(Model.nearestPreset(25), 25);
	assert.equal(Model.nearestPreset(30), 25);
	assert.equal(Model.nearestPreset(40), 50);
	assert.equal(Model.nearestPreset(200), 90);
	assert.equal(Model.nearestPreset(1), 15);
	assert.equal(Model.nearestPreset("50"), 50);
	assert.equal(Model.nearestPreset("abc"), 25);
	assert.equal(Model.nearestPreset(undefined), 25);
	// ties go to the lower preset
	assert.equal(Model.nearestPreset(20), 15);
	assert.equal(Model.nearestPreset(37.5), 25);
	assert.equal(Model.nearestPreset(70), 50);
});

test("settings: new keys with defaults, obsolete keys ignored", () => {
	const s = Model.normalizeSettings({
		focusMinutes: 45,
		breakLength: "long",
		notify: "false",
		chime: true,
		breakScreen: "true",
		shortBreakMinutes: 7,
		longBreakMinutes: 40,
		sessionsBeforeLongBreak: 2,
		autoStartBreaks: true,
		autoStartFocus: true,
	});
	same(s, {
		focusMinutes: 50,
		breakLength: "long",
		notify: false,
		chime: true,
		breakScreen: true,
		pauseWhenLocked: true,
		pauseMedia: false,
	});
	same(Model.normalizeSettings(null), {
		focusMinutes: 25,
		breakLength: "short",
		notify: true,
		chime: false,
		breakScreen: false,
		pauseWhenLocked: true,
		pauseMedia: false,
	});
	same(
		Model.normalizeSettings({ breakLength: "<b>x</b>" }).breakLength,
		"short",
	);
	assert.equal(Model.normalizeSettings("<img src=x>").focusMinutes, 25);
});

test("phase lengths follow the settings", () => {
	const s = Model.normalizeSettings({ focusMinutes: 90, breakLength: "long" });
	assert.equal(Model.phaseMinutes("focus", s), 90);
	assert.equal(Model.phaseMinutes("break", s), 15);
	assert.equal(
		Model.phaseDurationMs(
			"break",
			Model.normalizeSettings({ breakLength: "short" }),
		),
		5 * MIN,
	);
	assert.equal(Model.isBreak("break"), true);
	assert.equal(Model.isBreak("focus"), false);
});

test("phase order: focus then break, with no long-break cycle", () => {
	same(Model.advance("focus", 0), { phase: "break", completedFocus: 1 });
	same(Model.advance("break", 1), { phase: "focus", completedFocus: 1 });
	same(Model.advance("focus", 7), { phase: "break", completedFocus: 8 });
	same(Model.advance("break", "x"), { phase: "focus", completedFocus: 0 });
});

test("extend adds five minutes to remaining and duration, capped at 180 minutes left", () => {
	assert.equal(Model.EXTEND_MS, 5 * MIN);
	same(Model.extend(4 * MIN, 5 * MIN), {
		remainingMs: 9 * MIN,
		durationMs: 10 * MIN,
	});
	same(Model.extend(0, 5 * MIN), {
		remainingMs: 5 * MIN,
		durationMs: 10 * MIN,
	});
	assert.equal(Model.extend(176 * MIN, 180 * MIN), null);
	assert.equal(Model.extend(175 * MIN, 180 * MIN).remainingMs, 180 * MIN);
	same(Model.extend(100 * MIN, 180 * MIN), {
		remainingMs: 105 * MIN,
		durationMs: 180 * MIN,
	});
});

test("chime and break screen gating", () => {
	const on = Model.normalizeSettings({ chime: true, breakScreen: true });
	const off = Model.normalizeSettings({});
	assert.equal(Model.shouldChime(on), true);
	assert.equal(Model.shouldChime(off), false);
	assert.equal(Model.shouldShowBreakScreen("break", true, on, false), true);
	assert.equal(Model.shouldShowBreakScreen("break", true, on, true), false);
	assert.equal(Model.shouldShowBreakScreen("break", false, on, false), false);
	assert.equal(Model.shouldShowBreakScreen("focus", true, on, false), false);
	assert.equal(Model.shouldShowBreakScreen("break", true, off, false), false);
});

test("clock formatting rounds up and handles hours", () => {
	assert.equal(Model.formatClock(25 * MIN), "25:00");
	assert.equal(Model.formatClock(24 * MIN + 59001), "25:00");
	assert.equal(Model.formatClock(24 * MIN + 59000), "24:59");
	assert.equal(Model.formatClock(0), "00:00");
	assert.equal(Model.formatClock(-5), "00:00");
	assert.equal(Model.formatClock(3600000 + 61000), "1:01:01");
	assert.equal(Model.formatShort(24 * MIN + 1), "25");
	assert.equal(Model.formatShort(59000), "59");
	assert.equal(Model.formatShort(MIN), "1");
});

test("progress fraction is bounded", () => {
	assert.equal(Model.fraction(MIN, MIN), 0);
	assert.equal(Model.fraction(0, MIN), 1);
	assert.equal(Model.fraction(30000, MIN), 0.5);
	assert.equal(Model.fraction(90000, MIN), 0);
	assert.equal(Model.fraction(10, 0), 0);
});

test("state v3 round-trips, keeps the duration, and a running timer keeps its end time", () => {
	const s = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	const raw = Model.serializeState(
		{
			sessionState: "break",
			phase: "break",
			running: true,
			endsAt: now + 90000,
			durationMs: 10 * MIN,
			remainingMs: 90000,
			completedFocus: 2,
		},
		now,
	);
	assert.equal(JSON.parse(raw).version, 3);
	const back = Model.parseState(raw, s, now + 30000);
	same(back, {
		sessionState: "break",
		phase: "break",
		running: true,
		endsAt: now + 90000,
		durationMs: 10 * MIN,
		remainingMs: 60000,
		completedFocus: 2,
		lockHeld: false,
		mediaPaused: [],
	});
	const expired = Model.parseState(raw, s, now + 500000);
	assert.equal(expired.running, true);
	assert.equal(expired.remainingMs, 0);
});

test("state v1 migrates: non-running break returns to idle focus", () => {
	const s = Model.normalizeSettings({ breakLength: "long" });
	const v1 = JSON.stringify({
		version: 1,
		phase: "shortBreak",
		running: false,
		endsAt: 0,
		remainingMs: 2 * MIN,
		completedFocus: 3,
		savedAt: 0,
	});
	same(Model.parseState(v1, s, 0), {
		sessionState: "idle",
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 25 * MIN,
		completedFocus: 3,
		lockHeld: false,
		mediaPaused: [],
	});
	const v1focus = JSON.stringify({
		version: 1,
		phase: "focus",
		running: false,
		endsAt: 0,
		remainingMs: 25 * MIN,
		completedFocus: 1,
	});
	assert.equal(Model.parseState(v1focus, s, 0).durationMs, 25 * MIN);
	assert.equal(Model.parseState(v1focus, s, 0).phase, "focus");
});

test("restored remaining time never exceeds the duration, so paused and progress hold", () => {
	const defaults = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	// v1 paused focus with more left than the default preset
	const pausedV1 = JSON.stringify({
		version: 1,
		phase: "focus",
		running: false,
		endsAt: 0,
		remainingMs: 40 * MIN,
		completedFocus: 0,
	});
	const p = Model.parseState(pausedV1, defaults, now);
	assert.equal(p.remainingMs, 40 * MIN);
	assert.equal(p.durationMs, 40 * MIN);
	// v1 running long break with ten minutes left keeps its end time
	const runningV1 = JSON.stringify({
		version: 1,
		phase: "longBreak",
		running: true,
		endsAt: now + 10 * MIN,
		remainingMs: 0,
		completedFocus: 2,
	});
	const r = Model.parseState(runningV1, defaults, now);
	assert.equal(r.phase, "break");
	assert.equal(r.running, true);
	assert.equal(r.endsAt, now + 10 * MIN);
	assert.equal(r.remainingMs, 10 * MIN);
	assert.ok(r.durationMs >= r.remainingMs);
	// v2 with inconsistent fields is repaired the same way
	const v2 = JSON.stringify({
		version: 2,
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 15 * MIN,
		remainingMs: 20 * MIN,
		completedFocus: 0,
	});
	assert.equal(Model.parseState(v2, defaults, now).durationMs, 20 * MIN);
});

test("a running state whose end lies more than 180 minutes ahead is discarded", () => {
	const defaults = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	const far = JSON.stringify({
		version: 2,
		phase: "focus",
		running: true,
		endsAt: now + 181 * MIN,
		durationMs: 25 * MIN,
		remainingMs: 0,
		completedFocus: 0,
	});
	same(Model.parseState(far, defaults, now), Model.initialState(defaults));
	const near = JSON.stringify({
		version: 2,
		phase: "focus",
		running: true,
		endsAt: now + 179 * MIN,
		durationMs: 25 * MIN,
		remainingMs: 0,
		completedFocus: 0,
	});
	assert.equal(Model.parseState(near, defaults, now).remainingMs, 179 * MIN);
});

test("state parsing rejects garbage and bounds values", () => {
	const s = Model.normalizeSettings({});
	const fresh = Model.initialState(s);
	same(fresh, {
		sessionState: "idle",
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 25 * MIN,
		completedFocus: 0,
		lockHeld: false,
		mediaPaused: [],
	});
	same(Model.parseState("not json", s, 0), fresh);
	same(Model.parseState('{"version":2,"phase":"<b>x</b>"}', s, 0), fresh);
	same(Model.parseState('{"version":3,"phase":"focus"}', s, 0), fresh);
	const big = Model.parseState(
		'{"version":2,"phase":"focus","running":false,"durationMs":60000,"remainingMs":9e15,"completedFocus":1e9}',
		s,
		0,
	);
	assert.equal(big.remainingMs, 180 * MIN);
	assert.equal(big.durationMs, 180 * MIN);
	assert.equal(big.completedFocus, 100000);
	const bad = Model.parseState(
		'{"version":2,"phase":"focus","running":true,"endsAt":"soon"}',
		s,
		0,
	);
	same(bad, fresh);
});

test("a paused session longer than the default survives restore before settings arrive", () => {
	const defaults = Model.normalizeSettings({});
	const raw = Model.serializeState(
		{
			sessionState: "paused",
			phase: "focus",
			running: false,
			endsAt: 0,
			durationMs: 90 * MIN,
			remainingMs: 45 * MIN,
			completedFocus: 1,
		},
		0,
	);
	const back = Model.parseState(raw, defaults, 0);
	assert.equal(back.running, false);
	assert.equal(back.remainingMs, 45 * MIN);
	assert.equal(back.durationMs, 90 * MIN);
});

test("settings: pauseWhenLocked defaults to on; only false turns it off", () => {
	assert.equal(Model.normalizeSettings({}).pauseWhenLocked, true);
	assert.equal(Model.normalizeSettings(null).pauseWhenLocked, true);
	assert.equal(
		Model.normalizeSettings({ pauseWhenLocked: "x" }).pauseWhenLocked,
		true,
	);
	assert.equal(
		Model.normalizeSettings({ pauseWhenLocked: false }).pauseWhenLocked,
		false,
	);
	assert.equal(
		Model.normalizeSettings({ pauseWhenLocked: "false" }).pauseWhenLocked,
		false,
	);
	assert.equal(
		Model.normalizeSettings({ pauseWhenLocked: true }).pauseWhenLocked,
		true,
	);
});

test("lock check: a locked session pauses running focus; unlock continues only what the lock paused", () => {
	const on = Model.normalizeSettings({});
	const off = Model.normalizeSettings({ pauseWhenLocked: false });
	const runningFocus = {
		phase: "focus",
		running: true,
		lockHeld: false,
		remainingMs: 60000,
	};
	const lockPaused = { phase: "focus", running: false, lockHeld: true };
	const ownerPaused = { phase: "focus", running: false, lockHeld: false };
	const runningBreak = { phase: "break", running: true, lockHeld: false };
	assert.equal(Model.lockCheck(runningFocus, true, on), "pause");
	assert.equal(Model.lockCheck(runningFocus, false, on), "none");
	assert.equal(Model.lockCheck(lockPaused, false, on), "resume");
	assert.equal(Model.lockCheck(lockPaused, true, on), "none");
	assert.equal(Model.lockCheck(ownerPaused, false, on), "none");
	assert.equal(Model.lockCheck(ownerPaused, true, on), "none");
	// breaks keep running while locked
	assert.equal(Model.lockCheck(runningBreak, true, on), "none");
	// toggle off: no change either way
	assert.equal(Model.lockCheck(runningFocus, true, off), "none");
	assert.equal(Model.lockCheck(lockPaused, false, off), "none");
});

test("lock check: a running focus session whose time has run out is left to finish, not paused", () => {
	const on = Model.normalizeSettings({});
	const ranOut = {
		phase: "focus",
		running: true,
		lockHeld: false,
		remainingMs: 0,
	};
	const lastSecond = {
		phase: "focus",
		running: true,
		lockHeld: false,
		remainingMs: 1000,
	};
	assert.equal(Model.lockCheck(ranOut, true, on), "none");
	assert.equal(Model.lockCheck(lastSecond, true, on), "pause");
});

test("lock override for testing: locked, unlocked, or back to the real lock state", () => {
	assert.equal(Model.parseLockOverride("locked"), true);
	assert.equal(Model.parseLockOverride(" Unlocked\n"), false);
	assert.equal(Model.parseLockOverride("off"), null);
	assert.equal(Model.parseLockOverride(""), null);
	assert.equal(Model.parseLockOverride(undefined), null);
	assert.equal(Model.parseLockOverride("yes"), null);
});

test("break end: focus is held while locked and starts at once otherwise", () => {
	const on = Model.normalizeSettings({});
	const off = Model.normalizeSettings({ pauseWhenLocked: false });
	assert.equal(Model.breakEndHolds(true, on), true);
	assert.equal(Model.breakEndHolds(false, on), false);
	assert.equal(Model.breakEndHolds(true, off), false);
	assert.equal(Model.breakEndHolds(false, off), false);
});

test("session action matrix: every legal transition and otherwise no change", () => {
	const actions = [
		"start",
		"pause",
		"stop",
		"reset",
		"skip",
		"toggle",
		"expire",
		"lock",
		"unlock",
		"disableLock",
		"extend",
		"unknown",
		"constructor",
	];
	const cases = [
		[
			"idle",
			[
				"focus",
				"idle",
				"idle",
				"idle",
				"idle",
				"focus",
				"idle",
				"idle",
				"idle",
				"idle",
			],
		],
		[
			"focus",
			[
				"focus",
				"paused",
				"idle",
				"idle",
				"break",
				"paused",
				"break",
				"held",
				"focus",
				"focus",
			],
		],
		[
			"paused",
			[
				"focus",
				"paused",
				"idle",
				"idle",
				"break",
				"focus",
				"paused",
				"paused",
				"paused",
				"paused",
			],
		],
		[
			"held",
			[
				"focus",
				"paused",
				"idle",
				"idle",
				"held",
				"focus",
				"held",
				"held",
				"focus",
				"paused",
			],
		],
		[
			"break",
			[
				"break",
				"break",
				"idle",
				"idle",
				"focus",
				"idle",
				"focus",
				"break",
				"break",
				"break",
			],
		],
	];
	for (const [state, results] of cases) {
		for (const [index, action] of actions.entries()) {
			assert.equal(
				Model.nextSessionState(state, action),
				results[index] ?? state,
				`${state} + ${action}`,
			);
		}
	}
	// The skipped break leaves the completion count unchanged.
	same(Model.advance("break", 3), { phase: "focus", completedFocus: 3 });
});

test("lock answer: true and false parse; anything else is unreadable", () => {
	assert.equal(Model.parseLockAnswer("true\n"), true);
	assert.equal(Model.parseLockAnswer(" false "), false);
	assert.equal(Model.parseLockAnswer(""), null);
	assert.equal(Model.parseLockAnswer("error: no target"), null);
	assert.equal(Model.parseLockAnswer(undefined), null);
});

test("state: a lock hold round-trips; a 1.1.0 file and invalid holds read as not held", () => {
	const s = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	const held = Model.serializeState(
		{
			sessionState: "held",
			phase: "focus",
			running: false,
			endsAt: 0,
			durationMs: 25 * MIN,
			remainingMs: 12 * MIN,
			completedFocus: 2,
			lockHeld: true,
		},
		now,
	);
	assert.equal(JSON.parse(held).version, 3);
	same(Model.parseState(held, s, now), {
		sessionState: "held",
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 12 * MIN,
		completedFocus: 2,
		lockHeld: true,
		mediaPaused: [],
	});
	// written by 1.1.0: no lockHeld field
	const old = JSON.stringify({
		version: 2,
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 25 * MIN,
		completedFocus: 4,
		savedAt: now,
	});
	same(Model.parseState(old, s, now), {
		sessionState: "idle",
		phase: "focus",
		running: false,
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 25 * MIN,
		completedFocus: 4,
		lockHeld: false,
		mediaPaused: [],
	});
	// a hold only means something on a focus phase that is not running
	const onBreak = JSON.stringify({
		version: 2,
		phase: "break",
		running: false,
		endsAt: 0,
		durationMs: 5 * MIN,
		remainingMs: 5 * MIN,
		completedFocus: 0,
		lockHeld: true,
	});
	assert.equal(Model.parseState(onBreak, s, now).lockHeld, false);
	const whileRunning = JSON.stringify({
		version: 2,
		phase: "focus",
		running: true,
		endsAt: now + MIN,
		durationMs: 25 * MIN,
		remainingMs: MIN,
		completedFocus: 0,
		lockHeld: true,
	});
	assert.equal(Model.parseState(whileRunning, s, now).lockHeld, false);
	assert.equal(
		JSON.parse(
			Model.serializeState(
				{
					sessionState: "idle",
					phase: "break",
					running: false,
					endsAt: 0,
					durationMs: 5 * MIN,
					remainingMs: 5 * MIN,
					completedFocus: 0,
					lockHeld: true,
				},
				now,
			),
		).lockHeld,
		false,
	);
	assert.equal(
		Model.parseState(
			'{"version":2,"phase":"focus","running":false,"durationMs":60000,"remainingMs":60000,"completedFocus":0,"lockHeld":"yes"}',
			s,
			now,
		).lockHeld,
		false,
	);
});

const BRAVE = "org.mpris.MediaPlayer2.brave.instance3997782";
const SPOTIFY = "org.mpris.MediaPlayer2.spotify";
const player = (dbusName, fields) =>
	Object.assign(
		{
			dbusName,
			isPlaying: false,
			canPause: true,
			canPlay: true,
			canTogglePlaying: true,
		},
		fields,
	);

test("settings: pauseMedia defaults to off; only true turns it on", () => {
	assert.equal(Model.normalizeSettings({}).pauseMedia, false);
	assert.equal(Model.normalizeSettings(null).pauseMedia, false);
	assert.equal(Model.normalizeSettings({ pauseMedia: "x" }).pauseMedia, false);
	assert.equal(Model.normalizeSettings({ pauseMedia: true }).pauseMedia, true);
	assert.equal(
		Model.normalizeSettings({ pauseMedia: "true" }).pauseMedia,
		true,
	);
	assert.equal(
		Model.normalizeSettings({ pauseMedia: false }).pauseMedia,
		false,
	);
});

test("media: every playing player that can pause is paused", () => {
	same(
		Model.playersToPause([
			player(BRAVE, { isPlaying: true }),
			player(SPOTIFY, { isPlaying: true, canPause: false }),
			player("org.mpris.MediaPlayer2.vlc", { isPlaying: false }),
			player("org.mpris.MediaPlayer2.mpv", {
				isPlaying: true,
				canPause: false,
				canTogglePlaying: false,
			}),
			player("", { isPlaying: true }),
			player("not.a.media.player", { isPlaying: true }),
			null,
		]),
		[BRAVE, SPOTIFY],
	);
	same(Model.playersToPause([]), []);
	same(Model.playersToPause(null), []);
});

test("media: only recorded players that are stopped and can play resume", () => {
	const players = [
		player(BRAVE),
		player(SPOTIFY, { isPlaying: true }),
		player("org.mpris.MediaPlayer2.vlc"),
		player("org.mpris.MediaPlayer2.mpv", {
			canPlay: false,
			canTogglePlaying: false,
		}),
	];
	same(
		Model.playersToResume(
			[
				BRAVE,
				SPOTIFY,
				"org.mpris.MediaPlayer2.mpv",
				"org.mpris.MediaPlayer2.gone",
			],
			players,
		).map((p) => p.dbusName),
		[BRAVE],
	);
	same(
		Model.playersToResume(
			[SPOTIFY],
			[player(SPOTIFY, { canPlay: false, canTogglePlaying: true })],
		).map((p) => p.dbusName),
		[SPOTIFY],
	);
	same(Model.playersToResume([], players), []);
	same(Model.playersToResume([BRAVE], null), []);
});

test("media: the break screen appearing pauses; going away resumes or waits for the lock read", () => {
	const on = Model.normalizeSettings({ pauseMedia: true });
	const off = Model.normalizeSettings({});
	const onNoLock = Model.normalizeSettings({
		pauseMedia: true,
		pauseWhenLocked: false,
	});
	assert.equal(Model.mediaOnBreakScreen(true, on, false), "pause");
	assert.equal(Model.mediaOnBreakScreen(true, off, false), "none");
	// Esc, Skip, Reset: resume, also when the toggle went off during the break
	assert.equal(Model.mediaOnBreakScreen(false, on, false), "resume");
	assert.equal(Model.mediaOnBreakScreen(false, off, false), "resume");
	// the break ran out: with "Pause when locked" on, the lock read decides
	assert.equal(Model.mediaOnBreakScreen(false, on, true), "wait");
	assert.equal(Model.mediaOnBreakScreen(false, onNoLock, true), "resume");
	// a new break screen while an earlier break-end read is still out
	assert.equal(Model.mediaOnBreakScreen(true, on, true), "pause");
});

test("media record: only MPRIS bus names, no duplicates, bounded", () => {
	same(Model.validMediaPaused([BRAVE, SPOTIFY, BRAVE]), [BRAVE, SPOTIFY]);
	same(Model.validMediaPaused([BRAVE, 7, null, "rm -rf /", "", { a: 1 }]), [
		BRAVE,
	]);
	same(Model.validMediaPaused("org.mpris.MediaPlayer2.x"), []);
	same(Model.validMediaPaused(undefined), []);
	same(
		Model.validMediaPaused([`org.mpris.MediaPlayer2.${"x".repeat(300)}`]),
		[],
	);
	const many = Array.from(
		{ length: 40 },
		(_, i) => `org.mpris.MediaPlayer2.p${i}`,
	);
	assert.equal(Model.validMediaPaused(many).length, 16);
	same(Model.mergeMediaPaused([BRAVE], [SPOTIFY, BRAVE]), [BRAVE, SPOTIFY]);
	same(Model.mergeMediaPaused(null, [BRAVE]), [BRAVE]);
	// a full record keeps its names; a new one past the cap is not recorded
	const full = many.slice(0, 16);
	same(Model.mergeMediaPaused(full, [BRAVE]), full);
	same(Model.validMediaPaused(["org.mpris.MediaPlayer2."]), []);
});

test("media: the break-end lock read clears the record when locked, resumes it otherwise", () => {
	const lockOn = Model.normalizeSettings({ pauseWhenLocked: true });
	const lockOff = Model.normalizeSettings({ pauseWhenLocked: false });
	assert.equal(Model.mediaOnBreakEnd(true, lockOn), "clear");
	assert.equal(Model.mediaOnBreakEnd(false, lockOn), "resume");
	assert.equal(Model.mediaOnBreakEnd(null, lockOn), "resume");
	assert.equal(Model.mediaOnBreakEnd(true, lockOff), "resume");
});

test("media record on restore: kept only while the break is still running", () => {
	assert.equal(Model.keepMediaRecord("break", true), true);
	assert.equal(Model.keepMediaRecord("break", false), false);
	assert.equal(Model.keepMediaRecord("focus", true), false);
	assert.equal(Model.keepMediaRecord("focus", false), false);
});

test("state: the media record round-trips; a 1.2.0 file and garbage read as empty", () => {
	const s = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	const saved = Model.serializeState(
		{
			sessionState: "break",
			phase: "break",
			running: true,
			endsAt: now + 3 * MIN,
			durationMs: 5 * MIN,
			remainingMs: 3 * MIN,
			completedFocus: 1,
			lockHeld: false,
			mediaPaused: [BRAVE, "junk"],
		},
		now,
	);
	assert.equal(JSON.parse(saved).version, 3);
	same(JSON.parse(saved).mediaPaused, [BRAVE]);
	same(Model.parseState(saved, s, now).mediaPaused, [BRAVE]);
	// written by 1.2.0: no mediaPaused field
	const old = JSON.stringify({
		version: 2,
		phase: "break",
		running: false,
		endsAt: 0,
		durationMs: 5 * MIN,
		remainingMs: 2 * MIN,
		completedFocus: 1,
		lockHeld: false,
		savedAt: now,
	});
	same(Model.parseState(old, s, now).mediaPaused, []);
	const bad = JSON.stringify(
		Object.assign(JSON.parse(old), { mediaPaused: { 0: BRAVE } }),
	);
	same(Model.parseState(bad, s, now).mediaPaused, []);
	same(Model.initialState(s).mediaPaused, []);
	// a state without a record serializes an empty one
	const plain = Model.serializeState(
		{
			sessionState: "idle",
			phase: "focus",
			running: false,
			endsAt: 0,
			durationMs: 25 * MIN,
			remainingMs: 25 * MIN,
			completedFocus: 0,
			lockHeld: false,
		},
		now,
	);
	same(JSON.parse(plain).mediaPaused, []);
});

test("plainText neutralizes markup headed for shared sinks", () => {
	assert.equal(
		Model.plainText('<img src="https://example.invalid/t">'),
		' img src="https://example.invalid/t" ',
	);
	assert.equal(Model.plainText("a & b"), "a   b");
	assert.equal(Model.plainText(null), "");
	assert.equal(Model.plainText(undefined), "");
});

test("v3 distinguishes a manual pause and lock hold at full duration from Idle", () => {
	const s = Model.normalizeSettings({ focusMinutes: 90 });
	const now = 1_700_000_000_000;
	for (const state of ["idle", "paused", "held"]) {
		const raw = Model.serializeState(
			{
				sessionState: state,
				endsAt: now + MIN, // Non-running state must not retain a deadline.
				durationMs: 25 * MIN,
				remainingMs: 25 * MIN,
				completedFocus: 8,
				mediaPaused: [BRAVE],
			},
			now,
		);
		const saved = JSON.parse(raw);
		assert.equal(saved.version, 3);
		assert.equal(saved.sessionState, state);
		assert.equal(saved.phase, "focus");
		assert.equal(saved.running, false);
		assert.equal(saved.lockHeld, state === "held");
		const back = Model.parseState(raw, s, now);
		assert.equal(back.sessionState, state);
		assert.equal(back.remainingMs, (state === "idle" ? 90 : 25) * MIN);
		assert.equal(back.durationMs, back.remainingMs);
		assert.equal(back.endsAt, 0);
		assert.equal(back.completedFocus, 8);
		same(back.mediaPaused, []);
	}
});

test("v2 stopped and paused breaks migrate to Idle without losing count or restarting media", () => {
	const s = Model.normalizeSettings({ focusMinutes: 50 });
	const now = 1_700_000_000_000;
	for (const remainingMs of [0, MIN, 5 * MIN]) {
		const old = JSON.stringify({
			version: 2,
			phase: "break",
			running: false,
			endsAt: now + MIN,
			durationMs: 5 * MIN,
			remainingMs,
			completedFocus: 6,
			lockHeld: true,
			mediaPaused: [BRAVE],
		});
		same(Model.parseState(old, s, now), {
			...Model.initialState(s),
			completedFocus: 6,
		});
	}
});

test("v2 focus migration resolves equal or zero remaining as Idle, positive partial as paused, lock-held as held", () => {
	const s = Model.normalizeSettings({ focusMinutes: 50 });
	for (const [remainingMs, lockHeld, expected] of [
		[25 * MIN, false, "idle"],
		[0, false, "idle"],
		[12 * MIN, false, "paused"],
		[25 * MIN, true, "held"],
		[12 * MIN, true, "held"],
	]) {
		const back = Model.parseState(
			JSON.stringify({
				version: 2,
				phase: "focus",
				running: false,
				endsAt: 1,
				durationMs: 25 * MIN,
				remainingMs,
				completedFocus: 5,
				lockHeld,
			}),
			s,
			1,
		);
		assert.equal(back.sessionState, expected);
		assert.equal(back.endsAt, 0);
		assert.equal(back.durationMs, (expected === "idle" ? 50 : 25) * MIN);
		assert.equal(
			back.remainingMs,
			expected === "idle" ? 50 * MIN : remainingMs,
		);
		assert.equal(back.completedFocus, 5);
	}
});

test("v3 running state round-trips and an expired break clears the startup media record", () => {
	const s = Model.normalizeSettings({ focusMinutes: 50 });
	const now = 1_700_000_000_000;
	for (const state of ["focus", "break"]) {
		const raw = Model.serializeState(
			{
				sessionState: state,
				endsAt: now + MIN,
				durationMs: 25 * MIN,
				remainingMs: 5 * MIN,
				completedFocus: 6,
				mediaPaused: [BRAVE],
			},
			now,
		);
		const saved = JSON.parse(raw);
		assert.equal(saved.phase, state);
		assert.equal(saved.running, true);
		assert.equal(saved.lockHeld, false);
		const back = Model.parseState(raw, s, now);
		assert.equal(back.sessionState, state);
		assert.equal(back.running, true);
		assert.equal(back.endsAt, now + MIN);
		assert.equal(back.durationMs, 25 * MIN);
		assert.equal(back.remainingMs, MIN);
		same(back.mediaPaused, state === "break" ? [BRAVE] : []);
		const expired = Model.parseState(raw, s, now + 2 * MIN);
		assert.equal(expired.sessionState, state);
		assert.equal(expired.running, true);
		assert.equal(expired.remainingMs, 0);
		same(expired.mediaPaused, []);
	}
});

test("invalid v3 state or deadline falls back to idle; state discriminator defines legal phase and running flags", () => {
	const s = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	const parse = (data) =>
		Model.parseState(JSON.stringify({ version: 3, ...data }), s, now);
	same(
		parse({ sessionState: "pausedBreak", phase: "break" }),
		Model.initialState(s),
	);
	same(parse({ sessionState: "break", endsAt: "soon" }), Model.initialState(s));
	same(
		parse({ sessionState: "focus", endsAt: now + 181 * MIN }),
		Model.initialState(s),
	);
	const idle = parse({
		sessionState: "idle",
		phase: "break",
		running: true,
		lockHeld: true,
		endsAt: now + MIN,
		durationMs: 5 * MIN,
		remainingMs: MIN,
		completedFocus: 5,
	});
	assert.equal(idle.sessionState, "idle");
	assert.equal(idle.phase, "focus");
	assert.equal(idle.running, false);
	assert.equal(idle.lockHeld, false);
	assert.equal(idle.endsAt, 0);
	assert.equal(idle.remainingMs, 25 * MIN);
	assert.equal(idle.durationMs, 25 * MIN);
	assert.equal(idle.completedFocus, 5);
});

test("v3 derives persisted phase, running and lock hold from each session state", () => {
	const settings = Model.normalizeSettings({});
	const now = 1_700_000_000_000;
	for (const [sessionState, phase, running, lockHeld] of [
		["idle", "focus", false, false],
		["focus", "focus", true, false],
		["paused", "focus", false, false],
		["held", "focus", false, true],
		["break", "break", true, false],
	]) {
		const durationMs = 25 * MIN;
		const remainingMs = sessionState === "idle" ? durationMs : 12 * MIN;
		const contradictory = {
			phase: phase === "focus" ? "break" : "focus",
			running: !running,
			lockHeld: !lockHeld,
		};
		const raw = Model.serializeState(
			{
				sessionState,
				...contradictory,
				endsAt: now + remainingMs,
				durationMs,
				remainingMs,
				completedFocus: 7,
				mediaPaused: [BRAVE],
			},
			now,
		);
		const expected = {
			version: 3,
			sessionState,
			phase,
			running,
			endsAt: running ? now + remainingMs : 0,
			durationMs,
			remainingMs,
			completedFocus: 7,
			lockHeld,
			mediaPaused: [BRAVE],
			savedAt: now,
		};
		assert.equal(raw, JSON.stringify(expected), sessionState);
		const restored = Model.parseState(
			JSON.stringify({ ...expected, ...contradictory }),
			settings,
			now,
		);
		same(restored, {
			sessionState,
			phase,
			running,
			endsAt: expected.endsAt,
			durationMs,
			remainingMs,
			completedFocus: 7,
			lockHeld,
			mediaPaused: sessionState === "break" ? [BRAVE] : [],
		});
	}
});

console.log(`\n${passed} tests passed, ${failed} failed`);
if (failed) {
	process.exitCode = 1;
}
