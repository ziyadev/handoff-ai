/**
 * The macOS helper (docs/desktop.md): one `osascript -l JavaScript` run per
 * command, through System Events' view of the Accessibility API (what
 * VoiceOver uses), with System Events keystrokes and `screencapture`. The
 * command is the script's one argument; it prints one JSON answer.
 * local/desktop.ts writes it to `<dataDir>/desktop/macos-driver.js`.
 *
 * macOS asks once, in its own words, to let Handoff control the computer
 * (Privacy & Security > Accessibility), to control System Events
 * (Automation) and, for screenshots, to record the screen (Screen
 * Recording). Settings explains each before the first one shows.
 */
export const MACOS_DRIVER = String.raw`
ObjC.import("stdlib");
var MAX_NODES = 700;
var MAX_TEXT = 4000;

function answer(value) { return JSON.stringify(value); }

function Failure(message) { this.message = message; }

function fail(message) { throw new Failure(message); }

function shell() {
  var app = Application.currentApplication();
  app.includeStandardAdditions = true;
  return app;
}

function quote(text) { return "'" + String(text).replace(/'/g, "'\\''") + "'"; }

function events() { return Application("System Events"); }

function apps() {
  var found = [];
  var procs = events().processes.whose({ backgroundOnly: false })();
  for (var i = 0; i < procs.length; i++) {
    var names = [];
    try { names = procs[i].windows.name(); } catch (e) { names = []; }
    if (names.length > 0) {
      found.push({ name: procs[i].name(), pid: procs[i].unixId(), windows: names.map(function (n) { return n || ""; }) });
    }
  }
  return found;
}

function findApp(wanted) {
  wanted = String(wanted || "").trim().toLowerCase();
  if (!wanted) { fail("Say which app (its name from desktop_apps)."); }
  var procs = events().processes.whose({ backgroundOnly: false })();
  var loose = null;
  for (var i = 0; i < procs.length; i++) {
    var name = String(procs[i].name()).toLowerCase();
    if (name === wanted) { return procs[i]; }
    var titles = [];
    try { titles = procs[i].windows.name(); } catch (e) { titles = []; }
    if (!loose && (name.indexOf(wanted) >= 0 || titles.some(function (t) { return String(t || "").toLowerCase().indexOf(wanted) >= 0; }))) {
      loose = procs[i];
    }
  }
  if (loose) { return loose; }
  fail("No app called \"" + wanted + "\" is open. desktop_apps lists the open ones; desktop_open_app opens one.");
}

function roleWords(role) {
  return String(role || "").replace(/^AX/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

function textOf(value) {
  if (value === null || value === undefined) { return undefined; }
  if (typeof value === "string") { return value.slice(0, MAX_TEXT); }
  if (typeof value === "number" || typeof value === "boolean") { return String(value); }
  return undefined;
}

function list(get) { try { return get() || []; } catch (e) { return []; } }

function tree(proc) {
  var nodes = [];
  function walk(element, path, depth, info) {
    if (nodes.length >= MAX_NODES) { return; }
    var node = { path: path, depth: depth, role: roleWords(info.role), name: String(info.name || info.description || "").trim(), states: [] };
    if (info.focused === true) { node.states.push("focused"); }
    if (info.enabled === false) { node.states.push("disabled"); }
    var value = textOf(info.value);
    if (value) { node.value = value; }
    nodes.push(node);
    var kids = element.uiElements;
    var roles = list(function () { return kids.role(); });
    if (roles.length === 0) { return; }
    var names = list(function () { return kids.name(); });
    var descriptions = list(function () { return kids.description(); });
    var values = list(function () { return kids.value(); });
    var enabled = list(function () { return kids.enabled(); });
    var focused = list(function () { return kids.focused(); });
    for (var i = 0; i < roles.length && nodes.length < MAX_NODES; i++) {
      walk(kids[i], path.concat([i]), depth + 1, { role: roles[i], name: names[i], description: descriptions[i], value: values[i], enabled: enabled[i], focused: focused[i] });
    }
  }
  var windows = proc.windows;
  var count = list(function () { return windows.name(); }).length;
  for (var w = 0; w < count; w++) {
    var win = windows[w];
    walk(win, [w], 0, { role: "AXWindow", name: win.name() });
  }
  return nodes;
}

function nodeAt(proc, target) {
  var element = null;
  try {
    element = proc.windows[target.path[0]];
    for (var i = 1; i < target.path.length; i++) { element = element.uiElements[target.path[i]]; }
    var role = roleWords(element.role());
    var name = String(element.name() || element.description() || "").trim();
    if (role !== target.role || name !== target.name) { element = null; }
  } catch (e) { element = null; }
  if (!element) { fail("The app changed since your last look: take a new desktop_snapshot and use its refs."); }
  return element;
}

function front(proc) { proc.frontmost = true; delay(0.15); }

function click(proc, target) {
  var element = nodeAt(proc, target);
  try { element.actions.byName("AXPress").perform(); return { ok: true, how: "action", input: false }; } catch (e) {}
  front(proc);
  events().click(element);
  return { ok: true, how: "mouse", input: true };
}

function typeText(proc, target, text, submit) {
  if (target) {
    var element = nodeAt(proc, target);
    try {
      element.value = text;
      if (submit) { front(proc); element.focused = true; events().keyCode(36); return { ok: true, how: "value", input: true }; }
      return { ok: true, how: "value", input: false };
    } catch (e) {}
    try { element.focused = true; } catch (e) {}
    front(proc);
    events().keystroke("a", { using: "command down" });
  } else {
    front(proc);
  }
  events().keystroke(text);
  if (submit) { events().keyCode(36); }
  return { ok: true, how: "keyboard", input: true };
}

var KEY_CODES = { enter: 36, "return": 36, tab: 48, escape: 53, esc: 53, backspace: 51, "delete": 117, space: 49, up: 126, down: 125, left: 123, right: 124, home: 115, end: 119, pageup: 116, pagedown: 121 };
var MODIFIERS = { ctrl: "control down", control: "control down", cmd: "command down", command: "command down", meta: "command down", alt: "option down", option: "option down", shift: "shift down" };

function pressKey(proc, keys) {
  var using = [];
  var key = "";
  String(keys || "").split("+").forEach(function (part) {
    var word = part.trim().toLowerCase();
    if (!word) { return; }
    if (MODIFIERS[word]) { using.push(MODIFIERS[word]); } else { key = word; }
  });
  if (!key) { fail("Say which key (enter, tab, cmd+s...)."); }
  front(proc);
  if (KEY_CODES[key] !== undefined) { events().keyCode(KEY_CODES[key], { using: using }); }
  else if (key.length === 1) { events().keystroke(key, { using: using }); }
  else { fail("Unknown key \"" + key + "\"."); }
  return { ok: true, input: true };
}

function screenshot(proc, path) {
  var area = "";
  if (proc) {
    var win = proc.windows[0];
    var at = win.position();
    var size = win.size();
    area = " -R" + [at[0], at[1], size[0], size[1]].join(",");
  }
  shell().doShellScript("/usr/sbin/screencapture -x" + area + " " + quote(path));
  return { ok: true, path: path };
}

function idleMs() {
  var ns = shell().doShellScript("/usr/sbin/ioreg -c IOHIDSystem | /usr/bin/awk '/HIDIdleTime/ {print $NF; exit}'");
  var value = parseInt(ns, 10);
  return isNaN(value) ? null : Math.round(value / 1000000);
}

function run(argv) {
  try {
    var command = JSON.parse(argv[0] || "{}");
    switch (command.cmd) {
      case "probe":
        events().processes.whose({ frontmost: true })()[0].windows.length;
        return answer({ ok: true });
      case "idle": return answer({ ok: true, idleMs: idleMs() });
      case "apps": return answer({ ok: true, apps: apps() });
      case "settings":
        shell().doShellScript("/usr/bin/open " + quote("x-apple.systempreferences:com.apple.preference.security?" + (command.pane === "screen" ? "Privacy_ScreenCapture" : "Privacy_Accessibility")));
        return answer({ ok: true });
      case "open":
        shell().doShellScript("/usr/bin/open -a " + quote(command.name));
        return answer({ ok: true });
      case "screenshot": return answer(screenshot(command.app ? findApp(command.app) : null, command.path));
    }
    var proc = findApp(command.app);
    switch (command.cmd) {
      case "tree": return answer({ ok: true, app: proc.name(), nodes: tree(proc) });
      case "click": return answer(click(proc, command.target));
      case "type": return answer(typeText(proc, command.target, String(command.text || ""), Boolean(command.submit)));
      case "key": return answer(pressKey(proc, command.keys));
    }
    return answer({ ok: false, error: "Unknown command." });
  } catch (error) {
    var message = error instanceof Failure ? error.message : String(error && error.message ? error.message : error);
    if (/-1719|-25211|assistive|not allowed/i.test(message)) {
      message = "macOS hasn't let Handoff control apps yet: in System Settings > Privacy & Security > Accessibility, turn on Handoff (Settings in Handoff opens it).";
    }
    return answer({ ok: false, error: message });
  }
}
`;
