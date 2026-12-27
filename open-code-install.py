"""Portable native OpenCode installer for the SSH worker. Python 3.9+."""
import base64
import gzip
import hashlib
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

REGISTRY = "https://registry.npmjs.org/"
NATIVE_NAME = "opencode.exe" if os.name == "nt" else "opencode"
SEMVER = re.compile(r"(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})", re.ASCII)
MAX_META = 256 * 1024
MAX_ARCHIVE = 192 * 1024 * 1024
MAX_BINARY = 480 * 1024 * 1024


def bin_dir():
    return str(Path.home() / ".uwa" / "bin")


def executable():
    return str(Path(bin_dir()) / NATIVE_NAME)


def latest():
    name = _package_name()
    info = _metadata("opencode-ai", "latest")
    return _release_version(info, name)


def installed():
    try:
        _ensure_base(False)
        old = _current(True)
        if old and _probe(Path(executable())) == old["version"]:
            return old["version"]
    except Exception:
        return None


def install(version=None, on_progress=None):
    return _perform_install(version, on_progress)


def _bad():
    return ValueError("OpenCode 官方安装包校验失败，已停止安装")


def _unmanaged():
    return ValueError("Uwa 安装目录中存在未受管理的 OpenCode 文件，请先检查该目录")


def _platform():
    system = {"darwin": "darwin", "win32": "win32", "linux": "linux"}.get(sys.platform)
    machine = platform.machine().lower()
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(machine)
    if not system or not arch:
        raise ValueError("此系统或处理器暂不支持自动安装 OpenCode")
    return system, arch


def _package_name():
    system, arch = _platform()
    musl = False
    if system == "linux":
        try:
            musl = not os.confstr("CS_GNU_LIBC_VERSION")
        except (AttributeError, OSError, ValueError):
            musl = True
    return ("opencode-" + ("windows" if system == "win32" else system) + "-" + arch
            + ("-baseline" if arch == "x64" else "") + ("-musl" if musl else ""))


def _platform_matches(data):
    system, arch = _platform()
    return data.get("os") == [system] and data.get("cpu") == [arch]


def _version(value):
    if not isinstance(value, str) or not SEMVER.fullmatch(value):
        raise _bad()
    return value


def _release_version(info, name):
    dependencies = info.get("optionalDependencies")
    if not isinstance(dependencies, dict) or dependencies.get(name) != info["version"]:
        raise _bad()
    return info["version"]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request(url, method="GET"):
    opener = urllib.request.build_opener(_NoRedirect())
    headers = {"Accept-Encoding": "identity"}
    if method == "HEAD":
        headers["Range"] = "bytes=0-0"
    try:
        response = opener.open(urllib.request.Request(
            url, headers=headers, method=method), timeout=10 if method == "HEAD" else 20)
    except OSError:
        raise ValueError("无法连接 npm 官方源，请检查网络后重试") from None
    if (response.status != 200 and not (method == "HEAD" and response.status == 206)) or response.geturl() != url:
        response.close()
        raise _bad()
    return response


def _metadata(name, version):
    with _request(REGISTRY + name + "/" + version) as response:
        raw = response.read(MAX_META + 1)
    if len(raw) > MAX_META:
        raise _bad()
    try:
        data = json.loads(raw)
    except ValueError:
        raise _bad() from None
    if not isinstance(data, dict) or data.get("name") != name:
        raise _bad()
    if _version(data.get("version")) != version and version != "latest":
        raise _bad()
    return data


def _resolve(version):
    name = _package_name()
    info = _metadata("opencode-ai", "latest" if version is None else _version(version))
    version = _release_version(info, name)
    release = _metadata(name, version)
    url = REGISTRY + name + "/-/" + name + "-" + version + ".tgz"
    dist = release.get("dist")
    if not isinstance(dist, dict):
        raise _bad()
    integrity = dist.get("integrity")
    size = dist.get("unpackedSize")
    if (dist.get("tarball") != url or not isinstance(integrity, str) or
            not re.fullmatch(r"sha512-[a-zA-Z0-9+/]{86}==", integrity) or
            dist.get("fileCount") != 2 or type(size) is not int or
            not 0 < size <= MAX_BINARY + MAX_META or not _platform_matches(release)):
        raise _bad()
    return dict(name=name, version=version, url=url, integrity=integrity, unpackedSize=size)


