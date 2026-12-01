// Run with: node tests/ui-contract.test.js
// Exercise the QML keyboard handlers and action selection without a live shell.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const base = path.join(__dirname, "..");
const panel = fs.readFileSync(path.join(base, "Panel.qml"), "utf8");
const overlay = fs.readFileSync(path.join(base, "BreakScreen.qml"), "utf8");
const model = fs.readFileSync(path.join(base, "Model.js"), "utf8");
const strings = JSON.parse(
	fs.readFileSync(path.join(base, "i18n/en.json"), "utf8"),
);

function qmlFunction(source, name) {
	const match = source.match(
		new RegExp(`^ {2}function ${name}\\(.*?^ {2}}`, "ms"),
	);
	return match?.[0] ?? "";
}

function modelContext(context) {
	vm.runInContext(
		model +
			"\nthis.Model={FOCUS_PRESETS,BREAK_LENGTHS,normalizeSettings,timerActionForText,localizeDigits};",
		context,
	);
	return context;
}

function propertyExpression(source, name) {
	const match = source.match(
		new RegExp(`^ {2}readonly property var ${name}: (.+)$`, "m"),
	);
	assert.ok(match, `property ${name} is absent`);
	return match[1];
}

function panelContext(
	sessionState,
	col = 0,
	row = "actions",
	cursorActive = true,
	settings = {},
) {
	const calls = [];
	const context = modelContext(
		vm.createContext({ sessionState, col, row, cursorActive, settings }),
	);
	vm.runInContext(
		"this.cfg = Model.normalizeSettings({focusMinutes:50,breakLength:'long',...settings});",
		context,
	);
	context.root = context;
	for (const name of ["focusOptions", "breakOptions", "behaviorRows"]) {
		context[name] = vm.runInContext(propertyExpression(panel, name), context);
	}
	for (const [name, action] of Object.entries({
		startTimer: "start",
		pauseTimer: "pause",
		toggleTimer: "toggle",
		stopPhase: "stop",
		resetTimer: "reset",
		skipPhase: "skip",
		extendPhase: "extend",
		resetCount: "resetCount",
	})) {
		context[name] = () => calls.push(action);
	}
	context.updateSetting = (key, value) => calls.push(["setting", key, value]);
	for (const name of [
		"settingEnabled",
		"clampBehaviorCursor",
		"actionsFor",
		"activateTimerAction",
		"clampActionCursor",
		"rowWidth",
		"placeCursor",
		"moveCursor",
		"activateCursor",
		"handleTextKey",
	]) {
		vm.runInContext(qmlFunction(panel, name), context);
	}
	context.timerActionNames = context.actionsFor(sessionState);
	Object.defineProperty(context, "rows", {
		get: () => vm.runInContext(propertyExpression(panel, "rows"), context),
	});
	function setSettings(changes) {
		context.cfg = { ...context.cfg, ...changes };
		const handler = panel.match(/^ {2}onRowsChanged: (.+)$/m);
		if (handler) {
			vm.runInContext(handler[1], context);
		}
	}

	return { context, calls, setSettings };
}

const actions = {
	idle: ["start"],
	focus: ["pause", "stop", "skip"],
	paused: ["resume", "stop", "skip"],
	held: ["resume", "stop"],
	break: ["stop", "skip", "extend"],
};

test("panel offers only the legal actions for each session state", () => {
	for (const [state, expected] of Object.entries(actions)) {
		const { context } = panelContext(state);
		assert.ok(
			context.timerActionNames,
			"state-sensitive action model is absent",
		);
		assert.deepEqual(Array.from(context.timerActionNames), expected, state);
	}
	assert.equal(strings["action.start"], "Start focus");
	assert.ok(
		strings["status.held"],
		"held focus must differ from idle and manual pause",
	);
});

test("keyboard activation invokes the selected legal action, not the old reset slot", () => {
	const invoked = {
		start: "start",
		pause: "pause",
		resume: "start",
		stop: "stop",
		skip: "skip",
		extend: "extend",
	};
	for (const [state, names] of Object.entries(actions)) {
		for (let index = 0; index < names.length; index++) {
			const { context, calls } = panelContext(state, index);
			context.activateCursor();
			assert.deepEqual(
				calls,
				[invoked[names[index]]],
				`${state}/${names[index]}`,
			);
		}
	}
});

