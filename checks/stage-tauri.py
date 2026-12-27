"""Stage Uwa's existing Node backend and the host Node runtime for Tauri."""
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

os.chdir(Path(__file__).resolve().parents[1])
dest = Path("src-tauri/sidecar")
module = Path("node_modules/node-pty")
target = f"{ {'darwin': 'darwin', 'win32': 'win32'}.get(sys.platform, 'linux') }-{ 'arm64' if platform.machine().lower() in {'arm64', 'aarch64'} else 'x64' }"
if dest.exists():
    shutil.rmtree(dest)
dest.mkdir()
node = "node.exe" if sys.platform == "win32" else "node"
shutil.copy2(shutil.which(node), dest / node)
subprocess.run([sys.executable, "checks/stage-backend.py", target, dest], check=True)
pty = dest / module
pty.mkdir(parents=True)
shutil.copytree(module / "lib", pty / "lib")
for name in ["package.json", "LICENSE"]:
    shutil.copy2(module / name, pty / name)
if sys.platform == "linux":
    binary = Path("build/Release/pty.node")
    (pty / binary.parent).mkdir(parents=True)
    shutil.copy2(module / binary, pty / binary)
else:
    prebuild = Path("prebuilds") / target
    shutil.copytree(module / prebuild, pty / prebuild, ignore=shutil.ignore_patterns("*.pdb"))
    if sys.platform == "darwin":
        (pty / prebuild / "spawn-helper").chmod(0o755)
