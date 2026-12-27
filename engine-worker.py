"""Source-aware SSH engine status and updates, called after workspace admission."""
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
from pathlib import Path


_PACKAGES = {
    "codex": "@openai/codex",
    "gemini": "@google/gemini-cli",
    "claude": "@anthropic-ai/claude-code",
    "opencode": "opencode-ai",
}
_REGISTRY = "https://registry.npmjs.org/"
_VERSION = re.compile(r"(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})", re.ASCII)
_OUTPUT = re.compile(
    r"(?:(?:codex(?:-cli)?|claude(?: code)?|gemini(?: cli)?|opencode)\s+)?"
    r"v?([0-9]+\.[0-9]+\.[0-9]+)(?:\s+\(Claude Code\))?", re.IGNORECASE)


def _version(value):
    if not isinstance(value, str) or not _VERSION.fullmatch(value):
        raise ValueError("无法确认稳定版本，请重新检查更新")
    return tuple(int(x) for x in value.split("."))


def _path():
    # Never load a CLI from a workspace-relative PATH component.
    return os.pathsep.join(folder for folder in os.environ.get("PATH", "").split(os.pathsep)
                           if os.path.isabs(folder))


def _command(args, update=False):
    env = {key: os.environ[key] for key in (
        "HOME", "USER", "LANG", "LC_ALL", "SHELL", "SystemRoot", "USERPROFILE", "APPDATA",
        "LOCALAPPDATA", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
        "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "XDG_DATA_HOME",
        "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_CONFIG_HOME") if key in os.environ}
    env.update(HOME=str(Path.home()), PATH=_path(), NO_COLOR="1", CI="1",
               DISABLE_AUTOUPDATER="1", OPENCODE_DISABLE_AUTOUPDATE="1",
               OPENCODE_DISABLE_MODELS_FETCH="1", OPENCODE_DISABLE_DEFAULT_PLUGINS="1",
               NPM_CONFIG_UPDATE_NOTIFIER="false")
    try:
        output = subprocess.run([str(arg) for arg in args], cwd=Path.home(), env=env,
                                stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL if update else subprocess.PIPE,
                                timeout=300 if update else 12, check=True)
    except subprocess.TimeoutExpired:
        raise ValueError("引擎操作超时，请先重新检测当前版本") from None
    except (OSError, subprocess.CalledProcessError):
        raise ValueError("更新失败，请检查安装来源、网络和当前用户的写入权限" if update
                         else "无法确认引擎版本或安装来源") from None
    if update:
        return ""
    if len(output.stdout) > 65536:
        raise ValueError("引擎返回的信息过长")
    return output.stdout.decode("utf-8", errors="replace").strip()


def _installed_version(file):
    try:
        output = _command([file, "--version"])
        for line in reversed(output.splitlines()):
            match = _OUTPUT.fullmatch(line.strip())
            if match and _VERSION.fullmatch(match[1]):
                return match[1]
    except ValueError:
        pass
    return None


def _npm_package(agent, file, version):
    # Match both the global launcher and its actual bin entry. A project-local
    # package or an unrelated PATH command with the same name stays read-only.
    npm = shutil.which("npm", path=_path())
    if not npm or not version:
        return None
    package = _PACKAGES[agent]
    try:
        output = _command([npm, "root", "--global"])
        root = Path(output)
        if (not root.is_absolute() or "\n" in output or "\r" in output or
                root.name != "node_modules" or root.parent.name != "lib"):
            return None
        prefix = root.parent.parent
        if file.name != agent or file.parent.resolve() != (prefix / "bin").resolve():
            return None
        base = root.resolve(strict=True) / package
        if base.resolve(strict=True) != base:
            return None
        manifest = base / "package.json"
        st = manifest.lstat()
        if not stat.S_ISREG(st.st_mode) or st.st_size > 256 * 1024:
            return None
        meta = json.loads(manifest.read_text("utf-8"))
        if not isinstance(meta, dict) or meta.get("name") != package or meta.get("version") != version:
            return None
        url = _REGISTRY + package + "/-/" + package.split("/")[-1] + "-" + version + ".tgz"
        if any(meta.get(key, url) != url for key in ("_resolved", "resolved")):
            return None
        launcher = meta.get("bin")
        if isinstance(launcher, dict):
            launcher = launcher.get(agent)
        if not isinstance(launcher, str) or not launcher or Path(launcher).is_absolute():
            return None
        target = (base / launcher).resolve(strict=True)
        if not target.is_relative_to(base) or target != file.resolve(strict=True):
            return None
        return npm, str(prefix)
    except (ValueError, OSError, RuntimeError):
        return None


