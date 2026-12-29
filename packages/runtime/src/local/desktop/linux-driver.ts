/**
 * The Linux helper (docs/desktop.md): one Python run per command, through
 * the desktop's own accessibility bus (AT-SPI, `gi.repository.Atspi`, what
 * screen readers use), with xdotool for keys and clicks the tree can't do.
 * Reads one JSON command from stdin and prints one JSON answer.
 *
 * Kept as a string so it ships inside the host bundle; local/desktop.ts
 * writes it to `<dataDir>/desktop/linux-driver.py` and runs it with a
 * Python that has PyGObject (the system one on GNOME, KDE, Xfce...).
 */
export const LINUX_DRIVER = String.raw`
import ctypes, ctypes.util, json, os, shutil, subprocess, sys, warnings

warnings.filterwarnings("ignore")

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

MAX_NODES = 700
MAX_TEXT = 4000
ACTION_NAMES = ("click", "press", "activate", "toggle", "jump", "open")


def out(value):
    sys.stdout.write(json.dumps(value))
    sys.stdout.flush()


def fail(message):
    out({"ok": False, "error": message})
    sys.exit(0)


def safe(call, default=None):
    try:
        return call()
    except Exception:
        return default


def apps():
    desktop = Atspi.get_desktop(0)
    found = []
    for index in range(safe(desktop.get_child_count, 0)):
        app = safe(lambda: desktop.get_child_at_index(index))
        if app is None:
            continue
        name = safe(app.get_name, "") or ""
        windows = []
        for w in range(safe(app.get_child_count, 0)):
            window = safe(lambda: app.get_child_at_index(w))
            if window is not None and showing(window):
                windows.append(safe(window.get_name, "") or "")
        if name and windows:
            found.append({"name": name, "pid": safe(app.get_process_id, 0), "windows": windows})
    return found


def find_app(wanted):
    wanted = (wanted or "").strip().lower()
    if not wanted:
        fail("Say which app (its name from desktop_apps).")
    desktop = Atspi.get_desktop(0)
    loose = None
    for index in range(safe(desktop.get_child_count, 0)):
        app = safe(lambda: desktop.get_child_at_index(index))
        if app is None:
            continue
        name = (safe(app.get_name, "") or "").lower()
        # Newer GTK apps register under their app id (Mousepad 0.7: "org.xfce.mousepad").
        if name == wanted or name.endswith("." + wanted):
            return app
        titles = [
            (safe(lambda: app.get_child_at_index(w).get_name(), "") or "").lower()
            for w in range(safe(app.get_child_count, 0))
        ]
        if loose is None and (wanted in name or any(wanted in t for t in titles)):
            loose = app
    if loose is not None:
        return loose
    fail("No app called \"%s\" is open. desktop_apps lists the open ones; desktop_open_app opens one." % wanted)


def showing(node):
    states = safe(node.get_state_set)
    return states is not None and states.contains(Atspi.StateType.SHOWING)


def text_of(node):
    if safe(node.get_text_iface) is not None:
        count = safe(lambda: Atspi.Text.get_character_count(node), 0) or 0
        return safe(lambda: Atspi.Text.get_text(node, 0, min(count, MAX_TEXT)), "")
    if safe(node.get_value_iface) is not None:
        return str(safe(lambda: Atspi.Value.get_current_value(node), ""))
    return None


STATE_WORDS = (
    (Atspi.StateType.FOCUSED, "focused"),
    (Atspi.StateType.CHECKED, "checked"),
    (Atspi.StateType.SELECTED, "selected"),
    (Atspi.StateType.EDITABLE, "editable"),
)


def describe(node, path, depth):
    states = safe(node.get_state_set)
    words = [w for s, w in STATE_WORDS if states is not None and states.contains(s)]
    if states is not None and not states.contains(Atspi.StateType.ENABLED):
        words.append("disabled")
    item = {
        "path": path,
        "depth": depth,
        "role": safe(node.get_role_name, "") or "",
        "name": (safe(node.get_name, "") or "").strip(),
        "states": words,
    }
    value = text_of(node)
    if value:
        item["value"] = value
    return item


def tree(app):
    nodes = []

    def walk(node, path, depth):
        if len(nodes) >= MAX_NODES:
            return
        nodes.append(describe(node, path, depth))
        for index in range(safe(node.get_child_count, 0)):
            child = safe(lambda: node.get_child_at_index(index))
            if child is not None and showing(child):
                walk(child, path + [index], depth + 1)

    for index in range(safe(app.get_child_count, 0)):
        window = safe(lambda: app.get_child_at_index(index))
        if window is not None and showing(window):
            walk(window, [index], 0)
    return nodes


def node_at(app, path, role, name):
    node = app
    for index in path:
        node = safe(lambda: node.get_child_at_index(index))
        if node is None:
            break
    if node is None or (safe(node.get_role_name, "") or "") != role or (safe(node.get_name, "") or "").strip() != name:
        fail("The app changed since your last look: take a new desktop_snapshot and use its refs.")
    return node


def xdotool(*args):
    if shutil.which("xdotool") is None:
        fail("This needs xdotool (sudo apt install xdotool).")
    subprocess.run(["xdotool", *args], check=False, timeout=30)


def center(node):
    box = safe(lambda: Atspi.Component.get_extents(node, Atspi.CoordType.SCREEN)) if safe(node.get_component_iface) is not None else None
    if box is None or box.width <= 0 or box.height <= 0:
        return None
    return (box.x + box.width // 2, box.y + box.height // 2, box)


def raise_window(app):
    pid = safe(app.get_process_id, 0)
    if pid:
        found = subprocess.run(["xdotool", "search", "--onlyvisible", "--pid", str(pid)], capture_output=True, text=True, timeout=10) if shutil.which("xdotool") else None
        ids = (found.stdout.split() if found else [])
        if ids:
            subprocess.run(["xdotool", "windowactivate", "--sync", ids[-1]], capture_output=True, timeout=5)
            subprocess.run(["xdotool", "windowfocus", "--sync", ids[-1]], capture_output=True, timeout=5)


def click(app, target):
    node = node_at(app, target["path"], target["role"], target["name"])
    if safe(node.get_action_iface) is not None:
        for index in range(safe(lambda: Atspi.Action.get_n_actions(node), 0) or 0):
            if (safe(lambda: Atspi.Action.get_action_name(node, index), "") or "").lower() in ACTION_NAMES:
                if safe(lambda: Atspi.Action.do_action(node, index), False):
                    return {"ok": True, "how": "action", "input": False}
    spot = center(node)
    if spot is None:
        fail("That element can't be clicked (no action and no place on screen).")
    raise_window(app)
    xdotool("mousemove", str(spot[0]), str(spot[1]), "click", "1")
    return {"ok": True, "how": "mouse", "input": True}


def type_text(app, target, text, submit):
    used_input = False
    if target:
        node = node_at(app, target["path"], target["role"], target["name"])
        editable = safe(node.get_editable_text_iface)
        if editable is not None and safe(lambda: Atspi.EditableText.set_text_contents(node, text), False):
            if submit:
                safe(lambda: Atspi.Component.grab_focus(node))
                raise_window(app)
                xdotool("key", "--clearmodifiers", "Return")
                used_input = True
            return {"ok": True, "how": "value", "input": used_input}
        safe(lambda: Atspi.Component.grab_focus(node))
        raise_window(app)
        xdotool("key", "--clearmodifiers", "ctrl+a")
    else:
        raise_window(app)
    xdotool("type", "--clearmodifiers", "--delay", "12", "--", text)
    if submit:
        xdotool("key", "--clearmodifiers", "Return")
    return {"ok": True, "how": "keyboard", "input": True}


KEY_NAMES = {
    "enter": "Return", "return": "Return", "escape": "Escape", "esc": "Escape",
    "tab": "Tab", "backspace": "BackSpace", "delete": "Delete", "space": "space",
    "up": "Up", "down": "Down", "left": "Left", "right": "Right",
    "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
    "cmd": "super", "meta": "super", "win": "super", "control": "ctrl", "option": "alt",
}


def press_key(app, keys):
    combo = "+".join(KEY_NAMES.get(part.strip().lower(), part.strip()) for part in keys.split("+") if part.strip())
    if not combo:
        fail("Say which key (enter, tab, ctrl+s...).")
    raise_window(app)
    xdotool("key", "--clearmodifiers", combo)
    return {"ok": True, "input": True}


def screenshot(app, path):
    box = None
    if app is not None:
        for index in range(safe(app.get_child_count, 0)):
            window = safe(lambda: app.get_child_at_index(index))
            if window is not None and showing(window):
                spot = center(window)
                if spot:
                    box = spot[2]
                    break
    try:
        gi.require_version("Gdk", "3.0")
        from gi.repository import Gdk
        root = Gdk.get_default_root_window()
        if box is None:
            x, y, width, height = 0, 0, root.get_width(), root.get_height()
        else:
            x, y, width, height = max(box.x, 0), max(box.y, 0), box.width, box.height
        image = Gdk.pixbuf_get_from_window(root, x, y, width, height)
        if image is not None and image.savev(path, "png", [], []):
            return {"ok": True, "path": path}
    except Exception:
        pass
    if shutil.which("import"):
        crop = [] if box is None else ["-crop", "%dx%d+%d+%d" % (box.width, box.height, max(box.x, 0), max(box.y, 0))]
        subprocess.run(["import", "-window", "root", *crop, path], check=False, timeout=30)
        if os.path.exists(path):
            return {"ok": True, "path": path}
    fail("Couldn't take a screenshot on this desktop.")


class XScreenSaverInfo(ctypes.Structure):
    _fields_ = [("window", ctypes.c_ulong), ("state", ctypes.c_int), ("kind", ctypes.c_int),
                ("til_or_since", ctypes.c_ulong), ("idle", ctypes.c_ulong), ("eventMask", ctypes.c_ulong)]


def idle_ms():
    try:
        xlib = ctypes.cdll.LoadLibrary(ctypes.util.find_library("X11") or "libX11.so.6")
        xss = ctypes.cdll.LoadLibrary(ctypes.util.find_library("Xss") or "libXss.so.1")
        xlib.XOpenDisplay.restype = ctypes.c_void_p
        xlib.XDefaultRootWindow.restype = ctypes.c_ulong
        xlib.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
        xss.XScreenSaverAllocInfo.restype = ctypes.POINTER(XScreenSaverInfo)
        xss.XScreenSaverQueryInfo.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(XScreenSaverInfo)]
        display = xlib.XOpenDisplay(None)
        if display:
            info = xss.XScreenSaverAllocInfo()
            if xss.XScreenSaverQueryInfo(display, xlib.XDefaultRootWindow(display), info):
                return int(info.contents.idle)
    except Exception:
        pass
    if shutil.which("xprintidle"):
        found = subprocess.run(["xprintidle"], capture_output=True, text=True, timeout=5)
        if found.returncode == 0 and found.stdout.strip().isdigit():
            return int(found.stdout.strip())
    return None


def open_app(name):
    program = shutil.which(name) or shutil.which(name.lower())
    if program is None and shutil.which("gtk-launch"):
        launched = subprocess.run(["gtk-launch", name.lower()], capture_output=True, timeout=15)
        if launched.returncode == 0:
            return {"ok": True}
    if program is None:
        fail("Couldn't find an app called \"%s\" on this computer." % name)
    subprocess.Popen([program], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {"ok": True}


def open_settings():
    # GNOME and others: apps built with Qt or Electron join the accessibility tree only with this on.
    if shutil.which("gsettings"):
        subprocess.run(["gsettings", "set", "org.gnome.desktop.interface", "toolkit-accessibility", "true"], capture_output=True, timeout=10)
    return {"ok": True}


def main():
    command = json.loads(sys.stdin.read() or "{}")
    kind = command.get("cmd")
    if kind == "probe":
        return out({"ok": True, "apps": len(apps())})
    if kind == "idle":
        return out({"ok": True, "idleMs": idle_ms()})
    if kind == "apps":
        return out({"ok": True, "apps": apps()})
    if kind == "settings":
        return out(open_settings())
    if kind == "open":
        return out(open_app(command.get("name", "")))
    if kind == "screenshot":
        app = find_app(command["app"]) if command.get("app") else None
        return out(screenshot(app, command["path"]))
    app = find_app(command.get("app"))
    if kind == "tree":
        return out({"ok": True, "app": safe(app.get_name, ""), "nodes": tree(app)})
    if kind == "click":
        return out(click(app, command["target"]))
    if kind == "type":
        return out(type_text(app, command.get("target"), command.get("text", ""), bool(command.get("submit"))))
    if kind == "key":
        return out(press_key(app, command.get("keys", "")))
    fail("Unknown command.")


try:
    main()
except SystemExit:
    raise
except Exception as error:
    out({"ok": False, "error": str(error)})
`;