def estimate(version=None):
    info = _resolve(version)
    download_bytes = None
    try:
        with _request(info["url"], "HEAD") as response:
            if response.status == 206:
                match = re.fullmatch(r"bytes 0-0/(\d+)", response.headers.get("Content-Range", ""))
                size = int(match[1]) if match else 0
            else:
                size = int(response.headers.get("Content-Length", "0"))
            if 0 < size <= MAX_ARCHIVE:
                download_bytes = size
    except (OSError, ValueError):
        pass
    return dict(version=info["version"], package=info["name"], downloadBytes=download_bytes,
                installedBytes=info["unpackedSize"])


def _download(info, archive, progress):
    deadline = time.monotonic() + 300
    digest = hashlib.sha512()
    received = 0
    last = 0
    with _request(info["url"]) as response, archive.open("xb") as out:
        length = response.headers.get("Content-Length")
        total = 0 if length is None else int(length)
        if length is not None and not 0 < total <= MAX_ARCHIVE:
            raise _bad()
        progress("download", 0, total)
        while True:
            chunk = response.read(128 * 1024)
            if not chunk:
                break
            now = time.monotonic()
            if now > deadline:
                raise ValueError("OpenCode 下载超时，请检查网络后重试")
            received += len(chunk)
            if received > MAX_ARCHIVE or total and received > total:
                raise _bad()
            digest.update(chunk)
            out.write(chunk)
            if now - last >= .1:
                progress("download", received, total)
                last = now
    progress("verify", received, total or received)
    if (not received or total and received != total or
            "sha512-" + base64.b64encode(digest.digest()).decode("ascii") != info["integrity"]):
        raise _bad()
    return received


def _octal(raw):
    value = raw.rstrip(b"\0 ")
    if not re.fullmatch(b"[0-7]+", value):
        raise _bad()
    return int(value, 8)


def _parse_header(block):
    if (len(block) != 512 or _octal(block[148:156]) != sum(block[:148]) + 256 + sum(block[156:])
            or block[257:263] != b"ustar\0" or block[156] not in (0, 48)
            or any(block[157:257]) or any(block[345:500])):
        raise _bad()
    name = block[:100].rstrip(b"\0")
    binary = name == ("package/bin/" + NATIVE_NAME).encode("ascii")
    size = _octal(block[124:136])
    if (not binary and name != b"package/package.json") or not 0 < size <= (MAX_BINARY if binary else MAX_META):
        raise _bad()
    return binary, size


def _extract(info, archive, dest):
    # Read bounded plain ustar records. Never extract external paths, links,
    # extra members or arbitrary metadata from the archive onto the host.
    digest = hashlib.sha256()
    seen = set()
    end = body = 0
    manifest = bytearray()
    with gzip.open(archive, "rb") as stream, dest.open("xb") as out:
        while True:
            block = stream.read(512)
            if not block:
                break
            if block == bytes(512):
                end += 1
                if end > 40:
                    raise _bad()
                continue
            binary, size = _parse_header(block)
            if end or binary in seen:
                raise _bad()
            seen.add(binary)
            body += size
            left = size
            while left:
                part = stream.read(min(left, 256 * 1024))
                if not part:
                    raise _bad()
                if binary:
                    digest.update(part)
                    out.write(part)
                else:
                    manifest.extend(part)
                left -= len(part)
            padding = -size % 512
            if stream.read(padding) != bytes(padding):
                raise _bad()
    if end < 2 or len(seen) != 2 or body != info["unpackedSize"]:
        raise _bad()
    data = json.loads(manifest)
    if (not isinstance(data, dict) or data.get("name") != info["name"]
            or data.get("version") != info["version"] or not _platform_matches(data)):
        raise _bad()
    dest.chmod(0o700)
    return digest.hexdigest()


def _private(value, folder=False):
    if (not (stat.S_ISDIR(value.st_mode) if folder else stat.S_ISREG(value.st_mode) and value.st_nlink == 1)
            or os.name == "nt" and value.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or os.name != "nt" and (value.st_uid != os.getuid() or value.st_mode & 0o022)):
        raise _unmanaged()


def _ensure_base(create):
    root = Path(bin_dir())
    for directory in (root.parent, root):
        if create:
            directory.mkdir(mode=0o700, exist_ok=True)
        _private(directory.lstat(), True)


def _stat(file):
    try:
        return file.lstat()
    except FileNotFoundError:
        return None


