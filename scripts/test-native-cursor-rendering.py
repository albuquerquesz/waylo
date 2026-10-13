#!/usr/bin/env python3
"""Exercise the production cursor renderer in WebKitGTK (requires a desktop session).

Run: python3 scripts/test-native-cursor-rendering.py
No browser packages are downloaded. Uses installed Python GI, GTK3 and WebKit2 4.1.
"""
import json
import socket
import subprocess
import tempfile
import time
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2

root = Path(__file__).resolve().parent.parent
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]

with tempfile.TemporaryFile() as server_log:
    server = subprocess.Popen(
        ["node", "node_modules/vite/bin/vite.js", "--config", "vite.tauri.config.ts", "--host", "127.0.0.1", "--port", str(port)],
        cwd=root, stdout=server_log, stderr=server_log,
    )
    try:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError("Vite failed to start")
                time.sleep(0.1)
        else:
            raise TimeoutError("Vite startup timed out")

        window = Gtk.Window(title="Waylo cursor rendering regression")
        window.set_default_size(900, 600)
        view = WebKit2.WebView()
        window.add(view)
        window.show_all()
        outcome = {}

        def snapshot(webview, result, _data):
            try:
                surface = webview.get_snapshot_finish(result)
                surface.write_to_png("/tmp/waylo-native-cursor-regression.png")
                pixels = surface.get_data()
                stride = surface.get_stride()
                for index, frame in enumerate(outcome["results"]):
                    masks = []
                    for offset in (0, 200):
                        mask = set()
                        for y in range(20, 80):
                            for x in range(40, 130):
                                position = (index * 100 + y) * stride + (x + offset) * 4
                                if max(pixels[position:position + 3]) > 100:
                                    mask.add((x, y))
                        masks.append(mask)
                    native, canvas = masks
                    assert native and canvas, f"Invisible cursor: {frame}"
                    for axis in (0, 1):
                        for bound in (min, max):
                            difference = abs(bound(p[axis] for p in native) - bound(p[axis] for p in canvas))
                            assert difference <= 2, f"Cursor silhouette/hotspot differs: {frame}; axis={axis}, bound={bound.__name__}"
                    ratio = len(native) / len(canvas)
                    assert 0.5 <= ratio <= 2, f"Deformed cursor silhouette: {frame}"
                outcome["pixelComparisons"] = len(outcome["results"])
            except Exception as error:
                outcome["error"] = str(error)
            Gtk.main_quit()

        def evaluated(webview, result, _data):
            try:
                value = json.loads(webview.evaluate_javascript_finish(result).to_string())
                if value.get("done"):
                    outcome.update(value)
                    if value.get("error"):
                        Gtk.main_quit()
                    elif not outcome.get("capturing"):
                        outcome["capturing"] = True
                        webview.get_snapshot(WebKit2.SnapshotRegion.FULL_DOCUMENT,
                            WebKit2.SnapshotOptions.NONE, None, snapshot, None)
            except Exception as error:
                outcome["error"] = str(error)
                Gtk.main_quit()

        def poll():
            if time.monotonic() >= deadline:
                outcome["error"] = "WebKit rendering timed out"
                Gtk.main_quit()
                return False
            view.evaluate_javascript(
                "JSON.stringify({done:window.done,error:window.error,results:window.results})",
                -1, None, None, None, evaluated, None,
            )
            return True

        view.load_uri(f"http://127.0.0.1:{port}/scripts/fixtures/native-cursor-rendering.html")
        GLib.timeout_add(250, poll)
        Gtk.main()
        window.destroy()
        if outcome.get("error"):
            raise AssertionError(outcome["error"])
        assert len(outcome.get("results", [])) == 72, "Missing cursor frames"
        assert outcome.get("pixelComparisons") == 72, "Missing native/Canvas comparisons"
        print("WebKit: 72 native/Canvas pixel comparisons passed (sizes, zoom, states, click animation and seek)")
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
