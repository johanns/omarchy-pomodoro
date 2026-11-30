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
const strings = JSON.parse(
	fs.readFileSync(path.join(base, "i18n/en.json"), "utf8"),
);

function panelFunction(name) {
	const match = panel.match(
		new RegExp(`^ {2}function ${name}\\(.*?^ {2}}`, "ms"),
	);
	return match?.[0] ?? "";
}

function panelContext(
	sessionState,
	col = 0,
	row = "actions",
	cursorActive = true,
) {
	const calls = [];
	const context = vm.createContext({ sessionState, col, row, cursorActive });
	for (const [name, action] of Object.entries({
		startTimer: "start",
		pauseTimer: "pause",
		toggleTimer: "toggle",
		stopPhase: "stop",
		resetTimer: "reset",
		skipPhase: "skip",
		extendPhase: "extend",
		resetCount: "resetCount",
		updateSetting: "setting",
	})) {
		context[name] = () => calls.push(action);
	}
	for (const name of [
		"actionsFor",
		"activateTimerAction",
		"clampActionCursor",
		"activateCursor",
		"handleTextKey",
	]) {
		vm.runInContext(panelFunction(name), context);
	}
	if (context.actionsFor) {
		context.timerActionNames = context.actionsFor(sessionState);
	}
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

function overlayKey(key, keyText) {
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
	vm.runInNewContext(`(function() {${match[1]}})()`, {
		win: { service, shown: true },
		event,
		Qt: { Key_Escape: 1, Key_Space: 2 },
	});
	assert.equal(event.accepted, true);
	return calls;
}

test("break overlay Space and R stop; S/N skip; E extends; Esc hides", () => {
	for (const [key, keyText, action] of [
		[2, " ", "stop"],
		[0, "r", "stop"],
		[0, "S", "skip"],
		[0, "n", "skip"],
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