def _current(check_hash=False):
    exe = Path(executable())
    meta = exe.parent / ".opencode.json"
    binary, record = _stat(exe), _stat(meta)
    if not binary and not record:
        return None
    if not binary or not record or record.st_size > 4096:
        raise _unmanaged()
    _private(binary)
    _private(record)
    try:
        old = json.loads(meta.read_text("utf-8"))
    except ValueError:
        raise _unmanaged() from None
    if (not isinstance(old, dict) or old.get("package") != _package_name()
            or type(old.get("size")) is not int or old["size"] != binary.st_size
            or not isinstance(old.get("version"), str) or not SEMVER.fullmatch(old["version"])
            or not isinstance(old.get("sha256"), str) or not re.fullmatch("[a-f0-9]{64}", old["sha256"])):
        raise _unmanaged()
    if check_hash:
        digest = hashlib.sha256()
        with exe.open("rb") as src:
            for chunk in iter(lambda: src.read(256 * 1024), b""):
                digest.update(chunk)
        if digest.hexdigest() != old["sha256"]:
            raise _unmanaged()
    return dict(old, ino=binary.st_ino, device=binary.st_dev, mtime=binary.st_mtime_ns)


def _probe(file):
    with tempfile.TemporaryDirectory(dir=bin_dir(), prefix=".opencode-check-") as home:
        env = {key: home for key in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME",
                                     "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "TEMP", "TMP", "TMPDIR")}
        env.update(NO_COLOR="1", OPENCODE_DISABLE_AUTOUPDATE="1", OPENCODE_DISABLE_MODELS_FETCH="1",
                   OPENCODE_DISABLE_DEFAULT_PLUGINS="1", OPENCODE_CONFIG_CONTENT="{}", PATH="/usr/bin:/bin")
        if os.name == "nt":
            env.update(SystemRoot=os.environ["SystemRoot"], PATH=str(Path(os.environ["SystemRoot"]) / "System32"))
        try:
            result = subprocess.run([str(file), "--version"], cwd=home, env=env, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, check=True,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            return _version(result.stdout.decode("utf-8").strip().removeprefix("v"))
        except (OSError, subprocess.SubprocessError, ValueError):
            raise ValueError("OpenCode 版本验证失败，请检查系统兼容性和执行权限") from None


def _perform_install(version, on_progress):
    def progress(stage, received=0, total=0):
        if on_progress:
            on_progress(dict(stage=stage, received=received, total=total, version=version))

    if version is not None:
        _version(version)
    progress("resolve")
    _ensure_base(True)
    dest = Path(executable())
    lock = dest.parent / ".opencode-install"
    meta = dest.parent / ".opencode.json"
    try:
        lock.mkdir(mode=0o700)
    except FileExistsError:
        raise ValueError("OpenCode 安装已在进行中，若上次异常中断请先检查 Uwa 的安装目录") from None
    archive = lock / "release.tgz"
    staged = lock / NATIVE_NAME
    receipt = lock / "receipt.json"
    backup, prior = lock / "previous", lock / "previous.json"
    preserve = False
    try:
        old = _current(True)
        info = _resolve(version)
        version = info["version"]
        size = _download(info, archive, progress)
        progress("extract", size, size)
        sha256 = _extract(info, archive, staged)
        if _probe(staged) != version:
            raise _bad()
        data = dict(package=info["name"], version=version, sha256=sha256,
                    integrity=info["integrity"], size=staged.stat().st_size)
        receipt.write_text(json.dumps(data, separators=(",", ":")), "utf-8")
        receipt.chmod(0o600)
        if _current() != old:
            raise _unmanaged()
        progress("install", size, size)
        if old:
            os.link(dest, backup)
            os.link(meta, prior)
        activated = recorded = False
        try:
            os.replace(staged, dest)
            activated = True
            os.replace(receipt, meta)
            recorded = True
            if _probe(dest) != version:
                raise _bad()
        except BaseException:
            try:
                if activated:
                    os.replace(backup, dest) if old else dest.unlink()
                if recorded:
                    os.replace(prior, meta) if old else meta.unlink()
            except OSError:
                preserve = True
                raise ValueError("OpenCode 恢复失败，已保留安装目录中的备份，请勿删除") from None
            raise
        progress("done", size, size)
        return dict(version=version, path=str(dest), package=info["name"])
    except PermissionError:
        raise ValueError("无法替换 OpenCode，请关闭正在运行的引擎并检查目录权限") from None
    except (OSError, EOFError, json.JSONDecodeError):
        raise ValueError("OpenCode 安装未完成，请检查网络和磁盘空间后重试") from None
    finally:
        if not preserve:
            shutil.rmtree(lock, ignore_errors=True)
