"""Offline tests for the bundled SSH worker and the native Python installer.

Every executable, registry response, and home directory is a local fixture.
"""
import base64
import hashlib
import io
import json
import os
import platform
import shutil
import subprocess
import tarfile
import tempfile
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch


def load(name):
    scope = dict(__name__=name)
    source = (Path(__file__).resolve().parents[1] / name).read_text("utf-8")
    exec(compile(source, name, "exec"), scope)
    return scope


class Response(io.BytesIO):
    def __init__(self, url, data, head=False):
        super().__init__(b"" if head else data)
        self.url = url
        self.status = 206 if head else 200
        self.headers = ({"Content-Range": "bytes 0-0/%d" % len(data)} if head
                        else {"Content-Length": str(len(data))})

    def geturl(self):
        return self.url


class Fixture(unittest.TestCase):
    def setUp(self):
        self.worker = load("engine-worker.py")
        self.installer = load("open-code-install.py")
        self.tmp = tempfile.TemporaryDirectory(prefix="uwa-engine-test-")
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        self.home = Path(self.tmp.name).resolve()
        self.prefix = self.home / "node"
        self.bin = self.prefix / "bin"
        self.bin.mkdir(parents=True)
        self.start(patch.dict(os.environ, {"HOME": str(self.home), "USERPROFILE": str(self.home),
                         "PATH": os.pathsep.join([".", "", "relative", str(self.bin)]),
                         "UWA_TEST_UNUSED": "do not forward", "NPM_CONFIG_FUND": "false"}))
        self.assertEqual(Path.home(), self.home)
        self.which = self.start(patch.object(shutil, "which", return_value=None))
        self.start(patch.object(platform, "machine", return_value="x86_64"))
        self.run = self.start(patch.object(subprocess, "run", side_effect=AssertionError("No real process")))
        opener = self.start(patch.object(urllib.request, "build_opener")).return_value
        self.open = opener.open
        self.open.side_effect = AssertionError("No real network")
        self.events = []
        self.exe = Path(self.installer["executable"]())
        self.record = self.exe.parent / ".opencode.json"
        self.lock = self.exe.parent / ".opencode-install"
        self.registry = self.installer["REGISTRY"]

    def start(self, mock):
        self.addCleanup(mock.stop)
        return mock.start()

    def ask(self, agent, action="inspect", expected=None):
        return self.worker["engine_request"](dict(agent=agent, action=action, expected=expected),
                                               self.installer, self.events.append)


