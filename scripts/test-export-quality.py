#!/usr/bin/env python3
"""Compare the previous and current MP4 policy in WebKitGTK's real H.264 encoder.

Requires Python GI, GTK3, WebKit2 4.1 and a desktop session. Saves both videos
and pixel metrics under /tmp/waylo-export-quality for visual inspection.
"""
import base64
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
artifacts = Path("/tmp/waylo-export-quality")
artifacts.mkdir(exist_ok=True)
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]

with tempfile.TemporaryFile() as log:
    server = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--config", "vite.tauri.config.ts", "--host", "127.0.0.1", "--port", str(port)], cwd=root, stdout=log, stderr=log)
    try:
        deadline = time.monotonic() + 180
        while True:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                if server.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError("Vite failed to start")
                time.sleep(0.1)
        window = Gtk.Window(title="Waylo export quality regression")
        window.set_default_size(700, 400)
        view = WebKit2.WebView()
        window.add(view)
        window.show_all()
        outcome = {}

        def evaluated(webview, task, _data):
            try:
                value = json.loads(webview.evaluate_javascript_finish(task).to_string())
                if not value:
                    return
                outcome.update(value["result"])
                for name, url in value.get("videos", {}).items():
                    (artifacts / f"{name}.mp4").write_bytes(base64.b64decode(url.split(",", 1)[1]))
            except Exception as error:
                outcome["error"] = str(error)
            Gtk.main_quit()

        def poll():
            if time.monotonic() >= deadline:
                outcome["error"] = "WebKit quality comparison timed out"
                Gtk.main_quit()
                return False
            view.evaluate_javascript("JSON.stringify(window.result ? {result:window.result,videos:window.videos} : null)", -1, None, None, None, evaluated, None)
            return True

        view.load_uri(f"http://127.0.0.1:{port}/scripts/fixtures/export-quality.html")
        GLib.timeout_add(500, poll)
        Gtk.main()
        window.destroy()
        (artifacts / "metrics.json").write_text(json.dumps(outcome, indent=2))
        if outcome.get("error"):
            raise AssertionError(outcome["error"])
        print(json.dumps(outcome, indent=2))
    finally:
        server.terminate()
        server.wait(timeout=10)