test("an unplaced keyboard cursor invokes the primary action", () => {
	for (const [state, action] of Object.entries({
		idle: "start",
		focus: "pause",
		paused: "start",
		held: "start",
		break: "stop",
	})) {
		const { context, calls } = panelContext(state, 0, "actions", false);
		context.activateCursor();
		assert.deepEqual(calls, [action], state);
	}
});

test("cursor clamps when available actions shrink", () => {
	const { context } = panelContext("held", 2);
	assert.ok(context.clampActionCursor, "cursor clamp is absent");
	context.clampActionCursor();
	assert.equal(context.col, 1);
	context.timerActionNames = ["start"];
	context.clampActionCursor();
	assert.equal(context.col, 0);
});

test("panel R stops, S/N skips, and E extends", () => {
	for (const [key, action] of Object.entries({
		r: "stop",
		R: "stop",
		s: "skip",
		S: "skip",
		n: "skip",
		N: "skip",
		e: "extend",
		E: "extend",
	})) {
		const { context, calls } = panelContext("break");
		context.handleTextKey(key);
		assert.deepEqual(calls, [action], key);
	}
});

test("panel count reset is reachable separately from timer actions", () => {
	const { context, calls } = panelContext("focus", 0, "count");
	context.cfg = {};
	context.activateCursor();
	assert.deepEqual(calls, ["resetCount"]);
	assert.ok(strings["action.resetCount"]);
});

function overlayKey(
	key,
	keyText,
	{ shown = true, hasService = true, accepted = true } = {},
) {
	const match = overlay.match(/Keys\.onPressed: event => \{(.*?)^ {4}}/ms);
	assert.ok(match, "overlay key handler missing");
	const calls = [];
	const service = {};
	for (const action of [
		"stop",
		"skip",
		"extend",
		"hideBreakScreen",
		"toggle",
		"reset",
	]) {
		service[action] = () => calls.push(action);
	}
	const event = { key, text: keyText, accepted: false };
	const context = modelContext(
		vm.createContext({
			win: { service: hasService ? service : null, shown },
			event,
			Qt: { Key_Escape: 1, Key_Space: 2 },
		}),
	);
	vm.runInContext(`(function() {${match[1]}})()`, context);
	assert.equal(event.accepted, accepted);
	return calls;
}

test("break overlay Space and R stop; S/N skip; E extends; Esc hides", () => {
	for (const [key, keyText, action] of [
		[2, " ", "stop"],
		[0, "r", "stop"],
		[0, "R", "stop"],
		[0, "s", "skip"],
		[0, "S", "skip"],
		[0, "n", "skip"],
		[0, "N", "skip"],
		[0, "e", "extend"],
		[0, "E", "extend"],
		[1, "", "hideBreakScreen"],
	]) {
		assert.deepEqual(overlayKey(key, keyText), [action], keyText || "Esc");
	}
});

test("break overlay never exposes a phase pause, resume, or reset action", () => {
	assert.doesNotMatch(overlay, /strings\.t\("action\.(pause|resume|reset)"\)/);
	assert.doesNotMatch(overlay, /strings\.t\("status\.paused"\)/);
	assert.match(overlay, /win\.service\.stop\(\)/);
	assert.match(overlay, /win\.service\.skip\(\)/);
	assert.match(overlay, /win\.service\.extend\(\)/);
});

