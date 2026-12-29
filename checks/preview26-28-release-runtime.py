"""Verify exact bytes of already downloaded official Preview26–28 installers.

Inputs: assets grouped by official tag in a dedicated directory, including
SHA256SUMS.txt and all three published platform assets; and an independently
installed 7-Zip reader supporting NSIS. Never executes a Uwa installer or
runtime. Requires the three exact release Git commit objects in this checkout.
Use: python checks/preview26-28-release-runtime.py --assets-dir DIR --7zip /path/7zz
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAMES = ("backend.cjs", "bots.cjs", "cli.cjs", "daemon.cjs", "daemon-client.cjs",
         "delegations.cjs", "local.cjs", "service.cjs", "memory.cjs", "peers.cjs",
         "server-identity.cjs", "remote-channel.cjs", "worker.py", "remote-daemon.cjs",
         "remote-bootstrap.py", "nodes.cjs")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(part)
    return digest.hexdigest()


def fingerprint(manifest):
    return sha(json.dumps(sorted(manifest.items()), separators=(",", ":")).encode())


def mac(path):
    result = {}
    with zipfile.ZipFile(path) as archive:
        for name in NAMES:
            key = "Uwa.app/Contents/Resources/sidecar/" + name
            matches = [i for i in archive.infolist() if i.filename == key]
            assert len(matches) == 1 and not matches[0].is_dir()
            assert not stat.S_ISLNK(matches[0].external_attr >> 16)
            result[name] = archive.read(matches[0])
    return result


def linux(path):
    result = {}
    prefix = "usr/lib/Uwa/sidecar/"
    proc = subprocess.Popen(["dpkg-deb", "--fsys-tarfile", str(path)], stdout=subprocess.PIPE)
    try:
        with tarfile.open(fileobj=proc.stdout, mode="r|") as archive:
            for entry in archive:
                name = entry.name.removeprefix("./").removeprefix(prefix)
                if not entry.name.removeprefix("./").startswith(prefix) or name not in NAMES:
                    continue
                assert entry.isfile() and name not in result
                data = archive.extractfile(entry)
                assert data is not None
                result[name] = data.read()
        assert proc.wait() == 0
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()
    return result


def windows(path, extractor):
    wanted = ["sidecar/" + name for name in NAMES]
    listing = subprocess.check_output([extractor, "l", "-slt", str(path)], text=True)
    entries = [line.removeprefix("Path = ") for line in listing.splitlines() if line.startswith("Path = ")]
    assert all(entries.count(name) == 1 for name in wanted)
    with tempfile.TemporaryDirectory(prefix="uwa-nsis-runtime-") as temporary:
        subprocess.run([extractor, "e", "-y", "-bd", "-bso0", "-bsp0", "-o" + temporary,
                        str(path), *wanted], check=True)
        folder = Path(temporary)
        assert set(x.name for x in folder.iterdir()) == set(NAMES)
        assert all((folder / name).is_file() and not (folder / name).is_symlink() for name in NAMES)
        return {name: (folder / name).read_bytes() for name in NAMES}


def capabilities(files):
    source = files["server-identity.cjs"].decode()
    assert "const CAPABILITIES=[...READS,...MUTATIONS].sort();" in source
    arrays = [json.loads(re.search(r"const " + kind + r"=(\[[^\n]+\]);", source).group(1))
              for kind in ("READS", "MUTATIONS")]
    result = sorted(arrays[0] + arrays[1])
    assert all(type(x) is str for x in result) and len(result) == len(set(result))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets-dir", required=True, type=Path)
    parser.add_argument("--7zip", required=True)
    args = parser.parse_args()
    assets = args.assets_dir.resolve()
    proof = json.loads((ROOT / "checks/preview26-28-runtime-proof.json").read_text())
    for r in proof:
        directory = assets / r["tag"]
        checksum = directory / "SHA256SUMS.txt"
        assert digest_file(checksum) == r["checksumManifestSha256"], checksum
        sums = {}
        for row in checksum.read_text().splitlines():
            if row.strip():
                h, name = row.split(None, 1)
                name = name.lstrip("* ")
                assert name not in sums
                sums[name] = h
        assert sums == {a["name"]: a["sha256"] for a in r["assets"]}
        source = {n: subprocess.check_output(["git", "-C", str(ROOT), "show",
                                               r["sourceRevision"] + ":" + n]) for n in NAMES}
        assert {n: sha(b) for n, b in source.items()} == r["manifest"]
        assert {n: len(b) for n, b in source.items()} == r["byteSizes"]
        assert fingerprint(r["manifest"]) == r["runtime"]
        for a in r["assets"]:
            path = directory / a["name"]
            assert path.is_file() and not path.is_symlink()
            assert path.stat().st_size == a["size"] and digest_file(path) == a["sha256"], path
            files = (mac(path) if a["platform"] == "mac-arm64" else
                     linux(path) if a["platform"] == "linux-x64" else windows(path, args.__dict__["7zip"]))
            assert set(files) == set(NAMES) and all(files[n] == source[n] for n in NAMES)
            assert capabilities(files) == r["capabilities"]
            print(r["tag"], a["platform"], "PASS outer SHA, 16 exact tagged Git bytes, capabilities", r["runtime"], flush=True)


if __name__ == "__main__":
    main()
