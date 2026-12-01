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
) {
	const calls = [];
	const context = modelContext(
		vm.createContext({ sessionState, col, row, cursorActive }),
	);
	vm.runInContext(
		"this.cfg = Model.normalizeSettings({focusMinutes:50,breakLength:'long'});",
		context,
	);
	context.root = context;
	for (const name of ["focusOptions", "breakOptions", "behaviorRows", "rows"]) {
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

	return { context, calls };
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
	const { context: c } = panelContext("focus", 0, "actions", false);
	const behaviorRows = [
		"notify",
		"chime",
		"breakScreen",
		"pauseWhenLocked",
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
	const { context: c, calls } = panelContext("focus");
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
		"breakScreen",
		"pauseWhenLocked",
		"pauseMedia",
	]) {
		c.placeCursor(key, 1);
		c.activateCursor();
		assert.deepEqual(calls.pop(), ["setting", key, !c.cfg[key]]);
	}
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