def _source(agent, file, version):
    home = Path.home()
    actual = file.resolve(strict=True)
    if agent == "claude" and file == home / ".local/bin/claude" and file.is_symlink():
        if version and actual == home / ".local/share/claude/versions" / version:
            return "claude"
    if agent == "opencode" and actual == file == home / ".opencode/bin/opencode":
        return "opencode"
    if any(part in actual.parts for part in ("Cellar", "Caskroom")):
        return "brew"
    if _npm_package(agent, file, version):
        return "npm"
    return "manual"


def _inspect(agent, installer):
    # The SSH worker resolves this managed binary directly. New installations
    # must be visible immediately, even in a shell that predates the install.
    if agent == "opencode":
        managed = Path(installer["executable"]())
        if os.path.lexists(managed):
            version = installer["installed"]()
            return dict(agent=agent, version=version, path=str(managed), source="uwa" if version else "manual")
    where = shutil.which(agent, path=_path())
    if not where:
        return dict(agent=agent, version=None, path=None, source="missing")
    file = Path(where)
    version = _installed_version(file)
    source = _source(agent, file, version)
    return dict(agent=agent, version=version, path=str(file), source=source)


def _check(current, installer):
    agent = current["agent"]
    result = dict(current)
    if agent == "opencode" and current["source"] in ("missing", "uwa"):
        info = installer["estimate"]()
        _version(info["version"])
        result.update(latest=info["version"], downloadBytes=info["downloadBytes"],
                      installedBytes=info["installedBytes"], destination=installer["executable"]())
    elif current["source"] != "missing":
        package = _PACKAGES[agent]
        info = installer["_metadata"](package, "latest")
        _version(info.get("version"))
        result.update(latest=info["version"])
    return result


def _npm_update(agent, current, version):
    npm_package = _npm_package(agent, Path(current["path"]), current["version"])
    if not npm_package:
        raise ValueError("无法确认 npm 全局安装来源，请重新检查")
    npm, prefix = npm_package
    package = _PACKAGES[agent]
    with tempfile.TemporaryDirectory(prefix="uwa-engine-") as tmp:
        user = Path(tmp) / "user.npmrc"
        global_config = Path(tmp) / "global.npmrc"
        user.touch(mode=0o600)
        global_config.touch(mode=0o600)
        args = [npm, "install", "--global", "--prefix", prefix, "--registry=" + _REGISTRY,
                "--userconfig", user, "--globalconfig", global_config,
                "--no-audit", "--no-fund", "--no-update-notifier", package + "@" + version]
        _command(args, update=True)


def engine_request(q, installer, progress):
    if not isinstance(q, dict):
        raise ValueError("引擎参数无效")
    agent = q.get("agent")
    action = q.get("action")
    if not isinstance(agent, str) or agent not in _PACKAGES or action not in ("inspect", "check", "apply"):
        raise ValueError("未知的引擎或操作")
    os.chdir(Path.home())
    current = _inspect(agent, installer)
    if action == "inspect":
        return current
    if action == "check":
        return _check(current, installer)
    expected = q.get("expected")
    fields = ("version", "path", "source")
    if not isinstance(expected, dict) or any(k not in expected or expected[k] != current[k] for k in fields):
        raise ValueError("引擎版本、路径或安装来源已变化，请重新检查")
    source = current["source"]
    builtin = agent == "opencode" and source in ("missing", "uwa")
    if not builtin and source not in ("npm", "opencode", "claude"):
        raise ValueError("无法自动更新此来源，请使用原安装工具")
    latest = expected.get("latest")
    new = _version(latest)
    if source != "missing" and new <= _version(current["version"]):
        raise ValueError("仅支持更新到更高的稳定版本")
    # Require both the current distribution and the version that the user
    # reviewed to match. A moving latest tag needs a new confirmation.
    if _check(current, installer).get("latest") != latest:
        raise ValueError("官方最新版本已变化，请重新检查")
    if _inspect(agent, installer) != current:
        raise ValueError("引擎版本、路径或安装来源已变化，请重新检查")
    if builtin:
        installer["install"](version=latest, on_progress=lambda e: progress(e) if e["stage"] != "done" else None)
    else:
        progress(dict(stage="install", version=latest, received=0, total=0))
        if source == "npm":
            _npm_update(agent, current, latest)
        elif source == "claude":
            _command([current["path"], "install", latest], update=True)
        else:
            _command([current["path"], "upgrade", latest, "--method", "curl"], update=True)
    progress(dict(stage="recheck", version=latest, received=0, total=0))
    result = _inspect(agent, installer)
    if (result["version"] != latest or result["source"] != ("uwa" if builtin else source)
            or result["path"] != (installer["executable"]() if builtin else current["path"])):
        raise ValueError("未能确认更新后的版本或来源，请重新检测后核对")
    progress(dict(stage="done", version=latest, received=0, total=0))
    return result