class NativeInstall(Fixture):
    def setUp(self):
        super().setUp()
        self.name = self.installer["_package_name"]()
        self.calls = []
        self.open.side_effect = self.request
        self.run.side_effect = self.probe
        self.fail_final = False
        self.fixture()

    def fixture(self, version="1.2.3", filename=None, kind=tarfile.REGTYPE, extra=False, manifest=None):
        self.version = version
        system, arch = self.installer["_platform"]()
        self.meta = dict(name=self.name, version=version, os=[system], cpu=[arch])
        data = json.dumps({**self.meta, **(manifest or {})}).encode("utf-8")
        binary = ("BIN:" + version).encode("ascii")
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w:gz", format=tarfile.USTAR_FORMAT) as archive:
            def member(path, content, typ=tarfile.REGTYPE):
                info = tarfile.TarInfo(path)
                info.size, info.type = len(content), typ
                archive.addfile(info, io.BytesIO(content))
            member("package/package.json", data)
            member(filename or "package/bin/" + self.exe.name, binary, kind)
            if extra:
                member("package/bin/" + self.exe.name, binary)
        self.body = stream.getvalue()
        digest = "sha512-" + base64.b64encode(hashlib.sha512(self.body).digest()).decode("ascii")
        self.url = self.registry + self.name + "/-/" + self.name + "-" + version + ".tgz"
        self.meta["dist"] = dict(tarball=self.url, fileCount=2, unpackedSize=len(data)+len(binary), integrity=digest)
        self.main = dict(name="opencode-ai", version=version, optionalDependencies={self.name: version})

    def request(self, req, timeout):
        url = req.full_url
        self.calls.append(url)
        self.assertTrue(url.startswith(self.registry))
        if url == self.url:
            if req.get_method() == "HEAD":
                self.assertEqual(req.get_header("Range"), "bytes=0-0")
                return Response(url, self.body, head=True)
            return Response(url, self.body)
        self.assertIn(url, [self.registry + "opencode-ai/latest", self.registry + "opencode-ai/" + self.version,
                            self.registry + self.name + "/" + self.version])
        obj = self.meta if url.endswith("/" + self.name + "/" + self.version) else self.main
        return Response(url, json.dumps(obj).encode())

    def probe(self, args, env, cwd, **options):
        file = Path(args[0])
        self.assertEqual(args[1:], ["--version"])
        self.assertIn(file, (self.exe, self.lock / self.exe.name))
        self.assertEqual(Path(cwd).parent, self.exe.parent)
        self.assertEqual(env["HOME"], cwd)
        self.assertNotIn("UWA_TEST_UNUSED", env)
        self.assertEqual(env["OPENCODE_DISABLE_AUTOUPDATE"], "1")
        version = b"0.0.1" if self.fail_final and file == self.exe else file.read_bytes()[4:]
        return subprocess.CompletedProcess(args, 0, b"v" + version + b"\n")

    def test_check_install_and_update_outside_path(self):
        self.assertEqual(self.ask("opencode")["source"], "missing")
        self.open.assert_not_called()
        self.assertEqual(self.installer["latest"](), self.version)
        for version, source in [("1.2.3", "missing"), ("1.3.0", "uwa")]:
            self.fixture(version)
            checked = self.ask("opencode", "check")
            self.assertEqual(checked["source"], source)
            self.assertEqual(checked["downloadBytes"], len(self.body))
            self.assertEqual(checked["installedBytes"], self.meta["dist"]["unpackedSize"])
            self.assertEqual(checked["destination"], str(self.exe))
            self.events.clear()
            result = self.ask("opencode", "apply", checked)
            self.assertEqual(result, dict(agent="opencode", source="uwa", path=str(self.exe), version=version))
            self.assertEqual(self.ask("opencode"), result)
            stages = list(dict.fromkeys(event["stage"] for event in self.events))
            self.assertEqual(stages, ["resolve", "download", "verify", "extract", "install", "recheck", "done"])
            self.assertIn(self.registry + "opencode-ai/" + version, self.calls)
            self.assertCountEqual(self.exe.parent.iterdir(), [self.exe, self.record])

    def test_bad_entries_and_metadata_rejected_before_probing(self):
        install = self.installer["install"]
        for version in ["latest", "1.2.3-rc", "1.2.3/../", "1.2.3４", {}, True]:
            with self.assertRaises(ValueError):
                install(version)
        self.open.assert_not_called()
        for change in [dict(filename="package/bin/../outside"), dict(kind=tarfile.SYMTYPE),
                       dict(kind=tarfile.LNKTYPE), dict(extra=True), dict(manifest=dict(cpu=["other"])),
                       dict(manifest=dict(name="unknown")), dict(manifest=dict(version="1.2.2"))]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.fixture(**change)
                install()
        for change in [dict(integrity="sha512-" + "x"*86 + "=="), dict(fileCount=3),
                       dict(tarball="https://example.invalid/x.tgz"), dict(unpackedSize=3)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.fixture()
                self.meta["dist"].update(change)
                install()
        self.fixture()
        self.main["optionalDependencies"][self.name] = "1.2.0"
        with self.assertRaises(ValueError):
            install()
        for bad in [None, [], "1"]:
            self.fixture()
            self.meta["dist"] = bad
            with self.assertRaisesRegex(ValueError, "校验"):
                install()
            self.main["optionalDependencies"] = bad
            with self.assertRaisesRegex(ValueError, "校验"):
                self.installer["latest"]()
        self.run.assert_not_called()
        self.assertEqual(list(self.exe.parent.iterdir()), [])

    def test_rollback_restores_previous_binary_and_receipt(self):
        install = self.installer["install"]
        self.fail_final = True
        with self.assertRaises(ValueError):
            install()
        self.assertEqual(list(self.exe.parent.iterdir()), [])
        self.fail_final = False
        install()
        previous = self.exe.read_bytes(), self.record.read_bytes()
        self.fail_final = True
        self.fixture("1.2.4")
        with self.assertRaises(ValueError):
            install()
        self.assertEqual((self.exe.read_bytes(), self.record.read_bytes()), previous)
        self.assertFalse(self.lock.exists())
        self.exe.write_bytes(b"BAD:1.2.3")
        probes = self.run.call_count
        self.assertIsNone(self.installer["installed"]())
        self.assertEqual(self.run.call_count, probes)
        with self.assertRaisesRegex(ValueError, "未受管理"):
            install()
        self.assertEqual(self.exe.read_bytes(), b"BAD:1.2.3")

    def test_receipt_field_types_are_checked(self):
        self.installer["install"]()
        receipt = json.loads(self.record.read_bytes())
        for key in ["version", "size", "sha256"]:
            self.record.write_text(json.dumps({**receipt, key: [receipt[key]]}), "utf-8")
            self.assertIsNone(self.installer["installed"]())
            with self.assertRaisesRegex(ValueError, "未受管理"):
                self.installer["install"]()
        self.assertEqual(self.run.call_count, 2)

    def test_unmanaged_binary_and_concurrent_install_are_untouched(self):
        self.exe.parent.mkdir(mode=0o700, parents=True)
        self.exe.write_bytes(b"untouched")
        self.assertEqual(self.ask("opencode")["source"], "manual")
        with self.assertRaisesRegex(ValueError, "未受管理"):
            self.installer["install"]()
        self.assertEqual(self.exe.read_bytes(), b"untouched")
        self.lock.mkdir(mode=0o700)
        with self.assertRaisesRegex(ValueError, "进行中"):
            self.installer["install"]()
        self.assertTrue(self.lock.is_dir())
        self.open.assert_not_called()
        self.run.assert_not_called()

    def test_redirect_refused(self):
        self.open.side_effect = lambda *args, **kwargs: Response("https://example.invalid/", b"{}")
        with self.assertRaisesRegex(ValueError, "校验"):
            self.installer["latest"]()


class EngineUpdates(Fixture):
    def setUp(self):
        super().setUp()
        self.which.side_effect = self.lookup
        self.paths = {}
        self.version = "1.2.3"
        self.latest = "1.10.0"
        self.installer["_metadata"] = self.metadata
        self.queried = []
        self.updates = []
        self.run.side_effect = self.command
        self.change_version = True
        self.package = None
        self.links = {}
        # Simulate the POSIX launch links on Windows, without asking for
        # Developer Mode or administrative symlink permissions on the host.
        resolve, symlink = Path.resolve, Path.is_symlink
        self.start(patch.object(Path, "resolve",
                    lambda p, strict=False: resolve(self.links.get(p, p), strict=strict)))
        self.start(patch.object(Path, "is_symlink", lambda p: p in self.links or symlink(p)))

    def lookup(self, name, path):
        self.assertEqual(path, str(self.bin))
        return str(self.paths[name]) if name in self.paths else None

    def metadata(self, name, tag):
        self.assertEqual(tag, "latest")
        self.queried.append(name)
        return dict(name=name, version=self.latest)

    def launcher(self, agent, file):
        file.parent.mkdir(parents=True, exist_ok=True)
        file.touch()
        self.paths[agent] = file

    def command(self, args, env, cwd, **options):
        self.assertEqual(cwd, self.home)
        self.assertEqual(Path.cwd(), self.home)
        self.assertNotIn("UWA_TEST_UNUSED", env)
        self.assertNotIn("NPM_CONFIG_FUND", env)
        self.assertEqual(env["PATH"], str(self.bin))
        self.assertEqual(env["OPENCODE_DISABLE_AUTOUPDATE"], "1")
        self.assertFalse(options.get("shell"))
        self.assertEqual(options["stdin"], subprocess.DEVNULL)
        file = Path(args[0])
        if args[1:] == ["--version"]:
            if file.name == "codex":
                text = "codex-cli " + self.version
            elif file.name == "claude":
                text = self.version + " (Claude Code)"
            else:
                text = "v" + self.version
        elif args[1:] == ["root", "--global"]:
            self.assertEqual(file, self.paths["npm"])
            text = str(self.prefix / "lib/node_modules")
        else:
            self.assertEqual(options["stdout"], subprocess.DEVNULL)
            self.updates.append(args)
            if self.change_version:
                self.version = self.latest
                if self.package:
                    for flag in ["--userconfig", "--globalconfig"]:
                        self.assertEqual(Path(args[args.index(flag) + 1]).read_bytes(), b"")
                    self.write_manifest()
                if file.name == "claude":
                    self.claude_version()
            text = ""
        return subprocess.CompletedProcess(args, 0, text.encode())

    def claude_version(self):
        target = self.home / ".local/share/claude/versions" / self.version
        target.parent.mkdir(parents=True, exist_ok=True)
        target.touch()
        self.links[self.paths["claude"]] = target

    def write_manifest(self, **changes):
        root = self.prefix / "lib/node_modules" / self.package
        target = root / "bin/launcher.js"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.touch()
        self.links[self.paths["codex"]] = target
        data = dict(name=self.package, version=self.version, bin=dict(codex="./bin/launcher.js"))
        data.update(changes)
        (root / "package.json").write_text(json.dumps(data), "utf-8")

    def npm_codex(self):
        self.launcher("codex", self.bin / "codex")
        self.launcher("npm", self.bin / "npm")
        self.package = "@openai/codex"
        self.write_manifest()

    def test_inspect_missing_manual_and_homebrew_never_update(self):
        for agent in ["codex", "claude", "gemini"]:
            self.assertEqual(self.ask(agent, "check"),
                             dict(agent=agent, path=None, source="missing", version=None))
        self.assertEqual(self.queried, [])
        self.launcher("gemini", self.bin / "gemini")
        self.launcher("claude", self.home / "Cellar/claude/bin/claude")
        for agent, source in [("gemini", "manual"), ("claude", "brew")]:
            self.assertEqual(self.ask(agent)["source"], source)
            checked = self.ask(agent, "check")
            self.assertEqual(checked["version"], self.version)
            with self.assertRaisesRegex(ValueError, "原安装工具"):
                self.ask(agent, "apply", checked)
        self.assertEqual(self.queried, ["@google/gemini-cli", "@anthropic-ai/claude-code"])
        self.assertFalse(self.updates)
        self.open.assert_not_called()

    def test_global_npm_launcher_and_manifest_agree(self):
        self.npm_codex()
        for changes in [dict(name="other"), dict(version="1.2.2"), dict(bin="../launcher.js"),
                        dict(_resolved="https://example.invalid/codex.tgz")]:
            self.write_manifest(**changes)
            self.assertEqual(self.ask("codex")["source"], "manual")
        self.write_manifest()
        link = self.links.pop(self.paths["codex"])
        self.assertEqual(self.ask("codex")["source"], "manual")
        self.links[self.paths["codex"]] = link
        self.assertEqual(self.ask("codex")["source"], "npm")
        self.assertFalse(self.queried)
        row = self.ask("codex", "check")
        done = self.ask("codex", "apply", row)
        self.assertEqual(done, {**self.ask("codex"), "version": self.latest, "source": "npm"})
        self.assertEqual(len(self.updates), 1)
        args = self.updates[0]
        self.assertEqual(args[:6], [str(self.paths["npm"]), "install", "--global", "--prefix",
                                    str(self.prefix), "--registry=" + self.registry])
        self.assertEqual(args[-1], "@openai/codex@" + self.latest)
        self.assertFalse(Path(args[args.index("--userconfig") + 1]).exists())
        self.assertEqual([e["stage"] for e in self.events], ["install", "recheck", "done"])

    def test_native_methods_use_the_reviewed_version(self):
        self.launcher("claude", self.home / ".local/bin/claude")
        self.claude_version()
        self.launcher("opencode", self.home / ".opencode/bin/opencode")
        for agent, args in [("claude", ["install", self.latest]),
                            ("opencode", ["upgrade", self.latest, "--method", "curl"])]:
            self.version = "1.2.3"
            row = self.ask(agent, "check")
            self.assertEqual(row["source"], agent)
            self.assertEqual(self.ask(agent, "apply", row)["version"], self.latest)
            self.assertEqual(self.updates[-1], [str(self.paths[agent]), *args])

    def test_stale_confirmation_no_downgrade_and_post_install_verification(self):
        self.npm_codex()
        row = self.ask("codex", "check")
        for change in [dict(path="other"), dict(source="manual"), dict(version="1.2.1"),
                       dict(latest="1.2.3"), dict(latest="0.9.0"), dict(latest="next"),
                       dict(latest="1.0.0; echo"), dict(latest="1.3.0")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.ask("codex", "apply", {**row, **change})
        self.assertFalse(self.updates)
        self.change_version = False
        with self.assertRaisesRegex(ValueError, "更新后"):
            self.ask("codex", "apply", row)
        self.assertEqual(len(self.updates), 1)
        self.assertNotIn("done", [e["stage"] for e in self.events])

    def test_invalid_engine_action_and_version_output(self):
        for agent, action in [("npm", "check"), ("codex", "delete"), (None, "apply"), ([], "inspect")]:
            with self.assertRaises(ValueError):
                self.ask(agent, action)
        self.run.assert_not_called()
        self.launcher("gemini", self.bin / "gemini")
        for version in ["1.2.3-canary.4", "v1.2.3 other", "01.2.3", "1.2"]:
            self.version = version
            self.assertIsNone(self.ask("gemini")["version"])


if __name__ == "__main__":
    unittest.main()
