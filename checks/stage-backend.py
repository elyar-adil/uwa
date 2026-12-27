"""Keep local desktop additions out of the separate SSH runtime manifest."""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHARED = (
    "ssh.cjs", "local.cjs", "backend.cjs", "projects.cjs", "bots.cjs",
    "service.cjs", "memory.cjs", "peers.cjs", "server-identity.cjs",
    "remote-channel.cjs", "delegations.cjs", "daemon.cjs", "daemon-client.cjs",
    "remote-daemon.cjs", "remote-bootstrap.py", "nodes.cjs", "cli.cjs", "worker.py",
    "attachments.cjs", "extensions.cjs", "extensions-mcp.cjs", "diagnostics.cjs",
    "open-code-install.cjs", "open-code-install.py", "engine-manager.cjs", "engine-worker.py",
    "schedules.cjs", "schedule-rule.mjs", "bot-activities.js", "mobile.cjs", "mobile-tunnel.cjs",
)
MOBILE = (
    "index.html", "phone.css", "phone.js", "connect.js", "manifest.webmanifest",
    "icon-180.png", "icon-192.png", "icon-512.png", "avatars.webp", "tunnel.json",
    "vendor/jsQR.js", "vendor/jsQR-LICENSE.txt",
)


def stage(target, destination, electron=False):
    files = ("package.json", "main.cjs", "preload.cjs", "preview.cjs", "preview-electron.cjs",
             "attachments-electron.cjs", "capture-electron.cjs", "capture-preload.cjs",
             "capture-overlay.html", "capture-overlay.css", "capture-overlay.js") if electron else ("sidecar.cjs",)
    for name in SHARED + files:
        shutil.copy2(ROOT / name, destination / name)
    for name in MOBILE:
        file = destination / "mobile" / name
        file.parent.mkdir(exist_ok=True, parents=True)
        shutil.copy2(ROOT / "mobile" / name, file)
    shutil.copytree(ROOT / "skills", destination / "skills")
    if os.environ.get("UWA_NO_BUNDLED_TUNNEL") != "1":
        subprocess.run([sys.executable, ROOT / "mobile" / "stage.py", target, destination], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target")
    parser.add_argument("destination", type=Path)
    parser.add_argument("--electron", action="store_true")
    args = parser.parse_args()
    stage(args.target, args.destination, args.electron)
