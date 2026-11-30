// Run the real Service.qml JavaScript with a deterministic clock and mocked
// QML properties/effects. Rendering, binding propagation and process signals
// are covered separately by desktop trials.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "Service.qml"), "utf8");
const model = fs.readFileSync(path.join(root, "Model.js"), "utf8");
const modelNames = [
	"normalizeSettings",
	"phaseDurationMs",
	"advance",
	"extend",
	"isBreak",
	"shouldChime",
	"shouldShowBreakScreen",
	"lockCheck",
	"breakEndHolds",
	"nextSessionState",
	"parseState",
	"serializeState",
	"mediaOnBreakScreen",
	"mediaOnBreakEnd",
	"mergeMediaPaused",
	"playersToPause",
	"playersToResume",
	"keepMediaRecord",
	"formatClock",
	"fraction",
];
const functions = [...source.matchAll(/^ {2}function (\w+)\([\s\S]*?^ {2}}/gm)];
const properties = [
	...source.matchAll(/^ {2}readonly property \w+ (\w+): ([^\n]+)$/gm),
];
const MIN = 60000;
function fixture(settings = {}) {
	let now = 100000;
	const reads = [],
		effects = [],
		writes = [];
	const c = vm.createContext({
		Date: { now: () => now },
		console: { log() {}, warn() {} },
		Qt: {
			callLater(fn) {
				fn();
			},
		},
		JSON,
		phase: "focus",
		running: false,
		lockHeld: false,
		sessionState: "idle",
		endsAt: 0,
		durationMs: 25 * MIN,
		remainingMs: 25 * MIN,
		completedFocus: 4,
		restored: true,
		breakScreenHidden: false,
		stateEpoch: 0,
		pendingMedia: {},
		mediaReady: true,
		mediaPaused: [],
		mediaShown: false,
		settingsPushed: true,
		mediaPlayers: [],
		stateFile: {
			setText(raw) {
				writes.push(raw);
			},
		},
		mediaStartup: { start() {}, running: false },
		breakEndRead: {
			read(epoch) {
				reads.push(epoch);
			},
		},
		periodicRead: {
			read(epoch) {
				reads.push(epoch);
			},
		},
	});
	vm.runInContext(
		model +
			"\nthis.Model={" +
			modelNames
				.map((n) => `${n}:typeof ${n}==='undefined'?undefined:${n}`)
				.join(",") +
			"};",
		c,
	);
	c.cfg = c.Model.normalizeSettings({
		notify: true,
		chime: true,
		breakScreen: true,
		...settings,
	});
	for (const m of properties) {
		if (
			[
				"phase",
				"running",
				"lockHeld",
				"paused",
				"engaged",
				"progress",
				"breakScreenShown",
			].includes(m[1])
		) {
			vm.runInContext(
				"Object.defineProperty(this," +
					JSON.stringify(m[1]) +
					",{configurable:true,get:()=>(" +
					m[2] +
					")})",
				c,
			);
		}
	}
	for (const m of functions) {
		vm.runInContext(m[0], c);
	}
	c.notifyCompleted = (...args) => effects.push(["notify", ...args]);
	c.chime = () => effects.push(["chime"]);
	// Run the actual settings handler explicitly (QML normally invokes it).
	const cfg = source.match(/^ {2}onCfgChanged: \{([\s\S]*?)^ {2}}/m);
	const reconfigure = (settings) => {
		c.cfg = c.Model.normalizeSettings({ ...c.cfg, ...settings });
		if (cfg) {
			vm.runInContext(`(function() {${cfg[1]}})()`, c);
		}
	};
	const call = (name, ...args) => {
		c[name](...args);
		c.applyMedia();
	};
	return {
		c,
		call,
		reads,
		effects,
		writes,
		reconfigure,
		advance(ms) {
			now += ms;
		},
	};
}
function state(f, expected) {
	const c = f.c;
	assert.equal(c.sessionState, expected);
	assert.equal(c.phase, expected === "break" ? "break" : "focus");
	assert.equal(c.running, expected === "focus" || expected === "break");
	assert.equal(c.paused, expected === "paused" || expected === "held");
	assert.equal(c.lockHeld, expected === "held");
	assert.equal(c.engaged, expected !== "idle");
}
function setUp(target) {
	const f = fixture();
	if (target === "idle") {
		return f;
	}
	f.call("start");
	if (target === "paused") {
		f.call("pause");
	}
	if (target === "held") {
		f.call("handleLockCheck", f.c.stateEpoch, true);
	}
	if (target === "break") {
		f.call("skip");
	}
	return f;
}
const cases = [];
function test(name, fn) {
	cases.push([name, fn]);
}
test("idle only starts full focus, invalid actions are no-ops", () => {
	const f = fixture();
	for (const a of [
		"pause",
		"skip",
		"extend",
		"stop",
		"reset",
		"finishPhase",
		"hideBreakScreen",
	]) {
		f.call(a);
		state(f, "idle");
		assert.equal(f.c.remainingMs, 25 * MIN);
		assert.equal(f.c.completedFocus, 4);
	}
	f.call("toggle");
	state(f, "focus");
	assert.equal(f.c.remainingMs, 25 * MIN);
	assert.equal(f.c.breakScreenHidden, false);
});
test("immediate pause stays paused; manual unlock never resumes it", () => {
	const f = setUp("focus");
	f.call("pause");
	state(f, "paused");
	assert.equal(f.c.remainingMs, 25 * MIN);
	f.call("handleLockCheck", f.c.stateEpoch, false);
	state(f, "paused");
	f.advance(1000);
	f.call("start");
	state(f, "focus");
	assert.equal(f.c.remainingMs, 25 * MIN);
	f.advance(5000);
	f.call("pause");
	state(f, "paused");
	assert.equal(f.c.remainingMs, 25 * MIN - 5000);
});
test("Stop and Reset end each active state, preserve count and preset", () => {
	for (const target of ["focus", "paused", "held", "break"]) {
		for (const action of ["stop", "reset"]) {
			const f = setUp(target);
			f.reconfigure({ focusMinutes: 50 });
			if (target === "break") {
				f.call("extend");
			}
			f.call(action);
			state(f, "idle");
			assert.equal(f.c.remainingMs, 50 * MIN);
			assert.equal(f.c.durationMs, 50 * MIN);
			assert.equal(f.c.endsAt, 0);
			assert.equal(f.c.completedFocus, 4);
			assert.equal(f.effects.length, 0);
			assert.equal(f.c.breakScreenShown, false);
			assert.equal(f.c.breakScreenHidden, false);
			f.call(action);
			state(f, "idle");
			assert.equal(f.c.completedFocus, 4);
		}
	}
});
test("Skip starts next phase without completion; break never pauses", () => {
	for (const target of ["focus", "paused"]) {
		const f = setUp(target);
		f.call("skip");
		state(f, "break");
		assert.equal(f.c.remainingMs, 5 * MIN);
		f.call("pause");
		state(f, "break");
		f.call("start");
		state(f, "break");
		f.call("skip");
		state(f, "focus");
		assert.equal(f.c.remainingMs, 25 * MIN);
		assert.equal(f.c.completedFocus, 4);
		assert.equal(f.effects.length, 0);
	}
	const f = setUp("held");
	f.call("skip");
	state(f, "held");
	const b = setUp("break");
	b.call("toggle");
	state(b, "idle");
});
test("expiry wins over stale phase actions; Stop still ends session", () => {
	const f = setUp("focus");
	f.advance(25 * MIN);
	f.call("skip");
	state(f, "break");
	assert.equal(f.c.completedFocus, 5);
	assert.equal(f.effects.length, 2);
	f.call("tick");
	state(f, "break");
	assert.equal(f.c.completedFocus, 5);
	const g = setUp("focus");
	g.advance(25 * MIN);
	g.call("stop");
	state(g, "idle");
	assert.equal(g.c.completedFocus, 5);
	for (const target of ["idle", "paused", "held"]) {
		const h = setUp(target);
		h.call("finishPhase");
		state(h, target);
		assert.equal(h.c.completedFocus, 4);
	}
});
test("break expiry holds next focus pending lock; stale read after Stop cannot start", () => {
	const f = setUp("break");
	f.call("finishPhase");
	state(f, "held");
	const epoch = f.reads.at(-1);
	f.call("stop");
	state(f, "idle");
	f.call("handleBreakEndRead", epoch, false);
	state(f, "idle");
	f.call("start");
	f.call("pause");
	f.call("handleBreakEndRead", epoch, false);
	state(f, "paused");
	const g = setUp("break");
	g.call("finishPhase");
	g.call("handleBreakEndRead", g.reads.at(-1), true);
	state(g, "held");
	g.call("handleLockCheck", g.c.stateEpoch, false);
	state(g, "focus");
	const h = setUp("break");
	h.call("finishPhase");
	h.call("handleBreakEndRead", h.reads.at(-1), false);
	state(h, "focus");
});
test("lock hold keeps duration, disabling lock makes manual pause", () => {
	const f = setUp("held");
	f.reconfigure({ focusMinutes: 90 });
	state(f, "held");
	assert.equal(f.c.remainingMs, 25 * MIN);
	f.reconfigure({ pauseWhenLocked: false });
	state(f, "paused");
	f.call("handleLockCheck", f.c.stateEpoch, false);
	state(f, "paused");
	f.call("start");
	state(f, "focus");
	assert.equal(f.c.remainingMs, 25 * MIN);
});
test("extend, hide and count reset are independent of lifecycle", () => {
	const f = setUp("focus");
	f.call("extend");
	assert.equal(f.c.remainingMs, 25 * MIN);
	f.call("skip");
	state(f, "break");
	f.call("extend");
	assert.equal(f.c.remainingMs, 10 * MIN);
	f.call("hideBreakScreen");
	assert.equal(f.c.breakScreenShown, false);
	state(f, "break");
	f.call("resetCount");
	assert.equal(f.c.completedFocus, 0);
	state(f, "break");
	for (let i = 0; i < 40; i++) {
		f.call("extend");
	}
	assert.equal(f.c.remainingMs, 180 * MIN);
});
test("settings changes never change active preset but idle uses new one", () => {
	for (const target of ["focus", "paused", "held", "break"]) {
		const f = setUp(target),
			duration = f.c.durationMs;
		f.reconfigure({ focusMinutes: 90, breakLength: "long" });
		assert.equal(f.c.durationMs, duration);
		f.call("stop");
		state(f, "idle");
		assert.equal(f.c.durationMs, 90 * MIN);
	}
});
test("late media decision cannot affect a newer break", () => {
	const f = fixture({ pauseMedia: true });
	const p = {
		dbusName: "org.mpris.MediaPlayer2.test",
		isPlaying: true,
		canPause: true,
		canPlay: true,
		pause() {
			this.isPlaying = false;
		},
		play() {
			this.isPlaying = true;
		},
	};
	f.c.mediaPlayers = [p];
	f.call("start");
	f.call("skip");
	assert.equal(p.isPlaying, false);
	f.call("finishPhase");
	const old = f.reads.at(-1);
	f.call("start");
	p.isPlaying = true;
	f.call("skip");
	assert.equal(p.isPlaying, false);
	assert.equal(f.c.mediaPaused.length, 1);
	f.call("handleBreakEndRead", old, false);
	assert.equal(p.isPlaying, false);
	f.call("stop");
	state(f, "idle");
	assert.equal(p.isPlaying, true);
});
test("locked completion leaves paused media; normal Stop resumes only recorded players", () => {
	for (const locked of [true, false]) {
		const f = fixture({ pauseMedia: true });
		const p = {
			dbusName: "org.mpris.MediaPlayer2.test",
			isPlaying: true,
			canPause: true,
			canPlay: true,
			pause() {
				this.isPlaying = false;
			},
			play() {
				this.isPlaying = true;
			},
		};
		f.c.mediaPlayers = [p];
		f.call("start");
		f.call("skip");
		assert.equal(p.isPlaying, false);
		f.call("finishPhase");
		f.call("handleBreakEndRead", f.reads.at(-1), locked);
		assert.equal(p.isPlaying, !locked);
		assert.equal(f.c.mediaPaused.length, 0);
		if (locked) {
			f.call("handleLockCheck", f.c.stateEpoch, false);
			assert.equal(p.isPlaying, false);
		}
	}
});
test("break-end media policy is captured before lock setting changes", () => {
	const f = fixture({ pauseMedia: true });
	const p = {
		dbusName: "org.mpris.MediaPlayer2.test",
		isPlaying: true,
		canPause: true,
		canPlay: true,
		pause() {
			this.isPlaying = false;
		},
		play() {
			this.isPlaying = true;
		},
	};
	f.c.mediaPlayers = [p];
	f.call("start");
	f.call("skip");
	f.call("finishPhase");
	const epoch = f.reads.at(-1);
	f.reconfigure({ pauseWhenLocked: false });
	state(f, "paused");
	f.call("handleBreakEndRead", epoch, true);
	assert.equal(p.isPlaying, false);
	assert.equal(f.c.mediaPaused.length, 0);
});
test("a newer break adopts recorded players without accepting old lock reply", () => {
	const f = fixture({ pauseMedia: true });
	const p = {
		dbusName: "org.mpris.MediaPlayer2.test",
		isPlaying: true,
		canPause: true,
		canPlay: true,
		pause() {
			this.isPlaying = false;
		},
		play() {
			this.isPlaying = true;
		},
	};
	f.c.mediaPlayers = [p];
	f.call("start");
	f.call("skip");
	f.call("finishPhase");
	const old = f.reads.at(-1);
	f.call("start");
	f.call("skip");
	state(f, "break");
	f.call("handleBreakEndRead", old, false);
	assert.equal(p.isPlaying, false);
	assert.equal(f.c.mediaPaused.length, 1);
	f.call("stop");
	assert.equal(p.isPlaying, true);
});
test("restoring a held focus while lock setting is off becomes a manual pause", () => {
	const f = fixture({ pauseWhenLocked: false });
	f.call(
		"restore",
		JSON.stringify({
			version: 3,
			sessionState: "held",
			durationMs: 25 * MIN,
			remainingMs: 25 * MIN,
			completedFocus: 4,
		}),
	);
	state(f, "paused");
	f.call("handleLockCheck", f.c.stateEpoch, false);
	state(f, "paused");
});
test("older locked break must not cause playback on stopping a newer break", () => {
	const f = fixture({ pauseMedia: true });
	const p = {
		dbusName: "org.mpris.MediaPlayer2.test",
		isPlaying: true,
		canPause: true,
		canPlay: true,
		pause() {
			this.isPlaying = false;
		},
		play() {
			this.isPlaying = true;
		},
	};
	f.c.mediaPlayers = [p];
	f.call("start");
	f.call("skip");
	f.call("finishPhase");
	const old = f.reads.at(-1);
	f.call("start");
	f.call("skip");
	f.call("handleBreakEndRead", old, true);
	f.call("stop");
	assert.equal(p.isPlaying, false);
});
test("countdown timer waits for initial settings on restore", () => {
	assert.match(
		source,
		/running: root.restored && root.settingsPushed && root.running/,
	);
	const f = fixture();
	f.c.settingsPushed = false;
	const now = 100000;
	f.call(
		"restore",
		JSON.stringify({
			version: 3,
			sessionState: "focus",
			endsAt: now - 1,
			durationMs: 25 * MIN,
			remainingMs: 0,
			completedFocus: 4,
		}),
	);
	state(f, "focus");
	assert.equal(f.c.completedFocus, 4);
	f.reconfigure({ breakLength: "long" });
	f.c.settingsPushed = true;
	f.call("tick");
	state(f, "break");
	assert.equal(f.c.durationMs, 15 * MIN);
});
function player(id) {
	return {
		dbusName: `org.mpris.MediaPlayer2.${id}`,
		isPlaying: true,
		canPause: true,
		canPlay: true,
		pause() {
			this.isPlaying = false;
		},
		play() {
			this.isPlaying = true;
		},
	};
}
test("consecutive break transitions before deferred media sync still pause new players", () => {
	const f = fixture({ pauseMedia: true });
	const first = player("first"),
		second = player("second");
	f.c.mediaPlayers = [first];
	f.call("start");
	f.call("skip");
	f.c.Qt.callLater = () => {};
	f.c.finishPhase();
	f.c.start();
	f.c.mediaPlayers = [first, second];
	f.c.skip();
	f.c.applyMedia();
	assert.equal(second.isPlaying, false);
});
test("overlapping media records reserve capacity instead of forgetting paused players", () => {
	const f = fixture({ pauseMedia: true });
	const first = Array.from({ length: 16 }, (_, i) => player(`old${i}`));
	const second = Array.from({ length: 16 }, (_, i) => player(`new${i}`));
	f.c.mediaPlayers = first;
	f.call("start");
	f.call("skip");
	f.call("finishPhase");
	const epoch = f.reads.at(-1);
	f.call("start");
	f.c.mediaPlayers = [...first, ...second];
	f.call("skip");
	f.call("handleBreakEndRead", epoch, false);
	f.call("stop");
	assert.ok([...first, ...second].every((p) => p.isPlaying));
});
test("manual skip twice and hide before deferred sync resumes recorded players", () => {
	const f = fixture({ pauseMedia: true });
	const p = player("old");
	f.c.mediaPlayers = [p];
	f.call("start");
	f.call("skip");
	assert.equal(p.isPlaying, false);
	f.c.Qt.callLater = () => {};
	f.c.skip();
	f.c.skip();
	f.c.hideBreakScreen();
	f.c.applyMedia();
	assert.equal(p.isPlaying, true);
});
let failures = 0;
for (const [name, fn] of cases) {
	try {
		fn();
		console.log(`ok - ${name}`);
	} catch (e) {
		failures++;
		console.error(`not ok - ${name}\n${e.message}`);
	}
}
console.log(`${cases.length - failures}/${cases.length} service tests passed`);
process.exitCode = failures ? 1 : 0;