test("navigation preserves the rendered row order, selected preset landing and clamps", () => {
	const { context: c } = panelContext("focus", 0, "actions", false, {
		breakScreen: true,
	});
	const behaviorRows = [
		"notify",
		"chime",
		"pauseWhenLocked",
		"breakScreen",
		"pauseMedia",
	];
	assert.deepEqual(Array.from(c.rows), [
		"count",
		"actions",
		"focus",
		"break",
		...behaviorRows,
	]);
	const model = panel.match(/model: (.+)\n\n {12}Toggle \{/);
	assert.ok(model, "behavior toggle repeater missing");
	assert.deepEqual(Array.from(vm.runInContext(model[1], c)), behaviorRows);
	c.moveCursor(0, 1);
	assert.deepEqual([c.cursorActive, c.row, c.col], [true, "actions", 0]);
	c.moveCursor(0, -1);
	c.moveCursor(0, -1);
	assert.deepEqual([c.row, c.col], ["count", 0]);
	c.moveCursor(0, 1);
	c.moveCursor(99, 0);
	assert.deepEqual([c.row, c.col], ["actions", 2]);
	c.moveCursor(-99, 0);
	assert.equal(c.col, 0);
	c.moveCursor(0, 1);
	assert.deepEqual([c.row, c.col], ["focus", 2]);
	c.moveCursor(99, 0);
	assert.equal(c.col, 3);
	c.moveCursor(-99, 0);
	assert.equal(c.col, 0);
	c.moveCursor(0, 1);
	assert.deepEqual([c.row, c.col], ["break", 1]);
	c.moveCursor(-99, 0);
	assert.equal(c.col, 0);
	c.moveCursor(99, 0);
	assert.equal(c.col, 1);
	for (const row of behaviorRows) {
		c.moveCursor(0, 1);
		c.moveCursor(99, 0);
		assert.deepEqual([c.row, c.col], [row, 0]);
	}
	c.moveCursor(0, 1);
	assert.deepEqual([c.row, c.col], ["pauseMedia", 0]);
});

test("keyboard activation selects every preset and toggles every behavior setting", () => {
	const { context: c, calls } = panelContext("focus", 0, "actions", true, {
		breakScreen: true,
	});
	for (const [row, key, values] of [
		["focus", "focusMinutes", [15, 25, 50, 90]],
		["break", "breakLength", ["short", "long"]],
	]) {
		for (const [index, value] of values.entries()) {
			c.placeCursor(row, index);
			c.activateCursor();
			assert.deepEqual(calls.pop(), ["setting", key, value]);
		}
	}
	for (const key of [
		"notify",
		"chime",
		"pauseWhenLocked",
		"breakScreen",
		"pauseMedia",
	]) {
		c.placeCursor(key, 1);
		c.activateCursor();
		assert.deepEqual(calls.pop(), ["setting", key, !c.cfg[key]]);
	}
});

test("disabled media remains visible but cannot receive the keyboard cursor", () => {
	const { context: c } = panelContext("focus", 0, "breakScreen");
	assert.equal(c.behaviorRows.at(-1), "pauseMedia");
	assert.equal(c.rows.at(-1), "breakScreen");
	assert.ok(c.rows.includes("pauseWhenLocked"));
	c.moveCursor(0, 1);
	assert.equal(c.row, "breakScreen");
	c.placeCursor("pauseMedia", 0);
	assert.equal(c.row, "breakScreen");
	c.moveCursor(0, -1);
	assert.equal(c.row, "pauseWhenLocked");
});

test("disabling the break screen relocates a selected media row without changing its preference", () => {
	const {
		context: c,
		calls,
		setSettings,
	} = panelContext("focus", 0, "pauseMedia", true, {
		breakScreen: true,
		pauseMedia: true,
	});
	assert.equal(c.rows.at(-1), "pauseMedia");
	setSettings({ breakScreen: false });
	assert.deepEqual([c.row, c.col], ["breakScreen", 0]);
	assert.equal(c.cfg.pauseMedia, true);
	assert.deepEqual(calls, []);
	setSettings({ breakScreen: true });
	c.moveCursor(0, 1);
	assert.equal(c.row, "pauseMedia");
	c.activateCursor();
	assert.deepEqual(calls, [["setting", "pauseMedia", false]]);
});

test("stale keyboard activation cannot toggle disabled media", () => {
	const { context: c, calls } = panelContext("focus", 0, "pauseMedia");
	c.activateCursor();
	assert.deepEqual(calls, []);
});

test("media delegate is disabled when the break screen is off and stale mouse events cannot alter its preference", () => {
	const { context: c, setSettings } = panelContext(
		"focus",
		0,
		"breakScreen",
		true,
		{
			breakScreen: true,
			pauseMedia: true,
		},
	);
	const delegate = panel.match(/Toggle \{(.*?)^ {12}\}/ms);
	assert.ok(delegate, "behavior toggle delegate is absent");
	const enabled = delegate[1].match(/^ {14}enabled: (.+)$/m);
	assert.ok(enabled, "behavior toggle enable binding is absent");
	const click = delegate[1].match(/^ {14}onClicked: (.+)$/m);
	assert.ok(click, "behavior toggle click handler is absent");
	c.moduleName = "jg.pomodoro";
	vm.runInContext(qmlFunction(panel, "updateSetting"), c);
	c.modelData = "breakScreen";
	vm.runInContext(click[1], c);
	assert.equal(c.settings.breakScreen, false);
	assert.equal(c.settings.pauseMedia, true);
	setSettings(c.settings);
	c.modelData = "pauseMedia";
	assert.equal(vm.runInContext(enabled[1], c), false);
	vm.runInContext(click[1], c);
	assert.equal(c.settings.pauseMedia, true);
	c.modelData = "pauseWhenLocked";
	assert.equal(vm.runInContext(enabled[1], c), true);
	c.modelData = "breakScreen";
	vm.runInContext(click[1], c);
	assert.equal(c.settings.breakScreen, true);
	assert.equal(c.settings.pauseMedia, true);
	setSettings(c.settings);
	c.modelData = "pauseMedia";
	assert.equal(vm.runInContext(enabled[1], c), true);
	vm.runInContext(click[1], c);
	assert.equal(c.settings.pauseMedia, false);
});

test("irrelevant and unavailable shortcut input remains ignored", () => {
	for (const key of ["", " ", "x", "rr", "ℛ", "ſ", undefined]) {
		const { context, calls } = panelContext("break");
		context.handleTextKey(key);
		assert.deepEqual(calls, []);
		assert.deepEqual(overlayKey(0, key, { accepted: false }), []);
	}
	for (const [key, text] of [
		[1, ""],
		[2, " "],
		[0, "R"],
		[0, "s"],
		[0, "n"],
		[0, "e"],
	]) {
		assert.deepEqual(
			overlayKey(key, text, { shown: false, accepted: false }),
			[],
		);
		assert.deepEqual(
			overlayKey(key, text, { hasService: false, accepted: false }),
			[],
		);
	}
});

test("countdown localization converts only ASCII digits using the current formatter", () => {
	for (const source of [panel, overlay]) {
		const called = [];
		const context = modelContext(
			vm.createContext({
				Commons: {
					I18n: {
						formatNumber: (digit) => {
							called.push(digit);
							return "٠١٢٣٤٥٦٧٨٩"[digit];
						},
					},
				},
			}),
		);
		vm.runInContext(qmlFunction(source, "localizeDigits"), context);
		assert.equal(
			context.localizeDigits("01:23:45 / 6789٠４"),
			"٠١:٢٣:٤٥ / ٦٧٨٩٠４",
		);
		assert.deepEqual(called, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		context.Commons.I18n.formatNumber = (digit) => String(digit);
		assert.equal(context.localizeDigits("01:23"), "01:23");
	}
});

test("settings explain when completion, lock and media behavior apply", () => {
	for (const [key, label, description] of [
		[
			"notify",
			"Notify on completion",
			"Send a desktop notification when focus or break time runs out.",
		],
		[
			"chime",
			"Chime on completion",
			"Play a short sound when focus or break time runs out.",
		],
		[
			"breakScreen",
			"Show break screen",
			"Show a full-screen countdown on every monitor during breaks.",
		],
		[
			"pauseWhenLocked",
			"Pause focus when locked",
			"Pause focus while locked and resume after unlock (checked every minute). Breaks continue; if a break ends while locked, focus waits.",
		],
		[
			"pauseMedia",
			"Pause media on break screen",
			"Requires Show break screen. Pause playing media when it appears; resume those players when it closes, except if a break ends while locked and Pause focus when locked is on.",
		],
	]) {
		assert.equal(strings[`setting.${key}`], label);
		assert.equal(strings[`setting.${key}.description`], description);
	}
});

test("duration, held focus and completion copy distinguish periods from the whole session", () => {
	for (const [key, expected] of Object.entries({
		"section.focus": "Focus duration",
		"section.break": "Break duration",
		"focus.caption":
			"Minutes per focus period. Changes apply to the next focus period.",
		"status.held": "Waiting for unlock",
		"tooltip.held": "Pomodoro: focus waiting for unlock, %1 left",
		"break.resumeAt": "Break ends at %1",
		"break.escHint":
			"Esc or click the background to hide. The break keeps running.",
		"notify.focusDone.title": "Focus complete",
		"notify.focusDone.body": "Time for a %1-minute break.",
		"notify.breakDone.title": "Break complete",
		"notify.breakDone.body": "Next: %1 minutes of focus.",
	})) {
		assert.equal(strings[key], expected, key);
	}
	assert.deepEqual(strings["sessions.done"], {
		one: "%1 focus period completed",
		other: "%1 focus periods completed",
	});
});

test("translations preserve their format placeholders and plural forms", () => {
	const placeholderCounts = {};
	for (const [key, value] of Object.entries(strings)) {
		for (const [name, text] of typeof value === "string"
			? [[key, value]]
			: Object.entries(value).map(([form, text]) => [`${key}.${form}`, text])) {
			const placeholders = text.match(/%\d+/g);
			if (placeholders) {
				placeholderCounts[name] = placeholders;
			}
		}
	}
	assert.deepEqual(placeholderCounts, {
		"sessions.done.one": ["%1"],
		"sessions.done.other": ["%1"],
		"break.short": ["%1"],
		"break.long": ["%1"],
		"break.resumeAt": ["%1"],
		"notify.focusDone.body": ["%1"],
		"notify.breakDone.body": ["%1"],
		"tooltip.idle": ["%1"],
		"tooltip.running": ["%1", "%2"],
		"tooltip.paused": ["%1", "%2"],
		"tooltip.held": ["%1"],
	});
});

test("timer action labels and keyboard hints stay unchanged", () => {
	assert.deepEqual(
		Object.fromEntries(
			Object.entries(strings).filter(([key]) =>
				/^(action\.|break\.action\.|hint\.keys\.)/.test(key),
			),
		),
		{
			"action.start": "Start focus",
			"action.pause": "Pause",
			"action.resume": "Resume",
			"action.skip": "Skip",
			"action.extend": "+5 min",
			"action.stop": "Stop",
			"action.resetCount": "Reset count",
			"break.action.stop": "Stop · Space",
			"break.action.skip": "Skip · S",
			"break.action.extend": "+5 min · E",
			"hint.keys.idle": "Space start focus",
			"hint.keys.focus": "Space pause · R stop · S skip",
			"hint.keys.paused": "Space resume · R stop · S skip",
			"hint.keys.held": "Space resume · R stop",
			"hint.keys.break": "Space stop · S skip · E extend",
		},
	);
});

test("manifest setting labels explain the behavior using the same copy as the panel", () => {
	const manifest = JSON.parse(
		fs.readFileSync(path.join(base, "manifest.json"), "utf8"),
	);
	const labels = Object.fromEntries(
		manifest.barWidget.schema.map(({ key, label }) => [key, label]),
	);
	assert.equal(
		labels.focusMinutes,
		"Focus duration in minutes: 15, 25, 50 or 90",
	);
	assert.equal(
		labels.breakLength,
		"Break duration: short (5 min) or long (15 min)",
	);
	for (const key of [
		"notify",
		"chime",
		"breakScreen",
		"pauseWhenLocked",
		"pauseMedia",
	]) {
		assert.equal(labels[key], strings[`setting.${key}.description`], key);
	}
});

test("manifest behavior settings follow the panel order", () => {
	const { context } = panelContext("idle");
	const manifest = JSON.parse(
		fs.readFileSync(path.join(base, "manifest.json"), "utf8"),
	);
	assert.deepEqual(
		manifest.barWidget.schema
			.filter(({ type }) => type === "boolean")
			.map(({ key }) => key),
		Array.from(context.behaviorRows),
	);
});
