"""Local subprocess tests for the exact SSH worker. No SSH server or account required."""
import concurrent.futures
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "worker.py"


class Worker(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="uwa-worker-test-")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.root = self.home / "工作区"
        self.root.mkdir()
        self.env = dict(os.environ, HOME=str(self.home), USERPROFILE=str(self.home),
                        LOCALAPPDATA=str(self.home), APPDATA=str(self.home),
                        XDG_CONFIG_HOME=str(self.home), PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
        for key in list(self.env):
            if key.startswith(("GIT_", "UWA_")):
                self.env.pop(key)
        self.env["GIT_CONFIG_NOSYSTEM"] = "1"
        self.env["GIT_CONFIG_GLOBAL"] = os.devnull

    def request(self, op, bad=None, **extra):
        query = dict(root=str(self.root), op=op, **extra)
        result = subprocess.run([sys.executable, str(WORKER)], env=self.env, cwd=self.home,
                                input=json.dumps(query), encoding="utf-8", timeout=20, capture_output=True)
        if bad:
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertRegex(result.stderr, bad)
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_round_trip_and_deleted_or_replaced_path(self):
        file = self.root / "文档.txt"
        self.request("create", path=file.name)
        empty = self.request("read", path=file.name)
        text = "\ufeff中文行\r\nSecond 🌌\n"
        version = self.request("save", path=file.name, body=text, version=empty["version"])
        self.assertEqual(file.read_bytes(), text.encode())
        self.assertEqual(self.request("read", path=file.name), {"body": text, "version": version})
        self.request("save", path=file.name, body="ignored", version=empty["version"], bad="外部修改")
        file.rename(self.root / "retained")
        self.request("save", path=file.name, body="ignored", version=version, bad="删除或移动")
        self.assertFalse(file.exists())
        file.write_bytes(text.encode())
        self.request("save", path=file.name, body="ignored", version=version, bad="外部修改|删除或移动")
        self.assertEqual(file.read_bytes(), text.encode())

    def test_bad_encoding_and_bounds(self):
        path = self.root / "test"
        path.write_bytes(b"valid")
        original = self.request("read", path=path.name)
        for text in ["\udfff", "a\0b"]:
            self.request("save", path=path.name, body=text, version=original["version"], bad="UTF-8")
        self.request("save", path=path.name, body="é" * 1_000_001, version=original["version"], bad="2 MB")
        self.assertEqual(path.read_bytes(), b"valid")
        for data, message in [(b"\x80", "UTF-8"), (b"test\0", "二进制"), (b"a" * 2_000_001, "2 MB")]:
            path.write_bytes(data)
            self.request("read", path=path.name, bad=message)
            self.request("save", path=path.name, body="no", version=original["version"], bad=message)
            self.assertEqual(path.read_bytes(), data)
        self.request("read", path=".", bad="2 MB")

    def test_index_text_order_line_limit_and_directories(self):
        for folder in [".git", ".venv", "dist", "node_modules", "__pycache__", ".uwa-outputs"]:
            (self.root / folder).mkdir(exist_ok=True)
            (self.root / folder / "skip.txt").write_bytes(b"needle")
        (self.root / "bad").write_bytes(b"needle\xfe")
        (self.root / "binary").write_bytes(b"needle\0")
        (self.root / "src").mkdir()
        (self.root / "src" / "index.ts").write_bytes("first\nNeedle in src\n".encode())
        (self.root / "index.ts").write_bytes("first\r\nNEEDLE\r\n".encode())
        self.assertEqual(self.request("fileIndex"), {
            "files": ["bad", "binary", "index.ts", "src/index.ts"], "truncated": False,
        })
        self.assertEqual(self.request("search", query="needle"),
                         [["index.ts", 2, "NEEDLE"], ["src/index.ts", 2, "Needle in src"]])
        self.assertEqual(self.request("search", query=""), [])
        (self.root / "a.txt").write_bytes(b"needle\n" * 300)
        hits = self.request("search", query="neeDLe")
        self.assertEqual(len(hits), 100)
        self.assertEqual(hits[-1], ["a.txt", 100, "needle"])
        self.request("read", path="../escape.txt", bad="项目范围")

    def test_hard_links_and_parallel_saves(self):
        original, alias = self.root / "A", self.root / "B"
        original.write_bytes(b"first")
        os.link(original, alias)
        prior = self.request("read", path="A")
        choices = [("A", "a" * 500_000), ("B", "b" * 200_000)]

        def save(item):
            try:
                return self.request("save", path=item[0], body=item[1], version=prior["version"])
            except AssertionError as error:
                if "外部修改" not in str(error):
                    raise
                return None

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(executor.map(save, choices))
        self.assertEqual(len([v for v in responses if v]), 1)
        winner = responses.index(next(v for v in responses if v))
        self.assertEqual(original.read_bytes(), choices[winner][1].encode())
        self.assertEqual(alias.read_bytes(), original.read_bytes())
        self.assertTrue(os.path.samefile(alias, original))

    def test_explicit_worktree_baseline_and_stale_branch(self):
        def git(*args):
            return subprocess.check_output(["git","-c","user.name=Fixture","-c","user.email=fixture@example.invalid",*args],cwd=self.root,env=self.env,encoding="utf-8").strip()
        git("init","-q","--initial-branch=main")
        file=self.root/"README"
        file.write_text("old",encoding="utf-8")
        git("add",".");git("commit","-qm","old")
        old=git("rev-parse","HEAD");git("branch","release")
        file.write_text("new",encoding="utf-8");git("add",".");git("commit","-qm","new")
        head=git("rev-parse","HEAD");file.write_text("dirty",encoding="utf-8")
        choices=self.request("worktreeBaselines")["choices"]
        branch=next(x for x in choices if x["ref"]=="refs/heads/release")
        historical=next(x for x in choices if x["ref"] is None and x["sha"]==old)
        self.assertEqual(choices[0]["sha"],head)
        git("branch","-f","release",head)
        identifier="9876543210ab"
        self.request("worktree",id=identifier,selection=branch,bad="提交已变化")
        self.assertEqual(self.request("worktrees")["items"],[])
        self.request("worktree",id=identifier,selection=dict(historical,root=str(self.home)),bad="工作区已变化")
        result=self.request("worktree",id=identifier,selection=historical)
        self.assertEqual(result["base"],old)
        self.assertEqual((Path(result["root"])/"README").read_text(encoding="utf-8"),"old")
        self.assertEqual(file.read_text(encoding="utf-8"),"dirty")
        self.assertEqual(git("branch","--show-current"),"main")
        self.request("worktreeRecover",id=identifier,bad="无法安全找回")
        self.assertEqual(self.request("worktreeRecover",id=identifier,selection=historical),result)

    def test_explicit_worktree_disk_usage(self):
        def git(*args):
            return subprocess.check_output(["git","-c","user.name=Fixture","-c","user.email=fixture@example.invalid",*args],cwd=self.root,env=self.env,encoding="utf-8").strip()
        git("init","-q","--initial-branch=main")
        (self.root/"README").write_bytes(b"original\n")
        git("add",".");git("commit","-qm","initial")
        id="87654321abcd";base=git("rev-parse","HEAD")
        created=self.request("worktree",id=id)
        root=Path(created["root"])
        large=root/"large"
        with large.open("wb") as f:f.truncate(1234567)
        os.link(large,root/"alias")
        (root/"nested").mkdir();(root/"nested"/"small").write_bytes(b"abc")
        (root/"outside").symlink_to(self.root,target_is_directory=True)
        expected=[(root/"README").stat(),large.stat(),(root/"nested"/"small").stat()]
        usage=self.request("worktreeUsage",id=id,head=base)
        self.assertTrue(usage["complete"],usage)
        self.assertEqual(usage["logicalBytes"],str(sum(s.st_size for s in expected)))
        self.assertEqual(usage["files"],3);self.assertEqual(usage["links"],1);self.assertEqual(usage["hardlinkAliases"],1)
        self.assertEqual(usage["allocatedBytes"],str(sum(s.st_blocks*512 for s in expected)) if hasattr(expected[0],"st_blocks") else None)
        self.assertEqual(usage["root"],str(root));self.assertEqual(usage["head"],base)
        self.assertEqual(git("status","--porcelain"),"")
        self.assertNotIn("logicalBytes",self.request("worktrees")["items"][0])
        self.request("worktreeUsage",id=id,head="f"*40,bad="仓库身份")
        # Internal fixed-limit control does not expose numeric limits to IPC.
        code="import sys;sys.path.insert(0,sys.argv[1]);import worker,json; print(json.dumps(worker.scan_checkout_usage(sys.argv[2],max_entries=2)))"
        bounded=json.loads(subprocess.check_output([sys.executable,"-c",code,str(ROOT),str(root)],env=self.env,encoding="utf-8"))
        self.assertFalse(bounded["complete"]);self.assertEqual(bounded["entries"],2);self.assertIn("entries",bounded["reasons"])

    def test_worktree_lifecycle_through_packaged_command(self):
        def git(*args):
            return subprocess.check_output(
                ["git", "-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", *args],
                cwd=self.root, env=self.env, encoding="utf-8").strip()

        git("init", "-q", "--initial-branch=main")
        (self.root / "README").write_bytes(b"first\n")
        git("add", ".")
        git("commit", "-qm", "initial")
        identifier = "012345abcdef"
        result = self.request("worktree", id=identifier)
        self.assertEqual(result["base"], git("rev-parse", "HEAD"))
        self.assertEqual(result["branch"], "uwa/" + identifier)
        self.assertEqual(result, self.request("worktreeRecover", id=identifier))
        self.request("worktree", id=identifier, bad="工作树已存在")
        self.assertEqual(self.request("worktreeInspect", id=identifier, mode="open")["workspace"], result)
        folder = Path(result["root"])
        (folder / "README").write_bytes(b"replacement\n")
        (folder / "new.txt").write_bytes(b"pending\n")
        view = self.request("worktrees", known=[{"id": identifier, **result}])
        self.assertEqual(view["total"], 1)
        row = view["items"][0]
        self.assertEqual(row["state"], "ready")
        self.assertEqual(row["changes"], 1)
        self.assertEqual(row["untracked"], 1)
        self.request("worktreeRecover", id=identifier, bad="无法安全找回")
        diff = self.request("worktreeInspect", id=identifier, mode="diff", head=row["head"])
        self.assertIn("+replacement", diff["diff"])
        self.assertNotIn("pending", diff["diff"])
        self.assertEqual(git("status", "--porcelain"), "")
        preview = self.request("integrate", id=identifier, base=result["base"])
        self.assertIn("+replacement", preview["patch"])
        self.assertEqual(self.request("integrate", id=identifier, base=result["base"], hash=preview["hash"]),
                         {"applied": True})
        self.assertEqual((self.root / "README").read_bytes(), b"replacement\n")
        self.assertFalse((self.root / "new.txt").exists())
        git("restore", "README")
        self.request("worktreeInspect", id=identifier, mode="open", head="f" * 40, bad="仓库身份")
        git("-C", str(folder), "switch", "-qc", "other")
        self.assertEqual(self.request("worktrees")["items"][0]["state"], "blocked")
        self.request("worktreeRecover", id=identifier, bad="分支")

    def test_compressed_worker_command_round_trip(self):
        script = """const b=require('./backend.cjs');
          const args=b.command({root:'/tmp/disposable',target:'fixture'})[1];
          if (args.at(-1).length>24000) throw Error('worker command too long');
          const src=args.at(-1).match(/import zlib,base64;.*?exec"\\)\\)/);
          console.log(src[0]);"""
        packed = subprocess.check_output(["node", "-e", script], cwd=ROOT, encoding="utf-8", env=self.env).strip()
        result = subprocess.run([sys.executable, "-c", packed], cwd=self.home, env=self.env, timeout=15,
                                encoding="utf-8", capture_output=True,
                                input=json.dumps({"op": "fileIndex", "root": str(self.root)}))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"files": [], "truncated": False})

    def test_symlink_scope_and_special_files(self):
        file = self.root / "source"
        file.write_bytes(b"marker")
        try:
            (self.root / "copy").symlink_to("source")
        except PermissionError:
            self.skipTest("Windows file symlinks unavailable")
        (self.root / "escape").symlink_to(self.home, target_is_directory=True)
        (self.root / "loop").symlink_to(self.root, target_is_directory=True)
        (self.home / "outside").write_bytes(b"outside marker")
        if os.name == "posix":
            os.mkfifo(self.root / "pipe")
        version = self.request("read", path="copy")["version"]
        self.request("save", path="copy", body="safe marker", version=version)
        self.assertTrue((self.root / "copy").is_symlink())
        self.assertEqual(file.read_bytes(), b"safe marker")
        for op in ["read", "create", "save"]:
            self.request(op, path="escape/outside", version=version, body="no", bad="项目范围")
        self.assertEqual(self.request("fileIndex")["files"], ["source"])
        self.assertEqual(self.request("search", query="marker"), [["source", 1, "safe marker"]])
        if os.name == "posix":
            self.request("read", path="pipe", bad="2 MB")

    @unittest.skipUnless(os.name == "posix", "Linux SSH identity and mode checks")
    def test_pinned_workspace_identity(self):
        state = self.home / ".uwa" / "service"
        state.mkdir(parents=True, mode=0o700)
        state.parent.chmod(0o700)
        db = state / "state.sqlite"
        node = "11111111-1111-1111-1111-111111111111"
        with sqlite3.connect(db) as conn:
            conn.execute("CREATE TABLE service_meta(key TEXT,value TEXT)")
            conn.execute("INSERT INTO service_meta VALUES('nodeId',?)", [node])
        db.chmod(0o600)
        binding = self.request("info")["binding"]
        self.assertEqual(binding["nodeId"], node)
        self.request("create", path="file", binding=binding)
        self.request("read", path="file", bad="reconnect")
        self.request("read", path="file", binding={**binding, "nodeId": "wrong"}, bad="node identity")
        self.request("read", path="file", binding={**binding, "root": "/"}, bad="workspace root")
        self.request("read", path="file", binding={**binding, "branch": "other"}, bad="base or branch")
        self.request("create", path=".git/config", binding=binding, bad="Git metadata")
        self.request("fileIndex", binding={**binding, "base": "new"}, bad="base or branch")


if __name__ == "__main__":
    unittest.main()
