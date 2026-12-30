"""Executed over authenticated SSH stdin, without a tunnel or public listener."""
import hashlib
import ctypes
import fcntl
import time
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile

FILES = {
    "backend.cjs", "bots.cjs", "cli.cjs", "daemon.cjs",
    "daemon-client.cjs", "delegations.cjs", "local.cjs", "service.cjs", "memory.cjs", "peers.cjs", "server-identity.cjs", "remote-channel.cjs",
    "worker.py", "remote-daemon.cjs", "remote-bootstrap.py", "nodes.cjs",
}


# Exact published v2.0.17-preview.18 runtime (de7bf43). No guessed old version.
PRIOR_217 = {'backend.cjs': '61f84538ff2bc75e984fe0748b7c8d2feeefc2cb23a3003a60eaabed64221e02', 'bots.cjs': '9449af89354f439ab1692af4239df2f94fa6b68b4014888a0f774cf6e0017b34', 'cli.cjs': 'dafc4902f32add667862c8f1d3c061f60bd6e438a235ac1d97581b1d2d716ed5', 'daemon.cjs': 'e575a89e9764602ca67293817cebe854ac389b8c1c7efd13a5b0a0088dbfdb96', 'daemon-client.cjs': '52ca7900c712819d05b4618af5c43216ae997da5922fac77e148ec66fa125133', 'delegations.cjs': 'da83e1662187bb77647425794703e6430ba75fdb7a724104d7313fb078ea53fa', 'local.cjs': '25271b5174493ad5d648d30479b69d5df4ce04403c70796ceaf1d1bdd38921b9', 'service.cjs': '7810e3cc9b6507c601552afc4eec2ccd8e26fd56e97d5fa1c4b5f9f128170d68', 'memory.cjs': '569351ee9074a512e785dddbcc679d5193d6ec959cb3fc9d90d7c4c2ca94c68c', 'worker.py': '634e23eccb6b785bf3f9382a88b434c6b19ba5c3d86a9cd96c3bf0703ad12e2c', 'remote-daemon.cjs': '3d5f5de6a3af695eb9198ce5ef8f1a6baaa0285893b6d4da3046ffc88b28368a', 'remote-bootstrap.py': '5c25154154714842520530e79952d7fb9ea35c1ab258c6db051a7cd4467265e6', 'nodes.cjs': '6d457003fe856a01e7eeec9bba2ec4a619cb514c9a2b26d98aeb91505f1ee406'}


class OwnerCommandError(Exception):
    def __init__(self, error, uncertain=False):
        super().__init__(error)
        self.uncertain = uncertain


def private_dir(p):
    p.mkdir(mode=0o700, exist_ok=True)
    s = p.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
        raise ValueError("Remote runtime directory must be private and owned by the SSH user")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check(runtime, manifest):
    private_dir(runtime)
    for filename, expected in manifest.items():
        p = runtime / filename
        s = p.lstat()
        if not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
            raise ValueError("Remote runtime contains an unsafe file")
        if digest(p.read_bytes()) != expected:
            raise ValueError("Remote runtime version or integrity mismatch; stop and reconcile before upgrading")
    if {p.name for p in runtime.iterdir()} != set(manifest):
        raise ValueError("Remote runtime manifest mismatch")


def existing_node():
    service = Path.home() / ".uwa" / "service"
    db = service / "state.sqlite"
    if not db.exists() and not db.is_symlink():
        return None
    for file, kind in ((service.parent, stat.S_ISDIR), (service, stat.S_ISDIR), (db, stat.S_ISREG)):
        meta = file.lstat()
        if not kind(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
            raise ValueError("Unsafe Uwa node identity database")
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=5) as conn:
        row = conn.execute("SELECT value FROM service_meta WHERE key='nodeId'").fetchone()
    if row is None:
        return None
    if not isinstance(row[0], str) or not re.fullmatch(r"[a-f0-9-]{36}", row[0]):
        raise ValueError("Invalid persisted Uwa node identity")
    return row[0]


def runtime_hash(manifest):
    return digest(json.dumps(sorted(manifest.items()), separators=(",", ":")).encode())


def exact(runtime, manifest):
    try:
        if not runtime.is_dir() or runtime.is_symlink():
            return False
        check(runtime, manifest)
        return True
    except (OSError, ValueError):
        return False


def private_file(path):
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
        raise ValueError("Unsafe remote maintenance file")


