"""Verify a Windows archive and run the real workbench under a temporary profile."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


archive = Path(sys.argv[1] if len(sys.argv) > 1 else "release/Uwa-win32-x64.zip")
with tempfile.TemporaryDirectory(prefix="uwa-package-") as directory, zipfile.ZipFile(archive) as src:
    root = Path(directory)
    src.extractall(directory)
    staged = root / "Uwa" / "resources" / "app"
    shared = ["main.cjs", "preload.cjs", "preview.cjs", "preview-electron.cjs", "schedules.cjs",
              "schedule-rule.mjs", "bot-activities.js", "mobile.cjs", "mobile-tunnel.cjs", "mobile/phone.js",
              "mobile/vendor/jsQR.js", "attachments.cjs", "attachments-electron.cjs",
              "extensions.cjs", "extensions-mcp.cjs", "diagnostics.cjs", "service.cjs", "dist/index.html"]
    shared.extend(["engine-manager.cjs", "engine-worker.py", "open-code-install.cjs", "open-code-install.py",
                   "capture-electron.cjs", "capture-preload.cjs", "capture-overlay.html", "capture-overlay.css",
                   "capture-overlay.js", "backend.cjs", "bots.cjs", "local.cjs", "worker.py",
                   "daemon-client.cjs", "daemon.cjs", "remote-daemon.cjs", "cli.cjs"])
    shared.extend(str(file) for file in Path("dist").rglob("*") if file.is_file())
    for name in shared:
        if (staged / name).read_bytes() != Path(name).read_bytes():
            raise ValueError(f"Stale archive member {name}")
    if not os.getenv("UWA_NO_BUNDLED_TUNNEL"):
        import json
        asset = json.loads((staged / "mobile/tunnel.json").read_text("utf-8"))["assets"]["win32-x64"]
        assert hashlib.sha256((staged / "tunnel/cloudflared.exe").read_bytes()).hexdigest() == asset["sha256"]
    home = root / "profile"
    home.mkdir()
    env = {**os.environ, "USERPROFILE": str(home), "HOME": str(home), "APPDATA": str(home),
           "LOCALAPPDATA": str(home), "UWA_STATE_DIR": str(home / "state")}
    for key in ["ELECTRON_RUN_AS_NODE", "UWA_EXPECTED_RUNTIME", "UWA_EXPECTED_NODE", "UWA_BOT_TOKEN"]:
        env.pop(key, None)
    if sys.platform == "win32":
        # Chromium also resolves the Windows Known Folders via USERPROFILE.
        for key, name in (("APPDATA", "Roaming"), ("LOCALAPPDATA", "Local")):
            folder = home / "AppData" / name
            folder.mkdir(parents=True)
            env[key] = str(folder)
        exe = root / "Uwa" / "Uwa.exe"
        subprocess.run([exe, "--user-data-dir=" + str(home / "ui"), "--uwa-smoke-test", "--no-error-dialogs"], env=env,
                       check=True, timeout=60, cwd=home, creationflags=subprocess.CREATE_NO_WINDOW)
        print("PASS packaged app, offscreen startup, IPC and native terminal")
    else:
        print("PASS Windows archive contents, execution requires Windows")
