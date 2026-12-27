"""Stage the optional, version-pinned Cloudflare Tunnel connector without running it."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
SPEC = json.loads((ROOT / "tunnel.json").read_text("utf-8"))
BASE = "https://github.com/cloudflare/cloudflared/releases/download/" + SPEC["version"] + "/"


def digest(file):
    hasher = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def check(file, record):
    if (file.is_symlink() or not file.is_file() or
            file.stat().st_size != record["size"] or digest(file) != record["sha256"]):
        raise ValueError("cloudflared release file does not match pinned size and SHA-256")


def fetch(target, cache):
    record = SPEC["assets"][target]
    cache.mkdir(parents=True, exist_ok=True)
    file = cache / record["file"]
    if not file.exists():
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            part = Path(tmp) / "download"
            request = urllib.request.Request(BASE + record["file"], headers={"User-Agent": "Uwa-packaging"})
            with urllib.request.urlopen(request, timeout=60) as response, part.open("xb") as output:
                if not response.geturl().startswith("https://"):
                    raise ValueError("Expected HTTPS for cloudflared download")
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    if output.tell() + len(chunk) > record["size"]:
                        raise ValueError("Oversized cloudflared download")
                    output.write(chunk)
            check(part, record)
            os.replace(part, file)
    check(file, record)
    return file


def stage(target, destination, cache=None):
    record = SPEC["assets"][target]
    source = fetch(target, Path(cache or os.environ.get("UWA_TUNNEL_CACHE") or ROOT.parent / "cache" / "cloudflared"))
    output = Path(destination) / "tunnel"
    output.mkdir(parents=True, exist_ok=True)
    binary = output / ("cloudflared.exe" if target.startswith("win32-") else "cloudflared")
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        part = Path(tmp) / "binary"
        if source.suffix == ".tgz":
            # GitHub hashes the .tgz, Cloudflare's release notes hash its contents.
            # Never extract arbitrary paths or links from the archive.
            with tarfile.open(source, "r:gz") as archive:
                item = archive.getmember("cloudflared")
                if not item.isfile() or item.size > 120_000_000:
                    raise ValueError("Unexpected cloudflared archive entry")
                with archive.extractfile(item) as src, part.open("xb") as dest:
                    shutil.copyfileobj(src, dest)
            if digest(part) != record["binary"]:
                raise ValueError("cloudflared binary differs from Cloudflare checksum")
        else:
            shutil.copyfile(source, part)
        part.chmod(0o755)
        os.replace(part, binary)
    shutil.copyfile(ROOT / "vendor" / "cloudflared-LICENSE.txt", output / "LICENSE.txt")
    print("Staged cloudflared", SPEC["version"], target, binary)
    return binary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=SPEC["assets"])
    parser.add_argument("destination", type=Path)
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    stage(args.target, args.destination, args.cache)