def sync_dir(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def journal_write(path, value):
    fd, tmp = tempfile.mkstemp(prefix=".upgrade-journal-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(value, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        sync_dir(path.parent)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def exchange_dirs(a, b):
    # Linux atomic exchange (same filesystem), no gap or in-place overwrite.
    libc = ctypes.CDLL(None, use_errno=True)
    exchange = getattr(libc, "renameat2", None)
    if exchange is None or exchange(-100, os.fsencode(a), -100, os.fsencode(b), 2) != 0:
        raise OSError(ctypes.get_errno(), "Atomic runtime directory exchange unavailable")
    sync_dir(a.parent)


def quiescent(base, expected):
    if existing_node() != expected:
        raise ValueError("SSH node changed during maintenance")
    path = base / "service" / "state.sqlite"
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("Remote database health check failed")
        states = {
            "tasks": ("running", "cancelling", "unknown"),
            "primary_queue": ("pending", "blocked", "running", "cancelling", "unknown"),
            "messages": ("pending", "running", "unknown"),
            "delegations": ("queued", "running", "cancelling", "unknown"),
            "worker_jobs": ("running", "cancelling", "unknown"),
        }
        for table, unsafe in states.items():
            if db.execute("SELECT COUNT(*) FROM " + table + " WHERE state IN (" + ",".join("?" for _ in unsafe) + ")", unsafe).fetchone()[0]:
                raise ValueError("Maintenance refused: active, pending or unconfirmed work in " + table)
        # This exact 2.0.17 predecessor predates the independent Server key and
        # encrypted peers. Do not use this legacy maintenance for pinned nodes.
        for table in ("server_identity", "peer_outbox", "peer_inbound", "peer_routes"):
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                if db.execute("SELECT 1 FROM " + table + " LIMIT 1").fetchone():
                    raise ValueError("Authenticated Server/peer state requires a newer maintenance protocol")


DISCOVERY_BYTES = 400 * 1024
EXACT_CURRENT_BYTES = 1024 * 1024


def inspect_installed(q, base, runtime, exact_current=False):
    """Read fixed installed files without executing or trusting them.

    A digest is only a hint for the client's locally known release catalogue;
    the subsequent independently pinned Server proof is still required.
    No directory creation, migration, daemon invocation, or key change.
    """
    expected = q.get("expectedNode")
    if not isinstance(expected, str) or not re.fullmatch(r"[a-f0-9-]{36}", expected) or existing_node() != expected:
        raise ValueError("Installed runtime observation requires the exact observed SSH node")
    result = {"nodeId": expected}
    # The old, unknown-manifest discovery path remains capped at 400 KiB.
    # A distinct exact-current read can inspect a larger local bundle (up to
    # the existing enrolled-transfer candidate ceiling), but can never report
    # an unfamiliar digest. Its size vector is derived from the local bytes.
    sizes = None
    if exact_current:
        if set(q) != {"method", "manifest", "expectedNode", "expectedSizes"}:
            raise ValueError("Exact current runtime observation requires fixed fields")
        sizes = q.get("expectedSizes")
        if (not isinstance(sizes, dict) or set(sizes) != FILES or
                any(type(n) is not int or n < 0 or n > EXACT_CURRENT_BYTES for n in sizes.values()) or
                not DISCOVERY_BYTES < sum(sizes.values()) <= EXACT_CURRENT_BYTES):
            raise ValueError("Invalid bounded exact current runtime sizes")
    journal = base / "remote-upgrade.json"
    if journal.exists() or journal.is_symlink():
        private_file(journal)
        return {**result, "state": "interrupted"}
    if not runtime.exists() and not runtime.is_symlink():
        return {**result, "state": "missing"}
    fd = os.open(runtime, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        d = os.fstat(fd)
        if d.st_uid != os.getuid() or d.st_mode & 0o077:
            raise ValueError("Unsafe installed runtime directory")
        if set(os.listdir(fd)) != FILES:
            return {**result, "state": "unknown-inventory"}
        manifest, total = {}, 0
        for name in sorted(FILES):
            handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            try:
                st = os.fstat(handle)
                if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077 or st.st_nlink != 1:
                    raise ValueError("Unsafe installed runtime file")
                total += st.st_size
                if sizes is not None and st.st_size != sizes[name]:
                    raise ValueError("Installed runtime does not match exact current sizes")
                if total > (EXACT_CURRENT_BYTES if sizes is not None else DISCOVERY_BYTES):
                    raise ValueError("Installed runtime exceeds bounded discovery size")
                data = bytearray()
                while len(data) <= st.st_size:
                    chunk = os.read(handle, min(st.st_size + 1 - len(data), 65536))
                    if not chunk:
                        break
                    data.extend(chunk)
                after = os.fstat(handle)
                if len(data) != st.st_size or (after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (st.st_size, st.st_mtime_ns, st.st_ctime_ns):
                    raise ValueError("Installed runtime changed during discovery")
                manifest[name] = digest(data)
                if sizes is not None and manifest[name] != q["manifest"][name]:
                    raise ValueError("Installed runtime does not match exact current manifest")
            finally:
                os.close(handle)
        if set(os.listdir(fd)) != FILES or existing_node() != expected:
            raise ValueError("Installed runtime or SSH node changed during discovery")
        return {**result, "state": "observed", "runtime": runtime_hash(manifest)}
    finally:
        os.close(fd)


# Exact audited Preview 19 has the bootstrap remote-upgrade.json guard and
# exclusive daemon.lock admission. Do not infer that from unknown bytes.
RESET_218 = "2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2"
RESET_BYTES = 512 * 1024 * 1024
RESET_ENTRIES = 20000
RESET_STATES = {
    "tasks": ("completed", "failed", "cancelled"),
    "primary_queue": ("completed", "failed", "cancelled", "withdrawn", "rejected"),
    "messages": ("completed", "received", "failed", "rejected", "cancelled", "dismissed"),
    "delegations": ("completed", "failed", "cancelled"),
    "worker_jobs": ("completed", "failed", "cancelled"),
    "delegation_waiters": ("ready",),
    "remote_task_sessions": ("created", "rejected"),
}
RESET_PRIVATE_TABLES = ("server_pins", "server_pin_history", "peer_routes", "peer_outbox", "peer_inbound", "task_credentials")
RESET_COUNT_TABLES = ("profiles", "primary_sessions", "memories", "server_identity")


def exists(path):
    return path.exists() or path.is_symlink()


def existing_private_dir(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Unsafe or nonprivate remote directory")


def reset_process_guard(base, old_bootstrap_digest):
    # Detect existing same-user Uwa processes without reading command output,
    # credentials, or unrelated files. This is an admission check, NOT an OS
    # quiescence proof against arbitrary same-user processes.
    needles = [os.fsencode(base / "remote-runtime"), os.fsencode(base / "service")]
    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit() or int(proc.name) == os.getpid():
            continue
        try:
            if proc.stat().st_uid != os.getuid():
                continue
            with (proc / "cmdline").open("rb") as stream:
                raw = stream.read(131073)
            if len(raw) > 131072:
                raise ValueError("Cannot safely inspect owner process")
            args=raw.split(b"\0")
            # Historical SSH invokes python3 -c with the exact bootstrap
            # bytes, not its installed path. Catch a predecessor that passed
            # its journal guard but has not yet spawned the installed CLI.
            if any(len(arg)>1024 and digest(arg)==old_bootstrap_digest for arg in args):
                raise ValueError("An exact old SSH bootstrap is still in flight; close matching clients first")
            if any(any(arg == n or arg.startswith(n + b"/") for n in needles) for arg in args):
                raise ValueError("A Uwa runtime process is still present; stop via matching client first")
            try:
                cwd = os.fsencode(os.readlink(proc / "cwd"))
            except FileNotFoundError:
                continue
            if any(cwd == n or cwd.startswith(n + b"/") for n in needles):
                raise ValueError("A process still uses the Uwa runtime/service directory")
        except (FileNotFoundError, ProcessLookupError):
            continue
        except PermissionError:
            raise ValueError("Cannot confirm owner process inspection")


def reset_db_counts(db, expected):
    if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise ValueError("Remote database health check failed")
    row = db.execute("SELECT value FROM service_meta WHERE key='nodeId'").fetchall()
    if row != [(expected,)]:
        raise ValueError("SSH node changed during reset review")
    counts, blockers = {}, []
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    required = set(RESET_STATES) | set(RESET_PRIVATE_TABLES) | set(RESET_COUNT_TABLES) | {"service_meta"}
    if not required.issubset(tables):
        raise ValueError("Old runtime state schema incomplete; cannot verify reset")
    for table, terminal in RESET_STATES.items():
        counts[table] = db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
        active = db.execute("SELECT COUNT(*) FROM " + table + " WHERE state IS NULL OR state NOT IN (" +
                            ",".join("?" for _ in terminal) + ")", terminal).fetchone()[0]
        if active:
            blockers.append("Active, pending or unconfirmed work: " + table)
    for table in RESET_PRIVATE_TABLES:
        counts[table] = db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
        if counts[table]:
            blockers.append("Existing peer/trust or task credential data: " + table)
    for table in RESET_COUNT_TABLES:
        counts[table] = db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
    # Key-only (no pins/routes/active work) is permitted only with the
    # explicit fresh identity confirmation. All old history remains backed up.
    return counts, blockers


def reset_inventory(root, destination=None, skip=()):
    """Copy/hash an exact private tree without following links or special files."""
    existing_private_dir(root)
    entries, total = [], 0
    started = time.monotonic()
    if destination is not None:
        destination.mkdir(mode=0o700)
    def check_budget():
        if time.monotonic() - started > 20 or len(entries) > RESET_ENTRIES or total > RESET_BYTES:
            raise ValueError("Private service backup exceeds bounded review/copy budget")
    def walk(source, relative):
        nonlocal total
        check_budget()
        before = source.lstat()
        if not stat.S_ISDIR(before.st_mode) or before.st_uid != os.getuid():
            raise ValueError("Unsafe backup directory")
        names = sorted(os.listdir(source))
        for name in names:
            rel = relative / name
            key = rel.as_posix()
            if key in skip:
                continue
            file = source / name
            info = file.lstat()
            if info.st_uid != os.getuid():
                raise ValueError("Backup includes a non-owner entry")
            if stat.S_ISDIR(info.st_mode):
                entries.append([key, "directory", stat.S_IMODE(info.st_mode)])
                if destination is not None:
                    (destination / rel).mkdir(mode=0o700)
                walk(file, rel)
                if destination is not None:
                    os.chmod(destination / rel, stat.S_IMODE(info.st_mode) & 0o777)
                    sync_dir(destination / rel)
                continue
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError("Backup includes symlink, hardlink, or special file")
            total += info.st_size
            check_budget()
            fd = os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            out = None
            try:
                opened = os.fstat(fd)
                if (opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns, opened.st_ctime_ns) != (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns):
                    raise ValueError("Backup source changed during opening")
                if destination is not None:
                    out = (destination / rel).open("xb")
                    os.fchmod(out.fileno(), 0o600)
                h, count = hashlib.sha256(), 0
                while True:
                    chunk = os.read(fd, 65536)
                    if not chunk:
                        break
                    count += len(chunk)
                    if count > info.st_size:
                        raise ValueError("Backup source grew during copy")
                    h.update(chunk)
                    if out is not None:
                        out.write(chunk)
                    check_budget()
                after = os.fstat(fd)
                if count != info.st_size or (after.st_size,after.st_mtime_ns,after.st_ctime_ns)!=(info.st_size,info.st_mtime_ns,info.st_ctime_ns):
                    raise ValueError("Backup source changed during copy")
                if out is not None:
                    out.flush()
                    os.fsync(out.fileno())
                    os.fchmod(out.fileno(), stat.S_IMODE(info.st_mode) & 0o777)
                entries.append([key, "file", stat.S_IMODE(info.st_mode), info.st_size, h.hexdigest()])
            finally:
                if out is not None:
                    out.close()
                os.close(fd)
        after = source.lstat()
        if (before.st_dev,before.st_ino)!=(after.st_dev,after.st_ino) or sorted(os.listdir(source)) != names:
            raise ValueError("Backup source directory changed during copy")
    walk(root, Path())
    if destination is not None:
        sync_dir(destination)
    return {"entries":entries,"bytes":total}


def reset_exact_tree(runtime,manifest):
    tree=reset_inventory(runtime)
    entries=tree["entries"]
    if (len(entries)!=len(manifest) or any(e[1]!="file" or e[0] not in manifest or
          e[2]&0o077 or e[4]!=manifest[e[0]] for e in entries)):
        raise ValueError("Installed runtime changed after observation")
    return tree


def reset_review_data(q, base, runtime, db=None, owned_lock=False, allow_journal=False):
    expected = q.get("expectedNode")
    old = q.get("oldManifest")
    if not isinstance(expected,str) or not re.fullmatch(r"[a-f0-9-]{36}",expected):
        raise ValueError("Exact observed SSH node required")
    if (q.get("oldRuntime") != RESET_218 or not isinstance(old,dict) or set(old)!=FILES or
        any(not isinstance(v,str) or not re.fullmatch("[a-f0-9]{64}",v) for v in old.values()) or runtime_hash(old)!=RESET_218):
        raise ValueError("Unknown runtime reset fence; retain original data")
    existing_private_dir(base)
    if exists(base/"remote-upgrade.json") and not allow_journal:
        raise ValueError("Existing maintenance journal requires manual reconciliation")
    if exists(base/"remote-runtime.previous"):
        raise ValueError("Existing previous runtime requires manual reconciliation")
    runtime_tree=reset_exact_tree(runtime,old)
    service = base/"service"
    existing_private_dir(service)
    if exists(service/"daemon.json") or (exists(service/"daemon.lock") and not owned_lock):
        raise ValueError("Remote daemon may still be running; stop via matching client before reset")
    # Never infer database quiescence from an uncheckpointed or ambiguous
    # sidecar. Preview 19 uses default rollback journaling.
    if any(exists(service/("state.sqlite"+suffix)) for suffix in ("-wal","-shm","-journal")):
        raise ValueError("SQLite sidecar present; reconcile the old client before reset")
    file=service/"state.sqlite"
    private_file(file)
    if file.lstat().st_nlink != 1:
        raise ValueError("Unsafe linked identity database")
    reset_process_guard(base,old["remote-bootstrap.py"])
    if db is None:
        with sqlite3.connect(file.as_uri()+"?mode=ro&immutable=1",uri=True,timeout=3) as reader:
            counts, blockers=reset_db_counts(reader,expected)
    else:
        counts, blockers=reset_db_counts(db,expected)
    if blockers:
        return {"nodeId":expected,"oldRuntime":RESET_218,"eligible":False,"reason":"active-or-identity-state",
                "blockers":blockers,"counts":counts}
    service_tree=reset_inventory(service,skip=("daemon.lock",) if owned_lock else ())
    token=digest(json.dumps([expected,RESET_218,counts,runtime_tree,service_tree],separators=(",",":"),sort_keys=True).encode())
    return {"nodeId":expected,"oldRuntime":RESET_218,"eligible":True,"reason":None,"blockers":[],
            "counts":counts,"reviewToken":token,"backupBytes":runtime_tree["bytes"]+service_tree["bytes"],
            "_runtimeTree":runtime_tree,"_serviceTree":service_tree}


def inspect_unpaired_reset(q,base,runtime):
    try:
        result=reset_review_data(q,base,runtime)
        result.pop("_runtimeTree",None)
        result.pop("_serviceTree",None)
        return result
    except (OSError,ValueError,sqlite3.Error) as error:
        return {"nodeId":q.get("expectedNode"),"oldRuntime":q.get("oldRuntime"),"eligible":False,
                "reason":"offline-review-refused","blockers":[str(error)]}


def rename_no_replace(source,dest):
    libc=ctypes.CDLL(None,use_errno=True)
    rename=getattr(libc,"renameat2",None)
    if rename is None or rename(-100,os.fsencode(source),-100,os.fsencode(dest),1)!=0:
        raise OSError(ctypes.get_errno(),"Exclusive atomic backup rename unavailable")


def prepare_fresh_reset(q,base,manifest):
    files=q.get("files",{})
    if set(files)!=FILES or any(not isinstance(files[k],str) or digest(files[k].encode("utf-8"))!=manifest[k] for k in FILES):
        raise ValueError("Missing exact local reset runtime bundle")
    stage=Path(tempfile.mkdtemp(prefix=".reset-stage-",dir=base))
    runtime=stage/"remote-runtime"
    service=stage/"service"
    runtime.mkdir(mode=0o700)
    service.mkdir(mode=0o700)
    for name,source in files.items():
        fd=os.open(runtime/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,"wb") as out:
            out.write(source.encode("utf-8"))
            out.flush()
            os.fsync(out.fileno())
    sync_dir(runtime)
    check(runtime,manifest)
    node=shutil.which("node")
    if not node:
        raise ValueError("Remote Node.js 22.13+ with node:sqlite required")
    env=dict(os.environ)
    for k in ("UWA_STATE_DIR","UWA_BOT_TOKEN","ELECTRON_RUN_AS_NODE","NODE_OPTIONS","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE"):
        env.pop(k,None)
    env.update({"UWA_STATE_DIR":str(service),"UWA_EXPECTED_RUNTIME":runtime_hash(manifest)})
    result=subprocess.run([node,str(runtime/"cli.cjs"),"server","key"],env=env,capture_output=True,text=True,timeout=20)
    if result.returncode:
        raise ValueError("Fresh Server identity creation failed")
    key=json.loads(result.stdout)
    if (not isinstance(key,dict) or not re.fullmatch(r"[a-f0-9-]{36}",key.get("nodeId","")) or key["nodeId"]==q["expectedNode"] or
        not re.fullmatch(r"[a-f0-9]{64}",key.get("fingerprint","")) or not isinstance(key.get("publicKey"),str)):
        raise ValueError("Fresh Server identity could not be verified")
    with sqlite3.connect((service/"state.sqlite").as_uri()+"?mode=ro&immutable=1",uri=True,timeout=3) as db:
        if db.execute("SELECT value FROM service_meta WHERE key='nodeId'").fetchone()!=(key["nodeId"],):
            raise ValueError("Fresh Server database identity mismatch")
        if db.execute("SELECT COUNT(*) FROM profiles").fetchone()[0] or db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]:
            raise ValueError("Fresh Server unexpectedly contains prior state")
    sync_dir(service)
    sync_dir(stage)
    return stage,key


def reset_unpaired(q,base,runtime,manifest):
    if (q.get("authorized") is not True or q.get("confirmedBackup") is not True or q.get("confirmedIdentityReset") is not True or
        not isinstance(q.get("reviewToken"),str) or not re.fullmatch("[a-f0-9]{64}",q["reviewToken"])):
        raise ValueError("Explicit backup and fresh identity confirmations required")
    existing_private_dir(base)
    owner_lock=base/"remote-upgrade.lock"
    fd=os.open(owner_lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        private_file(owner_lock)
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        return reset_under_lock(q,base,runtime,manifest)
    finally:
        os.close(fd)


def reset_under_lock(q,base,runtime,manifest):
    review=reset_review_data(q,base,runtime)
    if not review["eligible"] or review["reviewToken"]!=q["reviewToken"]:
        raise ValueError("Reset review changed; inspect and confirm again")
    # Prepare only local trusted current code in a private detached directory.
    # No old code executed and no daemon started.
    stage,key=prepare_fresh_reset(q,base,manifest)
    journal=base/"remote-upgrade.json"
    service=base/"service"
    sentinel=service/"daemon.lock"
    backup_stage=Path(tempfile.mkdtemp(prefix=".backup-incomplete-",dir=base))
    backup=base/("backup-"+time.strftime("%Y%m%dT%H%M%SZ",time.gmtime())+"-"+backup_stage.name.rsplit("-",1)[-1])
    # Ensure no old remote bootstrap or daemon can admit work through its
    # exact audited guard. SQLite write transaction covers requests that
    # reached old code before the guard. No force-stop or PID signalling.
    marker={"kind":"unpaired-reset","phase":"preparing","oldNodeId":q["expectedNode"],"oldRuntime":RESET_218,
            "newNodeId":key["nodeId"],"newRuntime":runtime_hash(manifest),"backup":backup.name,"stage":stage.name}
    if exists(journal):
        raise ValueError("Remote maintenance changed before reset")
    journal_write(journal,marker)
    claimed=False
    activated=False
    token=digest(os.urandom(32))
    lock_bytes=json.dumps({"pid":os.getpid(),"token":token},separators=(",",":")).encode()
    def release_sentinel(where):
        p=where/"daemon.lock"
        if exists(p):
            private_file(p)
            if p.read_bytes()!=lock_bytes:
                raise ValueError("Reset admission guard was changed")
            p.unlink()
            sync_dir(where)
    try:
        guard=os.open(sentinel,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(guard,"wb") as out:
            out.write(lock_bytes);out.flush();os.fsync(out.fileno())
        claimed=True
        sync_dir(service)
        file=service/"state.sqlite"
        db=sqlite3.connect(file.as_uri()+"?mode=rw",uri=True,timeout=3,isolation_level=None)
        try:
            db.execute("BEGIN IMMEDIATE")
            checked=reset_review_data(q,base,runtime,db=db,owned_lock=True,allow_journal=True)
            if not checked["eligible"] or checked["reviewToken"]!=q["reviewToken"]:
                raise ValueError("Reset blocked or state changed while taking owner lock")
            # Full byte-verified copies, including every original service file,
            # before any activation. The only excluded file is our own guard,
            # verified absent during original review.
            rt=reset_inventory(runtime,backup_stage/"remote-runtime")
            st=reset_inventory(service,backup_stage/"service",skip=("daemon.lock",))
            if rt!=checked["_runtimeTree"] or st!=checked["_serviceTree"]:
                raise ValueError("Backup contents changed from reviewed source")
            if reset_inventory(backup_stage/"remote-runtime")!=rt or reset_inventory(backup_stage/"service")!=st:
                raise ValueError("Backup verification failed")
            journal_write(backup_stage/"reset.json",{"oldNodeId":q["expectedNode"],"oldRuntime":RESET_218,
                "newNodeId":key["nodeId"],"newRuntime":runtime_hash(manifest),"counts":checked["counts"],
                "backupVerified":True,"serviceBytes":st["bytes"],"runtimeBytes":rt["bytes"]})
            sync_dir(backup_stage)
            rename_no_replace(backup_stage,backup)
            sync_dir(base)
            final=reset_review_data(q,base,runtime,db=db,owned_lock=True,allow_journal=True)
            if not final["eligible"] or final["reviewToken"]!=q["reviewToken"]:
                raise ValueError("State changed before reset activation; complete backup retained")
            marker["phase"]="backup-verified"
            journal_write(journal,marker)
            # Each exchange is atomic. A durable journal blocks application
            # access across the pair; if either fails, never auto-rollback.
            activated=True
            exchange_dirs(runtime,stage/"remote-runtime")
            marker["phase"]="runtime-exchanged"
            journal_write(journal,marker)
            exchange_dirs(service,stage/"service")
            marker["phase"]="service-exchanged"
            journal_write(journal,marker)
            check(runtime,manifest)
            if existing_node()!=key["nodeId"]:
                raise ValueError("Fresh Server node could not be verified")
        finally:
            # The old DB inode remains open through both exchanges.
            if db.in_transaction:db.execute("ROLLBACK")
            db.close()
        release_sentinel(stage/"service")
        claimed=False
        # Preserve original directories as well as the independently verified
        # backup copies. Never delete old runtime, state, or earlier backups.
        rename_no_replace(stage/"remote-runtime",backup/"original-remote-runtime")
        rename_no_replace(stage/"service",backup/"original-service")
        sync_dir(backup)
        sync_dir(stage)
        marker["phase"]="complete"
        journal_write(journal,marker)
        journal.unlink()
        sync_dir(base)
        return {"state":"reset-complete","oldNodeId":q["expectedNode"],"nodeId":key["nodeId"],
            "runtime":runtime_hash(manifest),"publicKey":key["publicKey"],"fingerprint":key["fingerprint"],
            "backupPath":str(backup),"serviceStarted":False}
    except Exception:
        # Before activation only, remove our own temporary admission guard and
        # journal if the original layout still exists. Retain any partial or
        # complete backup for a human. After activation leave journal sealed.
        if not activated:
            if claimed:release_sentinel(service)
            reset_exact_tree(runtime,q["oldManifest"])
            if existing_node()==q["expectedNode"]:
                journal.unlink()
                sync_dir(base)
        # If activation was attempted, leave the durable fence. Never infer
        # from an exception that a directory exchange did not already occur.
        raise


def maintenance(q, base, runtime, manifest, inspect=False):
    expected = q.get("expectedNode")
    if not isinstance(expected, str) or not re.fullmatch(r"[a-f0-9-]{36}", expected) or existing_node() != expected:
        raise ValueError("Remote maintenance requires the observed SSH node identity")
    previous = base / "remote-runtime.previous"
    journal = base / "remote-upgrade.json"
    old_hash, new_hash = runtime_hash(PRIOR_217), runtime_hash(manifest)
    if inspect:
        if journal.exists() or journal.is_symlink():
            private_file(journal)
            try:
                with journal.open("rb") as f:
                    value=json.loads(f.read(16385))
                if value.get("kind")=="unpaired-reset":
                    info={"nodeId":expected,"state":"reset-interrupted"}
                    name=value.get("backup")
                    if isinstance(name,str) and re.fullmatch(r"backup-[0-9TZ-]+-[a-zA-Z0-9_]+",name) and exists(base/name):
                        existing_private_dir(base/name)
                        info["backupPath"]=str(base/name)
                    return info
            except (OSError,ValueError,AttributeError):
                return {"nodeId":expected,"state":"reset-interrupted"}
            return {"nodeId": expected, "state": "interrupted"}
        if exact(runtime, manifest):
            return {"nodeId": expected, "state": "matching"}
        if exact(runtime, PRIOR_217):
            return {"nodeId": expected, "state": "upgradeable", "from": "2.0.17", "runtime": old_hash}
        if not runtime.exists() and not runtime.is_symlink():
            return {"nodeId": expected, "state": "missing"}
        return {"nodeId": expected, "state": "incompatible"}
    if q.get("authorized") is not True:
        raise ValueError("Explicit offline maintenance authorization required")
    lock = base / "remote-upgrade.lock"
    fd = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        private_file(lock)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return migrate(q, base, runtime, previous, journal, manifest, old_hash, new_hash, expected)
    finally:
        os.close(fd)


def migrate(q, base, runtime, previous, journal, manifest, old_hash, new_hash, expected):
    node = shutil.which("node")
    if not node:
        raise ValueError("Remote Node.js 22.13+ with node:sqlite required")
    env = dict(os.environ)
    for key in ("UWA_STATE_DIR", "UWA_BOT_TOKEN", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "UWA_EXPECTED_RUNTIME", "UWA_EXPECTED_NODE"):
        env.pop(key, None)

    def command(args, wanted):
        result = subprocess.run([node, str(runtime / "cli.cjs"), *args], env={**env, "UWA_EXPECTED_RUNTIME": wanted}, capture_output=True, text=True, timeout=20)
        response = json.loads(result.stdout)
        if result.returncode:
            raise ValueError(response.get("error", "Remote maintenance command failed"))
        return response

    service_dir = base / "service"
    descriptor, daemon_lock = service_dir / "daemon.json", service_dir / "daemon.lock"

    def live(wanted):
        # Absence of both descriptor and lock is the only confirmed offline
        # state. A stale lock/descriptor is not permission to kill a process.
        present = lambda p: p.exists() or p.is_symlink()
        if not present(descriptor) and not present(daemon_lock):
            return None
        private_file(descriptor)
        private_file(daemon_lock)
        status = command(["service", "status"], wanted)
        if status.get("runtime") != wanted or status.get("active") != 0:
            raise ValueError("Maintenance refused: active tasks or running runtime mismatch")
        return status

    def stop(wanted):
        if live(wanted) is None:
            return
        if not command(["service", "stop"], wanted).get("stopped"):
            raise ValueError("Remote daemon stop unconfirmed")
        for _ in range(50):
            if not any(p.exists() or p.is_symlink() for p in (descriptor, daemon_lock)):
                return
            time.sleep(.1)
        raise ValueError("Remote daemon stop unconfirmed; no process killed")

    def healthy(wanted):
        status = command(["service", "start"], wanted)
        if status.get("runtime") != wanted or status.get("active") != 0 or live(wanted) is None:
            raise ValueError("New runtime health verification failed")
        if command(["bot", "whoami"], wanted).get("nodeId") != expected:
            raise ValueError("Remote node identity changed")
        quiescent(base, expected)
        return status

    def finish():
        journal.unlink()
        sync_dir(base)

    quiescent(base, expected)
    if journal.exists() or journal.is_symlink():
        private_file(journal)
        record = json.loads(journal.read_text())
        if set(record) != {"nodeId", "old", "new", "wasRunning"} or record["nodeId"] != expected or record["old"] != old_hash or record["new"] != new_hash or not isinstance(record["wasRunning"], bool):
            raise ValueError("Interrupted maintenance belongs to another runtime or node; reconcile explicitly")
    else:
        if exact(runtime, manifest):
            return {"nodeId": expected, "state": "matching", "runtime": new_hash}
        if not exact(runtime, PRIOR_217):
            raise ValueError("Only exact published 2.0.17 remote runtime supports this maintenance")
        old_running = live(old_hash) is not None
        if previous.exists() or previous.is_symlink():
            # A completed stage can survive interruption before journalling.
            if not exact(previous, manifest):
                raise ValueError("Existing previous runtime retained; do not overwrite")
        else:
            files = q.get("files", {})
            if set(files) != set(manifest):
                raise ValueError("Missing complete upgrade runtime bundle")
            stage = Path(tempfile.mkdtemp(prefix=".remote-upgrade-stage-", dir=base))
            try:
                for name, text in files.items():
                    data = text.encode("utf-8")
                    if digest(data) != manifest[name]:
                        raise ValueError("Upgrade runtime integrity mismatch")
                    out = os.open(stage / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    with os.fdopen(out, "wb") as f:
                        f.write(data)
                        f.flush()
                        os.fsync(f.fileno())
                check(stage, manifest)
                sync_dir(stage)
                stage.rename(previous)
                sync_dir(base)
            finally:
                if stage.exists():
                    shutil.rmtree(stage)
        record = {"nodeId": expected, "old": old_hash, "new": new_hash, "wasRunning": old_running}
        journal_write(journal, record)
    # The journal is the new daemon's maintenance admission gate. If an SSH
    # response/process is lost, a repeated explicit upgrade checks both exact
    # directories and resumes without destroying either one.
    try:
        if exact(runtime, PRIOR_217) and exact(previous, manifest):
            quiescent(base, expected)
            stop(old_hash)
            quiescent(base, expected)
            exchange_dirs(runtime, previous)
        if not exact(runtime, manifest) or not exact(previous, PRIOR_217):
            raise ValueError("Maintenance runtime directories do not match journal")
        status = healthy(new_hash)
        finish()
        return {"state": "upgraded", "nodeId": expected, "runtime": new_hash, "previousRuntime": old_hash, "pid": status["pid"]}
    except Exception as error:
        # Roll back only after confirming no work has started and that both
        # directories remain exact. Leave private journal on any uncertainty.
        try:
            quiescent(base, expected)
            if exact(runtime, manifest) and exact(previous, PRIOR_217):
                stop(new_hash)
                exchange_dirs(runtime, previous)
            if not exact(runtime, PRIOR_217) or not exact(previous, manifest):
                raise ValueError("Cannot prove prior runtime directory")
            if record["wasRunning"]:
                healthy(old_hash)
            finish()
        except Exception as recovery:
            raise ValueError("Maintenance incomplete, journal retained; retry same authorized upgrade: " + str(recovery)) from error
        raise ValueError("Upgrade refused or failed; prior runtime restored: " + str(error)) from error


def transfer_lease(base, q, runtime_hash):
    # This path cannot create enrollment or acquire exclusive admission.
    expected = {"protocol": 2, "nodeId": q.get("expectedNode"), "runtime": runtime_hash,
                "serverFingerprint": q.get("expectedFingerprint"), "generation": q.get("expectedGeneration")}
    if not all(isinstance(expected[k], str) and re.fullmatch(r"[a-f0-9]{64}", expected[k]) for k in ("runtime", "serverFingerprint", "generation")) or not isinstance(expected["nodeId"], str) or not re.fullmatch(r"[a-f0-9-]{36}", expected["nodeId"]) or not re.fullmatch(r"[a-f0-9-]{36}", q.get("epochId", "")):
        raise ValueError("Invalid enrolled transfer identity")
    private_dir(base)
    directory = base / "maintenance-enrollment-v2"
    d = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    lock = None
    try:
        ds = os.fstat(d)
        if ds.st_uid != os.getuid() or stat.S_IMODE(ds.st_mode) != 0o700 or set(os.listdir(d)) != {"generation.json", "admission.lock"}:
            raise ValueError("Unsafe transfer enrollment")
        def regular(name):
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=d)
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o600 or st.st_nlink != 1:
                os.close(fd)
                raise ValueError("Unsafe transfer enrollment file")
            return fd
        lock = regular("admission.lock")
        if os.fstat(lock).st_size != 0:
            raise ValueError("Unsafe transfer lease")
        fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
        marker = regular("generation.json")
        try:
            raw = os.read(marker, 4097)
            if len(raw) != os.fstat(marker).st_size or raw != json.dumps(expected, separators=(",", ":")).encode():
                raise ValueError("Transfer enrollment generation mismatch")
        finally:
            os.close(marker)
        live = os.stat("admission.lock", dir_fd=d, follow_symlinks=False)
        held = os.fstat(lock)
        if (live.st_dev, live.st_ino) != (held.st_dev, held.st_ino):
            raise ValueError("Transfer lease path changed")
        os.set_inheritable(lock, True)
        fd, lock = lock, None
        return fd
    finally:
        if lock is not None:
            os.close(lock)
        os.close(d)


def process():
    if sys.platform != "linux":
        raise ValueError("SSH daemon currently requires Linux")
    transfer = len(sys.argv) == 2 and sys.argv[1] == "--transfer-channel"
    channel = transfer or (len(sys.argv) == 2 and sys.argv[1] == "--channel")
    raw = sys.stdin.buffer.readline(16385 if transfer else 2 * 1024 * 1024) if channel else sys.stdin.buffer.read(2 * 1024 * 1024)
    if channel and (not raw.endswith(b"\n") or (transfer and len(raw) > 16384)):
        raise ValueError("Invalid bounded remote server greeting")
    q = json.loads(raw)
    if transfer and set(q) != {"method", "manifest", "expectedNode", "expectedFingerprint", "expectedGeneration", "epochId", "clientNonce", "clientPublicKey"}:
        raise ValueError("Exact transfer greeting required before proof")
    method = q["method"]
    if channel != (method in ("channel", "transfer-channel")) or transfer != (method == "transfer-channel"):
        raise ValueError("Invalid transport operation")
    if method not in ("probe", "start", "status", "stop", "rpc", "channel", "transfer-channel", "inspect-version", "inspect-installed", "inspect-current", "upgrade", "inspect-unpaired-reset", "reset-unpaired"):
        raise ValueError("Unsupported remote daemon operation")
    manifest = q["manifest"]
    if set(manifest) != FILES or any(not isinstance(v, str) or not re.fullmatch("[a-f0-9]{64}", v) for v in manifest.values()):
        raise ValueError("Invalid runtime manifest")
    # Explicit GUI installation is bound to the observed node (or a genuinely
    # unregistered SSH account). Check in each SSH request before any write.
    if method in ("probe", "start") and "expectedInstallNode" in q:
        expected = q["expectedInstallNode"]
        if expected is not None and (not isinstance(expected, str) or not re.fullmatch(r"[a-f0-9-]{36}", expected)):
            raise ValueError("Invalid installation identity")
        if existing_node() != expected:
            raise ValueError("SSH node changed before installation; reconnect and review")
    if method == "probe" and not (Path.home() / ".uwa" / "remote-runtime").exists():
        return {"installed": False}
    base = Path.home() / ".uwa"
    runtime = base / "remote-runtime"
    fingerprint = digest(json.dumps(sorted(manifest.items()), separators=(",", ":")).encode())
    lease = transfer_lease(base, q, fingerprint) if transfer else None
    if method in ("inspect-installed", "inspect-current"):
        return inspect_installed(q, base, runtime, exact_current=method == "inspect-current")
    if method=="inspect-unpaired-reset":
        return inspect_unpaired_reset(q,base,runtime)
    if method=="reset-unpaired":
        return reset_unpaired(q,base,runtime,manifest)
    if method in ("inspect-version", "upgrade"):
        return maintenance(q, base, runtime, manifest, inspect=method == "inspect-version")
    private_dir(base)
    if (base / "remote-upgrade.json").exists() or (base / "remote-upgrade.json").is_symlink():
        raise ValueError("Remote maintenance is incomplete; retry same explicitly authorized upgrade")
    if not runtime.exists() and not runtime.is_symlink():
        if method != "start":
            raise ValueError("SSH daemon is not installed; run service start first")
        files = q.get("files", {})
        if set(files) != FILES:
            raise ValueError("Missing runtime bundle; retry service start")
        # Only a complete, hash-verified bundle is published. Concurrent installers
        # race on rename, never overwrite a populated runtime.
        staging = Path(tempfile.mkdtemp(prefix=".remote-stage-", dir=base))
        try:
            for filename, source in files.items():
                data = source.encode("utf-8")
                if digest(data) != manifest[filename]:
                    raise ValueError("Runtime bundle integrity mismatch")
                fd = os.open(staging / filename, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
            try:
                staging.rename(runtime)
            except OSError:
                if not runtime.exists():
                    raise
            installed = not staging.exists()
        finally:
            if staging.exists():
                shutil.rmtree(staging)
    else:
        installed = False
    check(runtime, manifest)
    if method == "probe":
        return {"installed": True}
    node = shutil.which("node")
    if not node:
        raise ValueError("Remote Node.js 22.13+ with node:sqlite is required; install it on the host")
    env = dict(os.environ)
    # Do not allow a user's shell startup to select another service DB or inject
    # a Bot credential into the remote owner session.
    for key in ("UWA_STATE_DIR", "UWA_BOT_TOKEN", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "UWA_EXPECTED_RUNTIME", "UWA_EXPECTED_NODE"):
        env.pop(key, None)
    env["UWA_EXPECTED_RUNTIME"] = fingerprint

    if channel:
        expected = q.get("expectedNode")
        nonce = q.get("clientNonce")
        client_key = q.get("clientPublicKey")
        if not isinstance(expected, str) or not re.fullmatch(r"[\w-]{1,100}", expected) or not isinstance(nonce, str) or not re.fullmatch(r"[a-f0-9]{64}", nonce) or not isinstance(client_key, str) or not 1 <= len(client_key) <= 256 or "\0" in client_key:
            raise ValueError("Pinned remote server node and challenge required")
        env["UWA_EXPECTED_NODE"] = expected
        # The client sends only this public greeting before it validates the
        # signed proof. Replace this process with the installed channel
        # server on the same stdin/stdout SSH stream. No public socket.
        if transfer:
            env["UWA_TRANSFER_FINGERPRINT"] = q["expectedFingerprint"]
            env["UWA_TRANSFER_GENERATION"] = q["expectedGeneration"]
            env["UWA_TRANSFER_EPOCH"] = q["epochId"]
            os.execve(node, [node, str(runtime / "remote-channel.cjs"), "--serve-transfer", nonce, client_key, str(lease)], env)
        os.execve(node, [node, str(runtime / "remote-channel.cjs"), "--serve", nonce, client_key], env)

    def call(verb):
        result = subprocess.run([node, str(runtime / "cli.cjs"), "service", verb], env=env, capture_output=True, text=True, timeout=20)
        response = json.loads(result.stdout)
        if result.returncode:
            raise ValueError(response.get("error", "Remote daemon command failed"))
        return response

    if method == "rpc":
        argv = q.get("argv")
        allowed = {("bot", "create"), ("bot", "update"), ("bot", "list"), ("bot", "get"), ("bot", "whoami"),
                   ("bot", "start"), ("bot", "stop"), ("session", "primary"), ("session", "catalog"), ("session", "task-create"), ("session", "view"), ("session", "enqueue"), ("session", "withdraw"), ("session", "stop"), ("session", "resume"), ("task", "list"), ("task", "get"), ("task", "events"),
                   ("worker", "start"), ("worker", "get"), ("worker", "cancel"), ("worker", "inspect"),
                   ("node", "info"), ("workspace", "inspect"), ("workspace", "read"), ("workspace", "status"),
                   ("memory", "list"), ("memory", "search"), ("memory", "put"), ("memory", "get"), ("memory", "delete"),
                   ("peer", "authorize"), ("peer", "revoke"), ("peer", "deliver"), ("peer", "receipt"), ("server", "key")}
        if not isinstance(argv, list) or not all(isinstance(x, str) for x in argv) or tuple(argv[:2]) not in allowed:
            raise ValueError("Unsupported remote owner command")
        if any(x == "--ssh" or x.startswith("--ssh=") or x == "--port" or x.startswith("--port=") or x == "--_stdin" for x in argv[2:]):
            raise ValueError("Remote command cannot relay to a further SSH node")
        if tuple(argv[:2]) == ("bot", "start"):
            if "--background" not in argv or not any(x.startswith("--key=") and len(x)>6 for x in argv):
                raise ValueError("Remote start requires background and durable request key")
            if call("status").get("runtime") != fingerprint:
                raise ValueError("Running daemon version mismatch")
        def owner(args):
            result = subprocess.run([node, str(runtime / "cli.cjs"), "--_stdin"], input=json.dumps(args), env=env, capture_output=True, text=True, timeout=20)
            response = json.loads(result.stdout)
            if result.returncode:
                raise OwnerCommandError(response.get("error", "Remote owner command failed"), response.get("state") == "unknown")
            return response
        identity = owner(["bot", "whoami"])
        if q.get("expectedNode") and identity["nodeId"] != q["expectedNode"]:
            raise ValueError("Pinned SSH node identity mismatch; refusing remote operation")
        if (argv[0] == "memory" or argv[0] == "peer" or argv[0] == "server" or argv[:2] == ["bot","update"]) and not q.get("expectedNode"):
            raise ValueError("Remote memory/profile operations require pinned node identity")
        if argv[:2] in (["session","catalog"],["session","task-create"],["session","view"],["session","enqueue"],["session","withdraw"],["session","stop"],["session","resume"]):
            if not q.get("expectedNode") or not any(x.startswith("--binding-json=") for x in argv[2:]):
                raise ValueError("Remote desktop primary operation requires pinned node and Git binding")
        primary_operation = argv[:2] == ["session", "primary"] or (argv[:2] == ["bot", "start"] and "--primary" in argv)
        if primary_operation:
            if not q.get("expectedNode"):
                raise ValueError("Remote primary operation requires pinned node identity")
            if not any(x.startswith("--root=/") for x in argv[2:]):
                raise ValueError("Remote primary requires an absolute workspace root")
            if argv[:2] == ["bot", "start"] and not any(x.startswith("--primary-id=") and len(x)>13 for x in argv[2:]):
                raise ValueError("Remote primary start requires observed primary ID")
        if argv[:2] in (["worker", "start"], ["worker", "cancel"]):
            if not q.get("expectedNode"):
                raise ValueError("Remote worker mutation requires pinned node identity")
            if call("status").get("runtime") != fingerprint:
                raise ValueError("Running daemon version mismatch")
        # Recheck the expected node inside the actual service transaction as
        # well as the SSH envelope. A background submission carries this pin
        # into daemon admission, rather than only checking during observation.
        if q.get("expectedNode"):
            env["UWA_EXPECTED_NODE"] = q["expectedNode"]
        return {"nodeId": identity["nodeId"], "result": owner(argv)}

    # A running daemon may have been started from a different install. Do not
    # mistake matching files on disk for a matching running version.
    if method == "stop":
        if call("status").get("runtime") != fingerprint:
            raise ValueError("Running daemon version mismatch; use the original installation to stop")
        response = call("stop")
    else:
        response = call(method)
        if response.get("runtime") != fingerprint:
            raise ValueError("Running daemon version mismatch; use the original installation to stop")
    if method == "start" and "expectedInstallNode" in q:
        # A brand-new daemon may have no Bot/task yet; establish its durable
        # node UUID before the desktop reconnects and asks for fingerprint.
        result = subprocess.run([node, str(runtime / "cli.cjs"), "bot", "whoami"], env=env, capture_output=True, text=True, timeout=20)
        owner = json.loads(result.stdout)
        if result.returncode or not isinstance(owner.get("nodeId"), str) or (q["expectedInstallNode"] is not None and owner["nodeId"] != q["expectedInstallNode"]):
            raise ValueError("Unable to confirm installed server node")
        response["nodeId"] = owner["nodeId"]
    return {**response, "installed": installed, "runtime": fingerprint}


try:
    print(json.dumps({"value": process()}))
except Exception as error:
    print(json.dumps({"error": str(error), "uncertain": getattr(error, "uncertain", False) or isinstance(error, (subprocess.TimeoutExpired, json.JSONDecodeError))}))
